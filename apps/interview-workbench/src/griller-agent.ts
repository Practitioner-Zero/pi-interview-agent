// Line-level source grilling Agent built directly on @earendil-works/pi-agent-core, @earendil-works/pi-ai, and @earendil-works/pi-schema.

import {
	Agent,
	type AfterToolCallContext,
	type AfterToolCallResult,
	type AgentEvent,
	type AgentMessage,
	type AgentTool,
	type BeforeToolCallContext,
	type BeforeToolCallResult,
	type StreamFn,
} from "@earendil-works/pi-agent-core";
import {
	type AssistantMessage,
	contentText,
	createAssistantMessageEventStream,
	type Model,
	type TranscriptContext,
	type Usage,
} from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { int, obj, opt, str } from "@earendil-works/pi-schema";
import type { BlindSpotStore } from "./blindspot-store.ts";
import { InterviewHarnessTelemetry, isSensitiveFilePath, redactSecretsInText } from "./harness-telemetry.ts";
import { alignJdWithRepo } from "./jd-aligner.ts";
import { readFileGitLog, readRepoLineWindow, scanRepository, searchSymbolReferences } from "./repo-scanner.ts";
import type {
	AgentToolTrace,
	AnswerDimensionScores,
	BlindSpotRecord,
	BlindSpotSeverity,
	CodeHotspot,
	EngineMode,
	GrillStage,
	GrillTarget,
	HarnessTelemetrySnapshot,
	InterviewRoundRecord,
	InterviewSessionDetail,
	JdAlignmentReport,
	LlmRuntimeConfig,
	RepoScanReport,
} from "./types.ts";

export interface RuntimeLlmSettings {
	mode: EngineMode;
	provider: "openai-compatible" | "anthropic" | "google";
	modelId: string;
	baseUrl: string;
	apiKey: string;
}

export interface GrillStreamProgressEvent {
	readonly kind: "tool_start" | "tool_end" | "text_delta" | "status";
	readonly text: string;
	readonly toolName?: string;
}

export interface SubmitAnswerResult {
	readonly evaluatedRound: InterviewRoundRecord;
	readonly createdBlindSpot: BlindSpotRecord | null;
	readonly nextRound: InterviewRoundRecord | null;
	readonly sessionCompleted: boolean;
}

const ZERO_USAGE: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function detectDefaultLlmSettings(): RuntimeLlmSettings {
	const envKey =
		process.env.INTERVIEW_API_KEY ??
		process.env.OPENAI_API_KEY ??
		process.env.ANTHROPIC_API_KEY ??
		process.env.GEMINI_API_KEY ??
		"";
	if (process.env.ANTHROPIC_API_KEY && !process.env.INTERVIEW_API_KEY && !process.env.OPENAI_API_KEY) {
		return {
			mode: "pi-ai-llm",
			provider: "anthropic",
			modelId: process.env.INTERVIEW_MODEL ?? "claude-sonnet-4-5",
			baseUrl: process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com",
			apiKey: process.env.ANTHROPIC_API_KEY,
		};
	}
	if (process.env.GEMINI_API_KEY && !process.env.INTERVIEW_API_KEY && !process.env.OPENAI_API_KEY) {
		return {
			mode: "pi-ai-llm",
			provider: "google",
			modelId: process.env.INTERVIEW_MODEL ?? "gemini-2.5-flash",
			baseUrl: "https://generativelanguage.googleapis.com/v1beta",
			apiKey: process.env.GEMINI_API_KEY,
		};
	}
	if (envKey) {
		return {
			mode: "pi-ai-llm",
			provider: "openai-compatible",
			modelId: process.env.INTERVIEW_MODEL ?? "gpt-4o-mini",
			baseUrl: process.env.INTERVIEW_BASE_URL ?? process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
			apiKey: envKey,
		};
	}
	return {
		mode: "ast-deterministic",
		provider: "openai-compatible",
		modelId: "pi-ast-griller-v1",
		baseUrl: "https://api.openai.com/v1",
		apiKey: "",
	};
}

function buildPiModel(settings: RuntimeLlmSettings): Model<any> {
	const api =
		settings.provider === "anthropic"
			? "anthropic-messages"
			: settings.provider === "google"
				? "google-generative-ai"
				: "openai-completions";
	return {
		id: settings.modelId,
		name: settings.modelId,
		api,
		provider: settings.provider,
		baseUrl: settings.baseUrl,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 4096,
	};
}

function createProviderStreamFn(settings: RuntimeLlmSettings): StreamFn {
	const anthropicStreams = anthropicMessagesApi();
	const googleStreams = googleGenerativeAIApi();
	const openAIStreams = openAICompletionsApi();
	return (model, context, options) => {
		const mergedOptions = {
			...options,
			apiKey: settings.apiKey || options?.apiKey,
		};
		if (settings.provider === "anthropic") {
			return anthropicStreams.streamSimple(model as Model<"anthropic-messages">, context, mergedOptions);
		}
		if (settings.provider === "google") {
			return googleStreams.streamSimple(model as Model<"google-generative-ai">, context, mergedOptions);
		}
		return openAIStreams.streamSimple(model as Model<"openai-completions">, context, mergedOptions);
	};
}

