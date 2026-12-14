// Job Description (JD) parser and source-code evidence alignment engine.

import type {
	CodeHotspot,
	CompetencyAlignment,
	CompetencyId,
	EvidenceAnchor,
	GrillTarget,
	JdAlignmentReport,
	JdPreset,
	RepoScanReport,
	RiskTag,
} from "./types.ts";

interface CompetencyRule {
	readonly id: CompetencyId;
	readonly label: string;
	readonly jdPatterns: readonly RegExp[];
	readonly keywordAliases: readonly string[];
	readonly pathMatchers: readonly RegExp[];
	readonly symbolMatchers: readonly RegExp[];
	readonly riskMatchers: readonly RiskTag[];
}

const COMPETENCY_RULES: readonly CompetencyRule[] = [
	{
		id: "agent-llm-runtime",
		label: "AI Agent 运行时与 Tool Calling 架构",
		jdPatterns: [
			/\bagent\b/i,
			/\bllm\b/i,
			/大模型|智能体|多智能体|上下文工程|工具调用|tool[\s-]?call|function[\s-]?call|\bmcp\b|prompt|rag|stream/i,
		],
		keywordAliases: ["Agent Loop", "LLM Streaming", "Tool Calling", "MCP", "Context Management", "Prompt Runtime"],
		pathMatchers: [/agent/i, /ai\//i, /mcp/i, /tool/i, /prompt/i, /session/i, /model/i, /grill/i],
		symbolMatchers: [/agent/i, /tool/i, /stream/i, /prompt/i, /model/i, /turn/i, /session/i, /context/i],
		riskMatchers: ["concurrency-race", "io-backpressure"],
	},
	{
		id: "async-concurrency",
		label: "异步并发调度、流式背压与取消控制",
		jdPatterns: [
			/并发|异步|流式|高并发|背压|调度|队列|取消|实时|\basync\b|concurren|stream|backpressure|queue|sse|websocket|abort/i,
		],
		keywordAliases: ["Async/Await", "AbortSignal", "Queue Drain", "SSE/WebSocket", "Backpressure", "Concurrency"],
		pathMatchers: [/stream/i, /queue/i, /loop/i, /worker/i, /rpc/i, /http/i, /server/i, /sync/i],
		symbolMatchers: [/queue/i, /drain/i, /stream/i, /abort/i, /wait/i, /run/i, /dispatch/i, /subscribe/i],
		riskMatchers: ["concurrency-race", "io-backpressure"],
	},
	{
		id: "typescript-architecture",
		label: "TypeScript 类型工程、Schema 契约与模块化",
		jdPatterns: [/typescript|\bts\b|类型系统|monorepo|架构设计|模块化|sdk|编译器|\bast\b|schema|可扩展/i],
		keywordAliases: ["TypeScript", "JSON Schema", "Monorepo", "AST Analysis", "SDK Contract", "Tagged Unions"],
		pathMatchers: [/schema/i, /types/i, /ast/i, /scanner/i, /config/i, /packages\//i, /codemode/i],
		symbolMatchers: [/schema/i, /compile/i, /validate/i, /parse/i, /resolve/i, /scan/i],
		riskMatchers: ["type-safety-cast", "high-churn-core"],
	},
	{
		id: "frontend-react-systems",
		label: "React 前端交互工作台与状态渲染工程",
		jdPatterns: [/react|前端|web\s*控制台|工作台|可视化|组件化|状态管理|用户体验|\bui\b|\bux\b|dom|前端架构|全栈/i],
		keywordAliases: ["React 19", "Workbench UI", "State Modeling", "SSE Live Render", "Interactive Console"],
		pathMatchers: [/web\//i, /\.tsx$/i, /react/i, /ui\//i, /components/i, /view/i],
		symbolMatchers: [/app/i, /panel/i, /view/i, /render/i, /use[A-Z]/, /console/i],
		riskMatchers: ["state-mutation", "memory-lifecycle"],
	},
	{
		id: "storage-persistence",
		label: "本地持久化存储、SQLite 建模与缓存一致性",
		jdPatterns: [/sqlite|数据库|存储|持久化|缓存|状态恢复|数据建模|事务|\bsql\b|storage|durable|cache|session/i],
		keywordAliases: ["SQLite", "Durable State", "Cache Eviction", "Session Persistence", "Transactional Store"],
		pathMatchers: [/sqlite/i, /store/i, /storage/i, /durable/i, /db/i, /session/i, /blindspot/i],
		symbolMatchers: [/store/i, /save/i, /persist/i, /commit/i, /query/i, /cache/i, /sqlite/i],
		riskMatchers: ["state-mutation", "memory-lifecycle"],
	},
	{
		id: "reliability-testing",
		label: "容错边界、可观测性与自动化测试验证",
		jdPatterns: [/稳定性|高可用|容错|异常处理|单元测试|自动化测试|可观测|telemetry|监控|重试|retry|vitest|质量/i],
		keywordAliases: ["Error Boundary", "Retry/Recovery", "Telemetry", "Vitest Suite", "Fault Tolerance"],
		pathMatchers: [/telemetry/i, /retry/i, /error/i, /test/i, /check/i, /eval/i],
		symbolMatchers: [/retry/i, /error/i, /observe/i, /check/i, /verify/i, /recover/i],
		riskMatchers: ["error-boundary"],
	},
	{
		id: "security-sandbox",
		label: "安全信任边界、沙箱隔离与供应链防护",
		jdPatterns: [/安全|沙箱|权限|隔离|鉴权|供应链|注入|校验|sandbox|security|oauth|auth|trust|container/i],
		keywordAliases: ["Trust Boundary", "Path Traversal Guard", "OAuth/Credential", "Sandbox Isolation"],
		pathMatchers: [/auth/i, /oauth/i, /security/i, /sandbox/i, /credential/i, /worker/i, /codemode/i],
		symbolMatchers: [/auth/i, /token/i, /credential/i, /permission/i, /verify/i, /resolve/i],
		riskMatchers: ["security-trust-boundary"],
	},
	{
		id: "engineering-evolution",
		label: "工程演进治理、CLI 工具链与高频核心重构",
		jdPatterns: [/工程化|\bcli\b|工具链|开源|重构|性能优化|构建|esbuild|vite|git|代码规范|ci\/cd/i],
		keywordAliases: ["CLI Toolchain", "Build Pipeline", "Core Refactoring", "Git Hygiene", "Performance Budget"],
		pathMatchers: [/cli/i, /tui/i, /scripts\//i, /bundle/i, /extension/i],
		symbolMatchers: [/cli/i, /main/i, /command/i, /build/i, /extension/i],
		riskMatchers: ["high-churn-core"],
	},
];

export const BUILTIN_JD_PRESETS: readonly JdPreset[] = [
	{
		id: "ai-agent-infra-p7",
		title: "AI Agent 基础设施资深研发工程师 (P7 / Senior)",
		companyStyle: "一线大模型与 Agent 平台团队",
		level: "P7 / Senior Staff-Track",
		jdText: `岗位名称：AI Agent 基础设施资深研发工程师 (P7)
岗位职责：
1. 负责核心 Coding Agent / 垂直领域 Agent Runtime 的架构设计与演进，包括多轮 Tool Calling 循环、流式事件协议、中断取消（AbortSignal）与上下文压缩管理；
2. 设计高可靠的多模型统一接入层（OpenAI / Anthropic / Gemini）及本地确定性回退机制，处理流式解析、重试退避与高并发背压；
3. 构建本地代码库 AST 静态分析、Git 演进历史挖掘与 MCP 工具生态扩展体系；
4. 建设会话与知识盲区的 SQLite 本地持久化存储、可观测性追踪（Telemetry）以及 CLI + React Web 调试工作台。
任职要求：
- 精通 TypeScript 与 Node.js 现代运行时（Node 20+ ESM），具备复杂 Monorepo 或开源 SDK 设计经验；
- 深入理解异步并发控制、队列调度、流式 SSE/WebSocket 传输及内存生命周期治理；
- 重视安全信任边界、Schema 输入校验与工程自动化测试质量。`,
	},
	{
		id: "fullstack-ts-react-architect",
		title: "资深全栈工程师 — TypeScript & React 开发者工具台",
		companyStyle: "极客生产力与研发效能团队",
		level: "Senior / Tech Lead",
		jdText: `岗位名称：资深全栈工程师（TypeScript / React 研发工具方向）
岗位职责：
1. 打造面向开发者的极客级 Web 控制台与命令行（CLI）协同工作台，实现源码级可视化审查、实时流式对话与复盘看板；
2. 负责前端 React 19 状态架构与高性能渲染优化，避免高频流式更新下的重渲染抖动与闭包陈旧状态；
3. 设计 Node.js 服务端 API、SSE 流式推送与本地 SQLite 数据模型，保障离线可用与跨会话状态一致性；
4. 推动严格的类型安全契约（无 any 污染、Schema 校验）、构建打包优化（esbuild）与核心链路单测覆盖。`,
	},
	{
		id: "devtool-runtime-engineer",
		title: "开源 AI 编程工具链与 Runtime 研发工程师",
		companyStyle: "全球化开源基础软件团队",
		level: "Senior IC",
		jdText: `Role: Senior Developer Tools & AI Runtime Engineer
Responsibilities:
- Design and maintain extensible CLI agents, plugin/extension runtimes, and AST-powered code intelligence tools;
- Build deterministic verification harnesses, schema validators, and resilient process/git execution sandboxes;
- Optimize startup latency, module entry-point dependency graphs, memory footprint, and error recovery in long-running sessions;
- Deliver clean, well-tested TypeScript packages and developer-facing React inspection surfaces.`,
	},
];

function extractRoleHeader(jdText: string): { roleTitle: string; levelHint: string } {
	const firstLines = jdText
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l.length > 0);
	const titleLine =
		firstLines.find((line) => /^(岗位名称|职位|Role|Position|Title)\s*[:：]/i.test(line)) ?? firstLines[0] ?? "目标技术岗位";
	const roleTitle = titleLine.replace(/^(岗位名称|职位|Role|Position|Title)\s*[:：]\s*/i, "").slice(0, 64);

	let levelHint = "Senior / 核心骨干";
	if (/p8|principal|distinguished|首席/i.test(jdText)) levelHint = "P8 / Principal 架构级";
	else if (/p7|staff|资深|专家|tech\s*lead|架构师/i.test(jdText)) levelHint = "P7 / Staff 资深专家级";
	else if (/p6|senior|高级/i.test(jdText)) levelHint = "P6+ / Senior 高级研发";

	return { roleTitle, levelHint };
}

function scoreHotspotForRule(hotspot: CodeHotspot, rule: CompetencyRule): { score: number; reason: string } {
	let score = 0;
	const reasons: string[] = [];

	if (rule.pathMatchers.some((rx) => rx.test(hotspot.filePath))) {
		score += 34;
		reasons.push(`模块路径契合 (${hotspot.filePath})`);
	}
	if (rule.symbolMatchers.some((rx) => rx.test(hotspot.symbolName))) {
		score += 26;
		reasons.push(`核心符号实现 (${hotspot.symbolName})`);
	}
	const matchedRisks = hotspot.riskTags.filter((tag) => rule.riskMatchers.includes(tag));
	if (matchedRisks.length > 0) {
		score += matchedRisks.length * 16;
		reasons.push(`命中深水区特征 [${matchedRisks.join(", ")}]`);
	}
	if (hotspot.complexityScore >= 20) {
		score += 14;
		reasons.push(`高控制流复杂度 (${hotspot.complexityScore})`);
	}
	if (hotspot.churnCommits >= 2) {
		score += 10;
		reasons.push(`Git 演进活跃 (${hotspot.churnCommits} commits)`);
	}

	return {
		score: Math.min(100, score),
		reason: reasons.join("；") || "源码实现关联",
	};
}

/** Parses a real Job Description and aligns its competency demands against scanned repository evidence. */
export function alignJdWithRepo(jdText: string, scan: RepoScanReport): JdAlignmentReport {
	const normalizedJd = jdText.trim().length > 0 ? jdText.trim() : (BUILTIN_JD_PRESETS[0]?.jdText ?? "");
	const { roleTitle, levelHint } = extractRoleHeader(normalizedJd);

	const extractedKeywordSet = new Set<string>();
	const competencies: CompetencyAlignment[] = [];
	const candidateTargets: GrillTarget[] = [];

	const hasTsxFiles = scan.languageBreakdown.some((lang) => lang.language.includes("React"));

	for (const rule of COMPETENCY_RULES) {
		const hitCount = rule.jdPatterns.reduce((acc, rx) => acc + (rx.test(normalizedJd) ? 1 : 0), 0);
		const requiredByJd = hitCount > 0;
		const jdWeight = requiredByJd ? Math.min(10, 5 + hitCount * 2) : 2;

		const matchedKeywords = requiredByJd ? rule.keywordAliases.slice(0, 4) : [];
		for (const kw of matchedKeywords) extractedKeywordSet.add(kw);

		const rankedHotspots = scan.hotspots
			.map((hotspot) => ({ hotspot, ...scoreHotspotForRule(hotspot, rule) }))
			.filter((entry) => entry.score >= 32)
			.sort((a, b) => b.score - a.score || b.hotspot.hotspotRankScore - a.hotspot.hotspotRankScore);

		const topEvidence: EvidenceAnchor[] = rankedHotspots.slice(0, 3).map((entry) => ({
			hotspotId: entry.hotspot.id,
			filePath: entry.hotspot.filePath,
			symbolName: entry.hotspot.symbolName,
			startLine: entry.hotspot.startLine,
			endLine: entry.hotspot.endLine,
			reason: entry.reason,
		}));

		let repoScore = 0;
		if (rankedHotspots.length > 0) {
			const topAvg =
				rankedHotspots.slice(0, 3).reduce((sum, item) => sum + item.score, 0) /
				Math.min(3, rankedHotspots.length);
			repoScore = Math.min(98, Math.round(topAvg + Math.min(18, rankedHotspots.length * 4)));
		} else if (rule.id === "frontend-react-systems" && hasTsxFiles) {
			repoScore = 58;
		} else if (rule.id === "engineering-evolution" && scan.gitHistory.totalCommitsSampled > 5) {
			repoScore = 66;
		}

		const status: CompetencyAlignment["status"] =
			repoScore >= 72 ? "strong" : repoScore >= 42 ? "partial" : "missing";

		let gapAnalysis: string;
		if (status === "strong") {
			const anchor = topEvidence[0];
			gapAnalysis = anchor
				? `仓库具备扎实源码证据（代表锚点 ${anchor.filePath}:L${anchor.startLine}-L${anchor.endLine}），面试官大概率直接切入该处的边界条件与架构取舍进行深挖。`
				: `仓库在该维度覆盖充分，建议准备量化吞吐/延迟指标应对追问。`;
		} else if (status === "partial") {
			gapAnalysis = requiredByJd
				? `JD 明确要求「${rule.label}」，当前仓库虽有局部实现但深度或容错闭环不足，极易在二轮追问中暴露短板。`
				: `仓库存在基础实现，可作为补充加分项阐述。`;
		} else {
			gapAnalysis = requiredByJd
				? `高危差距：JD 强依赖「${rule.label}」，但当前扫描仓库缺乏高置信度源码支撑，需准备跨项目经验或现场系统设计方案补位。`
				: `非当前 JD 核心诉求，优先级较低。`;
		}

		competencies.push({
			id: rule.id,
			label: rule.label,
			requiredByJd,
			jdWeight,
			repoScore,
			status,
			matchedKeywords,
			evidence: topEvidence,
			gapAnalysis,
		});

		if (requiredByJd && rankedHotspots.length > 0) {
			for (const [idx, item] of rankedHotspots.slice(0, 2).entries()) {
				const priority: GrillTarget["priority"] =
					idx === 0 && (item.hotspot.riskTags.length >= 2 || status !== "strong") ? "P0" : idx === 0 ? "P1" : "P2";
				candidateTargets.push({
					priority,
					competencyId: rule.id,
					competencyLabel: rule.label,
					hotspot: item.hotspot,
					attackReason: `对齐 JD「${rule.label}」诉求，且 ${item.reason}`,
					openingAngle: item.hotspot.grillAngles[0] ?? `剖析 ${item.hotspot.symbolName} 的核心状态机与异常边界`,
				});
			}
		}
	}

	// Deduplicate GrillTargets by hotspot ID while keeping highest priority.
	const priorityRank: Readonly<Record<GrillTarget["priority"], number>> = { P0: 3, P1: 2, P2: 1 };
	const seenHotspots = new Map<string, GrillTarget>();
	for (const target of candidateTargets) {
		const existing = seenHotspots.get(target.hotspot.id);
		if (!existing || priorityRank[target.priority] > priorityRank[existing.priority]) {
			seenHotspots.set(target.hotspot.id, target);
		}
	}

	// Ensure we always have rich grilling targets even if JD was super short/generic.
	if (seenHotspots.size < 4) {
		for (const spot of scan.hotspots.slice(0, 6)) {
			if (seenHotspots.has(spot.id)) continue;
			seenHotspots.set(spot.id, {
				priority: spot.riskTags.length >= 2 ? "P0" : "P1",
				competencyId: "typescript-architecture",
				competencyLabel: "核心模块复杂度与边界控制",
				hotspot: spot,
				attackReason: `仓库高复杂度热点 (${spot.complexityScore} 分, ${spot.churnCommits} 次最近提交)`,
				openingAngle: spot.grillAngles[0] ?? `深挖 ${spot.symbolName} 的核心实现与边界条件`,
			});
			if (seenHotspots.size >= 6) break;
		}
	}

	const grillTargets = [...seenHotspots.values()]
		.sort(
			(a, b) =>
				priorityRank[b.priority] - priorityRank[a.priority] ||
				b.hotspot.hotspotRankScore - a.hotspot.hotspotRankScore,
		)
		.slice(0, 10);

	const totalWeight = competencies.reduce((sum, c) => sum + c.jdWeight, 0);
	const weightedSum = competencies.reduce((sum, c) => sum + c.repoScore * c.jdWeight, 0);
	const overallScore = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;

	const resumeHighlights = competencies
		.filter((c) => c.status === "strong" && c.evidence.length > 0)
		.slice(0, 4)
		.map((c) => {
			const ev = c.evidence[0]!;
			return `【${c.label}】可举证 ${ev.filePath} (L${ev.startLine}-L${ev.endLine}, ${ev.symbolName})：突出你在控制流复杂度与工程边界上的独立设计。`;
		});

	const vulnerabilityWarnings: string[] = [];
	for (const comp of competencies) {
		if (comp.requiredByJd && comp.status === "missing") {
			vulnerabilityWarnings.push(`JD 硬性要求「${comp.label}」在仓库中缺少直接证据，面试必被追问落地方案。`);
		}
	}
	for (const target of grillTargets.slice(0, 3)) {
		const h = target.hotspot;
		if (h.astSignals.awaitCount >= 2 && h.astSignals.abortSignalRefs === 0) {
			vulnerabilityWarnings.push(
				`${h.filePath}:L${h.startLine} (${h.symbolName}) 含多段异步 await 却无取消信号透传，容易被拷打并发竞态与任务悬挂。`,
			);
		} else if (h.astSignals.unsafeTypeCasts >= 2) {
			vulnerabilityWarnings.push(
				`${h.filePath}:L${h.startLine} (${h.symbolName}) 存在 ${h.astSignals.unsafeTypeCasts} 处强制类型断言，需准备解释为何不用可辨识联合类型收窄。`,
			);
		} else if (h.riskTags.includes("memory-lifecycle")) {
			vulnerabilityWarnings.push(
				`${h.filePath}:L${h.startLine} (${h.symbolName}) 持有内存集合或深层回调，需准备长生命周期下的内存释放策略。`,
			);
		}
	}

	const verdictSummary =
		overallScore >= 78
			? `当前代码库与「${roleTitle} (${levelHint})」高度契合（匹配度 ${overallScore}/100）。面试成败关键在于能否扛住针对核心热点代码行的并发竞态、异常回滚与设计取舍连环追问。`
			: overallScore >= 55
				? `当前代码库与「${roleTitle} (${levelHint})」中等匹配（${overallScore}/100）。核心亮点模块具备说服力，但存在局部能力缺口与边界隐患，建议重点演练下方 P0 拷打靶点。`
				: `当前代码库与「${roleTitle} (${levelHint})」存在明显覆盖鸿沟（${overallScore}/100）。建议结合已有热点模块深挖底层原理，并针对缺失维度提前准备系统设计应答。`;

	return {
		roleTitle,
		levelHint,
		extractedKeywords: [...extractedKeywordSet],
		overallScore,
		verdictSummary,
		competencies,
		resumeHighlights,
		vulnerabilityWarnings: vulnerabilityWarnings.slice(0, 5),
		grillTargets,
	};
}
