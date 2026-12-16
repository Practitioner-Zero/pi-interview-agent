// Project Audit & JD Alignment Studio view with compact command bar, Readiness Hero, 8D alignment, and IDE CodeStage.

import { useState } from "react";
import type { CodeHotspot, JdAlignmentReport, JdPreset, RepoScanReport } from "../../types.ts";
import { pickLocalDirectory } from "../api.ts";
import { CodeStage } from "./CodeStage.tsx";
import { IconFolderOpen } from "./Icons.tsx";
import { ScoreRing } from "./RadarScoreRing.tsx";

interface OverviewSetupViewProps {
	readonly repoPath: string;
	readonly repoSuggestions: readonly { readonly name: string; readonly path: string }[];
	readonly jdPresets: readonly JdPreset[];
	readonly selectedPresetId: string;
	readonly jdText: string;
	readonly isScanning: boolean;
	readonly isStartingSession: boolean;
	readonly scanReport: RepoScanReport | null;
	readonly alignmentReport: JdAlignmentReport | null;
	readonly inspectedHotspot: CodeHotspot | null;
	readonly onChangeRepoPath: (path: string) => void;
	readonly onSelectPreset: (preset: JdPreset) => void;
	readonly onChangeJdText: (text: string) => void;
	readonly onSelectHotspot: (id: string) => void;
	readonly onRunAlignment: () => void;
	readonly onStartInterview: () => void;
}

