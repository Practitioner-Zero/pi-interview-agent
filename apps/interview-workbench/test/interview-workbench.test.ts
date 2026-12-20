// End-to-end unit and integration tests for Pi Geek Interviewer (Scanner, JD Aligner, Pi-Agent Griller, SQLite Vault, REST/SSE Server).

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildWebBundle } from "../scripts/build-web.ts";
import { BlindSpotStore } from "../src/blindspot-store.ts";
import { runInterviewBenchmark } from "../src/eval-benchmark.ts";
import { InterviewGrillerService } from "../src/griller-agent.ts";
import { alignJdWithRepo, BUILTIN_JD_PRESETS } from "../src/jd-aligner.ts";
import { readRepoLineWindow, scanRepository } from "../src/repo-scanner.ts";
import { type ServerHandle, startWorkbenchServer } from "../src/server.ts";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(appRoot, "../..");
const piAgentPkgDir = resolve(repoRoot, "packages/agent");

describe("Pi Geek Interviewer Workbench", () => {
	let activeServer: ServerHandle | null = null;

	afterEach(async () => {
		if (activeServer) {
			await activeServer.close();
			activeServer = null;
		}
	});

	it("scans real TypeScript AST hotspots and Git commit history with path-traversal protection", () => {
		const report = scanRepository(repoRoot, {
			focusSubpath: "packages/agent",
			maxFiles: 40,
			maxHotspots: 10,
		});

		expect(report.parserEngine).toBe("ts7-native-ast");
		expect(report.callGraph.totalSymbols).toBeGreaterThan(5);
		expect(report.callGraph.crossFileEdges).toBeGreaterThan(0);
		expect(report.totalFiles).toBeGreaterThan(2);
		expect(report.totalLines).toBeGreaterThan(200);
		expect(report.gitHistory.isGitRepo).toBe(true);
		expect(report.hotspots.length).toBeGreaterThan(0);

		const topSpot = report.hotspots[0]!;
		expect(topSpot.filePath).toContain("packages/agent/");
		expect(topSpot.startLine).toBeGreaterThanOrEqual(1);
		expect(topSpot.endLine).toBeGreaterThan(topSpot.startLine);
		expect(topSpot.snippet).toContain(`L`);
		expect(topSpot.grillAngles.length).toBeGreaterThan(0);

		const window = readRepoLineWindow(repoRoot, topSpot.filePath, topSpot.startLine, topSpot.startLine + 8);
		expect(window.snippet).toContain("|");

		expect(() => readRepoLineWindow(piAgentPkgDir, "../../package.json", 1, 5)).toThrow(/outside repository boundary/);
	});

	it("parses real Job Descriptions and aligns 8 competency dimensions against repository evidence", () => {
		const scan = scanRepository(repoRoot, { focusSubpath: "apps/interview-workbench", maxFiles: 30 });
		const preset = BUILTIN_JD_PRESETS[0]!;
		const alignment = alignJdWithRepo(preset.jdText, scan);

		expect(alignment.roleTitle).toContain("AI Agent");
		expect(alignment.overallScore).toBeGreaterThan(40);
		expect(alignment.competencies).toHaveLength(8);
		expect(alignment.grillTargets.length).toBeGreaterThan(0);

		const agentCompetency = alignment.competencies.find((c) => c.id === "agent-llm-runtime");
		expect(agentCompetency?.requiredByJd).toBe(true);
		expect(agentCompetency?.evidence.length).toBeGreaterThan(0);
	});

	it("executes multi-round source-line grilling through @earendil-works/pi-agent-core and persists blind spots to SQLite", async () => {
		const store = new BlindSpotStore(":memory:");
		try {
			const griller = new InterviewGrillerService(store, { maxRoundsPerSession: 3 });
			griller.updateRuntimeConfig({ mode: "ast-deterministic" });

			const toolEvents: string[] = [];
			const session = await griller.startSession({
				repoPath: piAgentPkgDir,
				jdText: BUILTIN_JD_PRESETS[0]!.jdText,
				onProgress: (e) => {
					if (e.kind === "tool_start" && e.toolName) toolEvents.push(e.toolName);
				},
			});

			expect(session.rounds).toHaveLength(1);
			expect(toolEvents).toContain("read_repo_lines");
			expect(session.rounds[0]!.stage).toBe("probe");
			expect(session.rounds[0]!.toolTraces.length).toBeGreaterThanOrEqual(2);

			// Round 1: Submit a shallow, evasive answer that echoes buzzwords -> must still score < 50 & capture P0 blind spot
			const r1Outcome = await griller.submitAnswer({
				sessionId: session.id,
				answer: "不太清楚并发竞争和异常回滚的细节，没考虑过内存泄漏，大概就是顺序调用一下函数吧。",
			});

			expect(r1Outcome.evaluatedRound.score).toBeLessThan(50);
			expect(r1Outcome.createdBlindSpot).not.toBeNull();
			expect(r1Outcome.createdBlindSpot!.severity).toBe("P0");
			expect(r1Outcome.nextRound).not.toBeNull();
			expect(r1Outcome.nextRound!.stage).toBe("follow_up_depth");
			expect(r1Outcome.nextRound!.filePath).toBe(session.rounds[0]!.filePath);

			const spotsAfterR1 = store.listBlindSpots();
			expect(spotsAfterR1).toHaveLength(1);
			expect(spotsAfterR1[0]!.masteryStatus).toBe("open");

			// Round 2: Submit a deep source-anchored technical answer with mechanism, boundary, and trade-off
			const r2 = r1Outcome.nextRound!;
			const r2Outcome = await griller.submitAnswer({
				sessionId: session.id,
				answer: [
					`1. 在 ${r2.filePath} (L${r2.startLine}-L${r2.endLine}) 的 \`${r2.symbolName}\` 实现中，核心通过 PendingMessageQueue 与事件流驱动异步 await 状态演进。`,
					`2. 边界与异常处理上，通过 AbortController / AbortSignal 透传中断信号，在 try/finally 中清理 activeRun 防止并发重入和内存泄漏，并对队列 drain 做幂等保护。`,
					`3. 架构取舍上，相比每次复制全量不可变快照，当前可变状态封装牺牲了跨线程共享能力，但换取了高频流式 token 推送时的低分配开销与确定性延迟。`,
				].join("\n"),
			});

			expect(r2Outcome.evaluatedRound.score).toBeGreaterThanOrEqual(78);

			// Update blind spot mastery via spaced-repetition check-in
			const spotId = spotsAfterR1[0]!.id;
			const updatedSpot = store.updateBlindSpotReview(spotId, {
				masteryStatus: "mastered",
				confidenceLevel: 5,
				userNotes: "已结合源码补齐了 AbortSignal 取消与队列重入单元测试。",
			});
			expect(updatedSpot.masteryStatus).toBe("mastered");
			expect(updatedSpot.reviewCount).toBe(1);
			expect(updatedSpot.userNotes).toContain("AbortSignal");

			const analytics = store.getBlindSpotAnalytics();
			expect(analytics.masteredCount).toBe(1);
			expect(analytics.masteryRate).toBe(100);

			const md = store.exportMarkdownReport(session.id);
			expect(md).toContain("极客求职 & 源码级模拟面试盲区复盘报告");
			expect(md).toContain("AbortSignal");
		} finally {
			store.close();
		}
	});

	it("serves bundled React console and streams SSE grading events over HTTP", async () => {
		await buildWebBundle();
		activeServer = await startWorkbenchServer({
			port: 0,
			dbPath: ":memory:",
		});
		activeServer.griller.updateRuntimeConfig({ mode: "ast-deterministic" });

		const healthRes = await fetch(`${activeServer.url}/api/health`);
		expect(healthRes.status).toBe(200);
		const health = (await healthRes.json()) as { ok: boolean };
		expect(health.ok).toBe(true);

		const htmlRes = await fetch(`${activeServer.url}/`);
		expect(htmlRes.status).toBe(200);
		const htmlText = await htmlRes.text();
		expect(htmlText).toContain("CodeGrill");

		const createRes = await fetch(`${activeServer.url}/api/sessions`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				repoPath: piAgentPkgDir,
				jdText: BUILTIN_JD_PRESETS[1]!.jdText,
			}),
		});
		expect(createRes.status).toBe(201);
		const created = (await createRes.json()) as { session: { id: string } };

		const sseRes = await fetch(`${activeServer.url}/api/sessions/${created.session.id}/answer?stream=1`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ answer: "不太熟，没考虑过并发失败回滚。" }),
		});
		expect(sseRes.status).toBe(200);
		const sseBody = await sseRes.text();
		expect(sseBody).toContain("event: progress");
		expect(sseBody).toContain("event: complete");

		const vaultRes = await fetch(`${activeServer.url}/api/blindspots`);
		const vault = (await vaultRes.json()) as { blindSpots: unknown[] };
		expect(vault.blindSpots.length).toBeGreaterThanOrEqual(1);

		const telRes = await fetch(`${activeServer.url}/api/telemetry`);
		expect(telRes.status).toBe(200);
		const tel = (await telRes.json()) as { telemetry: { totalSpans: number; roundsEvaluated: number } };
		expect(tel.telemetry.totalSpans).toBeGreaterThanOrEqual(2);
		expect(tel.telemetry.roundsEvaluated).toBeGreaterThanOrEqual(1);

		// Local directory browser API
		const fsRes = await fetch(`${activeServer.url}/api/fs/list?dir=${encodeURIComponent(appRoot)}`);
		expect(fsRes.status).toBe(200);
		const fsData = (await fsRes.json()) as { currentPath: string; entries: { name: string }[] };
		expect(fsData.currentPath).toContain("interview-workbench");
		expect(fsData.entries.some((e) => e.name === "src")).toBe(true);

		// Custom JD Preset create / list / delete persistence
		const createJdRes = await fetch(`${activeServer.url}/api/jd-presets`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				title: "Go 分布式存储工程师 (P7)",
				companyStyle: "云厂商内核团队",
				jdText: "熟悉 Raft 一致性、高并发锁优化与分布式故障恢复。",
			}),
		});
		expect(createJdRes.status).toBe(201);
		const createdJd = (await createJdRes.json()) as {
			preset: { id: string; title: string; isCustom?: boolean };
			jdPresets: { id: string }[];
		};
		expect(createdJd.preset.isCustom).toBe(true);
		expect(createdJd.jdPresets.some((p) => p.id === createdJd.preset.id)).toBe(true);

		const delJdRes = await fetch(`${activeServer.url}/api/jd-presets/${createdJd.preset.id}`, {
			method: "DELETE",
		});
		expect(delJdRes.status).toBe(200);
		const delJd = (await delJdRes.json()) as { deleted: boolean; jdPresets: { id: string }[] };
		expect(delJd.deleted).toBe(true);
		expect(delJd.jdPresets.some((p) => p.id === createdJd.preset.id)).toBe(false);
	});

	it("passes all 5 Benchmark/Eval cases (AST CallGraph, 3-tier grading separation, Harness guards & telemetry)", async () => {
		const bench = await runInterviewBenchmark({ targetRepo: appRoot, forceOffline: true });
		expect(bench.passedCases).toBe(bench.totalCases);
		expect(bench.passRate).toBe(100);
		expect(bench.scoreSeparation).toBeGreaterThanOrEqual(25);
		expect(bench.telemetry.toolCallsBlocked).toBeGreaterThanOrEqual(1);
		expect(bench.telemetry.secretsRedacted).toBeGreaterThanOrEqual(2);
	});
});
