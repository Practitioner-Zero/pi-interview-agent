// SQLite persistence engine (Node 24 built-in node:sqlite) for interview sessions, rounds, and blind-spot spaced repetition.

import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
	AgentToolTrace,
	AnswerDimensionScores,
	BlindSpotAnalytics,
	BlindSpotRecord,
	BlindSpotSeverity,
	EngineMode,
	GrillStage,
	InterviewRoundRecord,
	InterviewSessionDetail,
	InterviewSessionSummary,
	JdAlignmentReport,
	JdPreset,
	MasteryStatus,
	RepoScanReport,
} from "./types.ts";

export interface CreateSessionInput {
	readonly repoPath: string;
	readonly repoName: string;
	readonly jdTitle: string;
	readonly jdRaw: string;
	readonly alignmentScore: number;
	readonly mode: EngineMode;
	readonly modelLabel: string;
	readonly scan: RepoScanReport;
	readonly alignment: JdAlignmentReport;
}

export interface CreateRoundInput {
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
	readonly toolTraces?: readonly AgentToolTrace[];
}

export interface CompleteRoundInput {
	readonly roundId: string;
	readonly userAnswer: string;
	readonly score: number;
	readonly dimensions: AnswerDimensionScores;
	readonly critique: string;
	readonly followUpAction: "escalate_same_hotspot" | "advance_next_hotspot" | "completed";
	readonly referencePoints: readonly string[];
	readonly toolTraces: readonly AgentToolTrace[];
}

export interface CreateBlindSpotInput {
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
}

export interface UpdateBlindSpotReviewInput {
	readonly masteryStatus?: MasteryStatus;
	readonly confidenceLevel?: number;
	readonly userNotes?: string;
}

export interface BlindSpotFilter {
	readonly masteryStatus?: MasteryStatus | "all";
	readonly severity?: BlindSpotSeverity | "all";
	readonly repoName?: string;
	readonly search?: string;
}

interface SessionRow {
	id: string;
	repo_path: string;
	repo_name: string;
	jd_title: string;
	jd_raw: string;
	alignment_score: number;
	mode: EngineMode;
	model_label: string;
	status: "active" | "completed";
	overall_score: number | null;
	scan_json: string;
	alignment_json: string;
	created_at: string;
	updated_at: string;
	round_count?: number;
	answered_count?: number;
}

interface RoundRow {
	id: string;
	session_id: string;
	round_index: number;
	target_index: number;
	stage: GrillStage;
	file_path: string;
	symbol_name: string;
	start_line: number;
	end_line: number;
	code_snippet: string;
	question: string;
	intent: string;
	user_answer: string | null;
	score: number | null;
	dimensions_json: string | null;
	critique: string | null;
	follow_up_action: "escalate_same_hotspot" | "advance_next_hotspot" | "completed" | null;
	reference_points_json: string;
	tool_traces_json: string;
	created_at: string;
	answered_at: string | null;
}

interface BlindSpotRow {
	id: string;
	session_id: string;
	round_id: string;
	repo_name: string;
	repo_path: string;
	file_path: string;
	symbol_name: string;
	start_line: number;
	end_line: number;
	code_snippet: string;
	category: string;
	severity: BlindSpotSeverity;
	title: string;
	question_summary: string;
	candidate_gap: string;
	root_cause: string;
	repair_guide: string;
	reference_answer: string;
	mastery_status: MasteryStatus;
	review_count: number;
	confidence_level: number;
	user_notes: string;
	next_review_at: string;
	created_at: string;
	updated_at: string;
}

function computeNextReviewIso(status: MasteryStatus, reviewCount: number): string {
	// Spaced-repetition interval in hours (Ebbinghaus curve approximation).
	const hours =
		status === "mastered"
			? Math.min(24 * 30, 24 * 7 * Math.max(1, reviewCount))
			: status === "reviewing"
				? Math.min(24 * 7, 12 * Math.pow(2, Math.min(4, reviewCount)))
				: 4;
	return new Date(Date.now() + hours * 3_600_000).toISOString();
}

/** Persistent SQLite vault for interview grilling sessions and candidate blind spots. */
export class BlindSpotStore {
	private readonly db: DatabaseSync;
	public readonly dbPath: string;

	constructor(dbFilePath = resolve(process.cwd(), ".pi-interview", "interview-workbench.sqlite")) {
		this.dbPath = dbFilePath === ":memory:" ? ":memory:" : resolve(dbFilePath);
		if (this.dbPath !== ":memory:") {
			mkdirSync(dirname(this.dbPath), { recursive: true });
		}
		this.db = new DatabaseSync(this.dbPath);
		this.initSchema();
	}