function extractFirstCodeIdentifier(snippet: string, fallback: string): string {
	const cleanLines = snippet
		.split("\n")
		.map((line) => line.replace(/^L\d+\s*\|\s*/, ""))
		.join("\n");
	const matches =
		cleanLines.match(
			/\b(AbortController|AbortSignal|WeakMap|DatabaseSync|PendingMessageQueue|Promise\.all|queueMicrotask|registerHooks|execFileSync|streamSimple|beforeToolCall|afterToolCall|transformContext|drain|enqueue|prepare)\b/,
		) ?? cleanLines.match(/\b([a-zA-Z_$][a-zA-Z0-9_$]{3,28})\s*\(/);
	return matches?.[1] ?? fallback;
}

function extractSpecificLineReference(hotspot: CodeHotspot): { lineNo: number; codeLine: string } {
	const rawLines = hotspot.snippet.split("\n").filter((l) => /^L\d+\s*\|/.test(l));
	const interesting =
		rawLines.find((l) => /\b(await|throw|catch|new\s+(Map|Set|WeakMap)|Abort|drain|enqueue|prepare|exec|as\s+)\b/.test(l)) ??
		rawLines[Math.min(3, Math.max(0, rawLines.length - 1))] ??
		`L${hotspot.startLine} | ${hotspot.symbolName}`;
	const m = /^L(\d+)\s*\|\s*(.*)$/.exec(interesting);
	return {
		lineNo: m?.[1] ? Number.parseInt(m[1], 10) : hotspot.startLine,
		codeLine: (m?.[2] ?? hotspot.symbolName).trim(),
	};
}

function synthesizeDeterministicQuestion(
	target: GrillTarget,
	stage: GrillStage,
	previousRound: InterviewRoundRecord | null,
	gitContext: string,
	refContext: string,
): { question: string; intent: string } {
	const h = target.hotspot;
	const focusLine = extractSpecificLineReference(h);
	const keyConstruct = extractFirstCodeIdentifier(h.snippet, h.symbolName);
	const firstGitLine = gitContext.split("\n")[0] ?? "";
	const callerCount = refContext.split("\n").filter((l) => l.includes(":L")).length;

	if (stage === "probe") {
		const gitClause =
			firstGitLine && !firstGitLine.startsWith("No git")
				? `（Git 最近演进记录显示 \`${firstGitLine.slice(0, 72)}\`）`
				: "";
		const question = [
			`【一轮初探 · 源码定位 \`${h.filePath}:L${h.startLine}-L${h.endLine}\`】`,
			`请看你仓库中的 \`${h.symbolName}\`${gitClause}，尤其是第 **L${focusLine.lineNo}** 行附近的 \`${focusLine.codeLine.slice(0, 88)}\`：`,
			`1. ${target.openingAngle}`,
			`2. 该实现目前在全仓有 ${Math.max(1, callerCount)} 处关联引用；当时为什么选择围绕 \`${keyConstruct}\` 组织控制流（复杂度 ${h.complexityScore}，含 ${h.astSignals.branchCount} 个分支 / ${h.astSignals.awaitCount} 处异步点），而不是拆分为无状态纯函数或显式状态机？`,
		].join("\n");
		return {
			question,
			intent: `验证候选人对 ${h.filePath}:L${h.startLine}-L${h.endLine} 真实控制流、核心数据结构 (${keyConstruct}) 及架构取舍的一手掌控度（对齐 JD：${target.competencyLabel}）。`,
		};
	}

	if (stage === "follow_up_depth") {
		const prevAnswerExcerpt = (previousRound?.userAnswer ?? "").trim().slice(0, 68);
		const missingAbort = h.astSignals.awaitCount > 0 && !/abort|取消|中断|signal|超时|timeout/i.test(previousRound?.userAnswer ?? "");
		const missingError = !/error|catch|异常|回滚|失败|泄漏|finally|释放/i.test(previousRound?.userAnswer ?? "");

		const sharpChallenge = missingAbort
			? `你刚才提到「${prevAnswerExcerpt || "主链路逻辑"}」，但避开了异步取消与并发重入：在 \`${h.filePath}:L${focusLine.lineNo}\` 挂起等待期间，若上游调用方触发超时取消或并发发起第二次请求，当前内存状态与未决任务会发生什么？`
			: missingError
				? `顺着你的回答「${prevAnswerExcerpt || "正常路径"}」往下追一层：如果 \`${keyConstruct}\` 在执行到一半时抛出运行时异常或 I/O 拒绝，\`L${h.startLine}-L${h.endLine}\` 中已修改的中间状态如何保证不会污染后续调用？`
				: `你提到了异常处理，那我们直接看调用链影响：我们在仓库中检索到 \`${h.symbolName}\` 的上下游调用点（如 \`${refContext.split("\n")[0]?.slice(0, 75) ?? h.filePath}\`）。如果把这里的吞吐量放大 50 倍，哪一行代码会最先成为延迟或内存瓶颈？如何给出零破坏重构方案？`;

		return {
			question: `【二轮深挖 · 连环追问 \`${h.filePath}:L${focusLine.lineNo}\`】\n${sharpChallenge}`,
			intent: `针对一轮作答未覆盖的深水区（并发竞态 / 半完成状态回滚 / 调用链背压）进行定点施压，检验是否真正写过并调试过该模块。`,
		};
	}

	return {
		question: [
			`【三轮极限施压 · 故障注入推演 \`${h.filePath}:L${h.startLine}-L${h.endLine}\`】`,
			`假设线上在高峰期对 \`${h.symbolName}\` 注入两个极端故障：① 下游依赖响应延迟抖动至 15s 且偶发半包断开；② 输入载荷体积激增 20 倍触发内存水位告警。`,
			`请直接指出在现有 \`L${h.startLine}-L${h.endLine}\` 代码上，你必须修改哪几行、引入什么具体机制（例如有界队列背压、幂等版本号、WeakMap/LRU 淘汰或事务补偿），并说明该改动会牺牲什么？`,
		].join("\n"),
		intent: `P7/Staff 级极端生产故障推演：考察在真实源码行约束下的限流背压、资源上界设计与工程 Trade-off 决断力。`,
	};
}

interface DeterministicGrading {
	readonly score: number;
	readonly dimensions: AnswerDimensionScores;
	readonly critique: string;
	readonly referencePoints: readonly string[];
	readonly blindSpotDraft: {
		readonly shouldPersist: boolean;
		readonly severity: BlindSpotSeverity;
		readonly title: string;
		readonly candidateGap: string;
		readonly rootCause: string;
		readonly repairGuide: string;
		readonly referenceAnswer: string;
	};
}

function evaluateAnswerDeterministically(
	target: GrillTarget,
	round: InterviewRoundRecord,
	answer: string,
): DeterministicGrading {
	const trimmed = answer.trim();
	const h = target.hotspot;
	const focusLine = extractSpecificLineReference(h);
	const keyConstruct = extractFirstCodeIdentifier(h.snippet, h.symbolName);

	const charLen = trimmed.length;
	const mentionsCodeSymbols =
		trimmed.includes(keyConstruct) ||
		trimmed.includes(h.symbolName.split(".").pop() ?? h.symbolName) ||
		/\bL?\d{1,4}\b/.test(trimmed) ||
		/`[^`]+`/.test(trimmed);
	const mentionsMechanism =
		/队列|状态|异步|事件|锁|事务|流|缓存|闭包|钩子|校验|循环|调度|AST|SQLite|Promise|await|Map|Set|WeakMap|Stream|Schema/i.test(
			trimmed,
		);
	const mentionsBoundary =
		/异常|超时|取消|竞态|并发|重入|泄漏|回滚|幂等|背压|上限|淘汰|空值|边界|abort|timeout|error|finally|race|retry|limit/i.test(
			trimmed,
		);
	const mentionsTradeoff =
		/取舍|代价|权衡|牺牲|对比|相比|之所以|复杂度|延迟|吞吐|一致性|可维护|扩展|trade[\s-]?off|versus|\bvs\b/i.test(
			trimmed,
		);
	const isEvasive =
		/不知道|不清楚|不太清楚|忘了|没注意|没考虑|没仔细考虑|随便|AI写的|不太熟|不熟悉|不了解|没做过|don't know|not sure|\bidk\b/i.test(
			trimmed,
		) || charLen < 24;

	let accuracy = isEvasive ? 26 : 50;
	if (!isEvasive) {
		if (charLen >= 60) accuracy += 12;
		if (charLen >= 140) accuracy += 8;
		if (mentionsCodeSymbols) accuracy += 16;
		if (mentionsMechanism) accuracy += 12;
	} else if (mentionsCodeSymbols && charLen >= 80) {
		accuracy += 8;
	}

	let boundary = isEvasive ? 22 : 42;
	if (!isEvasive) {
		if (mentionsBoundary) boundary += 30;
		if (/abort|signal|finally|幂等|背压|上限|回滚|隔离/i.test(trimmed)) boundary += 18;
		if (charLen >= 120) boundary += 6;
	} else if (mentionsBoundary) {
		// Candidate echoed boundary terms while admitting ignorance — only minimal credit.
		boundary += 8;
	}

	let tradeoff = isEvasive ? 24 : 44;
	if (!isEvasive) {
		if (mentionsTradeoff) tradeoff += 32;
		if (mentionsMechanism && charLen >= 100) tradeoff += 14;
	}

	let clarity = isEvasive ? 34 : 56;
	if (/1\.|2\.|①|②|首先|其次|第一|第二|\n-|\n\d/.test(trimmed)) clarity += 20;
	if (charLen >= 80 && charLen <= 1200) clarity += 16;

	const clamp = (v: number): number => Math.max(15, Math.min(96, Math.round(v)));
	const dimensions: AnswerDimensionScores = {
		accuracy: clamp(isEvasive ? Math.min(accuracy, 42) : accuracy),
		boundary: clamp(isEvasive ? Math.min(boundary, 38) : boundary),
		tradeoff: clamp(isEvasive ? Math.min(tradeoff, 40) : tradeoff),
		clarity: clamp(isEvasive ? Math.min(clarity, 54) : clarity),
	};
	const score = Math.round(
		dimensions.accuracy * 0.32 + dimensions.boundary * 0.3 + dimensions.tradeoff * 0.23 + dimensions.clarity * 0.15,
	);

	const referencePoints: string[] = [
		`源码机制锚定：紧扣 ${h.filePath}:L${h.startLine}-L${h.endLine} 中 ${keyConstruct} 的数据流转，明确说明 ${h.astSignals.branchCount} 个分支与 ${h.astSignals.awaitCount} 处挂起点的执行顺序。`,
		`异常与并发边界：交代在 L${focusLine.lineNo} 发生异步取消（AbortSignal）、下游抛错或并发重入时的状态清理策略（try/finally 回滚、幂等保护或有界队列背压）。`,
		`架构取舍量化：对比备选方案（如无状态拆分、不可变快照、表驱动状态机），指出当前方案在内存开销、实现复杂度与吞吐延迟之间的真实权衡。`,
	];

	const gaps: string[] = [];
	if (!mentionsCodeSymbols) gaps.push(`未结合具体源码实现细节（如 \`${keyConstruct}\` 或关键行 L${focusLine.lineNo}）举证，停留在泛化概念表述`);
	if (!mentionsBoundary) gaps.push(`缺失并发竞态、取消中断、异常回滚或资源上界等边界条件分析`);
	if (!mentionsTradeoff) gaps.push(`只描述了“做了什么”，未论证“为什么不用替代方案”以及当前设计的代价`);
	if (isEvasive) gaps.push(`作答过于简略或对核心代码实现不熟悉，在真实面试中会直接触发深度的质疑红牌`);

	const critique =
		score >= 80
			? `回答扎实（${score}/100）：准确锚定了 \`${h.symbolName}\` 的核心机制${gaps.length > 0 ? `，若能进一步补充「${gaps[0]}」即可达到 P7+/Staff 满分水准。` : "，同时兼顾了异常边界与工程取舍，具备极强的一手源码说服力。"}`
			: score >= 62
				? `回答及格但存在明显被追杀软肋（${score}/100）：基本主流程清楚，但暴露了 ${gaps.join("；")}。面试官会针对该薄弱点继续深挖。`
				: `警报 — 核心盲区暴露（${score}/100）：针对你自己仓库的 \`${h.filePath}:L${h.startLine}-L${h.endLine}\`，${gaps.join("；")}。已自动写入盲区持久化复盘库以便专项攻克。`;

	const shouldPersist = score < 76 || dimensions.boundary < 68;
	const severity: BlindSpotSeverity = score < 55 ? "P0" : score < 70 ? "P1" : "P2";

	return {
		score,
		dimensions,
		critique,
		referencePoints,
		blindSpotDraft: {
			shouldPersist,
			severity,
			title: `${h.symbolName} (${h.filePath}:L${focusLine.lineNo}) 的边界控制与设计取舍盲区`,
			candidateGap: gaps.join("；") || `对 ${h.symbolName} 极端故障与并发边界阐述不够严密`,
			rootCause: `对 ${h.filePath} (L${h.startLine}-L${h.endLine}) 中的控制流（复杂度 ${h.complexityScore}）仅停留在 Happy Path 记忆，未系统梳理异步挂起点、资源释放与替代架构对比。`,
			repairGuide: `重读 ${h.filePath}:L${h.startLine}-L${h.endLine}，手绘 ${keyConstruct} 在正常完成、中途抛错、AbortSignal 取消、高并发重入 4 种路径下的状态变迁表，并补充一条针对边界异常的单元测试。`,
			referenceAnswer: referencePoints.join(" "),
		},
	};
}

