// Deep local repository source-code AST and Git history scanner.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { analyzeRepositoryAstAndCallGraph, type RepoAstAnalysis } from "./ast-callgraph.ts";
import type {
	ArchitectureModule,
	CallGraphRef,
	CallGraphSummary,
	CodeAstSignals,
	CodeHotspot,
	FileChurnStat,
	GitCommitSummary,
	GitHistorySummary,
	LanguageStat,
	RepoScanReport,
	RiskTag,
	SymbolKind,
} from "./types.ts";

const IGNORED_DIRS = new Set([
	".git",
	"node_modules",
	"dist",
	"build",
	"out",
	".next",
	".turbo",
	".cache",
	".artifacts",
	"coverage",
	".pi-interview",
	"vendor",
	"target",
	"__pycache__",
	".venv",
	"venv",
]);

const IGNORED_FILE_PATTERNS = [
	/\.d\.ts$/i,
	/\.min\.[cm]?js$/i,
	/models\.generated\.ts$/i,
	/\.models\.ts$/i,
	/package-lock\.json$/i,
	/pnpm-lock\.yaml$/i,
	/yarn\.lock$/i,
	/\.snap$/i,
	/\.map$/i,
];

const EXTENSION_LANGUAGE: Readonly<Record<string, string>> = {
	".ts": "TypeScript",
	".tsx": "TypeScript (React)",
	".mts": "TypeScript",
	".cts": "TypeScript",
	".js": "JavaScript",
	".jsx": "JavaScript (React)",
	".mjs": "JavaScript",
	".cjs": "JavaScript",
	".py": "Python",
	".go": "Go",
	".rs": "Rust",
	".java": "Java",
	".kt": "Kotlin",
	".cpp": "C++",
	".c": "C",
	".cs": "C#",
	".sql": "SQL",
	".sh": "Shell",
};

const TS_PARSEABLE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

export interface ScanOptions {
	readonly maxFiles?: number;
	readonly maxHotspots?: number;
	readonly maxGitCommits?: number;
	readonly focusSubpath?: string;
}

interface DiscoveredFile {
	readonly absPath: string;
	readonly relPath: string;
	readonly ext: string;
	readonly language: string;
	readonly sizeBytes: number;
	readonly priority: number;
}

function normalizeRelPath(fromRoot: string, targetPath: string): string {
	return relative(fromRoot, targetPath).split(sep).join("/");
}

function isIgnoredFile(fileName: string): boolean {
	return IGNORED_FILE_PATTERNS.some((pattern) => pattern.test(fileName));
}

function scoreFilePriority(relPath: string): number {
	let score = 10;
	if (relPath.includes("/src/") || relPath.startsWith("src/")) score += 30;
	if (relPath.startsWith("apps/") || relPath.startsWith("packages/")) score += 15;
	if (relPath.includes("/test/") || relPath.includes(".test.") || relPath.includes(".spec.")) score -= 22;
	if (relPath.includes("/examples/") || relPath.includes("/docs/") || relPath.includes("/scripts/")) score -= 12;
	return score;
}

function collectSourceFiles(repoRoot: string, scanRoot: string, maxFiles: number): DiscoveredFile[] {
	const discovered: DiscoveredFile[] = [];

	function walk(currentDir: string, depth: number): void {
		if (depth > 9 || discovered.length >= maxFiles * 4) return;
		let entries;
		try {
			entries = readdirSync(currentDir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") && entry.name !== ".pi") {
				if (IGNORED_DIRS.has(entry.name) || entry.isDirectory()) continue;
			}
			if (entry.isDirectory()) {
				if (IGNORED_DIRS.has(entry.name)) continue;
				walk(join(currentDir, entry.name), depth + 1);
				continue;
			}
			if (!entry.isFile() || isIgnoredFile(entry.name)) continue;
			const ext = extname(entry.name).toLowerCase();
			const language = EXTENSION_LANGUAGE[ext];
			if (!language) continue;
			const absPath = join(currentDir, entry.name);
			let stats;
			try {
				stats = statSync(absPath);
			} catch {
				continue;
			}
			if (stats.size === 0 || stats.size > 260_000) continue;
			const relPath = normalizeRelPath(repoRoot, absPath);
			discovered.push({
				absPath,
				relPath,
				ext,
				language,
				sizeBytes: stats.size,
				priority: scoreFilePriority(relPath),
			});
		}
	}

	walk(scanRoot, 0);
	discovered.sort((a, b) => b.priority - a.priority || a.relPath.localeCompare(b.relPath));
	return discovered.slice(0, maxFiles);
}

function runGitCommand(cwd: string, args: readonly string[]): string | null {
	try {
		return execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			timeout: 8_000,
			maxBuffer: 8 * 1024 * 1024,
			stdio: ["ignore", "pipe", "ignore"],
		});
	} catch {
		return null;
	}
}

