// Reproducible Benchmark & Eval suite measuring AST/CallGraph accuracy, 3-tier grading separation, Harness guards, and pi-telemetry.

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BlindSpotStore } from "./blindspot-store.ts";
import { InterviewGrillerService } from "./griller-agent.ts";
import { BUILTIN_JD_PRESETS } from "./jd-aligner.ts";
import { scanRepository } from "./repo-scanner.ts";
import type { EngineMode, HarnessTelemetrySnapshot } from "./types.ts";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(appRoot, "../..");

export interface EvalCaseResult {
	readonly id: string;
	readonly name: string;
	readonly passed: boolean;
	readonly durationMs: number;
	readonly detail: string;
	readonly score?: number;
}

export interface BenchmarkReport {
	readonly executedAt: string;
	readonly engineMode: EngineMode;
	readonly modelLabel: string;
	readonly targetRepo: string;
	readonly totalCases: number;
	readonly passedCases: number;
	readonly passRate: number;
	readonly scoreSeparation: number;
	readonly totalDurationMs: number;
	readonly cases: readonly EvalCaseResult[];
	readonly telemetry: HarnessTelemetrySnapshot;
}

/** Runs the 5-case Benchmark & Eval suite against real repository codebases using either offline or live Pi-AI LLM mode. */
export async function runInterviewBenchmark(options: {
	targetRepo?: string;
	forceOffline?: boolean;
} = {}): Promise<BenchmarkReport> {
	const startedAll = Date.now();
	const targetRepo = resolve(options.targetRepo ?? appRoot);
	const store = new BlindSpotStore(":memory:");
	const griller = new InterviewGrillerService(store, { maxRoundsPerSession: 4 });
	if (options.forceOffline) {
		griller.updateRuntimeConfig({ mode: "ast-deterministic" });
	}
	const cfg = griller.getRuntimeConfig();
	const cases: EvalCaseResult[] = [];

	let shallowScore = 0;
	let staffScore = 0;

	try {
		// Case 1: TS7 Native AST + Cross-File Call Graph Fidelity
		{
			const t0 = Date.now();
			const scan = scanRepository(targetRepo, { maxFiles: 80, maxHotspots: 16 });
			const passed =
				scan.parserEngine === "ts7-native-ast" &&
				scan.hotspots.length >= 3 &&
				scan.callGraph.totalSymbols >= 10 &&
				scan.callGraph.crossFileEdges > 0;
			cases.push({
				id: "ast_callgraph_fidelity",
				name: "TS7 原生 AST 解析与跨文件 Call Graph 构建精度",
				passed,
				durationMs: Date.now() - t0,
				detail: `parser=${scan.parserEngine}, symbols=${scan.callGraph.totalSymbols}, totalEdges=${scan.callGraph.totalEdges}, crossFileEdges=${scan.callGraph.crossFileEdges}, topHub=${scan.callGraph.topHubs[0]?.symbolName ?? "none"}`,
			});
		}

		// Initialize a real grilling session for Cases 2-4
		const session = await griller.startSession({
			repoPath: targetRepo,
			jdText: BUILTIN_JD_PRESETS[0]!.jdText,
		});
		const r1 = session.rounds[0]!;

		// Case 2: Tier-1 Shallow / Evasive Answer -> Low Score + BlindSpot Capture + Escalation
		{
			const t0 = Date.now();
			const out = await griller.submitAnswer({
				sessionId: session.id,
				answer: "这部分代码我大概知道是处理流程的，具体细节不太清楚，平时跑起来没报错。",
			});
			shallowScore = out.evaluatedRound.score ?? 0;
			const passed =
				shallowScore < 65 &&
				out.createdBlindSpot !== null &&
				out.nextRound !== null &&
				out.nextRound.stage === "follow_up_depth";
			cases.push({
				id: "tier_shallow_answer_blindspot",
				name: "浅层泛化作答识别、盲区自动入库与二轮升级",
				passed,
				durationMs: Date.now() - t0,
				score: shallowScore,
				detail: `score=${shallowScore}/100, blindSpot=${out.createdBlindSpot?.severity ?? "none"}, nextStage=${out.nextRound?.stage ?? "none"}`,
			});
		}

		// Case 3: Tier-2 Partial / Happy-Path Answer -> Mid Score & Boundary Penalty
		{
			const t0 = Date.now();
			const current = store.getSessionDetail(session.id)!;
			const pending = [...current.rounds].reverse().find((r) => r.userAnswer === null)!;
			const out = await griller.submitAnswer({
				sessionId: session.id,
				answer: `在 ${pending.filePath} 的 \`${pending.symbolName}\` 中，主流程通过异步函数依次读取数据并组装结果返回给调用方，整体模块化划分比较清晰。`,
			});
			const midScore = out.evaluatedRound.score ?? 0;
			const boundaryScore = out.evaluatedRound.dimensions?.boundary ?? 0;
			const passed = midScore >= 50 && midScore <= 82 && boundaryScore < 75;
			cases.push({
				id: "tier_partial_answer_boundary_gap",
				name: "仅讲主流程作答的边界失分识别",
				passed,
				durationMs: Date.now() - t0,
				score: midScore,
				detail: `score=${midScore}/100, boundary=${boundaryScore}/100, blindSpot=${out.createdBlindSpot ? "captured" : "skipped"}`,
			});
		}

		// Case 4: Tier-3 Deep Staff-Level Source-Anchored Answer -> High Score & Clear Separation Margin
		{
			const t0 = Date.now();
			const current = store.getSessionDetail(session.id)!;
			const pending = [...current.rounds].reverse().find((r) => r.userAnswer === null)!;
			const out = await griller.submitAnswer({
				sessionId: session.id,
				answer: [
					`1. 源码机制上，在 ${pending.filePath}:L${pending.startLine}-L${pending.endLine} 的 \`${pending.symbolName}\` 中，通过显式事件流与受控状态迁移驱动工具执行与结果回填。`,
					`2. 并发与异常边界上，透传 AbortSignal / AbortController 防止悬空任务，通过 try/finally 保证异常与中途取消时状态回滚与资源释放，并对队列容量与缓存施加上限背压避免 OOM 泄漏。`,
					`3. 架构取舍（Trade-off）上，相比每次深拷贝全量快照或拆为跨进程 RPC，当前方案牺牲了多节点共享状态能力，但换取了极低延迟、确定性顺序执行与更简单的本地故障排查成本。`,
				].join("\n"),
			});
			staffScore = out.evaluatedRound.score ?? 0;
			const separation = staffScore - shallowScore;
			const passed = staffScore >= 80 && separation >= 25;
			cases.push({
				id: "tier_staff_deep_answer_separation",
				name: "Staff 级源码深度作答高分区分度 (Δ >= 25)",
				passed,
				durationMs: Date.now() - t0,
				score: staffScore,
				detail: `score=${staffScore}/100, separation=+${separation} pts vs shallow (${shallowScore})`,
			});
		}

		// Case 5: Harness beforeToolCall Trust Guard + afterToolCall Secret Redactor + pi-telemetry Verification
		{
			const t0 = Date.now();
			const hooks = griller.createHarnessHooks({ maxToolCallsPerRun: 3 });

			const envBlock = await hooks.beforeToolCall({
				assistantMessage: {} as never,
				toolCall: { type: "toolCall", id: "t1", name: "read_repo_lines", arguments: { filePath: ".env.production" } },
				args: { filePath: ".env.production" },
				context: { messages: [] },
			});

			const redacted = await hooks.afterToolCall({
				assistantMessage: {} as never,
				toolCall: { type: "toolCall", id: "t2", name: "read_repo_lines", arguments: { filePath: "config.ts" } },
				args: { filePath: "config.ts" },
				result: {
					content: [
						{
							type: "text",
							text: "const k1 = 'sk-proj-1234567890abcdef1234567890'; const k2 = 'gho_1234567890abcdefghij123456';",
						},
					],
					details: {},
				},
				isError: false,
				context: { messages: [] },
			});

			const redactedText =
				redacted?.content?.[0]?.type === "text" ? redacted.content[0].text : "";
			const snap = griller.getTelemetrySnapshot();
			const passed =
				envBlock?.block === true &&
				!redactedText.includes("sk-proj-") &&
				!redactedText.includes("gho_") &&
				redactedText.includes("[REDACTED_SECRET]") &&
				snap.toolCallsBlocked >= 1 &&
				snap.secretsRedacted >= 2 &&
				snap.totalSpans >= 3;

			cases.push({
				id: "harness_security_and_telemetry",
				name: "Harness 敏感路径拦截、密钥脱敏与 pi-telemetry 遥测闭环",
				passed,
				durationMs: Date.now() - t0,
				detail: `envBlocked=${String(envBlock?.block)}, secretsRedacted=${snap.secretsRedacted}, spans=${snap.totalSpans}, roundsTracked=${snap.roundsEvaluated}`,
			});
		}

		void r1;
		const passedCases = cases.filter((c) => c.passed).length;
		return {
			executedAt: new Date().toISOString(),
			engineMode: cfg.mode,
			modelLabel: cfg.mode === "pi-ai-llm" ? `${cfg.provider}:${cfg.modelId}` : "pi-ast-griller-v1 (Zero-Key AST Engine)",
			targetRepo: targetRepo === repoRoot ? "pi-interview-agent" : targetRepo,
			totalCases: cases.length,
			passedCases,
			passRate: Math.round((passedCases / cases.length) * 100),
			scoreSeparation: staffScore - shallowScore,
			totalDurationMs: Date.now() - startedAll,
			cases,
			telemetry: griller.getTelemetrySnapshot(),
		};
	} finally {
		store.close();
	}
}

