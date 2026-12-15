#!/usr/bin/env node
// Interactive & scriptable CLI for Pi Geek Interviewer (scan, align, grill, blindspots, export, serve).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { buildWebBundle } from "../scripts/build-web.ts";
import { BlindSpotStore } from "./blindspot-store.ts";
import { formatBenchmarkMarkdown, runInterviewBenchmark } from "./eval-benchmark.ts";
import { InterviewGrillerService } from "./griller-agent.ts";
import { alignJdWithRepo, BUILTIN_JD_PRESETS } from "./jd-aligner.ts";
import { scanRepository } from "./repo-scanner.ts";
import { startWorkbenchServer } from "./server.ts";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(appDir, "../..");

const ANSI = {
	reset: "\x1b[0m",
	bold: "\x1b[1m",
	dim: "\x1b[2m",
	amber: "\x1b[33m",
	cyan: "\x1b[36m",
	green: "\x1b[32m",
	red: "\x1b[31m",
	gray: "\x1b[90m",
};

function parseFlag(args: readonly string[], flag: string): string | undefined {
	const idx = args.indexOf(flag);
	if (idx !== -1 && args[idx + 1] && !args[idx + 1]!.startsWith("--")) {
		return args[idx + 1];
	}
	return undefined;
}

function loadJdInput(args: readonly string[]): string {
	const jdFile = parseFlag(args, "--jd-file");
	if (jdFile) {
		return readFileSync(resolve(jdFile), "utf8");
	}
	const jdInline = parseFlag(args, "--jd");
	if (jdInline) {
		if (existsSync(resolve(jdInline))) {
			return readFileSync(resolve(jdInline), "utf8");
		}
		const preset = BUILTIN_JD_PRESETS.find((p) => p.id === jdInline);
		return preset ? preset.jdText : jdInline;
	}
	return BUILTIN_JD_PRESETS[0]!.jdText;
}

function printBanner(): void {
	console.log(
		`${ANSI.amber}${ANSI.bold}┌──────────────────────────────────────────────────────────────────────┐${ANSI.reset}`,
	);
	console.log(
		`${ANSI.amber}${ANSI.bold}│  PI GEEK INTERVIEWER · 极客求职 & 源码级模拟面试拷打 Agent (pi-mono) │${ANSI.reset}`,
	);
	console.log(
		`${ANSI.amber}${ANSI.bold}└──────────────────────────────────────────────────────────────────────┘${ANSI.reset}`,
	);
}

function printHelp(): void {
	printBanner();
	console.log(`
用法:
  npm run interview -- <command> [options]

核心命令:
  scan [repoPath]                    深度扫描本地仓库 AST 复杂度热点与 Git 提交演进历史
  align [repoPath] [--jd <text|file>] 解析真实岗位 JD 并对齐仓库源码证据链与被狙击软肋
  grill [repoPath] [--jd <text|file>] 启动终端交互式「源码行级追问拷打循环」（自动持久化盲区）
  blindspots [--status open|all]     查看 SQLite 本地盲区持久化复盘库与艾宾浩斯复习统计
  eval [repoPath] [--out eval.md]    运行 5 项 Benchmark/Eval 评测套件（AST/CallGraph、三档区分度、Harness 防护）
  export [--out retro.md]            导出 Markdown 盲区复盘报告
  serve [--port 4310]                编译并启动 React + TS Web 控制台与流式 API 服务

可选参数:
  --jd <presetId|text|path>          内置预设 (${BUILTIN_JD_PRESETS.map((p) => p.id).join(" | ")}) 或 JD 文本/路径
  --max-rounds <n>                   单场模拟拷打最大轮次（默认 6）
  --db <sqlitePath>                  自定义 SQLite 持久化文件路径
`);
}

