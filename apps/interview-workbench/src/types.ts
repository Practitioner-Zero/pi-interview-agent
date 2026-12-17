// Core domain contracts shared across repo scanner, JD aligner, grilling agent, SQLite store, CLI, and React web UI.

export type RiskTag =
	| "concurrency-race"
	| "error-boundary"
	| "state-mutation"
	| "memory-lifecycle"
	| "io-backpressure"
	| "security-trust-boundary"
	| "type-safety-cast"
	| "high-churn-core";

export type SymbolKind = "function" | "class" | "method" | "arrow-fn" | "module-block";

export interface GitCommitSummary {
	readonly sha: string;
	readonly shortSha: string;
	readonly author: string;
	readonly date: string;
	readonly subject: string;
	readonly filesChanged: number;
	readonly insertions: number;
	readonly deletions: number;
}

export interface FileChurnStat {
	readonly filePath: string;
	readonly commits: number;
	readonly insertions: number;
	readonly deletions: number;
	readonly lastCommit?: {
		readonly shortSha: string;
		readonly author: string;
		readonly date: string;
		readonly subject: string;
	};
}

export interface LanguageStat {
	readonly language: string;
	readonly files: number;
	readonly lines: number;
	readonly bytes: number;
}

export interface ArchitectureModule {
	readonly name: string;
	readonly path: string;
	readonly fileCount: number;
	readonly lineCount: number;
	readonly entryPoints: readonly string[];
	readonly keyExports: readonly string[];
}

export interface CodeAstSignals {
	readonly branchCount: number;
	readonly awaitCount: number;
	readonly tryCatchCount: number;
	readonly loopCount: number;
	readonly callbackDepth: number;
	readonly abortSignalRefs: number;
	readonly collectionAllocations: number;
	readonly unsafeTypeCasts: number;
	readonly externalCalls: readonly string[];
}

export interface CallGraphRef {
	readonly filePath: string;
	readonly symbolName: string;
	readonly line: number;
}

export interface CallGraphEdge {
	readonly callerFile: string;
	readonly callerSymbol: string;
	readonly callerLine: number;
	readonly calleeFile: string;
	readonly calleeSymbol: string;
	readonly isCrossFile: boolean;
}

export interface CallGraphSummary {
	readonly totalSymbols: number;
	readonly totalEdges: number;
	readonly crossFileEdges: number;
	readonly topHubs: readonly {
		readonly filePath: string;
		readonly symbolName: string;
		readonly fanIn: number;
		readonly fanOut: number;
	}[];
	readonly sampleCrossFileEdges: readonly CallGraphEdge[];
}

export interface CodeHotspot {
	readonly id: string;
	readonly filePath: string;
	readonly symbolName: string;
	readonly symbolKind: SymbolKind;
	readonly startLine: number;
	readonly endLine: number;
	readonly lineCount: number;
	readonly complexityScore: number;
	readonly churnCommits: number;
	readonly fanIn: number;
	readonly fanOut: number;
	readonly callers: readonly CallGraphRef[];
	readonly callees: readonly CallGraphRef[];
	readonly hotspotRankScore: number;
	readonly riskTags: readonly RiskTag[];
	readonly astSignals: CodeAstSignals;
	readonly lastCommit?: {
		readonly shortSha: string;
		readonly author: string;
		readonly date: string;
		readonly subject: string;
	};
	readonly snippet: string;
	readonly grillAngles: readonly string[];
}

export interface GitHistorySummary {
	readonly isGitRepo: boolean;
	readonly headBranch: string;
	readonly headCommit: string;
	readonly totalCommitsSampled: number;
	readonly contributors: readonly { readonly name: string; readonly commits: number }[];
	readonly recentCommits: readonly GitCommitSummary[];
	readonly highChurnFiles: readonly FileChurnStat[];
}

export interface RepoScanReport {
	readonly repoPath: string;
	readonly repoName: string;
	readonly scannedAt: string;
	readonly parserEngine: "ts7-native-ast" | "lexical-fallback";
	readonly totalFiles: number;
	readonly totalLines: number;
	readonly languageBreakdown: readonly LanguageStat[];
	readonly architectureModules: readonly ArchitectureModule[];
	readonly hotspots: readonly CodeHotspot[];
	readonly callGraph: CallGraphSummary;
	readonly gitHistory: GitHistorySummary;
}

export type CompetencyId =
	| "agent-llm-runtime"
	| "async-concurrency"
	| "typescript-architecture"
	| "frontend-react-systems"
	| "storage-persistence"
	| "reliability-testing"
	| "security-sandbox"
	| "engineering-evolution";

export interface EvidenceAnchor {
	readonly hotspotId: string;
	readonly filePath: string;
	readonly symbolName: string;
	readonly startLine: number;
	readonly endLine: number;
	readonly reason: string;
}

export interface CompetencyAlignment {
	readonly id: CompetencyId;
	readonly label: string;
	readonly requiredByJd: boolean;
	readonly jdWeight: number;
	readonly repoScore: number;
	readonly status: "strong" | "partial" | "missing";
	readonly matchedKeywords: readonly string[];
	readonly evidence: readonly EvidenceAnchor[];
	readonly gapAnalysis: string;
}