function createAssistantEventStreamFromMessage(message: AssistantMessage) {
	const stream = createAssistantMessageEventStream();
	queueMicrotask(() => {
		stream.push({ type: "start", partial: message });
		for (const [contentIndex, block] of message.content.entries()) {
			if (block.type === "text") {
				stream.push({ type: "text_start", contentIndex, partial: message });
				stream.push({ type: "text_delta", contentIndex, delta: block.text, partial: message });
				stream.push({ type: "text_end", contentIndex, content: block.text, partial: message });
			} else if (block.type === "toolCall") {
				stream.push({ type: "toolcall_start", contentIndex, partial: message });
				stream.push({ type: "toolcall_end", contentIndex, toolCall: block, partial: message });
			}
		}
		stream.push({
			type: "done",
			reason: message.stopReason === "toolUse" ? "toolUse" : "stop",
			message,
		});
	});
	return stream;
}

function parseJsonPayload<T>(rawText: string): T | null {
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(rawText)?.[1] ?? rawText;
	const firstBrace = fenced.indexOf("{");
	const lastBrace = fenced.lastIndexOf("}");
	if (firstBrace === -1 || lastBrace <= firstBrace) return null;
	try {
		return JSON.parse(fenced.slice(firstBrace, lastBrace + 1)) as T;
	} catch {
		return null;
	}
}

/**
 * Orchestrates source-line-level mock technical interviews powered by `@earendil-works/pi-agent-core`.
 * Every question generation and answer evaluation executes through a real `Agent` instance with repository inspection tools.
 */
export class InterviewGrillerService {
	private readonly store: BlindSpotStore;
	private llmSettings: RuntimeLlmSettings;
	private readonly maxRoundsPerSession: number;
	public readonly telemetry: InterviewHarnessTelemetry;

	constructor(store: BlindSpotStore, options: { maxRoundsPerSession?: number } = {}) {
		this.store = store;
		this.llmSettings = detectDefaultLlmSettings();
		this.maxRoundsPerSession = options.maxRoundsPerSession ?? 6;
		this.telemetry = new InterviewHarnessTelemetry();
	}

	getTelemetrySnapshot(): HarnessTelemetrySnapshot {
		return this.telemetry.getSnapshot();
	}

