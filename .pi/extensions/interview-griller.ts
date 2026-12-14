// Auto-discovered Pi Coding Agent extension exposing source-level interview grilling inside `pi` CLI.

import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { BlindSpotStore } from "../../apps/interview-workbench/src/blindspot-store.ts";
import { alignJdWithRepo, BUILTIN_JD_PRESETS } from "../../apps/interview-workbench/src/jd-aligner.ts";
import { scanRepository } from "../../apps/interview-workbench/src/repo-scanner.ts";

export default function registerInterviewGrillerExtension(pi: ExtensionAPI): void {
	pi.registerTool({
		name: "interview_repo_scan",
		label: "Scan Repo Source & Git Interview Hotspots",
		description:
			"Deep-scan a local repository's TypeScript/code AST complexity hotspots and Git commit churn to prepare line-anchored technical interview grilling targets.",
		parameters: Type.Object({
			repoPath: Type.Optional(Type.String({ description: "Target repository path (defaults to current cwd)" })),
			maxHotspots: Type.Optional(Type.Number({ description: "Max hotspots to return (default 10)" })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const target = params.repoPath ? resolve(ctx.cwd, params.repoPath) : ctx.cwd;
			const report = scanRepository(target, { maxHotspots: params.maxHotspots ?? 10 });
			const summary = [
				`Repository: ${report.repoName} (${report.totalFiles} files, ${report.totalLines} lines, Git ${report.gitHistory.headBranch}@${report.gitHistory.headCommit})`,
				`Top Source Grilling Hotspots:`,
				...report.hotspots.map(
					(h, i) =>
						`${i + 1}. ${h.filePath}:L${h.startLine}-L${h.endLine} (${h.symbolName}) [score=${h.hotspotRankScore}, churn=${h.churnCommits}, risks=${h.riskTags.join(",")}]\n   Angle: ${h.grillAngles[0] ?? ""}`,
				),
			].join("\n");
			return {
				content: [{ type: "text", text: summary }],
				details: { repoName: report.repoName, hotspotCount: report.hotspots.length },
			};
		},
	});

	pi.registerTool({
		name: "interview_jd_align",
		label: "Align Job Description Against Repo Source Evidence",
		description:
			"Parse a real Job Description (JD) and align its 8 engineering competency dimensions against local repository source lines, exposing resume proof anchors and interview vulnerability gaps.",
		parameters: Type.Object({
			jdText: Type.String({ description: "Raw Job Description text or preset ID" }),
			repoPath: Type.Optional(Type.String({ description: "Target repository path (defaults to current cwd)" })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const target = params.repoPath ? resolve(ctx.cwd, params.repoPath) : ctx.cwd;
			const preset = BUILTIN_JD_PRESETS.find((p) => p.id === params.jdText.trim());
			const scan = scanRepository(target, { maxHotspots: 16 });
			const report = alignJdWithRepo(preset ? preset.jdText : params.jdText, scan);
			const text = [
				`Role: ${report.roleTitle} (${report.levelHint}) — Overall Alignment: ${report.overallScore}/100`,
				report.verdictSummary,
				`Top Grilling Targets:`,
				...report.grillTargets
					.slice(0, 5)
					.map(
						(t, idx) =>
							`${idx + 1}. [${t.priority}] ${t.hotspot.filePath}:L${t.hotspot.startLine}-L${t.hotspot.endLine} (${t.hotspot.symbolName}) — ${t.openingAngle}`,
					),
			].join("\n");
			return {
				content: [{ type: "text", text }],
				details: { overallScore: report.overallScore, roleTitle: report.roleTitle },
			};
		},
	});

	pi.registerCommand("blindspots", {
		description: "Show persisted interview blind spots from SQLite review vault",
		handler: async (_args, ctx) => {
			const dbPath = resolve(ctx.cwd, ".pi-interview", "interview-workbench.sqlite");
			const store = new BlindSpotStore(dbPath);
			try {
				const stats = store.getBlindSpotAnalytics();
				ctx.ui.notify(
					`Blind Spots: total=${stats.totalCount}, open=${stats.openCount} (P0=${stats.p0OpenCount}), reviewing=${stats.reviewingCount}, mastered=${stats.masteredCount} (${stats.masteryRate}%)`,
					"info",
				);
			} finally {
				store.close();
			}
		},
	});
}