function scanGitHistory(repoRoot: string, maxCommits: number): {
	summary: GitHistorySummary;
	churnByFile: Map<string, FileChurnStat>;
} {
	const churnByFile = new Map<string, FileChurnStat>();
	const insideWorkTree = runGitCommand(repoRoot, ["rev-parse", "--is-inside-work-tree"])?.trim();
	if (insideWorkTree !== "true") {
		return {
			summary: {
				isGitRepo: false,
				headBranch: "none",
				headCommit: "none",
				totalCommitsSampled: 0,
				contributors: [],
				recentCommits: [],
				highChurnFiles: [],
			},
			churnByFile,
		};
	}

	const headBranch = runGitCommand(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"])?.trim() ?? "HEAD";
	const headCommit = runGitCommand(repoRoot, ["rev-parse", "--short", "HEAD"])?.trim() ?? "unknown";
	const rawLog = runGitCommand(repoRoot, [
		"log",
		`-n`,
		String(maxCommits),
		"--no-renames",
		"--date=short",
		"--pretty=format:@@@COMMIT@@@%H|%h|%an|%ad|%s",
		"--numstat",
	]);

	if (!rawLog) {
		return {
			summary: {
				isGitRepo: true,
				headBranch,
				headCommit,
				totalCommitsSampled: 0,
				contributors: [],
				recentCommits: [],
				highChurnFiles: [],
			},
			churnByFile,
		};
	}

	const contributorCounts = new Map<string, number>();
	const recentCommits: GitCommitSummary[] = [];
	const blocks = rawLog.split("@@@COMMIT@@@").filter((chunk) => chunk.trim().length > 0);

	for (const block of blocks) {
		const lines = block.split(/\r?\n/);
		const header = lines[0] ?? "";
		const parts = header.split("|");
		if (parts.length < 5) continue;
		const sha = parts[0] ?? "";
		const shortSha = parts[1] ?? "";
		const author = parts[2] ?? "unknown";
		const date = parts[3] ?? "";
		const subject = parts.slice(4).join("|").trim();

		contributorCounts.set(author, (contributorCounts.get(author) ?? 0) + 1);

		let filesChanged = 0;
		let insertions = 0;
		let deletions = 0;

		for (let i = 1; i < lines.length; i++) {
			const statLine = lines[i]?.trim();
			if (!statLine) continue;
			const cols = statLine.split("\t");
			if (cols.length < 3) continue;
			const added = Number.parseInt(cols[0] ?? "0", 10);
			const removed = Number.parseInt(cols[1] ?? "0", 10);
			const rawFile = (cols[2] ?? "").replace(/\{([^}]*?) => ([^}]*?)\}/g, "$2");
			const safeAdd = Number.isNaN(added) ? 0 : added;
			const safeDel = Number.isNaN(removed) ? 0 : removed;

			filesChanged += 1;
			insertions += safeAdd;
			deletions += safeDel;

			const prev = churnByFile.get(rawFile);
			if (!prev) {
				churnByFile.set(rawFile, {
					filePath: rawFile,
					commits: 1,
					insertions: safeAdd,
					deletions: safeDel,
					lastCommit: { shortSha, author, date, subject },
				});
			} else {
				churnByFile.set(rawFile, {
					filePath: rawFile,
					commits: prev.commits + 1,
					insertions: prev.insertions + safeAdd,
					deletions: prev.deletions + safeDel,
					lastCommit: prev.lastCommit,
				});
			}
		}

		if (recentCommits.length < 20) {
			recentCommits.push({
				sha,
				shortSha,
				author,
				date,
				subject,
				filesChanged,
				insertions,
				deletions,
			});
		}
	}

	const contributors = [...contributorCounts.entries()]
		.map(([name, commits]) => ({ name, commits }))
		.sort((a, b) => b.commits - a.commits)
		.slice(0, 10);

	const highChurnFiles = [...churnByFile.values()]
		.sort((a, b) => b.commits - a.commits || b.insertions + b.deletions - (a.insertions + a.deletions))
		.slice(0, 15);

	return {
		summary: {
			isGitRepo: true,
			headBranch,
			headCommit,
			totalCommitsSampled: blocks.length,
			contributors,
			recentCommits,
			highChurnFiles,
		},
		churnByFile,
	};
}

function formatNumberedSnippet(lines: readonly string[], startLine: number, endLine: number, maxLines = 36): string {
	const clampedStart = Math.max(1, startLine);
	const clampedEnd = Math.min(lines.length, Math.min(endLine, clampedStart + maxLines - 1));
	const padWidth = String(clampedEnd).length;
	const formatted: string[] = [];
	for (let lineNo = clampedStart; lineNo <= clampedEnd; lineNo++) {
		const raw = (lines[lineNo - 1] ?? "").replace(/\t/g, "  ");
		formatted.push(`L${String(lineNo).padStart(padWidth, "0")} | ${raw}`);
	}
	if (endLine > clampedEnd) {
		formatted.push(`... (${endLine - clampedEnd} more lines to L${endLine})`);
	}
	return formatted.join("\n");
}