	/** Creates reusable pi-agent-core Harness hooks: beforeToolCall trust/budget guard, afterToolCall secret redactor, and context pruning. */
	createHarnessHooks(options: { maxToolCallsPerRun?: number } = {}): {
		beforeToolCall: (context: BeforeToolCallContext) => Promise<BeforeToolCallResult | undefined>;
		afterToolCall: (context: AfterToolCallContext) => Promise<AfterToolCallResult | undefined>;
		transformContext: (messages: AgentMessage[]) => Promise<AgentMessage[]>;
	} {
		const maxCalls = options.maxToolCallsPerRun ?? 12;
		let readCallCount = 0;

		const beforeToolCall = async (context: BeforeToolCallContext): Promise<BeforeToolCallResult | undefined> => {
			if (context.toolCall.name !== "persist_blind_spot") {
				readCallCount += 1;
				if (readCallCount > maxCalls) {
					this.telemetry.recordToolBlocked("tool_budget_exceeded");
					return {
						block: true,
						reason: `Harness beforeToolCall guard: exceeded per-run read tool budget (${maxCalls}). Stop calling read tools and immediately output your final response.`,
					};
				}
			}
			const argsObj =
				context.args && typeof context.args === "object" ? (context.args as Record<string, unknown>) : undefined;
			const filePathArg = typeof argsObj?.filePath === "string" ? argsObj.filePath : undefined;
			if (filePathArg && isSensitiveFilePath(filePathArg)) {
				this.telemetry.recordToolBlocked("sensitive_file_path");
				return {
					block: true,
					reason: `Harness beforeToolCall guard blocked sensitive credential path: ${filePathArg}`,
				};
			}
			return undefined;
		};

		const afterToolCall = async (context: AfterToolCallContext): Promise<AfterToolCallResult | undefined> => {
			let totalRedactions = 0;
			const sanitizedContent = context.result.content.map((block) => {
				if (block.type !== "text") return block;
				const { redactedText, redactionCount } = redactSecretsInText(block.text);
				totalRedactions += redactionCount;
				return redactionCount > 0 ? { ...block, text: redactedText } : block;
			});
			if (totalRedactions > 0) {
				this.telemetry.recordSecretsRedacted(context.toolCall.name, totalRedactions);
				return { content: sanitizedContent };
			}
			return undefined;
		};

		const transformContext = async (messages: AgentMessage[]): Promise<AgentMessage[]> => {
			if (messages.length <= 18) return messages;
			const leadingSystem = messages[0]?.role === "system" ? [messages[0]] : [];
			const recentTail = messages.slice(-16);
			return [...leadingSystem, ...recentTail];
		};

		return { beforeToolCall, afterToolCall, transformContext };
	}

	getRuntimeConfig(): LlmRuntimeConfig {
		return {
			mode: this.llmSettings.mode,
			provider: this.llmSettings.provider,
			modelId: this.llmSettings.modelId,
			baseUrl: this.llmSettings.baseUrl,
			hasApiKey: this.llmSettings.apiKey.trim().length > 0,
		};
	}

	updateRuntimeConfig(patch: Partial<RuntimeLlmSettings>): LlmRuntimeConfig {
		const nextApiKey = patch.apiKey !== undefined ? patch.apiKey.trim() : this.llmSettings.apiKey;
		const requestedMode = patch.mode ?? this.llmSettings.mode;
		this.llmSettings = {
			mode: requestedMode === "pi-ai-llm" && nextApiKey.length > 0 ? "pi-ai-llm" : requestedMode === "ast-deterministic" ? "ast-deterministic" : nextApiKey.length > 0 ? "pi-ai-llm" : "ast-deterministic",
			provider: patch.provider ?? this.llmSettings.provider,
			modelId: patch.modelId?.trim() || this.llmSettings.modelId,
			baseUrl: patch.baseUrl?.trim() || this.llmSettings.baseUrl,
			apiKey: nextApiKey,
		};
		return this.getRuntimeConfig();
	}

	async startSession(params: {
		repoPath: string;
		jdText: string;
		precomputedScan?: RepoScanReport;
		precomputedAlignment?: JdAlignmentReport;
		onProgress?: (event: GrillStreamProgressEvent) => void;
	}): Promise<InterviewSessionDetail> {
		const cfg = this.getRuntimeConfig();
		return this.telemetry.startSpan(
			"interview.session.start",
			{ "repo.name": params.repoPath.split(/[\\/]/).pop() ?? "repo", "engine.mode": cfg.mode },
			async (span) => {
				params.onProgress?.({ kind: "status", text: "正在运行 TypeScript 7 AST、跨文件调用图与 Git 热点扫描..." });
				const scan = params.precomputedScan ?? scanRepository(params.repoPath);
				if (scan.hotspots.length === 0) {
					throw new Error(`未在目录 ${scan.repoPath} 中检测到足够复杂度的源码热点可供拷打。`);
				}

				params.onProgress?.({ kind: "status", text: "正在对齐岗位 JD 能力模型与源码证据锚点..." });
				const alignment = params.precomputedAlignment ?? alignJdWithRepo(params.jdText, scan);
				const firstTarget = alignment.grillTargets[0];
				if (!firstTarget) {
					throw new Error(`未能从仓库生成拷打靶点，请检查仓库中是否包含有效源码文件。`);
				}

				span.setAttributes({
					"ast.parser": scan.parserEngine,
					"callgraph.cross_file_edges": scan.callGraph.crossFileEdges,
					"jd.alignment_score": alignment.overallScore,
				});
				this.telemetry.recordSessionStarted(cfg.mode);

				const sessionId = this.store.createSession({
					repoPath: scan.repoPath,
					repoName: scan.repoName,
					jdTitle: alignment.roleTitle,
					jdRaw: params.jdText,
					alignmentScore: alignment.overallScore,
					mode: cfg.mode,
					modelLabel:
						cfg.mode === "pi-ai-llm" ? `${cfg.provider}:${cfg.modelId}` : "pi-ast-griller-v1 (Zero-Key AST Engine)",
					scan,
					alignment,
				});

				const generated = await this.runQuestionGenerationAgent({
					repoPath: scan.repoPath,
					roleTitle: alignment.roleTitle,
					target: firstTarget,
					stage: "probe",
					previousRound: null,
					onProgress: params.onProgress,
				});

				this.store.createRound({
					sessionId,
					roundIndex: 1,
					targetIndex: 0,
					stage: "probe",
					filePath: firstTarget.hotspot.filePath,
					symbolName: firstTarget.hotspot.symbolName,
					startLine: firstTarget.hotspot.startLine,
					endLine: firstTarget.hotspot.endLine,
					codeSnippet: generated.verifiedSnippet || firstTarget.hotspot.snippet,
					question: generated.question,
					intent: generated.intent,
					toolTraces: generated.toolTraces,
				});

				return this.store.getSessionDetail(sessionId)!;
			},
		);
	}