	private initSchema(): void {
		this.db.exec(`
			PRAGMA journal_mode = WAL;
			PRAGMA foreign_keys = ON;

			CREATE TABLE IF NOT EXISTS sessions (
				id TEXT PRIMARY KEY,
				repo_path TEXT NOT NULL,
				repo_name TEXT NOT NULL,
				jd_title TEXT NOT NULL,
				jd_raw TEXT NOT NULL,
				alignment_score INTEGER NOT NULL,
				mode TEXT NOT NULL,
				model_label TEXT NOT NULL,
				status TEXT NOT NULL DEFAULT 'active',
				overall_score INTEGER,
				scan_json TEXT NOT NULL,
				alignment_json TEXT NOT NULL,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);

			CREATE TABLE IF NOT EXISTS rounds (
				id TEXT PRIMARY KEY,
				session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
				round_index INTEGER NOT NULL,
				target_index INTEGER NOT NULL,
				stage TEXT NOT NULL,
				file_path TEXT NOT NULL,
				symbol_name TEXT NOT NULL,
				start_line INTEGER NOT NULL,
				end_line INTEGER NOT NULL,
				code_snippet TEXT NOT NULL,
				question TEXT NOT NULL,
				intent TEXT NOT NULL,
				user_answer TEXT,
				score INTEGER,
				dimensions_json TEXT,
				critique TEXT,
				follow_up_action TEXT,
				reference_points_json TEXT NOT NULL DEFAULT '[]',
				tool_traces_json TEXT NOT NULL DEFAULT '[]',
				created_at TEXT NOT NULL,
				answered_at TEXT
			);

			CREATE TABLE IF NOT EXISTS blind_spots (
				id TEXT PRIMARY KEY,
				session_id TEXT NOT NULL,
				round_id TEXT NOT NULL,
				repo_name TEXT NOT NULL,
				repo_path TEXT NOT NULL,
				file_path TEXT NOT NULL,
				symbol_name TEXT NOT NULL,
				start_line INTEGER NOT NULL,
				end_line INTEGER NOT NULL,
				code_snippet TEXT NOT NULL,
				category TEXT NOT NULL,
				severity TEXT NOT NULL,
				title TEXT NOT NULL,
				question_summary TEXT NOT NULL,
				candidate_gap TEXT NOT NULL,
				root_cause TEXT NOT NULL,
				repair_guide TEXT NOT NULL,
				reference_answer TEXT NOT NULL,
				mastery_status TEXT NOT NULL DEFAULT 'open',
				review_count INTEGER NOT NULL DEFAULT 0,
				confidence_level INTEGER NOT NULL DEFAULT 1,
				user_notes TEXT NOT NULL DEFAULT '',
				next_review_at TEXT NOT NULL,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);

			CREATE TABLE IF NOT EXISTS jd_presets (
				id TEXT PRIMARY KEY,
				title TEXT NOT NULL,
				company_style TEXT NOT NULL DEFAULT '',
				level TEXT NOT NULL DEFAULT 'Senior',
				jd_text TEXT NOT NULL,
				created_at TEXT NOT NULL
			);

			CREATE INDEX IF NOT EXISTS idx_rounds_session ON rounds(session_id, round_index);
			CREATE INDEX IF NOT EXISTS idx_blind_spots_status ON blind_spots(mastery_status, severity, updated_at DESC);
		`);
	}

	close(): void {
		this.db.close();
	}

	createSession(input: CreateSessionInput): string {
		const id = randomUUID();
		const now = new Date().toISOString();
		this.db
			.prepare(
				`INSERT INTO sessions (
					id, repo_path, repo_name, jd_title, jd_raw, alignment_score,
					mode, model_label, status, overall_score, scan_json, alignment_json, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?, ?)`,
			)
			.run(
				id,
				input.repoPath,
				input.repoName,
				input.jdTitle,
				input.jdRaw,
				input.alignmentScore,
				input.mode,
				input.modelLabel,
				JSON.stringify(input.scan),
				JSON.stringify(input.alignment),
				now,
				now,
			);
		return id;
	}