export function OverviewSetupView(props: OverviewSetupViewProps) {
	const [showCustomJd, setShowCustomJd] = useState(false);
	const [isPickingDir, setIsPickingDir] = useState(false);

	const repoFolderName = props.repoPath.trim()
		? (props.repoPath.trim().split(/[\\/]/).filter(Boolean).pop() ?? props.repoPath)
		: "未选择本地代码仓库";

	async function handleBrowseFolder(): Promise<void> {
		setIsPickingDir(true);
		try {
			const result = await pickLocalDirectory(props.repoPath || undefined);
			if (!result.canceled && result.path) {
				props.onChangeRepoPath(result.path);
			}
		} finally {
			setIsPickingDir(false);
		}
	}

	return (
		<div>
			{/* Compact Studio Command Bar */}
			<section className="surface command-bar" aria-label="目标项目与岗位配置">
				<div className="command-row">
					<div className="field">
						<span className="field-label">目标代码仓库</span>
						<div className="folder-picker-bar">
							<div className="folder-picker-info" title={props.repoPath || "点击右侧选择本地代码仓库文件夹"}>
								<IconFolderOpen size={16} className="folder-picker-icon" />
								<div style={{ minWidth: 0 }}>
									<div className="folder-picker-name">{repoFolderName}</div>
									<div className="folder-picker-path mono">
										{props.repoPath || "请选择本机任意 Git 项目文件夹"}
									</div>
								</div>
							</div>
							<button
								type="button"
								className="btn btn-sm"
								disabled={isPickingDir}
								onClick={() => void handleBrowseFolder()}
							>
								{isPickingDir ? "等待选择..." : "选择文件夹"}
							</button>
						</div>
					</div>

					<div className="field">
						<label className="field-label" htmlFor="studio-jd-select">
							对标招聘岗位 JD
						</label>
						<div style={{ display: "flex", gap: 8 }}>
							<select
								id="studio-jd-select"
								className="select"
								value={props.selectedPresetId}
								onChange={(e) => {
									const found = props.jdPresets.find((p) => p.id === e.target.value);
									if (found) props.onSelectPreset(found);
								}}
							>
								{props.jdPresets.map((p) => (
									<option key={p.id} value={p.id}>
										{p.title}
									</option>
								))}
								{props.selectedPresetId === "custom" && <option value="custom">自定义粘贴的岗位 JD</option>}
							</select>
							<button
								type="button"
								className="btn"
								onClick={() => setShowCustomJd((v) => !v)}
								aria-expanded={showCustomJd}
							>
								{showCustomJd ? "收起 JD" : "编辑 / 粘贴 JD"}
							</button>
						</div>
					</div>

					<div style={{ display: "flex", gap: 8 }}>
						<button
							type="button"
							className="btn btn-lg"
							disabled={props.isScanning || !props.repoPath.trim()}
							onClick={props.onRunAlignment}
						>
							{props.isScanning ? "体检分析中..." : "生成体检报告"}
						</button>
						<button
							type="button"
							className="btn btn-primary btn-lg"
							disabled={props.isStartingSession || !props.repoPath.trim()}
							onClick={props.onStartInterview}
						>
							{props.isStartingSession ? "正在进入面试室..." : "开始源码面试"}
						</button>
					</div>
				</div>

				{props.repoSuggestions.length > 0 && (
					<div className="repo-pills">
						<span className="field-hint" style={{ marginRight: 4 }}>
							本机仓库：
						</span>
						{props.repoSuggestions.map((repo) => (
							<button
								key={repo.path}
								type="button"
								className={`chip ${props.repoPath === repo.path ? "selected" : ""}`}
								onClick={() => props.onChangeRepoPath(repo.path)}
							>
								{repo.name}
							</button>
						))}
					</div>
				)}

				{showCustomJd && (
					<div className="jd-drawer-box">
						<label className="field-label" htmlFor="studio-jd-textarea">
							粘贴目标岗位完整 JD（支持中英文）
						</label>
						<textarea
							id="studio-jd-textarea"
							className="textarea"
							rows={6}
							value={props.jdText}
							onChange={(e) => props.onChangeJdText(e.target.value)}
						/>
					</div>
				)}
			</section>

			{/* Loading Skeleton */}
			{props.isScanning && (
				<div style={{ display: "grid", gap: 16 }}>
					<div className="skeleton-shimmer" style={{ height: 148 }} />
					<div className="audit-grid">
						<div className="skeleton-shimmer" style={{ height: 360 }} />
						<div className="skeleton-shimmer" style={{ height: 360 }} />
					</div>
				</div>
			)}

			{/* Empty Studio State */}
			{!props.isScanning && !props.scanReport && (
				<section className="surface empty-studio">
					<h3>选择你简历里的一个项目，提前接受源码级面试体检</h3>
					<p>
						系统会扫描代码控制流复杂度、异步并发点与 Git 高频改动记录，对照目标岗位 JD 生成 8 维能力证据矩阵，并锁定面试官最容易深挖的具体代码行。
					</p>
					<div style={{ marginTop: 10, display: "flex", gap: 10 }}>
						<button type="button" className="btn btn-primary btn-lg" onClick={props.onRunAlignment}>
							立即体检当前项目
						</button>
					</div>
				</section>
			)}

			{/* Executive Readiness Dashboard */}
			{!props.isScanning && props.scanReport && props.alignmentReport && (
				<>
					<section className="surface readiness-hero">
						<ScoreRing score={props.alignmentReport.overallScore} label="JD 匹配度" />

						<div>
							<div className="hero-kicker">
								{props.scanReport.repoName} · {props.alignmentReport.levelHint}
							</div>
							<h1 className="hero-heading">{props.alignmentReport.roleTitle}</h1>
							<p className="hero-summary">{props.alignmentReport.verdictSummary}</p>
							<div className="hero-stats-inline tabular">
								<span className="hero-stat-item">
									<strong>{props.scanReport.totalFiles}</strong> 个源码文件
								</span>
								<span className="hero-stat-item">
									<strong>{props.scanReport.totalLines.toLocaleString()}</strong> 行代码
								</span>
								<span className="hero-stat-item">
									<strong>{props.scanReport.hotspots.length}</strong> 处高危热点
								</span>
								{props.scanReport.callGraph && (
									<span className="hero-stat-item">
										<strong>{props.scanReport.callGraph.crossFileEdges}</strong> 条跨文件调用边
									</span>
								)}
								<span className="hero-stat-item mono">
									<strong>
										{props.scanReport.gitHistory.headBranch}@{props.scanReport.gitHistory.headCommit}
									</strong>{" "}
									({props.scanReport.gitHistory.totalCommitsSampled} commits)
								</span>
							</div>
						</div>

						<div className="hero-cta-col">
							<button
								type="button"
								className="btn btn-primary btn-lg"
								disabled={props.isStartingSession}
								onClick={props.onStartInterview}
							>
								{props.isStartingSession ? "正在出题..." : "进入 1v1 模拟面试室"}
							</button>
							<span className="field-hint">将优先围绕下方 P0 热点发起三轮追问</span>
						</div>
					</section>

					{props.alignmentReport.vulnerabilityWarnings.length > 0 && (
						<section className="warning-strip" aria-label="面试风险预警">
							<div className="warning-strip-title">面试官高概率狙击软肋预警</div>
							<ul className="warning-list">
								{props.alignmentReport.vulnerabilityWarnings.map((warning) => (
									<li key={warning}>{warning}</li>
								))}
							</ul>
						</section>
					)}

					<div className="audit-grid">
						{/* Left Column: 8-Dimension Alignment */}
						<section className="surface surface-pad">
							<div className="section-head">
								<h2 className="section-title">岗位能力 × 仓库源码证据对齐</h2>
								<span className="section-sub">点击行锚点高亮右侧源码</span>
							</div>

							<div className="competency-stack">
								{props.alignmentReport.competencies.map((comp) => (
									<div key={comp.id} className="competency-item">
										<div className="comp-top">
											<span className="comp-name">
												{comp.label}
												{comp.requiredByJd && <span className="tag tag-accent">JD 必考</span>}
											</span>
											<span
												className="comp-score tabular"
												style={{
													color:
														comp.status === "strong"
															? "var(--emerald)"
															: comp.status === "missing"
																? "var(--crimson)"
																: "var(--accent)",
												}}
											>
												{comp.repoScore}
											</span>
										</div>

										<div className="meter-track">
											<div
												className={`meter-fill ${comp.status}`}
												style={{ width: `${Math.max(4, comp.repoScore)}%` }}
											/>
										</div>

										<div className="comp-desc">{comp.gapAnalysis}</div>

										{comp.evidence.length > 0 && (
											<div className="repo-pills">
												{comp.evidence.map((ev) => (
													<button
														key={ev.hotspotId}
														type="button"
														className="anchor-link"
														onClick={() => props.onSelectHotspot(ev.hotspotId)}
													>
														{ev.filePath}:L{ev.startLine}
													</button>
												))}
											</div>
										)}
									</div>
								))}
							</div>
						</section>

						{/* Right Column: IDE Code Stage & Hotspot Queue */}
						<div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
							{props.inspectedHotspot && (
								<section className="surface surface-pad">
									<div className="section-head">
										<h2 className="section-title">源码热点切片预览</h2>
										<div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
											{props.inspectedHotspot.riskTags.slice(0, 3).map((tag) => (
												<span key={tag} className="tag">
													{tag}
												</span>
											))}
										</div>
									</div>

									<CodeStage
										filePath={props.inspectedHotspot.filePath}
										symbolName={props.inspectedHotspot.symbolName}
										startLine={props.inspectedHotspot.startLine}
										endLine={props.inspectedHotspot.endLine}
										snippet={props.inspectedHotspot.snippet}
										metaRight={`复杂度 ${props.inspectedHotspot.complexityScore} · ${props.inspectedHotspot.churnCommits} commits`}
									/>

									{props.inspectedHotspot.grillAngles[0] && (
										<p className="field-hint" style={{ margin: "12px 0 0", color: "var(--text-secondary)" }}>
											<strong style={{ color: "var(--accent)" }}>预判追问切口：</strong>
											{props.inspectedHotspot.grillAngles[0]}
										</p>
									)}
								</section>
							)}

							<section className="surface surface-pad">
								<div className="section-head">
									<h2 className="section-title">高危源码热点排行</h2>
									<span className="section-sub tabular">Top {Math.min(10, props.scanReport.hotspots.length)}</span>
								</div>

								<div style={{ maxHeight: 340, overflow: "auto" }}>
									{props.scanReport.hotspots.slice(0, 10).map((spot) => (
										<button
											key={spot.id}
											type="button"
											className={`hotspot-row ${props.inspectedHotspot?.id === spot.id ? "active" : ""}`}
											onClick={() => props.onSelectHotspot(spot.id)}
										>
											<div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
												<span className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
													{spot.symbolName}
												</span>
												<span className="tag tag-accent mono tabular">Score {spot.hotspotRankScore}</span>
											</div>
											<div className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 3 }}>
												{spot.filePath}:L{spot.startLine}–L{spot.endLine}
												{(spot.fanIn > 0 || spot.fanOut > 0) && ` · fan-in ${spot.fanIn} / fan-out ${spot.fanOut}`}
											</div>
										</button>
									))}
								</div>
							</section>
						</div>
					</div>
				</>
			)}
		</div>
	);
}