	async submitAnswer(params: {
		sessionId: string;
		answer: string;
		onProgress?: (event: GrillStreamProgressEvent) => void;
	}): Promise<SubmitAnswerResult> {
		const session = this.store.getSessionDetail(params.sessionId);
		if (!session) throw new Error(`面试会话不存在: ${params.sessionId}`);

		const activeRound = [...session.rounds].reverse().find((r) => r.userAnswer === null);
		if (!activeRound) {
			throw new Error(`当前会话没有待作答的题目（可能已结束）。`);
		}

		const targets = session.alignment.grillTargets;
		const currentTarget = targets[activeRound.targetIndex] ?? targets[0]!;
		const cfg = this.getRuntimeConfig();
		const roundStarted = Date.now();

		const evalOutcome = await this.telemetry.startSpan(
			"interview.round.evaluate",
			{
				"round.index": activeRound.roundIndex,
				"round.stage": activeRound.stage,
				"engine.mode": cfg.mode,
			},
			async (span) => {
				const outcome = await this.runAnswerEvaluationAgent({
					session,
					round: activeRound,
					target: currentTarget,
					answer: params.answer,
					onProgress: params.onProgress,
				});
				span.setAttributes({
					"eval.score": outcome.score,
					"eval.blindspot_persisted": outcome.createdBlindSpot !== null,
					"harness.tool_calls": outcome.toolTraces.length,
				});
				this.telemetry.recordRoundEvaluated(activeRound.stage, cfg.mode, Date.now() - roundStarted);
				return outcome;
			},
		);

		// Decide state-machine transition: escalate on same hotspot vs advance to next hotspot vs complete.
		let followUpAction: "escalate_same_hotspot" | "advance_next_hotspot" | "completed";
		let nextStage: GrillStage = "probe";
		let nextTargetIndex = activeRound.targetIndex;

		if (activeRound.roundIndex >= this.maxRoundsPerSession) {
			followUpAction = "completed";
		} else if (activeRound.stage === "probe") {
			followUpAction = "escalate_same_hotspot";
			nextStage = "follow_up_depth";
		} else if (
			activeRound.stage === "follow_up_depth" &&
			(currentTarget.priority === "P0" || evalOutcome.score < 78) &&
			activeRound.roundIndex + 1 <= this.maxRoundsPerSession
		) {
			followUpAction = "escalate_same_hotspot";
			nextStage = "stress_boundary";
		} else if (activeRound.targetIndex + 1 < targets.length) {
			followUpAction = "advance_next_hotspot";
			nextTargetIndex = activeRound.targetIndex + 1;
			nextStage = "probe";
		} else {
			followUpAction = "completed";
		}

		const evaluatedRound = this.store.completeRound({
			roundId: activeRound.id,
			userAnswer: params.answer,
			score: evalOutcome.score,
			dimensions: evalOutcome.dimensions,
			critique: evalOutcome.critique,
			followUpAction,
			referencePoints: evalOutcome.referencePoints,
			toolTraces: evalOutcome.toolTraces,
		});

		let nextRound: InterviewRoundRecord | null = null;
		if (followUpAction !== "completed") {
			const nextTarget = targets[nextTargetIndex] ?? currentTarget;
			const nextGen = await this.runQuestionGenerationAgent({
				repoPath: session.repoPath,
				roleTitle: session.jdTitle,
				target: nextTarget,
				stage: nextStage,
				previousRound: evaluatedRound,
				onProgress: params.onProgress,
			});

			nextRound = this.store.createRound({
				sessionId: session.id,
				roundIndex: activeRound.roundIndex + 1,
				targetIndex: nextTargetIndex,
				stage: nextStage,
				filePath: nextTarget.hotspot.filePath,
				symbolName: nextTarget.hotspot.symbolName,
				startLine: nextTarget.hotspot.startLine,
				endLine: nextTarget.hotspot.endLine,
				codeSnippet: nextGen.verifiedSnippet || nextTarget.hotspot.snippet,
				question: nextGen.question,
				intent: nextGen.intent,
				toolTraces: nextGen.toolTraces,
			});
		}

		return {
			evaluatedRound,
			createdBlindSpot: evalOutcome.createdBlindSpot,
			nextRound,
			sessionCompleted: followUpAction === "completed",
		};
	}

	private createRepoInspectionTools(
		repoPath: string,
		traceCollector: AgentToolTrace[],
		hotspotForCallGraph: CodeHotspot,
		extraTools: readonly AgentTool<any>[] = [],
	): AgentTool<any>[] {
		const readLinesTool: AgentTool<any> = {
			name: "read_repo_lines",
			label: "Read Repository Source Lines",
			description: "Read exact line-numbered source code from a file in the candidate's repository.",
			parameters: obj({
				filePath: str({ description: "Relative file path inside repository" }),
				startLine: int({ description: "1-based start line" }),
				endLine: int({ description: "1-based inclusive end line" }),
			}),
			execute: async (toolCallId, args) => {
				const started = Date.now();
				const window = readRepoLineWindow(repoPath, args.filePath, args.startLine, args.endLine);
				const trace: AgentToolTrace = {
					toolCallId,
					toolName: "read_repo_lines",
					argsSummary: `${args.filePath}:L${window.startLine}-L${window.endLine}`,
					outputPreview: window.snippet.split("\n").slice(0, 3).join(" / ").slice(0, 140),
					durationMs: Date.now() - started,
				};
				traceCollector.push(trace);
				return {
					content: [{ type: "text", text: window.snippet }],
					details: window,
				};
			},
		};

		const gitLogTool: AgentTool<any> = {
			name: "inspect_file_git_log",
			label: "Inspect File Git Commit History",
			description: "Read recent Git commits touching a specific repository file.",
			parameters: obj({
				filePath: str({ description: "Relative file path inside repository" }),
				limit: opt(int({ description: "Number of recent commits (1-8)" })),
			}),
			execute: async (toolCallId, args) => {
				const started = Date.now();
				const history = readFileGitLog(repoPath, args.filePath, args.limit ?? 4);
				traceCollector.push({
					toolCallId,
					toolName: "inspect_file_git_log",
					argsSummary: `${args.filePath} (limit=${args.limit ?? 4})`,
					outputPreview: history.split("\n")[0]?.slice(0, 140) ?? "no commits",
					durationMs: Date.now() - started,
				});
				return {
					content: [{ type: "text", text: history }],
					details: { history },
				};
			},
		};

		const findRefsTool: AgentTool<any> = {
			name: "find_symbol_references",
			label: "Find Symbol References Across Repo",
			description: "Locate cross-file references and call sites of a symbol across the repository.",
			parameters: obj({
				symbolName: str({ description: "Function, class, or method name" }),
			}),
			execute: async (toolCallId, args) => {
				const started = Date.now();
				const refs = searchSymbolReferences(repoPath, args.symbolName, 8);
				traceCollector.push({
					toolCallId,
					toolName: "find_symbol_references",
					argsSummary: args.symbolName,
					outputPreview: refs.split("\n").slice(0, 2).join(" | ").slice(0, 140),
					durationMs: Date.now() - started,
				});
				return {
					content: [{ type: "text", text: refs }],
					details: { refs },
				};
			},
		};

		const callGraphTool: AgentTool<any> = {
			name: "inspect_call_graph",
			label: "Inspect AST Cross-File Call Graph",
			description: "Inspect upstream callers (fan-in) and downstream callees (fan-out) from the repository AST Call Graph.",
			parameters: obj({
				symbolName: str({ description: "Target symbol name" }),
			}),
			execute: async (toolCallId, args) => {
				const started = Date.now();
				const callersText =
					hotspotForCallGraph.callers.length > 0
						? hotspotForCallGraph.callers.map((c) => `${c.filePath}:L${c.line} (${c.symbolName})`).join(", ")
						: "none resolved";
				const calleesText =
					hotspotForCallGraph.callees.length > 0
						? hotspotForCallGraph.callees.map((c) => `${c.filePath}:L${c.line} (${c.symbolName})`).join(", ")
						: "none resolved";
				const summary = `Symbol ${args.symbolName} | fanIn=${hotspotForCallGraph.fanIn}, fanOut=${hotspotForCallGraph.fanOut}\nCallers: ${callersText}\nCallees: ${calleesText}`;
				traceCollector.push({
					toolCallId,
					toolName: "inspect_call_graph",
					argsSummary: `${args.symbolName} (in=${hotspotForCallGraph.fanIn}, out=${hotspotForCallGraph.fanOut})`,
					outputPreview: summary.replace(/\n/g, " | ").slice(0, 140),
					durationMs: Date.now() - started,
				});
				return {
					content: [{ type: "text", text: summary }],
					details: { fanIn: hotspotForCallGraph.fanIn, fanOut: hotspotForCallGraph.fanOut },
				};
			},
		};

		return [readLinesTool, gitLogTool, findRefsTool, callGraphTool, ...extraTools];
	}