function buildGrillAngles(
	symbolName: string,
	filePath: string,
	signals: CodeAstSignals,
	riskTags: readonly RiskTag[],
	churnCommits: number,
): string[] {
	const angles: string[] = [];
	if (riskTags.includes("concurrency-race")) {
		angles.push(
			`异步重入与取消语义：${symbolName} 包含 ${signals.awaitCount} 处 await 挂起点${signals.abortSignalRefs > 0 ? "并引用了 AbortSignal" : "但未显式绑定 AbortSignal"}，并发调用或中途取消时状态如何保持一致？`,
		);
	}
	if (riskTags.includes("error-boundary")) {
		angles.push(
			`异常传播与半完成状态回滚：在 ${filePath} 的 ${symbolName} 中，当外部调用或工具执行抛错时，哪些内存状态或资源句柄可能泄漏？`,
		);
	}
	if (riskTags.includes("memory-lifecycle")) {
		angles.push(
			`内存生命周期与高频分配：内部维护了集合/缓存结构（检测到 ${signals.collectionAllocations} 处集合实例或闭包持有），长会话场景下的淘汰与 GC 边界在哪里？`,
		);
	}
	if (riskTags.includes("security-trust-boundary")) {
		angles.push(
			`信任边界校验：该逻辑触达外部进程/网络/文件系统（${signals.externalCalls.slice(0, 3).join(", ") || "I/O 边界"}），恶意输入或路径穿越在何处拦截？`,
		);
	}
	if (riskTags.includes("type-safety-cast")) {
		angles.push(
			`类型擦除与运行时不变量：存在 ${signals.unsafeTypeCasts} 处类型断言，TypeScript 编译期无法证明的运行时契约靠什么保证？`,
		);
	}
	if (churnCommits >= 3) {
		angles.push(
			`高频演进区架构取舍：该文件近期经历 ${churnCommits} 次 Git 提交修改，若需求继续扩展，当前抽象最脆弱的耦合点在哪？`,
		);
	}
	if (angles.length === 0) {
		angles.push(
			`核心分支复杂度剖析：${symbolName} 拥有 ${signals.branchCount} 个控制流分支，为什么采用当前结构而非状态机或表驱动设计？`,
		);
	}
	return angles;
}

/** Strips comments and string/template literal interiors while preserving line breaks and brace positions. */
function maskCommentsAndStrings(source: string): string {
	const chars = source.split("");
	const len = chars.length;
	let i = 0;

	while (i < len) {
		const ch = chars[i];
		const next = chars[i + 1];

		// Single-line comment
		if (ch === "/" && next === "/") {
			chars[i] = " ";
			chars[i + 1] = " ";
			i += 2;
			while (i < len && chars[i] !== "\n") {
				if (chars[i] !== "\r") chars[i] = " ";
				i++;
			}
			continue;
		}

		// Multi-line comment
		if (ch === "/" && next === "*") {
			chars[i] = " ";
			chars[i + 1] = " ";
			i += 2;
			while (i < len && !(chars[i] === "*" && chars[i + 1] === "/")) {
				if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
				i++;
			}
			if (i < len) {
				chars[i] = " ";
				if (i + 1 < len) chars[i + 1] = " ";
				i += 2;
			}
			continue;
		}

		// Quoted strings or template literals
		if (ch === '"' || ch === "'" || ch === "`") {
			const quote = ch;
			chars[i] = quote === "`" ? '"' : quote;
			i++;
			while (i < len && chars[i] !== quote) {
				if (chars[i] === "\\") {
					chars[i] = " ";
					if (i + 1 < len && chars[i + 1] !== "\n" && chars[i + 1] !== "\r") {
						chars[i + 1] = " ";
						i += 2;
						continue;
					}
				}
				if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = " ";
				i++;
			}
			if (i < len) {
				chars[i] = quote === "`" ? '"' : quote;
				i++;
			}
			continue;
		}

		i++;
	}

	return chars.join("");
}

function findMatchingClosingBrace(maskedLines: readonly string[], startLineIdx: number, openBraceCol: number): number {
	let depth = 0;
	for (let lineIdx = startLineIdx; lineIdx < maskedLines.length; lineIdx++) {
		const line = maskedLines[lineIdx] ?? "";
		const startCol = lineIdx === startLineIdx ? openBraceCol : 0;
		for (let col = startCol; col < line.length; col++) {
			const ch = line[col];
			if (ch === "{") depth += 1;
			else if (ch === "}") {
				depth -= 1;
				if (depth <= 0) return lineIdx + 1;
			}
		}
	}
	return maskedLines.length;
}

function findOpeningBrace(
	maskedLines: readonly string[],
	startLineIdx: number,
	maxLookahead = 8,
): { lineIdx: number; col: number } | null {
	const limit = Math.min(maskedLines.length, startLineIdx + maxLookahead);
	let parenDepth = 0;
	for (let lineIdx = startLineIdx; lineIdx < limit; lineIdx++) {
		const line = maskedLines[lineIdx] ?? "";
		for (let col = 0; col < line.length; col++) {
			const ch = line[col];
			if (ch === "(") parenDepth += 1;
			else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
			else if (ch === "{" && parenDepth === 0) {
				return { lineIdx, col };
			} else if (ch === ";" && parenDepth === 0) {
				return null;
			}
		}
	}
	return null;
}

