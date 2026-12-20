// Linear-inspired persistent SQLite blind-spot mastery vault with spaced repetition and Markdown export.

import { useEffect, useState } from "react";
import type { BlindSpotAnalytics, BlindSpotRecord, BlindSpotSeverity, MasteryStatus } from "../../types.ts";
import { CodeStage } from "./CodeStage.tsx";

interface BlindSpotVaultViewProps {
	readonly blindSpots: readonly BlindSpotRecord[];
	readonly analytics: BlindSpotAnalytics | null;
	readonly statusFilter: MasteryStatus | "all";
	readonly severityFilter: BlindSpotSeverity | "all";
	readonly searchQuery: string;
	readonly selectedSpot: BlindSpotRecord | null;
	readonly notesDraft: string;
	readonly isSaving: boolean;
	readonly onChangeStatusFilter: (val: MasteryStatus | "all") => void;
	readonly onChangeSeverityFilter: (val: BlindSpotSeverity | "all") => void;
	readonly onChangeSearch: (val: string) => void;
	readonly onSelectSpot: (spot: BlindSpotRecord) => void;
	readonly onChangeNotes: (val: string) => void;
	readonly onUpdateReview: (
		spot: BlindSpotRecord,
		patch: { masteryStatus?: MasteryStatus; confidenceLevel?: number; userNotes?: string },
	) => void;
	readonly onDeleteSpot: (id: string) => void;
}

const STATUS_TEXT: Readonly<Record<MasteryStatus, string>> = {
	open: "待攻克",
	reviewing: "复盘中",
	mastered: "已掌握",
};