async function runInteractiveGrill(targetRepo: string, jdText: string, maxRounds: number, dbPath?: string): Promise<void> {
	printBanner();
	const store = new BlindSpotStore(dbPath ?? resolve(repoRoot, ".pi-interview", "interview-workbench.sqlite"));
	const griller = new InterviewGrillerService(store, { maxRoundsPerSession: maxRounds });

	try {
		const session = await griller.startSession({
			repoPath: targetRepo,
			jdText,
			onProgress: (evt) => {
				if (evt.kind === "status" || evt.kind === "tool_start") {
					console.log(`${ANSI.gray}  › [Pi-Agent] ${evt.text}${ANSI.reset}`);
				}
			},
		});

		console.log(
			`\n${ANSI.cyan}${ANSI.bold}目标仓库:${ANSI.reset} ${session.repoName} (${session.scan.totalFiles} 文件 / ${session.scan.totalLines} 行 / ${session.scan.hotspots.length} 个源码热点)`,
		);
		console.log(
			`${ANSI.cyan}${ANSI.bold}目标岗位:${ANSI.reset} ${session.jdTitle} | JD 匹配度: ${ANSI.amber}${session.alignmentScore}/100${ANSI.reset} | 引擎: ${session.modelLabel}\n`,
		);

		const rl = createInterface({
			input: process.stdin,
			output: process.stdout,
		});

		try {
			let currentDetail = session;
			while (true) {
				const pendingRound = [...currentDetail.rounds].reverse().find((r) => r.userAnswer === null);
				if (!pendingRound) break;

				console.log(
					`${ANSI.amber}${ANSI.bold}══ Round ${pendingRound.roundIndex}/${maxRounds} [${pendingRound.stage.toUpperCase()}] 锚点: ${pendingRound.filePath}:L${pendingRound.startLine}-L${pendingRound.endLine} (${pendingRound.symbolName}) ══${ANSI.reset}`,
				);
				console.log(`${ANSI.gray}${pendingRound.codeSnippet.split("\n").slice(0, 14).join("\n")}${ANSI.reset}\n`);
				console.log(`${ANSI.bold}${pendingRound.question}${ANSI.reset}\n`);
				console.log(`${ANSI.dim}考察意图: ${pendingRound.intent}${ANSI.reset}`);

				const answer = (await rl.question(`\n${ANSI.green}你的回答 (:q 退出本场拷打) > ${ANSI.reset}`)).trim();
				if (!answer || answer === ":q" || answer === "quit" || answer === "exit") {
					console.log(`\n${ANSI.amber}已保存当前面试进度与盲区记录至 ${store.dbPath}${ANSI.reset}`);
					break;
				}

				const outcome = await griller.submitAnswer({
					sessionId: session.id,
					answer,
					onProgress: (evt) => {
						if (evt.kind === "tool_start") {
							console.log(`${ANSI.gray}  › [Pi-Agent] ${evt.text}${ANSI.reset}`);
						}
					},
				});

				const r = outcome.evaluatedRound;
				const scoreColor = (r.score ?? 0) >= 78 ? ANSI.green : (r.score ?? 0) >= 60 ? ANSI.amber : ANSI.red;
				console.log(
					`\n${scoreColor}${ANSI.bold}▶ 本轮得分: ${r.score}/100${ANSI.reset} [原理:${r.dimensions?.accuracy} | 边界:${r.dimensions?.boundary} | 取舍:${r.dimensions?.tradeoff} | 表达:${r.dimensions?.clarity}]`,
				);
				console.log(`${ANSI.bold}面试官点评:${ANSI.reset} ${r.critique}`);
				if (outcome.createdBlindSpot) {
					console.log(
						`${ANSI.red}⚑ 已自动归档 [${outcome.createdBlindSpot.severity}] 盲区至 SQLite 复盘库: ${outcome.createdBlindSpot.title}${ANSI.reset}`,
					);
				}
				console.log("");

				if (outcome.sessionCompleted) {
					const finalSession = store.getSessionDetail(session.id)!;
					console.log(
						`${ANSI.green}${ANSI.bold}★ 本场源码级模拟拷打完成！综合得分: ${finalSession.overallScore}/100。可执行 \`npm run interview -- blindspots\` 或启动 Web 控制台复盘盲区。${ANSI.reset}`,
					);
					break;
				}
				currentDetail = store.getSessionDetail(session.id)!;
			}
		} finally {
			rl.close();
		}
	} finally {
		store.close();
	}
}