	private bindProgressListener(agent: Agent, onProgress?: (event: GrillStreamProgressEvent) => void): () => void {
		if (!onProgress) return () => {};
		return agent.subscribe((event: AgentEvent) => {
			if (event.type === "tool_execution_start") {
				const rawArgs = JSON.stringify(event.args);
				const preview = rawArgs.length > 88 ? `${rawArgs.slice(0, 88)}…` : rawArgs;
				onProgress({
					kind: "tool_start",
					toolName: event.toolName,
					text: `调用工具 ${event.toolName}(${preview})`,
				});
			} else if (event.type === "tool_execution_end") {
				onProgress({
					kind: "tool_end",
					toolName: event.toolName,
					text: `工具完成 ${event.toolName}`,
				});
			} else if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
				onProgress({
					kind: "text_delta",
					text: event.assistantMessageEvent.delta,
				});
			}
		});
	}

	private async runQuestionGenerationAgent(params: {
		repoPath: string;
		roleTitle: string;
		target: GrillTarget;
		stage: GrillStage;
		previousRound: InterviewRoundRecord | null;
		onProgress?: (event: GrillStreamProgressEvent) => void;
	}): Promise<{
		question: string;
		intent: string;
		verifiedSnippet: string;
		toolTraces: AgentToolTrace[];
	}> {
		const toolTraces: AgentToolTrace[] = [];
		let verifiedSnippet = params.target.hotspot.snippet;
		const h = params.target.hotspot;

		const deterministicStreamFn: StreamFn = (_model: Model<any>, context: TranscriptContext) => {
			const toolResults = context.messages.filter((m) => m.role === "toolResult");
			if (toolResults.length === 0) {
				const toolUseMsg: AssistantMessage = {
					role: "assistant",
					content: [
						{
							type: "toolCall",
							id: "call_read_lines",
							name: "read_repo_lines",
							arguments: {
								filePath: h.filePath,
								startLine: h.startLine,
								endLine: Math.min(h.endLine, h.startLine + 35),
							},
						},
						{
							type: "toolCall",
							id: "call_git_log",
							name: "inspect_file_git_log",
							arguments: { filePath: h.filePath, limit: 3 },
						},
						{
							type: "toolCall",
							id: "call_refs",
							name: "find_symbol_references",
							arguments: { symbolName: h.symbolName },
						},
						{
							type: "toolCall",
							id: "call_graph",
							name: "inspect_call_graph",
							arguments: { symbolName: h.symbolName },
						},
					],
					api: "faux",
					provider: "pi-ast-griller",
					model: "pi-ast-griller-v1",
					usage: ZERO_USAGE,
					stopReason: "toolUse",
					timestamp: Date.now(),
				};
				return createAssistantEventStreamFromMessage(toolUseMsg);
			}

			const snippetResult = contentText(toolResults[0]?.content ?? []);
			if (snippetResult.trim().length > 0) verifiedSnippet = snippetResult;
			const gitText = contentText(toolResults[1]?.content ?? []);
			const refText = contentText(toolResults[2]?.content ?? []);

			const synth = synthesizeDeterministicQuestion(
				params.target,
				params.stage,
				params.previousRound,
				gitText,
				refText,
			);
			const finalMsg: AssistantMessage = {
				role: "assistant",
				content: [{ type: "text", text: JSON.stringify(synth) }],
				api: "faux",
				provider: "pi-ast-griller",
				model: "pi-ast-griller-v1",
				usage: ZERO_USAGE,
				stopReason: "stop",
				timestamp: Date.now(),
			};
			return createAssistantEventStreamFromMessage(finalMsg);
		};

		const useLiveLlm = this.llmSettings.mode === "pi-ai-llm" && this.llmSettings.apiKey.length > 0;
		const tools = this.createRepoInspectionTools(params.repoPath, toolTraces, h);
		const hooks = this.createHarnessHooks({ maxToolCallsPerRun: useLiveLlm ? 2 : 6 });

		const systemPrompt = [
			`你是一位以严苛、精准著称的极客架构师面试官，正在面试「${params.roleTitle}」候选人。`,
			`绝对禁止出脱离代码的八股文泛化题！源码切片与调用图已在下方给出，如无需再读其他文件请直接基于给定代码行输出 JSON（如需核查额外文件最多调用 1-2 次工具）：`,
			`{"question": "锚定具体文件路径、行号与变量/函数名的犀利追问（中文）", "intent": "考察意图（一句话）"}`,
		].join("\n");

		const agent = new Agent({
			initialState: {
				systemPrompt,
				model: buildPiModel(this.llmSettings),
				tools,
			},
			streamFn: useLiveLlm ? createProviderStreamFn(this.llmSettings) : deterministicStreamFn,
			toolExecution: "sequential",
			beforeToolCall: hooks.beforeToolCall,
			afterToolCall: hooks.afterToolCall,
			transformContext: hooks.transformContext,
		});

		const unsub = this.bindProgressListener(agent, params.onProgress);
		try {
			const stageDesc =
				params.stage === "probe"
					? "一轮初探（针对源码核心控制流与架构取舍发问）"
					: params.stage === "follow_up_depth"
						? `二轮追问深挖（候选人上一轮回答：${params.previousRound?.userAnswer ?? ""}，请揪住其未讲清的并发/异常/调用链漏洞追问）`
						: `三轮极限施压（基于上一轮回答：${params.previousRound?.userAnswer ?? ""}，注入高并发/下游超时/内存暴涨极端故障要求给出精确到行的改造方案）`;

			const callersLine =
				h.callers.length > 0
					? h.callers.slice(0, 4).map((c) => `${c.filePath}:L${c.line}(${c.symbolName})`).join(", ")
					: "无";
			const calleesLine =
				h.callees.length > 0
					? h.callees.slice(0, 4).map((c) => `${c.filePath}(${c.symbolName})`).join(", ")
					: "无";
			const commitLine = h.lastCommit
				? `${h.lastCommit.shortSha} | ${h.lastCommit.date} | ${h.lastCommit.author} | ${h.lastCommit.subject}`
				: "无";

			const promptText = [
				`目标拷打热点: ${h.filePath} (L${h.startLine}-L${h.endLine}), 符号: ${h.symbolName}, 阶段: ${stageDesc}`,
				`Git 最近提交: ${commitLine}`,
				`AST 调用图: fan-in=${h.fanIn} [${callersLine}] | fan-out=${h.fanOut} [${calleesLine}]`,
				`真实源码切片:\n${h.snippet}`,
				`请严格以 JSON 返回 question 和 intent。`,
			].join("\n\n");

			await runWithTimeout(agent, () => agent.prompt(promptText), 45_000);
		} finally {
			unsub();
		}

		const lastAssistant = [...agent.state.messages].reverse().find((m) => m.role === "assistant");
		const rawText = lastAssistant && "content" in lastAssistant ? contentText(lastAssistant.content) : "";
		const parsed = parseJsonPayload<{ question?: string; intent?: string }>(rawText);

		if (parsed?.question && parsed.question.trim().length > 10) {
			return {
				question: parsed.question.trim(),
				intent: parsed.intent?.trim() || `深挖 ${h.filePath}:L${h.startLine}-L${h.endLine} 源码掌控力`,
				verifiedSnippet,
				toolTraces,
			};
		}

		// Graceful fallback if live LLM errored/timed out or returned malformed JSON.
		const fallback = synthesizeDeterministicQuestion(params.target, params.stage, params.previousRound, "", "");
		return {
			question: fallback.question,
			intent: fallback.intent,
			verifiedSnippet,
			toolTraces,
		};
	}

	private async runAnswerEvaluationAgent(params: {
		session: InterviewSessionDetail;
		round: InterviewRoundRecord;
		target: GrillTarget;
		answer: string;
		onProgress?: (event: GrillStreamProgressEvent) => void;
	}): Promise<{
		score: number;
		dimensions: AnswerDimensionScores;
		critique: string;
		referencePoints: readonly string[];
		createdBlindSpot: BlindSpotRecord | null;
		toolTraces: AgentToolTrace[];
	}> {
		const toolTraces: AgentToolTrace[] = [];
		let persistedSpot: BlindSpotRecord | null = null;
		const h = params.target.hotspot;

		const persistBlindSpotTool: AgentTool<any> = {
			name: "persist_blind_spot",
			label: "Persist Candidate Blind Spot to SQLite Vault",
			description: "Record an exposed technical blind spot anchored to exact file lines for post-interview spaced-repetition review.",
			parameters: obj({
				severity: str({ description: "P0, P1, or P2" }),
				title: str({ description: "Concise blind-spot title" }),
				candidateGap: str({ description: "What was missing or wrong in the candidate's answer" }),
				rootCause: str({ description: "Underlying technical root cause" }),
				repairGuide: str({ description: "Concrete source-level study and refactoring action plan" }),
				referenceAnswer: str({ description: "High-bar P7/Staff reference explanation" }),
			}),
			execute: async (toolCallId, args) => {
				const started = Date.now();
				const sev: BlindSpotSeverity = args.severity === "P0" || args.severity === "P1" ? args.severity : "P2";
				persistedSpot = this.store.createBlindSpot({
					sessionId: params.session.id,
					roundId: params.round.id,
					repoName: params.session.repoName,
					repoPath: params.session.repoPath,
					filePath: params.round.filePath,
					symbolName: params.round.symbolName,
					startLine: params.round.startLine,
					endLine: params.round.endLine,
					codeSnippet: params.round.codeSnippet,
					category: params.target.competencyLabel,
					severity: sev,
					title: args.title,
					questionSummary: params.round.question.split("\n").slice(0, 2).join(" ").slice(0, 180),
					candidateGap: args.candidateGap,
					rootCause: args.rootCause,
					repairGuide: args.repairGuide,
					referenceAnswer: args.referenceAnswer,
				});
				traceCollectorPush(toolTraces, {
					toolCallId,
					toolName: "persist_blind_spot",
					argsSummary: `[${sev}] ${args.title.slice(0, 56)}`,
					outputPreview: `Saved blind spot ${persistedSpot.id.slice(0, 8)} to SQLite`,
					durationMs: Date.now() - started,
				});
				return {
					content: [{ type: "text", text: `Persisted blind spot ${persistedSpot.id}` }],
					details: { id: persistedSpot.id },
				};
			},
		};

		const deterministicGrading = evaluateAnswerDeterministically(params.target, params.round, params.answer);

		const deterministicEvalStreamFn: StreamFn = (_model: Model<any>, context: TranscriptContext) => {
			const toolResults = context.messages.filter((m) => m.role === "toolResult");
			if (toolResults.length === 0) {
				const calls: Extract<AssistantMessage["content"][number], { type: "toolCall" }>[] = [
					{
						type: "toolCall",
						id: "eval_verify_lines",
						name: "read_repo_lines",
						arguments: {
							filePath: params.round.filePath,
							startLine: params.round.startLine,
							endLine: Math.min(params.round.endLine, params.round.startLine + 35),
						},
					},
				];
				if (deterministicGrading.blindSpotDraft.shouldPersist) {
					calls.push({
						type: "toolCall",
						id: "eval_persist_spot",
						name: "persist_blind_spot",
						arguments: {
							severity: deterministicGrading.blindSpotDraft.severity,
							title: deterministicGrading.blindSpotDraft.title,
							candidateGap: deterministicGrading.blindSpotDraft.candidateGap,
							rootCause: deterministicGrading.blindSpotDraft.rootCause,
							repairGuide: deterministicGrading.blindSpotDraft.repairGuide,
							referenceAnswer: deterministicGrading.blindSpotDraft.referenceAnswer,
						},
					});
				}
				return createAssistantEventStreamFromMessage({
					role: "assistant",
					content: calls,
					api: "faux",
					provider: "pi-ast-griller",
					model: "pi-ast-griller-v1",
					usage: ZERO_USAGE,
					stopReason: "toolUse",
					timestamp: Date.now(),
				});
			}

			return createAssistantEventStreamFromMessage({
				role: "assistant",
				content: [
					{
						type: "text",
						text: JSON.stringify({
							score: deterministicGrading.score,
							dimensions: deterministicGrading.dimensions,
							critique: deterministicGrading.critique,
							referencePoints: deterministicGrading.referencePoints,
						}),
					},
				],
				api: "faux",
				provider: "pi-ast-griller",
				model: "pi-ast-griller-v1",
				usage: ZERO_USAGE,
				stopReason: "stop",
				timestamp: Date.now(),
			});
		};

		const useLiveLlm = this.llmSettings.mode === "pi-ai-llm" && this.llmSettings.apiKey.length > 0;
		// For live LLM evaluation, source snippet & callgraph are already pre-injected below;
		// exposing only persist_blind_spot avoids 50s+ redundant file-read loops.
		const tools = useLiveLlm
			? [persistBlindSpotTool]
			: this.createRepoInspectionTools(params.session.repoPath, toolTraces, h, [persistBlindSpotTool]);
		const hooks = this.createHarnessHooks({ maxToolCallsPerRun: useLiveLlm ? 1 : 6 });
		let finishTurnRetried = false;

		const evalSystemPrompt = [
			`你是严苛但公正的源码级技术面试官。目标源码切片与调用链上下文已完整附在下方，请直接对照源码客观评估候选人回答。`,
			`评分红线：若候选人明确表示“不知道/不清楚/没考虑过”或仅复读术语却给不出代码机制，总分必须给到 50 分以下。`,
			`若总分 < 76 或边界分析存在明显盲区，必须调用 persist_blind_spot 工具将盲区持久化入库！`,
			`最后严格输出 JSON（不要附带多余解释）：`,
			`{"score": 0-100, "dimensions": {"accuracy": 0-100, "boundary": 0-100, "tradeoff": 0-100, "clarity": 0-100}, "critique": "一针见血的技术点评", "referencePoints": ["要点1", "要点2", "要点3"]}`,
		].join("\n");

		const agent = new Agent({
			initialState: {
				systemPrompt: evalSystemPrompt,
				model: buildPiModel(this.llmSettings),
				tools,
			},
			streamFn: useLiveLlm ? createProviderStreamFn(this.llmSettings) : deterministicEvalStreamFn,
			toolExecution: "sequential",
			beforeToolCall: hooks.beforeToolCall,
			afterToolCall: hooks.afterToolCall,
			transformContext: hooks.transformContext,
			finishTurn: (turn) => {
				if (!useLiveLlm || finishTurnRetried || persistedSpot !== null) return;
				const text = contentText(turn.message.content);
				const parsedTurn = parseJsonPayload<{ score?: number }>(text);
				if (typeof parsedTurn?.score === "number" && parsedTurn.score < 76) {
					finishTurnRetried = true;
					this.telemetry.recordFinishTurnEnforced(params.round.stage);
					agent.followUp({
						role: "user",
						content:
							"Harness 校验提示：你给出的评分低于 76 分但尚未调用 persist_blind_spot 工具。请立即调用 persist_blind_spot 归档盲区，再输出最终 JSON。",
						timestamp: Date.now(),
					});
					return { action: "continue" };
				}
				return undefined;
			},
		});

		const unsub = this.bindProgressListener(agent, params.onProgress);
		try {
			const callGraphContext = [
				`上游调用方 (${h.fanIn}): ${h.callers.slice(0, 5).map((c) => `${c.filePath}:L${c.line} ${c.symbolName}`).join(", ") || "无"}`,
				`下游被调方 (${h.fanOut}): ${h.callees.slice(0, 5).map((c) => `${c.filePath}:L${c.line} ${c.symbolName}`).join(", ") || "无"}`,
			].join("\n");
			const evalPrompt = [
				`源码锚点: ${h.filePath}:L${h.startLine}-L${h.endLine} (${h.symbolName})`,
				`AST 调用链:\n${callGraphContext}`,
				`真实源码切片:\n${params.round.codeSnippet}`,
				`面试问题:\n${params.round.question}`,
				`候选人回答:\n${params.answer}`,
				`请直接评估（暴露短板时先调用 persist_blind_spot），随后返回 JSON 评分结果。`,
			].join("\n\n");
			await runWithTimeout(agent, () => agent.prompt(evalPrompt), 45_000);
		} finally {
			unsub();
		}

		const lastAssistant = [...agent.state.messages].reverse().find((m) => m.role === "assistant");
		const rawText = lastAssistant && "content" in lastAssistant ? contentText(lastAssistant.content) : "";
		const parsed = parseJsonPayload<{
			score?: number;
			dimensions?: Partial<AnswerDimensionScores>;
			critique?: string;
			referencePoints?: string[];
		}>(rawText);

		if (parsed && typeof parsed.score === "number" && parsed.critique) {
			const finalScore = Math.max(0, Math.min(100, Math.round(parsed.score)));
			// Ensure blind spot is persisted if live LLM gave low score without invoking tool.
			if (!persistedSpot && finalScore < 76) {
				persistedSpot = this.store.createBlindSpot({
					sessionId: params.session.id,
					roundId: params.round.id,
					repoName: params.session.repoName,
					repoPath: params.session.repoPath,
					filePath: params.round.filePath,
					symbolName: params.round.symbolName,
					startLine: params.round.startLine,
					endLine: params.round.endLine,
					codeSnippet: params.round.codeSnippet,
					category: params.target.competencyLabel,
					severity: finalScore < 55 ? "P0" : "P1",
					title: `${h.symbolName} 源码深水区盲点`,
					questionSummary: params.round.question.slice(0, 180),
					candidateGap: parsed.critique,
					rootCause: deterministicGrading.blindSpotDraft.rootCause,
					repairGuide: deterministicGrading.blindSpotDraft.repairGuide,
					referenceAnswer: (parsed.referencePoints ?? deterministicGrading.referencePoints).join(" "),
				});
			}
			return {
				score: finalScore,
				dimensions: {
					accuracy: Math.round(parsed.dimensions?.accuracy ?? finalScore),
					boundary: Math.round(parsed.dimensions?.boundary ?? finalScore),
					tradeoff: Math.round(parsed.dimensions?.tradeoff ?? finalScore),
					clarity: Math.round(parsed.dimensions?.clarity ?? finalScore),
				},
				critique: parsed.critique,
				referencePoints:
					parsed.referencePoints && parsed.referencePoints.length > 0
						? parsed.referencePoints
						: deterministicGrading.referencePoints,
				createdBlindSpot: persistedSpot,
				toolTraces,
			};
		}

		if (!persistedSpot && deterministicGrading.blindSpotDraft.shouldPersist) {
			persistedSpot = this.store.createBlindSpot({
				sessionId: params.session.id,
				roundId: params.round.id,
				repoName: params.session.repoName,
				repoPath: params.session.repoPath,
				filePath: params.round.filePath,
				symbolName: params.round.symbolName,
				startLine: params.round.startLine,
				endLine: params.round.endLine,
				codeSnippet: params.round.codeSnippet,
				category: params.target.competencyLabel,
				severity: deterministicGrading.blindSpotDraft.severity,
				title: deterministicGrading.blindSpotDraft.title,
				questionSummary: params.round.question.slice(0, 180),
				candidateGap: deterministicGrading.blindSpotDraft.candidateGap,
				rootCause: deterministicGrading.blindSpotDraft.rootCause,
				repairGuide: deterministicGrading.blindSpotDraft.repairGuide,
				referenceAnswer: deterministicGrading.blindSpotDraft.referenceAnswer,
			});
		}

		return {
			score: deterministicGrading.score,
			dimensions: deterministicGrading.dimensions,
			critique: deterministicGrading.critique,
			referencePoints: deterministicGrading.referencePoints,
			createdBlindSpot: persistedSpot,
			toolTraces,
		};
	}
}

function traceCollectorPush(list: AgentToolTrace[], item: AgentToolTrace): void {
	list.push(item);
}

async function runWithTimeout(agent: Agent, run: () => Promise<void>, timeoutMs: number): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			run(),
			new Promise<void>((resolveTimeout) => {
				timer = setTimeout(() => {
					void agent.abort();
					resolveTimeout();
				}, timeoutMs);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}