export interface GrillTarget {
	readonly priority: "P0" | "P1" | "P2";
	readonly competencyId: CompetencyId;
	readonly competencyLabel: string;
	readonly hotspot: CodeHotspot;
	readonly attackReason: string;
	readonly openingAngle: string;
}

export interface JdPreset {
	readonly id: string;
	readonly title: string;
	readonly companyStyle: string;
	readonly level: string;
	readonly jdText: string;
	readonly isCustom?: boolean;
}

export interface JdAlignmentReport {
	readonly roleTitle: string;
	readonly levelHint: string;
	readonly extractedKeywords: readonly string[];
	readonly overallScore: number;
	readonly verdictSummary: string;
	readonly competencies: readonly CompetencyAlignment[];
	readonly resumeHighlights: readonly string[];
	readonly vulnerabilityWarnings: readonly string[];
	readonly grillTargets: readonly GrillTarget[];
}

export type GrillStage = "probe" | "follow_up_depth" | "stress_boundary";

export interface AnswerDimensionScores {
	readonly accuracy: number;
	readonly boundary: number;
	readonly tradeoff: number;
	readonly clarity: number;
}

export interface AgentToolTrace {
	readonly toolCallId: string;
	readonly toolName: string;
	readonly argsSummary: string;
	readonly outputPreview: string;
	readonly durationMs: number;
}

export interface InterviewRoundRecord {
	readonly id: string;
	readonly sessionId: string;
	readonly roundIndex: number;
	readonly targetIndex: number;
	readonly stage: GrillStage;
	readonly filePath: string;
	readonly symbolName: string;
	readonly startLine: number;
	readonly endLine: number;
	readonly codeSnippet: string;
	readonly question: string;
	readonly intent: string;
	readonly userAnswer: string | null;
	readonly score: number | null;
	readonly dimensions: AnswerDimensionScores | null;
	readonly critique: string | null;
	readonly followUpAction: "escalate_same_hotspot" | "advance_next_hotspot" | "completed" | null;
	readonly referencePoints: readonly string[];
	readonly toolTraces: readonly AgentToolTrace[];
	readonly createdAt: string;
	readonly answeredAt: string | null;
}

export type BlindSpotSeverity = "P0" | "P1" | "P2";
export type MasteryStatus = "open" | "reviewing" | "mastered";

export interface BlindSpotRecord {
	readonly id: string;
	readonly sessionId: string;
	readonly roundId: string;
	readonly repoName: string;
	readonly repoPath: string;
	readonly filePath: string;
	readonly symbolName: string;
	readonly startLine: number;
	readonly endLine: number;
	readonly codeSnippet: string;
	readonly category: string;
	readonly severity: BlindSpotSeverity;
	readonly title: string;
	readonly questionSummary: string;
	readonly candidateGap: string;
	readonly rootCause: string;
	readonly repairGuide: string;
	readonly referenceAnswer: string;
	readonly masteryStatus: MasteryStatus;
	readonly reviewCount: number;
	readonly confidenceLevel: number;
	readonly userNotes: string;
	readonly nextReviewAt: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface BlindSpotAnalytics {
	readonly totalCount: number;
	readonly openCount: number;
	readonly reviewingCount: number;
	readonly masteredCount: number;
	readonly dueForReviewCount: number;
	readonly p0OpenCount: number;
	readonly masteryRate: number;
	readonly byCategory: readonly { readonly category: string; readonly count: number; readonly openCount: number }[];
	readonly topWeakFiles: readonly { readonly filePath: string; readonly count: number }[];
}

export type EngineMode = "ast-deterministic" | "pi-ai-llm";

export interface LlmRuntimeConfig {
	readonly mode: EngineMode;
	readonly provider: "openai-compatible" | "anthropic" | "google";
	readonly modelId: string;
	readonly baseUrl: string;
	readonly hasApiKey: boolean;
}

export interface InterviewSessionSummary {
	readonly id: string;
	readonly repoPath: string;
	readonly repoName: string;
	readonly jdTitle: string;
	readonly alignmentScore: number;
	readonly mode: EngineMode;
	readonly modelLabel: string;
	readonly status: "active" | "completed";
	readonly overallScore: number | null;
	readonly roundCount: number;
	readonly answeredCount: number;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface HarnessTelemetrySnapshot {
	readonly totalSpans: number;
	readonly sessionsStarted: number;
	readonly roundsEvaluated: number;
	readonly toolCallsBlocked: number;
	readonly secretsRedacted: number;
	readonly finishTurnEnforcements: number;
	readonly avgRoundDurationMs: number;
	readonly recentSpans: readonly {
		readonly name: string;
		readonly durationMs: number;
		readonly status: "ok" | "error";
		readonly attributes: Record<string, string | number | boolean | readonly string[] | readonly number[] | readonly boolean[] | undefined>;
	}[];
}

export interface InterviewSessionDetail extends InterviewSessionSummary {
	readonly jdRaw: string;
	readonly scan: RepoScanReport;
	readonly alignment: JdAlignmentReport;
	readonly rounds: readonly InterviewRoundRecord[];
}