	createRound(input: CreateRoundInput): InterviewRoundRecord {
		const id = randomUUID();
		const now = new Date().toISOString();
		const traces = input.toolTraces ?? [];
		this.db
			.prepare(
				`INSERT INTO rounds (
					id, session_id, round_index, target_index, stage, file_path, symbol_name,
					start_line, end_line, code_snippet, question, intent, tool_traces_json, created_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				id,
				input.sessionId,
				input.roundIndex,
				input.targetIndex,
				input.stage,
				input.filePath,
				input.symbolName,
				input.startLine,
				input.endLine,
				input.codeSnippet,
				input.question,
				input.intent,
				JSON.stringify(traces),
				now,
			);
		this.touchSession(input.sessionId);
		return this.getRoundById(id)!;
	}

	completeRound(input: CompleteRoundInput): InterviewRoundRecord {
		const existing = this.getRoundById(input.roundId);
		if (!existing) throw new Error(`Round not found: ${input.roundId}`);
		const now = new Date().toISOString();
		const mergedTraces = [...existing.toolTraces, ...input.toolTraces];
		this.db
			.prepare(
				`UPDATE rounds SET
					user_answer = ?,
					score = ?,
					dimensions_json = ?,
					critique = ?,
					follow_up_action = ?,
					reference_points_json = ?,
					tool_traces_json = ?,
					answered_at = ?
				WHERE id = ?`,
			)
			.run(
				input.userAnswer,
				input.score,
				JSON.stringify(input.dimensions),
				input.critique,
				input.followUpAction,
				JSON.stringify(input.referencePoints),
				JSON.stringify(mergedTraces),
				now,
				input.roundId,
			);

		this.recalculateSessionScore(existing.sessionId, input.followUpAction === "completed");
		return this.getRoundById(input.roundId)!;
	}

	private touchSession(sessionId: string): void {
		this.db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(new Date().toISOString(), sessionId);
	}

	private recalculateSessionScore(sessionId: string, markCompleted: boolean): void {
		const rounds = this.listSessionRounds(sessionId).filter((r) => r.score !== null);
		const avg =
			rounds.length > 0 ? Math.round(rounds.reduce((sum, r) => sum + (r.score ?? 0), 0) / rounds.length) : null;
		const now = new Date().toISOString();
		if (markCompleted) {
			this.db
				.prepare(`UPDATE sessions SET overall_score = ?, status = 'completed', updated_at = ? WHERE id = ?`)
				.run(avg, now, sessionId);
		} else {
			this.db.prepare(`UPDATE sessions SET overall_score = ?, updated_at = ? WHERE id = ?`).run(avg, now, sessionId);
		}
	}

	getRoundById(roundId: string): InterviewRoundRecord | null {
		const row = this.db.prepare(`SELECT * FROM rounds WHERE id = ?`).get(roundId) as RoundRow | undefined;
		return row ? this.mapRoundRow(row) : null;
	}

	listSessionRounds(sessionId: string): InterviewRoundRecord[] {
		const rows = this.db
			.prepare(`SELECT * FROM rounds WHERE session_id = ? ORDER BY round_index ASC`)
			.all(sessionId) as unknown as RoundRow[];
		return rows.map((r) => this.mapRoundRow(r));
	}

	listSessions(limit = 30): InterviewSessionSummary[] {
		const rows = this.db
			.prepare(
				`SELECT
					s.*,
					(SELECT COUNT(*) FROM rounds r WHERE r.session_id = s.id) AS round_count,
					(SELECT COUNT(*) FROM rounds r WHERE r.session_id = s.id AND r.user_answer IS NOT NULL) AS answered_count
				FROM sessions s
				ORDER BY s.updated_at DESC
				LIMIT ?`,
			)
			.all(limit) as unknown as SessionRow[];
		return rows.map((row) => ({
			id: row.id,
			repoPath: row.repo_path,
			repoName: row.repo_name,
			jdTitle: row.jd_title,
			alignmentScore: row.alignment_score,
			mode: row.mode,
			modelLabel: row.model_label,
			status: row.status,
			overallScore: row.overall_score,
			roundCount: Number(row.round_count ?? 0),
			answeredCount: Number(row.answered_count ?? 0),
			createdAt: row.created_at,
			updatedAt: row.updated_at,
		}));
	}

	getSessionDetail(sessionId: string): InterviewSessionDetail | null {
		const row = this.db
			.prepare(
				`SELECT
					s.*,
					(SELECT COUNT(*) FROM rounds r WHERE r.session_id = s.id) AS round_count,
					(SELECT COUNT(*) FROM rounds r WHERE r.session_id = s.id AND r.user_answer IS NOT NULL) AS answered_count
				FROM sessions s
				WHERE s.id = ?`,
			)
			.get(sessionId) as SessionRow | undefined;
		if (!row) return null;
		const rounds = this.listSessionRounds(sessionId);
		return {
			id: row.id,
			repoPath: row.repo_path,
			repoName: row.repo_name,
			jdTitle: row.jd_title,
			jdRaw: row.jd_raw,
			alignmentScore: row.alignment_score,
			mode: row.mode,
			modelLabel: row.model_label,
			status: row.status,
			overallScore: row.overall_score,
			roundCount: Number(row.round_count ?? rounds.length),
			answeredCount: Number(row.answered_count ?? 0),
			createdAt: row.created_at,
			updatedAt: row.updated_at,
			scan: JSON.parse(row.scan_json) as RepoScanReport,
			alignment: JSON.parse(row.alignment_json) as JdAlignmentReport,
			rounds,
		};
	}

	createBlindSpot(input: CreateBlindSpotInput): BlindSpotRecord {
		const id = randomUUID();
		const now = new Date().toISOString();
		const nextReviewAt = computeNextReviewIso("open", 0);
		this.db
			.prepare(
				`INSERT INTO blind_spots (
					id, session_id, round_id, repo_name, repo_path, file_path, symbol_name,
					start_line, end_line, code_snippet, category, severity, title,
					question_summary, candidate_gap, root_cause, repair_guide, reference_answer,
					mastery_status, review_count, confidence_level, user_notes, next_review_at, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 0, 1, '', ?, ?, ?)`,
			)
			.run(
				id,
				input.sessionId,
				input.roundId,
				input.repoName,
				input.repoPath,
				input.filePath,
				input.symbolName,
				input.startLine,
				input.endLine,
				input.codeSnippet,
				input.category,
				input.severity,
				input.title,
				input.questionSummary,
				input.candidateGap,
				input.rootCause,
				input.repairGuide,
				input.referenceAnswer,
				nextReviewAt,
				now,
				now,
			);
		return this.getBlindSpotById(id)!;
	}

	getBlindSpotById(id: string): BlindSpotRecord | null {
		const row = this.db.prepare(`SELECT * FROM blind_spots WHERE id = ?`).get(id) as BlindSpotRow | undefined;
		return row ? this.mapBlindSpotRow(row) : null;
	}

	listBlindSpots(filter: BlindSpotFilter = {}): BlindSpotRecord[] {
		const clauses: string[] = [];
		const params: (string | number)[] = [];

		if (filter.masteryStatus && filter.masteryStatus !== "all") {
			clauses.push("mastery_status = ?");
			params.push(filter.masteryStatus);
		}
		if (filter.severity && filter.severity !== "all") {
			clauses.push("severity = ?");
			params.push(filter.severity);
		}
		if (filter.repoName && filter.repoName.trim()) {
			clauses.push("repo_name = ?");
			params.push(filter.repoName.trim());
		}
		if (filter.search && filter.search.trim()) {
			const q = `%${filter.search.trim()}%`;
			clauses.push("(title LIKE ? OR file_path LIKE ? OR symbol_name LIKE ? OR candidate_gap LIKE ? OR category LIKE ?)");
			params.push(q, q, q, q, q);
		}

		const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
		const rows = this.db
			.prepare(
				`SELECT * FROM blind_spots ${whereSql}
				ORDER BY
					CASE mastery_status WHEN 'open' THEN 0 WHEN 'reviewing' THEN 1 ELSE 2 END ASC,
					CASE severity WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 ELSE 2 END ASC,
					updated_at DESC`,
			)
			.all(...params) as unknown as BlindSpotRow[];

		return rows.map((row) => this.mapBlindSpotRow(row));
	}

	updateBlindSpotReview(id: string, update: UpdateBlindSpotReviewInput): BlindSpotRecord {
		const existing = this.getBlindSpotById(id);
		if (!existing) throw new Error(`Blind spot not found: ${id}`);

		const nextStatus = update.masteryStatus ?? existing.masteryStatus;
		const nextConfidence =
			update.confidenceLevel !== undefined
				? Math.max(1, Math.min(5, Math.round(update.confidenceLevel)))
				: nextStatus === "mastered"
					? Math.max(existing.confidenceLevel, 4)
					: existing.confidenceLevel;
		const nextNotes = update.userNotes !== undefined ? update.userNotes : existing.userNotes;
		const statusChangedOrReviewed = update.masteryStatus !== undefined || update.confidenceLevel !== undefined;
		const nextReviewCount = statusChangedOrReviewed ? existing.reviewCount + 1 : existing.reviewCount;
		const nextReviewAt = computeNextReviewIso(nextStatus, nextReviewCount);
		const now = new Date().toISOString();

		this.db
			.prepare(
				`UPDATE blind_spots SET
					mastery_status = ?,
					confidence_level = ?,
					user_notes = ?,
					review_count = ?,
					next_review_at = ?,
					updated_at = ?
				WHERE id = ?`,
			)
			.run(nextStatus, nextConfidence, nextNotes, nextReviewCount, nextReviewAt, now, id);

		return this.getBlindSpotById(id)!;
	}

	deleteBlindSpot(id: string): boolean {
		const res = this.db.prepare(`DELETE FROM blind_spots WHERE id = ?`).run(id);
		return Number(res.changes) > 0;
	}

	deleteSession(id: string): boolean {
		const res = this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
		return Number(res.changes) > 0;
	}

	listCustomJdPresets(): JdPreset[] {
		const rows = this.db
			.prepare(`SELECT id, title, company_style, level, jd_text FROM jd_presets ORDER BY created_at DESC`)
			.all() as unknown as {
			id: string;
			title: string;
			company_style: string;
			level: string;
			jd_text: string;
		}[];
		return rows.map((row) => ({
			id: row.id,
			title: row.title,
			companyStyle: row.company_style,
			level: row.level,
			jdText: row.jd_text,
			isCustom: true,
		}));
	}

	createCustomJdPreset(input: {
		title: string;
		companyStyle?: string;
		level?: string;
		jdText: string;
	}): JdPreset {
		const id = `custom-${randomUUID().slice(0, 8)}`;
		const title = input.title.trim();
		const companyStyle = (input.companyStyle ?? "自定义目标团队").trim() || "自定义目标团队";
		const level = (input.level ?? "Senior / 资深").trim() || "Senior / 资深";
		const jdText = input.jdText.trim();
		if (!title) throw new Error("岗位名称不能为空");
		if (!jdText) throw new Error("岗位 JD 内容不能为空");
		const now = new Date().toISOString();
		this.db
			.prepare(
				`INSERT INTO jd_presets (id, title, company_style, level, jd_text, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
			)
			.run(id, title, companyStyle, level, jdText, now);
		return { id, title, companyStyle, level, jdText, isCustom: true };
	}

	deleteCustomJdPreset(id: string): boolean {
		const res = this.db.prepare(`DELETE FROM jd_presets WHERE id = ?`).run(id);
		return Number(res.changes) > 0;
	}

	getBlindSpotAnalytics(): BlindSpotAnalytics {
		const all = this.listBlindSpots();
		const nowIso = new Date().toISOString();
		let openCount = 0;
		let reviewingCount = 0;
		let masteredCount = 0;
		let dueForReviewCount = 0;
		let p0OpenCount = 0;

		const categoryMap = new Map<string, { count: number; openCount: number }>();
		const fileMap = new Map<string, number>();

		for (const item of all) {
			if (item.masteryStatus === "open") {
				openCount += 1;
				if (item.severity === "P0") p0OpenCount += 1;
			} else if (item.masteryStatus === "reviewing") {
				reviewingCount += 1;
			} else {
				masteredCount += 1;
			}
			if (item.masteryStatus !== "mastered" && item.nextReviewAt <= nowIso) {
				dueForReviewCount += 1;
			}

			const cat = categoryMap.get(item.category) ?? { count: 0, openCount: 0 };
			categoryMap.set(item.category, {
				count: cat.count + 1,
				openCount: cat.openCount + (item.masteryStatus === "mastered" ? 0 : 1),
			});

			if (item.masteryStatus !== "mastered") {
				fileMap.set(item.filePath, (fileMap.get(item.filePath) ?? 0) + 1);
			}
		}

		const masteryRate = all.length > 0 ? Math.round((masteredCount / all.length) * 100) : 0;
		const byCategory = [...categoryMap.entries()]
			.map(([category, stat]) => ({ category, ...stat }))
			.sort((a, b) => b.openCount - a.openCount || b.count - a.count);

		const topWeakFiles = [...fileMap.entries()]
			.map(([filePath, count]) => ({ filePath, count }))
			.sort((a, b) => b.count - a.count)
			.slice(0, 6);

		return {
			totalCount: all.length,
			openCount,
			reviewingCount,
			masteredCount,
			dueForReviewCount,
			p0OpenCount,
			masteryRate,
			byCategory,
			topWeakFiles,
		};
	}

	exportMarkdownReport(sessionId?: string): string {
		const analytics = this.getBlindSpotAnalytics();
		const spots = sessionId
			? this.listBlindSpots().filter((s) => s.sessionId === sessionId)
			: this.listBlindSpots();
		const lines: string[] = [
			`# 极客求职 & 源码级模拟面试盲区复盘报告`,
			``,
			`- 生成时间: ${new Date().toISOString()}`,
			`- 盲区总数: **${analytics.totalCount}**（待攻克: **${analytics.openCount}** | 复盘中: **${analytics.reviewingCount}** | 已掌握: **${analytics.masteredCount}** | 掌握率: **${analytics.masteryRate}%**）`,
			`- P0 致命盲区待攻克数: **${analytics.p0OpenCount}**`,
			``,
		];

		if (sessionId) {
			const session = this.getSessionDetail(sessionId);
			if (session) {
				lines.push(
					`## 面试场次概览`,
					`- 目标仓库: \`${session.repoName}\` (\`${session.repoPath}\`)`,
					`- 目标岗位: ${session.jdTitle}（JD 匹配度: ${session.alignmentScore}/100）`,
					`- 面试综合得分: **${session.overallScore ?? "进行中"}** / 100（共 ${session.answeredCount} 轮已作答）`,
					``,
				);
			}
		}

		lines.push(`## 源码级知识盲区清单`, ``);
		if (spots.length === 0) {
			lines.push(`> 当前暂无记录在案的盲区条目。`, ``);
		} else {
			for (const [idx, spot] of spots.entries()) {
				lines.push(
					`### ${idx + 1}. [${spot.severity}] ${spot.title} (\`${spot.masteryStatus.toUpperCase()}\`)`,
					`- **分类维度**: ${spot.category}`,
					`- **源码锚点**: \`${spot.filePath}:L${spot.startLine}-L${spot.endLine}\` (\`${spot.symbolName}\`)`,
					`- **面试追问**: ${spot.questionSummary}`,
					`- **暴露短板**: ${spot.candidateGap}`,
					`- **根因剖析**: ${spot.rootCause}`,
					`- **修复与破局指南**: ${spot.repairGuide}`,
					`- **满分参考答法**: ${spot.referenceAnswer}`,
				);
				if (spot.userNotes.trim()) {
					lines.push(`- **个人复盘笔记**: ${spot.userNotes.trim()}`);
				}
				lines.push(``, "```ts", spot.codeSnippet, "```", ``);
			}
		}
		return lines.join("\n");
	}

	private mapRoundRow(row: RoundRow): InterviewRoundRecord {
		return {
			id: row.id,
			sessionId: row.session_id,
			roundIndex: row.round_index,
			targetIndex: row.target_index,
			stage: row.stage,
			filePath: row.file_path,
			symbolName: row.symbol_name,
			startLine: row.start_line,
			endLine: row.end_line,
			codeSnippet: row.code_snippet,
			question: row.question,
			intent: row.intent,
			userAnswer: row.user_answer,
			score: row.score,
			dimensions: row.dimensions_json ? (JSON.parse(row.dimensions_json) as AnswerDimensionScores) : null,
			critique: row.critique,
			followUpAction: row.follow_up_action,
			referencePoints: JSON.parse(row.reference_points_json) as string[],
			toolTraces: JSON.parse(row.tool_traces_json) as AgentToolTrace[],
			createdAt: row.created_at,
			answeredAt: row.answered_at,
		};
	}

	private mapBlindSpotRow(row: BlindSpotRow): BlindSpotRecord {
		return {
			id: row.id,
			sessionId: row.session_id,
			roundId: row.round_id,
			repoName: row.repo_name,
			repoPath: row.repo_path,
			filePath: row.file_path,
			symbolName: row.symbol_name,
			startLine: row.start_line,
			endLine: row.end_line,
			codeSnippet: row.code_snippet,
			category: row.category,
			severity: row.severity,
			title: row.title,
			questionSummary: row.question_summary,
			candidateGap: row.candidate_gap,
			rootCause: row.root_cause,
			repairGuide: row.repair_guide,
			referenceAnswer: row.reference_answer,
			masteryStatus: row.mastery_status,
			reviewCount: row.review_count,
			confidenceLevel: row.confidence_level,
			userNotes: row.user_notes,
			nextReviewAt: row.next_review_at,
			createdAt: row.created_at,
			updatedAt: row.updated_at,
		};
	}
}