export function BlindSpotVaultView(props: BlindSpotVaultViewProps) {
	const [savedNotice, setSavedNotice] = useState(false);

	useEffect(() => {
		setSavedNotice(false);
	}, [props.selectedSpot?.id]);

	function triggerReviewUpdate(
		spot: BlindSpotRecord,
		patch: { masteryStatus?: MasteryStatus; confidenceLevel?: number; userNotes?: string },
	): void {
		props.onUpdateReview(spot, patch);
		setSavedNotice(true);
		window.setTimeout(() => setSavedNotice(false), 2600);
	}

	return (
		<div>
			{props.analytics && (
				<section className="vault-kpi-row tabular" aria-label="盲区掌握概览">
					<div className="surface kpi-card">
						<div className="kpi-label">已记录盲区总数</div>
						<div className="kpi-value">{props.analytics.totalCount}</div>
					</div>
					<div className="surface kpi-card">
						<div className="kpi-label">P0 致命盲区待攻克</div>
						<div className="kpi-value" style={{ color: "var(--crimson)" }}>
							{props.analytics.p0OpenCount}
						</div>
					</div>
					<div className="surface kpi-card">
						<div className="kpi-label">待攻克 / 复盘中</div>
						<div className="kpi-value" style={{ color: "var(--accent)" }}>
							{props.analytics.openCount} / {props.analytics.reviewingCount}
						</div>
					</div>
					<div className="surface kpi-card">
						<div className="kpi-label">整体掌握率</div>
						<div className="kpi-value" style={{ color: "var(--emerald)" }}>
							{props.analytics.masteryRate}%
						</div>
					</div>
				</section>
			)}

			{/* Filter & Export Toolbar */}
			<div className="vault-toolbar">
				<div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
					<div className="nav-segmented" role="tablist" aria-label="按掌握状态筛选">
						{(["all", "open", "reviewing", "mastered"] as const).map((st) => (
							<button
								key={st}
								type="button"
								className={`nav-pill ${props.statusFilter === st ? "active" : ""}`}
								onClick={() => props.onChangeStatusFilter(st)}
							>
								{st === "all" ? "全部" : STATUS_TEXT[st]}
							</button>
						))}
					</div>

					<select
						aria-label="按严重度筛选"
						className="select"
						style={{ width: "auto" }}
						value={props.severityFilter}
						onChange={(e) => props.onChangeSeverityFilter(e.target.value as BlindSpotSeverity | "all")}
					>
						<option value="all">全部级别</option>
						<option value="P0">P0 致命</option>
						<option value="P1">P1 核心</option>
						<option value="P2">P2 细节</option>
					</select>

					<input
						aria-label="搜索盲区标题或源码路径"
						className="input"
						style={{ width: 220 }}
						placeholder="搜索文件名、符号或关键词..."
						value={props.searchQuery}
						onChange={(e) => props.onChangeSearch(e.target.value)}
					/>
				</div>

				<a className="btn" href="/api/export/markdown" download="codegrill-blindspots-retro.md">
					导出 Markdown 复盘文档
				</a>
			</div>

			{props.blindSpots.length === 0 ? (
				<section className="surface empty-studio">
					<h3>当前没有符合条件的盲区记录</h3>
					<p>
						在「模拟面试室」作答时，只要暴露出边界条件遗漏或原理短板，Agent 会自动将精确源码行切片与修复建议沉淀到这里。
					</p>
				</section>
			) : (
				<div className="vault-split">
					{/* Left Triage List */}
					<aside className="surface vault-list-card">
						{props.blindSpots.map((spot) => (
							<button
								key={spot.id}
								type="button"
								className={`vault-row ${props.selectedSpot?.id === spot.id ? "active" : ""}`}
								onClick={() => props.onSelectSpot(spot)}
							>
								<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
									<span className={`tag mono ${spot.severity === "P0" ? "tag-crimson" : "tag-accent"}`}>
										{spot.severity}
									</span>
									<span
										className={`tag ${spot.masteryStatus === "mastered" ? "tag-emerald" : spot.masteryStatus === "reviewing" ? "tag-accent" : "tag-crimson"}`}
									>
										{STATUS_TEXT[spot.masteryStatus]}
									</span>
								</div>
								<div style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.4 }}>{spot.title}</div>
								<div className="mono section-sub">
									{spot.filePath}:L{spot.startLine}–L{spot.endLine}
								</div>
							</button>
						))}
					</aside>

					{/* Right Deep Review Canvas */}
					{props.selectedSpot && (
						<section className="surface surface-pad">
							<div className="section-head" style={{ flexWrap: "wrap", alignItems: "center" }}>
								<div>
									<div className="section-sub">
										{props.selectedSpot.repoName} · {props.selectedSpot.category} · 已复盘{" "}
										{props.selectedSpot.reviewCount} 次
									</div>
									<h2 className="section-title" style={{ fontSize: 17, marginTop: 2 }}>
										{props.selectedSpot.title}
									</h2>
								</div>

								<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
									<button
										type="button"
										className="btn btn-sm"
										disabled={props.isSaving}
										onClick={() =>
											props.onUpdateReview(props.selectedSpot!, {
												masteryStatus: "reviewing",
												userNotes: props.notesDraft,
											})
										}
									>
										开始复盘
									</button>
									<button
										type="button"
										className="btn btn-sm btn-emerald"
										disabled={props.isSaving}
										onClick={() =>
											props.onUpdateReview(props.selectedSpot!, {
												masteryStatus: "mastered",
												confidenceLevel: 5,
												userNotes: props.notesDraft,
											})
										}
									>
										标记已掌握
									</button>
									<button
										type="button"
										className="btn btn-sm btn-ghost"
										onClick={() => props.onDeleteSpot(props.selectedSpot!.id)}
									>
										删除
									</button>
								</div>
							</div>

							<CodeStage
								filePath={props.selectedSpot.filePath}
								symbolName={props.selectedSpot.symbolName}
								startLine={props.selectedSpot.startLine}
								endLine={props.selectedSpot.endLine}
								snippet={props.selectedSpot.codeSnippet}
								metaRight={`下次复习 ${props.selectedSpot.nextReviewAt.slice(0, 10)}`}
							/>

							<div className="diagnosis-grid">
								<div className="diagnosis-box">
									<div className="diagnosis-box-title" style={{ color: "var(--crimson)" }}>
										暴露短板
									</div>
									<div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
										{props.selectedSpot.candidateGap}
									</div>
								</div>
								<div className="diagnosis-box">
									<div className="diagnosis-box-title" style={{ color: "var(--accent)" }}>
										根因剖析
									</div>
									<div style={{ fontSize: 13, color: "var(--text-secondary)" }}>{props.selectedSpot.rootCause}</div>
								</div>
								<div className="diagnosis-box">
									<div className="diagnosis-box-title" style={{ color: "var(--emerald)" }}>
										源码级修复与攻克建议
									</div>
									<div style={{ fontSize: 13, color: "var(--text-secondary)" }}>{props.selectedSpot.repairGuide}</div>
								</div>
								<div className="diagnosis-box">
									<div className="diagnosis-box-title">P7 / Staff 参考答法</div>
									<div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
										{props.selectedSpot.referenceAnswer}
									</div>
								</div>
							</div>

							<div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
								<span className="field-label">当前掌握自信度：</span>
								<div className="repo-pills">
									{[1, 2, 3, 4, 5].map((level) => (
										<button
											key={level}
											type="button"
											className={`chip tabular ${props.selectedSpot?.confidenceLevel === level ? "selected" : ""}`}
											onClick={() =>
												props.onUpdateReview(props.selectedSpot!, {
													confidenceLevel: level,
													userNotes: props.notesDraft,
												})
											}
										>
											Lv.{level}
										</button>
									))}
								</div>
							</div>

							<div className="field">
								<label className="field-label" htmlFor="vault-notes-input">
									个人复盘笔记（持久化保存在本地 SQLite）
								</label>
								<textarea
									id="vault-notes-input"
									className="textarea"
									rows={3}
									placeholder="记录你在源码里做的重构验证、补充的单测或重新组织的面试话术..."
									value={props.notesDraft}
									onChange={(e) => props.onChangeNotes(e.target.value)}
								/>
								<div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, marginTop: 6 }}>
									{savedNotice && !props.isSaving && (
										<span className="save-feedback-pill" role="status">
											✓ 已保存至 SQLite
										</span>
									)}
									<button
										type="button"
										className="btn btn-primary btn-sm"
										disabled={props.isSaving}
										onClick={() => triggerReviewUpdate(props.selectedSpot!, { userNotes: props.notesDraft })}
									>
										{props.isSaving ? "保存中..." : "保存笔记"}
									</button>
								</div>
							</div>
						</section>
					)}
				</div>
			)}
		</div>
	);
}