function analyzeCodeBlockSignals(maskedBlock: string, rawBlock: string): CodeAstSignals {
	const branchCount =
		(maskedBlock.match(/\b(if|case|catch)\b/g) ?? []).length +
		(maskedBlock.match(/(\?\s*[^:.]|&&|\|\||\?\?)/g) ?? []).length;
	const awaitCount = (maskedBlock.match(/\bawait\b/g) ?? []).length;
	const tryCatchCount = (maskedBlock.match(/\btry\s*\{/g) ?? []).length;
	const loopCount = (maskedBlock.match(/\b(for|while|do)\b/g) ?? []).length;
	const callbackDepth = Math.min(5, (maskedBlock.match(/=>/g) ?? []).length);
	const abortSignalRefs = (rawBlock.match(/\b(AbortController|AbortSignal|signal|abortController)\b/g) ?? []).length;
	const collectionAllocations = (maskedBlock.match(/\bnew\s+(Map|Set|WeakMap|Promise)\b/g) ?? []).length;
	const unsafeTypeCasts = (maskedBlock.match(/\bas\s+(any|unknown|[A-Z][A-Za-z0-9_]*)/g) ?? []).length;

	const externalCallSet = new Set<string>();
	const callPattern =
		/\b(fetch|execFileSync|execSync|spawn|readFileSync|writeFileSync|createServer|registerHooks|queueMicrotask|setTimeout|new\s+DatabaseSync|new\s+WebSocket|[A-Za-z0-9_$]+\.(?:prepare|exec|prompt|subscribe|enqueue|drain|push|streamSimple))\b/g;
	for (const match of rawBlock.matchAll(callPattern)) {
		if (match[1]) externalCallSet.add(match[1].replace(/\s+/g, " ").slice(0, 42));
		if (externalCallSet.size >= 6) break;
	}

	return {
		branchCount,
		awaitCount,
		tryCatchCount,
		loopCount,
		callbackDepth,
		abortSignalRefs,
		collectionAllocations,
		unsafeTypeCasts,
		externalCalls: [...externalCallSet],
	};
}

function classifyRiskTags(signals: CodeAstSignals, churnCommits: number, filePath: string): RiskTag[] {
	const tags: RiskTag[] = [];
	if (signals.awaitCount >= 2 || (signals.awaitCount >= 1 && signals.collectionAllocations >= 1)) {
		tags.push("concurrency-race");
	}
	if (signals.tryCatchCount >= 1 || (signals.awaitCount >= 2 && signals.tryCatchCount === 0)) {
		tags.push("error-boundary");
	}
	if (signals.collectionAllocations >= 1 || signals.callbackDepth >= 3) {
		tags.push("memory-lifecycle");
	}
	if (
		signals.externalCalls.some((call) =>
			/exec|spawn|readFile|writeFile|createServer|fetch|DatabaseSync|prepare|registerHooks/.test(call),
		)
	) {
		tags.push("security-trust-boundary");
	}
	if (signals.externalCalls.some((call) => /push|stream|drain|enqueue|WebSocket/.test(call))) {
		tags.push("io-backpressure");
	}
	if (signals.unsafeTypeCasts >= 2) {
		tags.push("type-safety-cast");
	}
	if (signals.loopCount >= 1 && signals.branchCount >= 4) {
		tags.push("state-mutation");
	}
	if (churnCommits >= 3 || filePath.includes("/core/") || filePath.includes("agent")) {
		tags.push("high-churn-core");
	}
	return tags;
}

const RESERVED_KEYWORDS = new Set([
	"if",
	"for",
	"while",
	"switch",
	"catch",
	"return",
	"throw",
	"typeof",
	"delete",
	"await",
	"import",
	"export",
]);

function extractTsHotspotsAndExports(
	relPath: string,
	content: string,
	lines: readonly string[],
	churn: FileChurnStat | undefined,
): { hotspots: CodeHotspot[]; exports: string[] } {
	const masked = maskCommentsAndStrings(content);
	const maskedLines = masked.split(/\r?\n/);
	const hotspots: CodeHotspot[] = [];
	const exportedNames: string[] = [];
	const churnCommits = churn?.commits ?? 0;

	const exportDeclRx =
		/^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/;
	const fnDeclRx = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*[<(]/;
	const classDeclRx = /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/;
	const arrowDeclRx =
		/^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=>/;
	const methodDeclRx =
		/^\s{1,8}(?:public\s+|private\s+|protected\s+|readonly\s+|static\s+|override\s+|async\s+)*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>]+>)?\s*\(/;

	function recordCandidate(symbolName: string, symbolKind: SymbolKind, startLine: number, endLine: number): void {
		const lineCount = endLine - startLine + 1;
		if (lineCount < 10) return;

		const maskedSlice = maskedLines.slice(startLine - 1, endLine).join("\n");
		const rawSlice = lines.slice(startLine - 1, endLine).join("\n");
		const signals = analyzeCodeBlockSignals(maskedSlice, rawSlice);
		const complexityScore =
			1 +
			signals.branchCount * 2 +
			signals.awaitCount * 3 +
			signals.loopCount * 2 +
			signals.tryCatchCount * 2 +
			signals.callbackDepth +
			signals.collectionAllocations * 2 +
			Math.min(12, Math.floor(lineCount / 14));

		if (complexityScore < 8) return;

		const riskTags = classifyRiskTags(signals, churnCommits, relPath);
		const churnMultiplier = 1 + Math.log2(churnCommits + 1) * 0.35;
		const testPenalty = relPath.includes("/test/") || relPath.includes(".test.") ? 0.45 : 1;
		const hotspotRankScore = Math.round(complexityScore * churnMultiplier * testPenalty * 10) / 10;
		const id = createHash("sha1").update(`${relPath}:${symbolName}:${startLine}`).digest("hex").slice(0, 12);

		hotspots.push({
			id,
			filePath: relPath,
			symbolName,
			symbolKind,
			startLine,
			endLine,
			lineCount,
			complexityScore,
			churnCommits,
			fanIn: 0,
			fanOut: 0,
			callers: [],
			callees: [],
			hotspotRankScore,
			riskTags,
			astSignals: signals,
			lastCommit: churn?.lastCommit,
			snippet: formatNumberedSnippet(lines, startLine, endLine),
			grillAngles: buildGrillAngles(symbolName, relPath, signals, riskTags, churnCommits),
		});
	}

	let activeClass: { name: string; endLine: number } | null = null;

	for (let idx = 0; idx < maskedLines.length; idx++) {
		const rawLine = lines[idx] ?? "";
		const maskedLine = maskedLines[idx] ?? "";
		const lineNo = idx + 1;

		if (activeClass && lineNo > activeClass.endLine) {
			activeClass = null;
		}

		const expMatch = exportDeclRx.exec(rawLine);
		if (expMatch?.[1] && exportedNames.length < 10) {
			exportedNames.push(expMatch[1]);
		}

		const classMatch = classDeclRx.exec(maskedLine);
		if (classMatch?.[1]) {
			const open = findOpeningBrace(maskedLines, idx, 6);
			if (open) {
				const endLine = findMatchingClosingBrace(maskedLines, open.lineIdx, open.col);
				activeClass = { name: classMatch[1], endLine };
				recordCandidate(classMatch[1], "class", lineNo, endLine);
			}
			continue;
		}

		const fnMatch = fnDeclRx.exec(maskedLine);
		if (fnMatch?.[1]) {
			const open = findOpeningBrace(maskedLines, idx, 8);
			if (open) {
				const endLine = findMatchingClosingBrace(maskedLines, open.lineIdx, open.col);
				recordCandidate(fnMatch[1], "function", lineNo, endLine);
			}
			continue;
		}

		const arrowMatch = arrowDeclRx.exec(maskedLine);
		if (arrowMatch?.[1]) {
			const open = findOpeningBrace(maskedLines, idx, 5);
			if (open) {
				const endLine = findMatchingClosingBrace(maskedLines, open.lineIdx, open.col);
				recordCandidate(arrowMatch[1], "arrow-fn", lineNo, endLine);
			}
			continue;
		}

		if (activeClass) {
			const methodMatch = methodDeclRx.exec(maskedLine);
			const methodName = methodMatch?.[1];
			if (methodName && !RESERVED_KEYWORDS.has(methodName)) {
				const open = findOpeningBrace(maskedLines, idx, 7);
				if (open && open.lineIdx + 1 <= activeClass.endLine) {
					const endLine = findMatchingClosingBrace(maskedLines, open.lineIdx, open.col);
					if (endLine <= activeClass.endLine) {
						recordCandidate(
							methodName === "constructor" ? `${activeClass.name}.constructor` : `${activeClass.name}.${methodName}`,
							"method",
							lineNo,
							endLine,
						);
						idx = Math.max(idx, endLine - 1);
					}
				}
			}
		}
	}

	return { hotspots, exports: exportedNames.slice(0, 8) };
}

function extractFallbackHotspots(
	relPath: string,
	lines: readonly string[],
	churn: FileChurnStat | undefined,
): CodeHotspot[] {
	if (lines.length < 18) return [];
	const hotspots: CodeHotspot[] = [];
	const fnRegex = /^\s*(?:pub\s+)?(?:async\s+)?(?:def|func|fn)\s+([A-Za-z_][A-Za-z0-9_]*)/;
	let currentName: string | null = null;
	let currentStart = 1;

	function flush(endLine: number): void {
		if (!currentName) return;
		const lineCount = endLine - currentStart + 1;
		if (lineCount >= 12) {
			const blockLines = lines.slice(currentStart - 1, endLine);
			const blockText = blockLines.join("\n");
			const branchCount = (blockText.match(/\b(if|else|elif|match|switch|case|for|while|except|catch)\b/g) ?? []).length;
			const awaitCount = (blockText.match(/\b(await|go\s+|tokio::spawn)\b/g) ?? []).length;
			const complexityScore = 2 + branchCount * 2 + awaitCount * 3;
			if (complexityScore >= 8) {
				const churnCommits = churn?.commits ?? 0;
				const signals: CodeAstSignals = {
					branchCount,
					awaitCount,
					tryCatchCount: (blockText.match(/\b(try|except|catch|recover)\b/g) ?? []).length,
					loopCount: (blockText.match(/\b(for|while|loop)\b/g) ?? []).length,
					callbackDepth: 0,
					abortSignalRefs: (blockText.match(/\b(ctx|context|cancel|signal)\b/gi) ?? []).length,
					collectionAllocations: 0,
					unsafeTypeCasts: 0,
					externalCalls: [],
				};
				const riskTags = classifyRiskTags(signals, churnCommits, relPath);
				const id = createHash("sha1").update(`${relPath}:${currentName}:${currentStart}`).digest("hex").slice(0, 12);
				hotspots.push({
					id,
					filePath: relPath,
					symbolName: currentName,
					symbolKind: "function",
					startLine: currentStart,
					endLine,
					lineCount,
					complexityScore,
					churnCommits,
					fanIn: 0,
					fanOut: 0,
					callers: [],
					callees: [],
					hotspotRankScore: Math.round(complexityScore * (1 + Math.log2(churnCommits + 1) * 0.35) * 10) / 10,
					riskTags,
					astSignals: signals,
					lastCommit: churn?.lastCommit,
					snippet: formatNumberedSnippet(lines, currentStart, endLine),
					grillAngles: buildGrillAngles(currentName, relPath, signals, riskTags, churnCommits),
				});
			}
		}
	}

	for (let i = 0; i < lines.length; i++) {
		const match = fnRegex.exec(lines[i] ?? "");
		if (match?.[1]) {
			flush(i);
			currentName = match[1];
			currentStart = i + 1;
		}
	}
	flush(lines.length);
	return hotspots;
}

function resolveModuleGroup(relPath: string): { name: string; path: string } {
	const segments = relPath.split("/");
	if ((segments[0] === "packages" || segments[0] === "apps") && segments[1]) {
		return { name: `${segments[0]}/${segments[1]}`, path: `${segments[0]}/${segments[1]}` };
	}
	if (segments.length >= 2) {
		return { name: segments[0] ?? "root", path: segments[0] ?? "." };
	}
	return { name: "root", path: "." };
}

/** Scans a local repository's source AST, complexity hotspots, module topology, and Git churn history. */
export function scanRepository(targetPath: string, options: ScanOptions = {}): RepoScanReport {
	const repoRoot = resolve(targetPath);
	if (!existsSync(repoRoot) || !statSync(repoRoot).isDirectory()) {
		throw new Error(`Repository directory does not exist: ${repoRoot}`);
	}

	const scanRoot = options.focusSubpath ? resolve(repoRoot, options.focusSubpath) : repoRoot;
	if (!existsSync(scanRoot) || !statSync(scanRoot).isDirectory()) {
		throw new Error(`Focus subpath does not exist: ${scanRoot}`);
	}

	const maxFiles = options.maxFiles ?? 240;
	const maxHotspots = options.maxHotspots ?? 28;
	const maxGitCommits = options.maxGitCommits ?? 100;

	const { summary: gitHistory, churnByFile } = scanGitHistory(repoRoot, maxGitCommits);
	const files = collectSourceFiles(repoRoot, scanRoot, maxFiles);

	const tsFilesForAst = files
		.filter((f) => TS_PARSEABLE_EXTENSIONS.has(f.ext))
		.map((f) => ({ absPath: f.absPath, relPath: f.relPath }));

	let astAnalysis: RepoAstAnalysis | null = null;
	let parserEngine: "ts7-native-ast" | "lexical-fallback" = "lexical-fallback";
	if (tsFilesForAst.length > 0) {
		try {
			astAnalysis = analyzeRepositoryAstAndCallGraph(repoRoot, tsFilesForAst);
			parserEngine = astAnalysis.parserEngine;
		} catch {
			astAnalysis = null;
			parserEngine = "lexical-fallback";
		}
	}

	const langAccumulator = new Map<string, { files: number; lines: number; bytes: number }>();
	const moduleAccumulator = new Map<
		string,
		{
			name: string;
			path: string;
			fileCount: number;
			lineCount: number;
			entryPoints: string[];
			keyExports: Set<string>;
		}
	>();

	const allHotspots: CodeHotspot[] = [];
	let totalLines = 0;

	for (const file of files) {
		let content: string;
		try {
			content = readFileSync(file.absPath, "utf8");
		} catch {
			continue;
		}
		if (content.includes("\u0000")) continue;

		const lines = content.split(/\r?\n/);
		totalLines += lines.length;

		const langPrev = langAccumulator.get(file.language) ?? { files: 0, lines: 0, bytes: 0 };
		langAccumulator.set(file.language, {
			files: langPrev.files + 1,
			lines: langPrev.lines + lines.length,
			bytes: langPrev.bytes + file.sizeBytes,
		});

		const modKey = resolveModuleGroup(file.relPath);
		let modEntry = moduleAccumulator.get(modKey.path);
		if (!modEntry) {
			modEntry = {
				name: modKey.name,
				path: modKey.path,
				fileCount: 0,
				lineCount: 0,
				entryPoints: [],
				keyExports: new Set<string>(),
			};
			moduleAccumulator.set(modKey.path, modEntry);
		}
		modEntry.fileCount += 1;
		modEntry.lineCount += lines.length;
		if (/(?:^|\/)(index|cli|server|main|app|agent)\.[tj]sx?$/i.test(file.relPath) && modEntry.entryPoints.length < 4) {
			modEntry.entryPoints.push(file.relPath);
		}

		const churn = churnByFile.get(file.relPath);
		const astFile = astAnalysis?.files.get(file.relPath);
		if (astFile && astAnalysis) {
			for (const exp of astFile.exports) {
				if (modEntry.keyExports.size < 10) modEntry.keyExports.add(exp);
			}
			const churnCommits = churn?.commits ?? 0;
			for (const sym of astFile.symbols) {
				if (sym.lineCount < 10) continue;
				const complexityScore =
					1 +
					sym.signals.branchCount * 2 +
					sym.signals.awaitCount * 3 +
					sym.signals.loopCount * 2 +
					sym.signals.tryCatchCount * 2 +
					sym.signals.callbackDepth * 2 +
					sym.signals.collectionAllocations * 2 +
					Math.min(12, Math.floor(sym.lineCount / 14));
				if (complexityScore < 8) continue;

				const key = `${sym.filePath}::${sym.symbolName}`;
				const callers: readonly CallGraphRef[] = (astAnalysis.callersByKey.get(key) ?? []).slice(0, 8);
				const callees: readonly CallGraphRef[] = (astAnalysis.calleesByKey.get(key) ?? []).slice(0, 8);
				const fanIn = astAnalysis.callersByKey.get(key)?.length ?? 0;
				const fanOut = astAnalysis.calleesByKey.get(key)?.length ?? 0;

				const riskTags = classifyRiskTags(sym.signals, churnCommits, file.relPath);
				const churnMultiplier = 1 + Math.log2(churnCommits + 1) * 0.35;
				const fanInMultiplier = 1 + Math.log2(fanIn + 1) * 0.25;
				const testPenalty = file.relPath.includes("/test/") || file.relPath.includes(".test.") ? 0.45 : 1;
				const hotspotRankScore = Math.round(complexityScore * churnMultiplier * fanInMultiplier * testPenalty * 10) / 10;
				const id = createHash("sha1")
					.update(`${file.relPath}:${sym.symbolName}:${sym.startLine}`)
					.digest("hex")
					.slice(0, 12);

				const angles = buildGrillAngles(sym.symbolName, file.relPath, sym.signals, riskTags, churnCommits);
				if (fanIn >= 2 || fanOut >= 3) {
					const callerHint = callers
						.slice(0, 2)
						.map((c) => `${c.filePath}:L${c.line}(${c.symbolName})`)
						.join("、");
					angles.unshift(
						`跨文件调用链影响面：AST 调用图显示 ${sym.symbolName} 拥有 ${fanIn} 个上游调用方${callerHint ? `（如 ${callerHint}）` : ""}与 ${fanOut} 个下游依赖，若内部协议变更或阻塞超时，如何防止级联故障？`,
					);
				}

				allHotspots.push({
					id,
					filePath: file.relPath,
					symbolName: sym.symbolName,
					symbolKind: sym.symbolKind,
					startLine: sym.startLine,
					endLine: sym.endLine,
					lineCount: sym.lineCount,
					complexityScore,
					churnCommits,
					fanIn,
					fanOut,
					callers,
					callees,
					hotspotRankScore,
					riskTags,
					astSignals: sym.signals,
					lastCommit: churn?.lastCommit,
					snippet: formatNumberedSnippet(lines, sym.startLine, sym.endLine),
					grillAngles: angles,
				});
			}
		} else if (TS_PARSEABLE_EXTENSIONS.has(file.ext)) {
			const parsed = extractTsHotspotsAndExports(file.relPath, content, lines, churn);
			allHotspots.push(...parsed.hotspots);
			for (const exp of parsed.exports) {
				if (modEntry.keyExports.size < 10) modEntry.keyExports.add(exp);
			}
		} else {
			allHotspots.push(...extractFallbackHotspots(file.relPath, lines, churn));
		}
	}

	// Diversify top hotspots across distinct files so one large file does not monopolize the interview.
	allHotspots.sort((a, b) => b.hotspotRankScore - a.hotspotRankScore);
	const perFileCount = new Map<string, number>();
	const selectedHotspots: CodeHotspot[] = [];
	for (const spot of allHotspots) {
		const used = perFileCount.get(spot.filePath) ?? 0;
		if (used >= 2) continue;
		perFileCount.set(spot.filePath, used + 1);
		selectedHotspots.push(spot);
		if (selectedHotspots.length >= maxHotspots) break;
	}

	const languageBreakdown: LanguageStat[] = [...langAccumulator.entries()]
		.map(([language, stat]) => ({ language, ...stat }))
		.sort((a, b) => b.lines - a.lines);

	const architectureModules: ArchitectureModule[] = [...moduleAccumulator.values()]
		.map((mod) => ({
			name: mod.name,
			path: mod.path,
			fileCount: mod.fileCount,
			lineCount: mod.lineCount,
			entryPoints: mod.entryPoints,
			keyExports: [...mod.keyExports],
		}))
		.sort((a, b) => b.lineCount - a.lineCount)
		.slice(0, 16);

	const callGraph: CallGraphSummary = astAnalysis?.callGraph ?? {
		totalSymbols: allHotspots.length,
		totalEdges: 0,
		crossFileEdges: 0,
		topHubs: [],
		sampleCrossFileEdges: [],
	};

	return {
		repoPath: repoRoot,
		repoName: basename(repoRoot),
		scannedAt: new Date().toISOString(),
		parserEngine,
		totalFiles: files.length,
		totalLines,
		languageBreakdown,
		architectureModules,
		hotspots: selectedHotspots,
		callGraph,
		gitHistory,
	};
}

/** Reads an exact line window from a repository file with path-traversal protection. */
export function readRepoLineWindow(
	repoRoot: string,
	relFilePath: string,
	startLine: number,
	endLine: number,
): { filePath: string; startLine: number; endLine: number; totalLines: number; snippet: string } {
	const rootResolved = resolve(repoRoot);
	const targetResolved = resolve(rootResolved, relFilePath);
	const rootPrefix = rootResolved.endsWith(sep) ? rootResolved : `${rootResolved}${sep}`;
	if (targetResolved !== rootResolved && !targetResolved.startsWith(rootPrefix)) {
		throw new Error(`Refusing to read outside repository boundary: ${relFilePath}`);
	}
	if (!existsSync(targetResolved)) {
		throw new Error(`File not found in repository: ${relFilePath}`);
	}
	const content = readFileSync(targetResolved, "utf8");
	const lines = content.split(/\r?\n/);
	const safeStart = Math.max(1, Math.min(lines.length, startLine));
	const safeEnd = Math.max(safeStart, Math.min(lines.length, Math.min(endLine, safeStart + 90)));
	return {
		filePath: normalizeRelPath(rootResolved, targetResolved),
		startLine: safeStart,
		endLine: safeEnd,
		totalLines: lines.length,
		snippet: formatNumberedSnippet(lines, safeStart, safeEnd, 90),
	};
}

/** Inspects recent Git commit history touching a specific repository file. */
export function readFileGitLog(repoRoot: string, relFilePath: string, limit = 5): string {
	const output = runGitCommand(resolve(repoRoot), [
		"log",
		"-n",
		String(Math.max(1, Math.min(10, limit))),
		"--date=short",
		"--pretty=format:%h | %ad | %an | %s",
		"--stat",
		"--",
		relFilePath,
	]);
	return output?.trim() || `No git commit history available for ${relFilePath}`;
}

/** Finds caller/reference occurrences of a symbol name across scanned repository files. */
export function searchSymbolReferences(repoRoot: string, symbolName: string, limit = 12): string {
	const cleanSymbol = symbolName.includes(".") ? (symbolName.split(".").pop() ?? symbolName) : symbolName;
	if (!/^[A-Za-z_$][A-Za-z0-9_$]{1,64}$/.test(cleanSymbol)) {
		return `Invalid symbol identifier: ${symbolName}`;
	}
	const files = collectSourceFiles(resolve(repoRoot), resolve(repoRoot), 160);
	const hits: string[] = [];
	const matcher = new RegExp(`\\b${cleanSymbol}\\b`);

	for (const file of files) {
		let content: string;
		try {
			content = readFileSync(file.absPath, "utf8");
		} catch {
			continue;
		}
		if (!content.includes(cleanSymbol)) continue;
		const lines = content.split(/\r?\n/);
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i] ?? "";
			if (matcher.test(line)) {
				hits.push(`${file.relPath}:L${i + 1} | ${line.trim().slice(0, 120)}`);
				if (hits.length >= limit) return hits.join("\n");
			}
		}
	}
	return hits.length > 0 ? hits.join("\n") : `No references found for ${cleanSymbol}`;
}