async function main(): Promise<void> {
	const argv = process.argv.slice(2);
	const command = argv[0] ?? "help";

	if (command === "help" || command === "--help" || command === "-h") {
		printHelp();
		return;
	}

	if (command === "scan") {
		printBanner();
		const target = argv[1] && !argv[1].startsWith("--") ? resolve(argv[1]) : repoRoot;
		const focusSubpath = parseFlag(argv, "--subpath");
		const report = scanRepository(target, { focusSubpath });
		console.log(
			`\n${ANSI.cyan}${ANSI.bold}仓库:${ANSI.reset} ${report.repoName} (${report.repoPath})\n` +
				`${ANSI.cyan}${ANSI.bold}规模:${ANSI.reset} ${report.totalFiles} 个源码文件, ${report.totalLines} 行代码\n` +
				`${ANSI.cyan}${ANSI.bold}Git :${ANSI.reset} 分支 ${report.gitHistory.headBranch} @ ${report.gitHistory.headCommit} (采样 ${report.gitHistory.totalCommitsSampled} 次提交)\n`,
		);
		console.log(`${ANSI.bold}Top 架构模块:${ANSI.reset}`);
		for (const mod of report.architectureModules.slice(0, 6)) {
			console.log(`  • ${mod.path.padEnd(28)} ${String(mod.fileCount).padStart(3)} files | ${String(mod.lineCount).padStart(6)} lines | exports: ${mod.keyExports.slice(0, 4).join(", ") || "-"}`);
		}
		console.log(`\n${ANSI.bold}Top 面试官高危拷打源码热点 (AST 复杂度 × Git 活跃度):${ANSI.reset}`);
		for (const [idx, spot] of report.hotspots.slice(0, 8).entries()) {
			console.log(
				`  ${idx + 1}. ${ANSI.amber}${spot.filePath}:L${spot.startLine}-L${spot.endLine}${ANSI.reset} (${ANSI.bold}${spot.symbolName}${ANSI.reset}) — Rank ${spot.hotspotRankScore} | 复杂度 ${spot.complexityScore} | Churn ${spot.churnCommits} commits | [${spot.riskTags.join(", ")}]`,
			);
			console.log(`     ${ANSI.gray}↳ 追问切口: ${spot.grillAngles[0]}${ANSI.reset}`);
		}
		return;
	}

	if (command === "align") {
		printBanner();
		const target = argv[1] && !argv[1].startsWith("--") ? resolve(argv[1]) : repoRoot;
		const jdText = loadJdInput(argv);
		const scan = scanRepository(target);
		const alignment = alignJdWithRepo(jdText, scan);
		console.log(`\n${ANSI.cyan}${ANSI.bold}目标岗位:${ANSI.reset} ${alignment.roleTitle} (${alignment.levelHint})`);
		console.log(`${ANSI.cyan}${ANSI.bold}综合匹配:${ANSI.reset} ${ANSI.amber}${ANSI.bold}${alignment.overallScore}/100${ANSI.reset}`);
		console.log(`${ANSI.dim}${alignment.verdictSummary}${ANSI.reset}\n`);

		console.log(`${ANSI.bold}8 维工程能力源码对齐矩阵:${ANSI.reset}`);
		for (const comp of alignment.competencies) {
			const badge =
				comp.status === "strong"
					? `${ANSI.green}[强支撑 ${String(comp.repoScore).padStart(2)}]${ANSI.reset}`
					: comp.status === "partial"
						? `${ANSI.amber}[局部   ${String(comp.repoScore).padStart(2)}]${ANSI.reset}`
						: `${ANSI.red}[缺口   ${String(comp.repoScore).padStart(2)}]${ANSI.reset}`;
			const anchor = comp.evidence[0]
				? `${comp.evidence[0].filePath}:L${comp.evidence[0].startLine}`
				: "无直接源码锚点";
			console.log(`  ${badge} ${comp.label.padEnd(24)} | 代表证据: ${anchor}`);
		}

		if (alignment.vulnerabilityWarnings.length > 0) {
			console.log(`\n${ANSI.red}${ANSI.bold}面试官重点狙击软肋预警:${ANSI.reset}`);
			for (const warn of alignment.vulnerabilityWarnings) {
				console.log(`  ⚠ ${warn}`);
			}
		}
		return;
	}

	if (command === "grill") {
		const target = argv[1] && !argv[1].startsWith("--") ? resolve(argv[1]) : repoRoot;
		const jdText = loadJdInput(argv);
		const maxRounds = Number.parseInt(parseFlag(argv, "--max-rounds") ?? "6", 10) || 6;
		const dbPath = parseFlag(argv, "--db");
		await runInteractiveGrill(target, jdText, maxRounds, dbPath);
		return;
	}

	if (command === "blindspots" || command === "review") {
		printBanner();
		const dbPath = parseFlag(argv, "--db") ?? resolve(repoRoot, ".pi-interview", "interview-workbench.sqlite");
		const statusFilter = (parseFlag(argv, "--status") ?? "all") as "open" | "reviewing" | "mastered" | "all";
		const store = new BlindSpotStore(dbPath);
		try {
			const analytics = store.getBlindSpotAnalytics();
			const spots = store.listBlindSpots({ masteryStatus: statusFilter });
			console.log(
				`\n${ANSI.cyan}${ANSI.bold}SQLite 盲区持久化库:${ANSI.reset} ${store.dbPath}\n` +
					`总计 ${analytics.totalCount} 条 | 待攻克(Open): ${ANSI.red}${analytics.openCount}${ANSI.reset} (含 P0: ${analytics.p0OpenCount}) | 复盘中: ${ANSI.amber}${analytics.reviewingCount}${ANSI.reset} | 已掌握: ${ANSI.green}${analytics.masteredCount}${ANSI.reset} (${analytics.masteryRate}%)\n`,
			);
			if (spots.length === 0) {
				console.log(`${ANSI.gray}当前筛选条件下暂无盲区记录。可先执行 \`npm run interview -- grill\` 或通过 Web 控制台开启模拟拷打。${ANSI.reset}`);
			} else {
				for (const [idx, spot] of spots.entries()) {
					console.log(
						`  ${idx + 1}. [${spot.severity}] [${spot.masteryStatus.toUpperCase()}] ${ANSI.bold}${spot.title}${ANSI.reset}`,
					);
					console.log(`     锚点: ${ANSI.amber}${spot.filePath}:L${spot.startLine}-L${spot.endLine}${ANSI.reset} | 暴露短板: ${spot.candidateGap}`);
				}
			}
		} finally {
			store.close();
		}
		return;
	}

	if (command === "eval") {
		printBanner();
		const target = argv[1] && !argv[1].startsWith("--") ? resolve(argv[1]) : appDir;
		const outFile = parseFlag(argv, "--out");
		const report = await runInterviewBenchmark({ targetRepo: target });
		const md = formatBenchmarkMarkdown(report);
		console.log(`\n${md}`);
		if (outFile) {
			const absOut = resolve(outFile);
			writeFileSync(absOut, md, "utf8");
			console.log(`${ANSI.green}评测报告已写入: ${absOut}${ANSI.reset}`);
		}
		if (report.passedCases < report.totalCases) {
			process.exitCode = 1;
		}
		return;
	}

	if (command === "export") {
		const dbPath = parseFlag(argv, "--db") ?? resolve(repoRoot, ".pi-interview", "interview-workbench.sqlite");
		const outPath = resolve(parseFlag(argv, "--out") ?? "pi-interview-retro.md");
		const store = new BlindSpotStore(dbPath);
		try {
			const md = store.exportMarkdownReport();
			writeFileSync(outPath, md, "utf8");
			console.log(`${ANSI.green}已导出盲区复盘报告至: ${outPath}${ANSI.reset}`);
		} finally {
			store.close();
		}
		return;
	}

	if (command === "serve") {
		printBanner();
		const port = Number.parseInt(parseFlag(argv, "--port") ?? process.env.PORT ?? "4310", 10) || 4310;
		const dbPath = parseFlag(argv, "--db");
		await buildWebBundle();
		const handle = await startWorkbenchServer({ port, dbPath });
		console.log(`\n${ANSI.green}${ANSI.bold}✓ React + TS 极客面试工作台已启动:${ANSI.reset} ${ANSI.cyan}${handle.url}${ANSI.reset}`);
		console.log(`${ANSI.gray}  SQLite 盲区持久化路径: ${handle.store.dbPath}${ANSI.reset}`);
		console.log(`${ANSI.gray}  按 Ctrl+C 停止服务${ANSI.reset}\n`);
		return;
	}

	console.error(`${ANSI.red}未知命令: ${command}${ANSI.reset}`);
	printHelp();
	process.exitCode = 1;
}

main().catch((err) => {
	console.error("Pi Geek Interviewer CLI error:", err);
	process.exitCode = 1;
});