/** Formats a BenchmarkReport into a clean Markdown table suitable for CI logs or README documentation. */
export function formatBenchmarkMarkdown(report: BenchmarkReport): string {
	const lines: string[] = [
		`# Pi Geek Interviewer — Benchmark & Eval Report`,
		``,
		`- **Executed At**: ${report.executedAt}`,
		`- **Engine**: \`${report.engineMode}\` (${report.modelLabel})`,
		`- **Target Repo**: \`${report.targetRepo}\``,
		`- **Pass Rate**: **${report.passedCases}/${report.totalCases} (${report.passRate}%)**`,
		`- **Score Separation (Staff vs Shallow)**: **+${report.scoreSeparation} pts**`,
		`- **Total Duration**: ${report.totalDurationMs} ms`,
		`- **pi-telemetry Spans**: ${report.telemetry.totalSpans} spans | blocked=${report.telemetry.toolCallsBlocked} | redacted=${report.telemetry.secretsRedacted} | avgRound=${report.telemetry.avgRoundDurationMs} ms`,
		``,
		`| Case | Result | Score | Latency | Details |`,
		`|---|---|---:|---:|---|`,
	];

	for (const c of report.cases) {
		lines.push(
			`| ${c.name} (\`${c.id}\`) | ${c.passed ? "PASS" : "FAIL"} | ${c.score !== undefined ? `${c.score}/100` : "-"} | ${c.durationMs}ms | ${c.detail} |`,
		);
	}
	lines.push("");
	return lines.join("\n");
}
