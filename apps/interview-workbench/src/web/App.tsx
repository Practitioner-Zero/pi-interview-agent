// Main React 19 + TypeScript Workbench Console for Pi Geek Interviewer.

import { type KeyboardEvent, useCallback, useEffect, useMemo, useState } from "react";
import type {
	BlindSpotAnalytics,
	BlindSpotRecord,
	BlindSpotSeverity,
	CodeHotspot,
	InterviewRoundRecord,
	InterviewSessionDetail,
	InterviewSessionSummary,
	JdAlignmentReport,
	JdPreset,
	LlmRuntimeConfig,
	MasteryStatus,
	RepoScanReport,
} from "../types.ts";
import {
	createGrillSession,
	fetchBlindSpots,
	fetchPresets,
	fetchSessionDetail,
	fetchSessions,
	patchBlindSpot,
	removeBlindSpot,
	runJdAlignment,
	submitAnswerStream,
	updateLlmConfig,
} from "./api.ts";

type ActiveTab = "align" | "cockpit" | "vault";

const STAGE_LABEL: Readonly<Record<string, string>> = {
	probe: "一轮初探 · PROBE",
	follow_up_depth: "二轮追问 · DEPTH",
	stress_boundary: "三轮极限施压 · STRESS",
};

const MASTERY_LABEL: Readonly<Record<MasteryStatus, string>> = {
	open: "待攻克 OPEN",
	reviewing: "复盘中 REVIEWING",
	mastered: "已掌握 MASTERED",
};

export function App() {
	const [activeTab, setActiveTab] = useState<ActiveTab>("align");
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	// Presets & Engine state
	const [repoPath, setRepoPath] = useState<string>("");
	const [repoSuggestions, setRepoSuggestions] = useState<readonly { name: string; path: string }[]>([]);
	const [jdPresets, setJdPresets] = useState<readonly JdPreset[]>([]);
	const [selectedPresetId, setSelectedPresetId] = useState<string>("");
	const [jdText, setJdText] = useState<string>("");
	const [runtimeConfig, setRuntimeConfig] = useState<LlmRuntimeConfig | null>(null);
	const [showEngineModal, setShowEngineModal] = useState<boolean>(false);

	// Scan & JD Alignment state
	const [isScanning, setIsScanning] = useState<boolean>(false);
	const [scanReport, setScanReport] = useState<RepoScanReport | null>(null);
	const [alignmentReport, setAlignmentReport] = useState<JdAlignmentReport | null>(null);
	const [inspectedHotspotId, setInspectedHotspotId] = useState<string | null>(null);

	// Cockpit (Grilling Loop) state
	const [sessions, setSessions] = useState<readonly InterviewSessionSummary[]>([]);
	const [activeSession, setActiveSession] = useState<InterviewSessionDetail | null>(null);
	const [isStartingSession, setIsStartingSession] = useState<boolean>(false);
	const [answerInput, setAnswerInput] = useState<string>("");
	const [isSubmittingAnswer, setIsSubmittingAnswer] = useState<boolean>(false);
	const [liveAgentLogs, setLiveAgentLogs] = useState<readonly string[]>([]);
	const [lastCapturedSpot, setLastCapturedSpot] = useState<BlindSpotRecord | null>(null);

	// Blind-Spot Vault state
	const [blindSpots, setBlindSpots] = useState<readonly BlindSpotRecord[]>([]);
	const [analytics, setAnalytics] = useState<BlindSpotAnalytics | null>(null);
	const [vaultStatusFilter, setVaultStatusFilter] = useState<MasteryStatus | "all">("all");
	const [vaultSeverityFilter, setVaultSeverityFilter] = useState<BlindSpotSeverity | "all">("all");
	const [vaultSearch, setVaultSearch] = useState<string>("");
	const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
	const [notesDraft, setNotesDraft] = useState<string>("");
	const [isSavingReview, setIsSavingReview] = useState<boolean>(false);

	// Engine modal form state
	const [cfgMode, setCfgMode] = useState<"ast-deterministic" | "pi-ai-llm">("ast-deterministic");
	const [cfgProvider, setCfgProvider] = useState<"openai-compatible" | "anthropic" | "google">("openai-compatible");
	const [cfgModelId, setCfgModelId] = useState<string>("gpt-4o-mini");
	const [cfgBaseUrl, setCfgBaseUrl] = useState<string>("https://api.openai.com/v1");
	const [cfgApiKey, setCfgApiKey] = useState<string>("");

	const refreshVault = useCallback(async () => {
		try {
			const data = await fetchBlindSpots({
				status: vaultStatusFilter,
				severity: vaultSeverityFilter,
				search: vaultSearch,
			});
			setBlindSpots(data.blindSpots);
			setAnalytics(data.analytics);
			if (data.blindSpots.length > 0 && !data.blindSpots.some((s) => s.id === selectedSpotId)) {
				const first = data.blindSpots[0]!;
				setSelectedSpotId(first.id);
				setNotesDraft(first.userNotes);
			}
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		}
	}, [vaultStatusFilter, vaultSeverityFilter, vaultSearch, selectedSpotId]);

	const refreshSessionList = useCallback(async () => {
		try {
			const res = await fetchSessions();
			setSessions(res.sessions);
		} catch {
			// Ignore background list refresh issues.
		}
	}, []);

	useEffect(() => {
		(async () => {
			try {
				const presets = await fetchPresets();
				setRepoPath(presets.defaultRepoPath);
				setRepoSuggestions(presets.repoSuggestions);
				setJdPresets(presets.jdPresets);
				setRuntimeConfig(presets.runtime);
				setCfgMode(presets.runtime.mode);
				setCfgProvider(presets.runtime.provider);
				setCfgModelId(presets.runtime.modelId);
				setCfgBaseUrl(presets.runtime.baseUrl);
				if (presets.jdPresets[0]) {
					setSelectedPresetId(presets.jdPresets[0].id);
					setJdText(presets.jdPresets[0].jdText);
				}
				const sessRes = await fetchSessions();
				setSessions(sessRes.sessions);
				if (sessRes.sessions[0]) {
					const detail = await fetchSessionDetail(sessRes.sessions[0].id);
					setActiveSession(detail.session);
					setScanReport(detail.session.scan);
					setAlignmentReport(detail.session.alignment);
					setInspectedHotspotId(detail.session.scan.hotspots[0]?.id ?? null);
				}
			} catch (err) {
				setErrorMsg(err instanceof Error ? err.message : String(err));
			}
		})();
	}, []);

	useEffect(() => {
		void refreshVault();
	}, [refreshVault]);

	const inspectedHotspot: CodeHotspot | null = useMemo(() => {
		if (!scanReport || scanReport.hotspots.length === 0) return null;
		return scanReport.hotspots.find((h) => h.id === inspectedHotspotId) ?? scanReport.hotspots[0] ?? null;
	}, [scanReport, inspectedHotspotId]);

	const pendingRound: InterviewRoundRecord | null = useMemo(() => {
		if (!activeSession) return null;
		return [...activeSession.rounds].reverse().find((r) => r.userAnswer === null) ?? null;
	}, [activeSession]);

	const focusedRound: InterviewRoundRecord | null = useMemo(() => {
		if (!activeSession || activeSession.rounds.length === 0) return null;
		return pendingRound ?? activeSession.rounds[activeSession.rounds.length - 1] ?? null;
	}, [activeSession, pendingRound]);

	const selectedBlindSpot: BlindSpotRecord | null = useMemo(() => {
		if (blindSpots.length === 0) return null;
		return blindSpots.find((s) => s.id === selectedSpotId) ?? blindSpots[0] ?? null;
	}, [blindSpots, selectedSpotId]);

	async function handleRunAlignment(forceRescan = false): Promise<void> {
		setErrorMsg(null);
		setIsScanning(true);
		try {
			const res = await runJdAlignment(repoPath, jdText, forceRescan);
			setScanReport(res.scan);
			setAlignmentReport(res.alignment);
			setInspectedHotspotId(res.alignment.grillTargets[0]?.hotspot.id ?? res.scan.hotspots[0]?.id ?? null);
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		} finally {
			setIsScanning(false);
		}
	}

	async function handleStartGrilling(): Promise<void> {
		setErrorMsg(null);
		setIsStartingSession(true);
		setLastCapturedSpot(null);
		try {
			const created = await createGrillSession(repoPath, jdText);
			setActiveSession(created.session);
			setScanReport(created.session.scan);
			setAlignmentReport(created.session.alignment);
			setInspectedHotspotId(created.session.scan.hotspots[0]?.id ?? null);
			setActiveTab("cockpit");
			await refreshSessionList();
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		} finally {
			setIsStartingSession(false);
		}
	}

	async function handleSelectHistorySession(sessionId: string): Promise<void> {
		setErrorMsg(null);
		try {
			const detail = await fetchSessionDetail(sessionId);
			setActiveSession(detail.session);
			setLastCapturedSpot(null);
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		}
	}

	async function handleSubmitAnswer(): Promise<void> {
		if (!activeSession || !pendingRound || !answerInput.trim()) return;
		setErrorMsg(null);
		setIsSubmittingAnswer(true);
		setLiveAgentLogs(["启动 Pi-Agent 源码核查与四维评分循环..."]);
		setLastCapturedSpot(null);

		try {
			const outcome = await submitAnswerStream({
				sessionId: activeSession.id,
				answer: answerInput.trim(),
				onProgress: (evt) => {
					if (evt.kind === "tool_start" || evt.kind === "status") {
						setLiveAgentLogs((prev) => [...prev.slice(-6), evt.text]);
					}
				},
			});
			setActiveSession(outcome.session);
			setAnswerInput("");
			if (outcome.createdBlindSpot) {
				setLastCapturedSpot(outcome.createdBlindSpot);
			}
			await refreshSessionList();
			await refreshVault();
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		} finally {
			setIsSubmittingAnswer(false);
			setLiveAgentLogs([]);
		}
	}

	function handleAnswerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
		if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
			e.preventDefault();
			void handleSubmitAnswer();
		}
	}

	function fillSampleAnswer(depth: "deep" | "shallow"): void {
		if (!pendingRound) return;
		if (depth === "shallow") {
			setAnswerInput("这里主要就是按顺序调用异步方法处理请求，如果报错的话外层应该会捕获，平时运行挺稳定的，没太关注过并发取消。");
			return;
		}
		setAnswerInput(
			`1. 源码机制上，在 ${pendingRound.filePath} (L${pendingRound.startLine}-L${pendingRound.endLine}) 的 \`${pendingRound.symbolName}\` 中，核心控制流通过显式队列与状态收敛来隔离每次异步挂起点（await），确保工具调用与消息状态变更按序提交。\n` +
				`2. 并发与异常边界上，针对中途取消信号（AbortSignal）和下游 I/O 抛错，利用 try/finally 做挂起句柄与运行态标记回滚，避免半完成状态污染后续轮次，并通过有界容量限制防止长会话内存泄漏。\n` +
				`3. 架构取舍（Trade-off）上，之所以未拆成完全无状态函数，是为了在单会话高频流式事件下复用上下文并降低序列化开销，代价是需要严格约束单实例并发重入。`,
		);
	}

	async function handleReviewUpdate(
		spot: BlindSpotRecord,
		patch: { masteryStatus?: MasteryStatus; confidenceLevel?: number; userNotes?: string },
	): Promise<void> {
		setIsSavingReview(true);
		setErrorMsg(null);
		try {
			const res = await patchBlindSpot(spot.id, patch);
			setAnalytics(res.analytics);
			await refreshVault();
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		} finally {
			setIsSavingReview(false);
		}
	}

	async function handleDeleteSpot(spotId: string): Promise<void> {
		setErrorMsg(null);
		try {
			await removeBlindSpot(spotId);
			setSelectedSpotId(null);
			await refreshVault();
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		}
	}

	async function handleSaveEngineConfig(): Promise<void> {
		setErrorMsg(null);
		try {
			const res = await updateLlmConfig({
				mode: cfgMode,
				provider: cfgProvider,
				modelId: cfgModelId,
				baseUrl: cfgBaseUrl,
				apiKey: cfgApiKey || undefined,
			});
			setRuntimeConfig(res.config);
			setShowEngineModal(false);
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		}
	}

	const openSpotCount = analytics ? analytics.openCount + analytics.reviewingCount : 0;

	return (
		<div className="workbench-shell">
			<header className="topbar">
				<div className="topbar-inner">
					<div className="brand-group">
						<span className="brand-badge">PI-MONO // GRILLER</span>
						<span className="brand-title">极客求职 & 源码级模拟面试拷打台</span>
						<span className="brand-sub">Powered by @earendil-works/pi-agent-core</span>
					</div>

					<nav className="nav-tabs" aria-label="主工作区切换">
						<button
							type="button"
							className={`nav-tab ${activeTab === "align" ? "active" : ""}`}
							onClick={() => setActiveTab("align")}
						>
							<span className="tab-index">01</span>
							<span>仓库深扫 & JD 对齐</span>
						</button>
						<button
							type="button"
							className={`nav-tab ${activeTab === "cockpit" ? "active" : ""}`}
							onClick={() => setActiveTab("cockpit")}
						>
							<span className="tab-index">02</span>
							<span>源码行级拷打舱</span>
						</button>
						<button
							type="button"
							className={`nav-tab ${activeTab === "vault" ? "active" : ""}`}
							onClick={() => setActiveTab("vault")}
						>
							<span className="tab-index">03</span>
							<span>盲区持久化复盘面板</span>
							{openSpotCount > 0 && <span className="count-pill">{openSpotCount}</span>}
						</button>
					</nav>

					<div className="topbar-actions">
						<button
							type="button"
							className="engine-chip"
							onClick={() => setShowEngineModal(true)}
							title="切换零 Key AST 引擎或配置 Pi-AI 在线大模型"
						>
							<span className={`status-dot ${runtimeConfig?.mode === "pi-ai-llm" ? "" : "amber"}`} />
							<span>
								{runtimeConfig?.mode === "pi-ai-llm"
									? `Pi-AI: ${runtimeConfig.modelId}`
									: "Engine: AST Zero-Key"}
							</span>
						</button>
					</div>
				</div>
			</header>

			<main className="main-container">
				{errorMsg && (
					<div className="error-banner" role="alert">
						<span>异常提示: {errorMsg}</span>
						<button type="button" className="btn btn-sm" onClick={() => setErrorMsg(null)}>
							关闭
						</button>
					</div>
				)}

				{/* TAB 01: REPO SCAN & JD ALIGNMENT */}
				{activeTab === "align" && (
					<div>
						<div className="grid-setup">
							<section className="panel">
								<div className="panel-header">
									<div>
										<div className="eyebrow">STEP 1 · TARGET REPOSITORY</div>
										<h2 className="panel-title">本地代码仓库与 Git 历史锚定</h2>
									</div>
								</div>

								<div className="field-block" style={{ marginBottom: 12 }}>
									<label className="field-label" htmlFor="repo-path-input">
										本地项目绝对路径
									</label>
									<input
										id="repo-path-input"
										className="input-text input-mono"
										value={repoPath}
										onChange={(e) => setRepoPath(e.target.value)}
									/>
									<span className="field-helper">
										基于 TypeScript Compiler AST 与 `git log --numstat` 提取高复杂度函数、并发挂起点与高频改动热点。
									</span>
								</div>

								{repoSuggestions.length > 0 && (
									<div className="field-block" style={{ marginBottom: 16 }}>
										<span className="field-label">快捷切换工作区仓库</span>
										<div className="chip-row">
											{repoSuggestions.map((item) => (
												<button
													key={item.path}
													type="button"
													className={`quick-chip ${repoPath === item.path ? "selected" : ""}`}
													onClick={() => setRepoPath(item.path)}
												>
													{item.name}
												</button>
											))}
										</div>
									</div>
								)}

								<div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
									<button
										type="button"
										className="btn"
										disabled={isScanning || !repoPath.trim()}
										onClick={() => void handleRunAlignment(true)}
									>
										{isScanning ? "正在扫描 AST 与 Git..." : "扫描并解析 JD 对齐度"}
									</button>
									<button
										type="button"
										className="btn btn-primary"
										disabled={isStartingSession || !repoPath.trim()}
										onClick={() => void handleStartGrilling()}
									>
										{isStartingSession ? "Pi-Agent 正在出题..." : "开启源码行级拷打"}
									</button>
								</div>
							</section>

							<section className="panel">
								<div className="panel-header">
									<div>
										<div className="eyebrow">STEP 2 · JOB DESCRIPTION</div>
										<h2 className="panel-title">目标岗位 JD 解析与能力建模</h2>
									</div>
								</div>

								<div className="field-block" style={{ marginBottom: 10 }}>
									<span className="field-label">典型极客岗位 JD 预设</span>
									<div className="chip-row">
										{jdPresets.map((preset) => (
											<button
												key={preset.id}
												type="button"
												className={`quick-chip ${selectedPresetId === preset.id ? "selected" : ""}`}
												onClick={() => {
													setSelectedPresetId(preset.id);
													setJdText(preset.jdText);
												}}
											>
												{preset.title}
											</button>
										))}
									</div>
								</div>

								<div className="field-block">
									<label className="field-label" htmlFor="jd-textarea">
										真实岗位 JD 全文（支持直接粘贴任意招聘 JD）
									</label>
									<textarea
										id="jd-textarea"
										className="input-textarea"
										rows={7}
										value={jdText}
										onChange={(e) => {
											setSelectedPresetId("custom");
											setJdText(e.target.value);
										}}
									/>
								</div>
							</section>
						</div>

						{isScanning && (
							<div className="metrics-strip">
								<div className="skeleton-block" />
								<div className="skeleton-block" />
								<div className="skeleton-block" />
								<div className="skeleton-block" />
							</div>
						)}

						{!isScanning && !scanReport && (
							<section className="panel" style={{ textAlign: "center", padding: "36px 20px" }}>
								<div className="eyebrow">READY FOR DEEP CODE AUDIT</div>
								<h3 style={{ margin: "8px 0", fontSize: 17 }}>
									尚未加载仓库扫描结果 — 点击上方「扫描并解析 JD 对齐度」或直接「开启源码行级拷打」
								</h3>
								<p style={{ color: "var(--text-secondary)", maxWidth: 620, margin: "0 auto" }}>
									系统将解析目标仓库的真实 AST 控制流、异步边界与 Git 提交历史，自动锁定面试官最易发难的精确源码行。
								</p>
							</section>
						)}

						{!isScanning && scanReport && alignmentReport && (
							<>
								<div className="metrics-strip">
									<div className="metric-tile">
										<div className="metric-label">JD × 仓库综合契合度</div>
										<div className="metric-value amber">{alignmentReport.overallScore} / 100</div>
									</div>
									<div className="metric-tile">
										<div className="metric-label">已扫描源码规模</div>
										<div className="metric-value">
											{scanReport.totalFiles} 文件 · {scanReport.totalLines.toLocaleString()} 行
										</div>
									</div>
									<div className="metric-tile">
										<div className="metric-label">锁定高危拷打热点</div>
										<div className="metric-value danger">{scanReport.hotspots.length} 处源码符号</div>
									</div>
									<div className="metric-tile">
										<div className="metric-label">Git 演进采样</div>
										<div className="metric-value success">
											{scanReport.gitHistory.headBranch}@{scanReport.gitHistory.headCommit} (
											{scanReport.gitHistory.totalCommitsSampled} commits)
										</div>
									</div>
								</div>

								<div className="panel" style={{ marginBottom: 16 }}>
									<div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
										<div>
											<span className="eyebrow">ALIGNMENT VERDICT · {alignmentReport.levelHint}</span>
											<h3 style={{ margin: "4px 0 6px", fontSize: 15 }}>{alignmentReport.roleTitle}</h3>
											<p style={{ margin: 0, color: "var(--text-secondary)" }}>{alignmentReport.verdictSummary}</p>
										</div>
									</div>

									{alignmentReport.vulnerabilityWarnings.length > 0 && (
										<div
											style={{
												marginTop: 12,
												padding: "10px 12px",
												background: "var(--danger-tint)",
												border: "1px solid rgba(239,68,68,0.35)",
												borderRadius: "var(--radius)",
											}}
										>
											<div style={{ fontWeight: 600, color: "#fca5a5", marginBottom: 4 }}>
												面试官高概率狙击软肋预警：
											</div>
											<ul style={{ margin: 0, paddingLeft: 18, color: "#fecaca", fontSize: 12.5 }}>
												{alignmentReport.vulnerabilityWarnings.map((w) => (
													<li key={w}>{w}</li>
												))}
											</ul>
										</div>
									)}
								</div>

								<div className="grid-dashboard">
									<section className="panel">
										<div className="panel-header">
											<div>
												<div className="eyebrow">8-DIMENSION MATRIX</div>
												<h3 className="panel-title">岗位能力诉求 × 仓库源码证据对齐</h3>
											</div>
										</div>

										<div className="competency-list">
											{alignmentReport.competencies.map((comp) => (
												<div key={comp.id} className="competency-row">
													<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
														<span style={{ fontWeight: 600 }}>
															{comp.label}{" "}
															{comp.requiredByJd && (
																<span className="badge badge-p1" style={{ marginLeft: 6 }}>
																	JD 核心要求
																</span>
															)}
														</span>
														<span
															className={`badge ${comp.status === "strong" ? "badge-ok" : comp.status === "missing" ? "badge-p0" : "badge-p1"}`}
														>
															{comp.repoScore} / 100
														</span>
													</div>
													<div className="progress-track">
														<div
															className={`progress-fill ${comp.status}`}
															style={{ width: `${Math.max(4, comp.repoScore)}%` }}
														/>
													</div>
													<div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{comp.gapAnalysis}</div>
													{comp.evidence.length > 0 && (
														<div className="chip-row" style={{ marginTop: 7 }}>
															{comp.evidence.map((ev) => (
																<button
																	key={ev.hotspotId}
																	type="button"
																	className="quick-chip"
																	style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}
																	onClick={() => setInspectedHotspotId(ev.hotspotId)}
																>
																	{ev.filePath}:L{ev.startLine}-L{ev.endLine}
																</button>
															))}
														</div>
													)}
												</div>
											))}
										</div>
									</section>

									<section className="panel">
										<div className="panel-header">
											<div>
												<div className="eyebrow">AST × GIT CHURN HOTSPOTS</div>
												<h3 className="panel-title">源码行级拷打靶点与实时代码预览</h3>
											</div>
										</div>

										{inspectedHotspot && (
											<div className="code-viewer" style={{ marginBottom: 14 }}>
												<div className="code-viewer-header">
													<span>
														{inspectedHotspot.filePath}:L{inspectedHotspot.startLine}-L{inspectedHotspot.endLine} (
														{inspectedHotspot.symbolName})
													</span>
													<span>
														复杂度 {inspectedHotspot.complexityScore} · Git {inspectedHotspot.churnCommits} commits
													</span>
												</div>
												<pre className="code-pre">{inspectedHotspot.snippet}</pre>
											</div>
										)}

										<div className="hotspot-list" style={{ maxHeight: 460, overflow: "auto" }}>
											{scanReport.hotspots.slice(0, 12).map((spot) => (
												<button
													key={spot.id}
													type="button"
													className={`hotspot-item ${inspectedHotspot?.id === spot.id ? "active" : ""}`}
													onClick={() => setInspectedHotspotId(spot.id)}
												>
													<div
														style={{
															display: "flex",
															justifyContent: "space-between",
															gap: 8,
															marginBottom: 4,
														}}
													>
														<span style={{ fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: 12.5 }}>
															{spot.symbolName}
														</span>
														<span className="badge badge-p1">Rank {spot.hotspotRankScore}</span>
													</div>
													<div
														style={{
															fontFamily: "var(--font-mono)",
															fontSize: 11.5,
															color: "var(--accent-strong)",
															marginBottom: 5,
														}}
													>
														{spot.filePath}:L{spot.startLine}-L{spot.endLine}
													</div>
													<div className="chip-row" style={{ marginBottom: 6 }}>
														{spot.riskTags.map((tag) => (
															<span key={tag} className="badge">
																{tag}
															</span>
														))}
													</div>
													<div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{spot.grillAngles[0]}</div>
												</button>
											))}
										</div>
									</section>
								</div>
							</>
						)}
					</div>
				)}

				{/* TAB 02: SOURCE-LINE GRILLING COCKPIT */}
				{activeTab === "cockpit" && (
					<div>
						<div
							className="panel"
							style={{
								marginBottom: 16,
								display: "flex",
								alignItems: "center",
								justifyContent: "space-between",
								flexWrap: "wrap",
								gap: 12,
							}}
						>
							<div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
								<span className="eyebrow">ACTIVE SESSION</span>
								{sessions.length > 0 ? (
									<select
										aria-label="选择历史拷打场次"
										className="input-select input-mono"
										style={{ width: "auto", minWidth: 320 }}
										value={activeSession?.id ?? ""}
										onChange={(e) => void handleSelectHistorySession(e.target.value)}
									>
										{sessions.map((s) => (
											<option key={s.id} value={s.id}>
												[{s.status === "completed" ? `已完结 ${s.overallScore ?? "-"}分` : "进行中"}] {s.repoName} —{" "}
												{s.jdTitle} ({s.answeredCount}轮)
											</option>
										))}
									</select>
								) : (
									<span style={{ color: "var(--text-secondary)" }}>暂无历史拷打场次</span>
								)}
							</div>
							<div style={{ display: "flex", gap: 10 }}>
								<button
									type="button"
									className="btn btn-primary"
									disabled={isStartingSession || !repoPath.trim()}
									onClick={() => void handleStartGrilling()}
								>
									{isStartingSession ? "正在初始化新场次..." : "新建一场源码拷打"}
								</button>
							</div>
						</div>

						{!activeSession && (
							<section className="panel" style={{ textAlign: "center", padding: "42px 20px" }}>
								<div className="eyebrow">NO ACTIVE GRILLING SESSION</div>
								<h3 style={{ margin: "8px 0" }}>尚未启动模拟面试场次</h3>
								<p style={{ color: "var(--text-secondary)", marginBottom: 16 }}>
									点击右上角「新建一场源码拷打」，Pi-Agent 将自动调用 `read_repo_lines` 与 `inspect_file_git_log` 锁定第一处源码热点发问。
								</p>
							</section>
						)}

						{activeSession && focusedRound && (
							<div className="grid-cockpit">
								{/* Left Pane: Anchored Code & Pi-Agent Tool Telemetry */}
								<section className="panel" style={{ position: "sticky", top: 78 }}>
									<div className="panel-header">
										<div>
											<div className="eyebrow">
												ANCHORED SOURCE · ROUND {focusedRound.roundIndex} (
												{STAGE_LABEL[focusedRound.stage] ?? focusedRound.stage})
											</div>
											<h3 className="panel-title" style={{ fontFamily: "var(--font-mono)" }}>
												{focusedRound.symbolName}
											</h3>
										</div>
										<span className="badge badge-p1">
											L{focusedRound.startLine}-L{focusedRound.endLine}
										</span>
									</div>

									<div className="code-viewer" style={{ marginBottom: 14 }}>
										<div className="code-viewer-header">
											<span>{focusedRound.filePath}</span>
											<span>真实仓库源码切片</span>
										</div>
										<pre className="code-pre">{focusedRound.codeSnippet}</pre>
									</div>

									<div>
										<div className="eyebrow" style={{ marginBottom: 6 }}>
											PI-AGENT TOOL EXECUTION TRACE ({focusedRound.toolTraces.length} CALLS)
										</div>
										<div className="trace-box">
											{focusedRound.toolTraces.length === 0 ? (
												<div className="trace-line">等待工具调用追踪...</div>
											) : (
												focusedRound.toolTraces.map((trace) => (
													<div key={trace.toolCallId} className="trace-line">
														<span style={{ color: "var(--accent-strong)", fontWeight: 600 }}>{trace.toolName}</span>(
														{trace.argsSummary}) — <span>{trace.durationMs}ms</span>
														<div style={{ color: "var(--text-muted)", fontSize: 11 }}>↳ {trace.outputPreview}</div>
													</div>
												))
											)}
										</div>
									</div>
								</section>

								{/* Right Pane: Multi-Round Interrogation & Grading Stream */}
								<section className="panel">
									<div className="panel-header">
										<div>
											<div className="eyebrow">INTERROGATION LOOP · {activeSession.modelLabel}</div>
											<h3 className="panel-title">
												{activeSession.jdTitle} · 当前均分:{" "}
												<span style={{ color: "var(--accent-strong)", fontFamily: "var(--font-mono)" }}>
													{activeSession.overallScore ?? "待首轮评分"}
												</span>
											</h3>
										</div>
										<span className={`badge ${activeSession.status === "completed" ? "badge-ok" : "badge-p1"}`}>
											{activeSession.status === "completed" ? "本场已完结" : `进行中 (${activeSession.answeredCount}/6)`}
										</span>
									</div>

									{lastCapturedSpot && (
										<div
											style={{
												marginBottom: 12,
												padding: "10px 12px",
												background: "var(--danger-tint)",
												border: "1px solid rgba(239,68,68,0.45)",
												borderRadius: "var(--radius)",
												display: "flex",
												alignItems: "center",
												justifyContent: "space-between",
												gap: 10,
											}}
										>
											<span style={{ fontSize: 12.5, color: "#fecaca" }}>
												已捕获 [{lastCapturedSpot.severity}] 源码盲区并持久化至 SQLite 复盘库：
												<strong> {lastCapturedSpot.title}</strong>
											</span>
											<button
												type="button"
												className="btn btn-sm btn-danger"
												onClick={() => {
													setSelectedSpotId(lastCapturedSpot.id);
													setNotesDraft(lastCapturedSpot.userNotes);
													setActiveTab("vault");
												}}
											>
												前往盲区复盘
											</button>
										</div>
									)}

									<div className="round-list">
										{activeSession.rounds.map((round) => (
											<div
												key={round.id}
												className={`round-card ${round.userAnswer === null ? "active-round" : ""}`}
											>
												<div
													style={{
														display: "flex",
														justifyContent: "space-between",
														alignItems: "center",
														gap: 8,
													}}
												>
													<span className="eyebrow">
														ROUND {round.roundIndex} · {STAGE_LABEL[round.stage] ?? round.stage}
													</span>
													<span className="badge" style={{ fontFamily: "var(--font-mono)" }}>
														{round.filePath}:L{round.startLine}-L{round.endLine}
													</span>
												</div>

												<div className="round-question">{round.question}</div>
												<div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8 }}>
													考察意图: {round.intent}
												</div>

												{round.userAnswer !== null && (
													<div
														style={{
															marginTop: 10,
															paddingTop: 10,
															borderTop: "1px solid var(--border-subtle)",
														}}
													>
														<div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-secondary)" }}>
															你的作答：
														</div>
														<p
															style={{
																margin: "4px 0 10px",
																whiteSpace: "pre-wrap",
																background: "var(--bg-code)",
																padding: "9px 11px",
																borderRadius: "var(--radius)",
																fontSize: 12.5,
															}}
														>
															{round.userAnswer}
														</p>

														{round.dimensions && (
															<div className="score-grid">
																<div className="score-cell">
																	<div className="score-cell-label">总评得分</div>
																	<div className="score-cell-val">{round.score}</div>
																</div>
																<div className="score-cell">
																	<div className="score-cell-label">原理准确度</div>
																	<div className="score-cell-val">{round.dimensions.accuracy}</div>
																</div>
																<div className="score-cell">
																	<div className="score-cell-label">边界与异常</div>
																	<div className="score-cell-val">{round.dimensions.boundary}</div>
																</div>
																<div className="score-cell">
																	<div className="score-cell-label">架构取舍</div>
																	<div className="score-cell-val">{round.dimensions.tradeoff}</div>
																</div>
															</div>
														)}

														<div
															style={{
																fontSize: 12.5,
																padding: "9px 11px",
																background: "rgba(245, 158, 11, 0.09)",
																borderLeft: "3px solid var(--accent)",
																borderRadius: "var(--radius)",
															}}
														>
															<strong>面试官犀利点评：</strong> {round.critique}
														</div>

														{round.referencePoints.length > 0 && (
															<details style={{ marginTop: 8, fontSize: 12, color: "var(--text-secondary)" }}>
																<summary style={{ cursor: "pointer", color: "var(--accent-strong)" }}>
																	展开 P7/Staff 高分作答核对清单
																</summary>
																<ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
																	{round.referencePoints.map((pt) => (
																		<li key={pt}>{pt}</li>
																	))}
																</ul>
															</details>
														)}
													</div>
												)}
											</div>
										))}
									</div>

									{pendingRound && (
										<div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--border-subtle)" }}>
											{isSubmittingAnswer && liveAgentLogs.length > 0 && (
												<div className="trace-box" style={{ marginBottom: 10 }}>
													{liveAgentLogs.map((log, i) => (
														<div key={`${i}-${log}`} className="trace-line">
															› {log}
														</div>
													))}
												</div>
											)}

											<div className="field-block" style={{ marginBottom: 10 }}>
												<div
													style={{
														display: "flex",
														justifyContent: "space-between",
														alignItems: "center",
														flexWrap: "wrap",
														gap: 8,
													}}
												>
													<label className="field-label" htmlFor="candidate-answer-box">
														针对上述源码行作答（支持 Ctrl + Enter 提交）
													</label>
													<div className="chip-row">
														<button
															type="button"
															className="quick-chip"
															onClick={() => fillSampleAnswer("deep")}
														>
															填入深度源码级应答示例
														</button>
														<button
															type="button"
															className="quick-chip"
															onClick={() => fillSampleAnswer("shallow")}
														>
															填入浅层回答（测试盲区自动捕获）
														</button>
													</div>
												</div>
												<textarea
													id="candidate-answer-box"
													className="input-textarea"
													rows={5}
													value={answerInput}
													disabled={isSubmittingAnswer}
													onKeyDown={handleAnswerKeyDown}
													onChange={(e) => setAnswerInput(e.target.value)}
												/>
											</div>

											<div style={{ display: "flex", justifyContent: "flex-end" }}>
												<button
													type="button"
													className="btn btn-primary"
													disabled={isSubmittingAnswer || !answerInput.trim()}
													onClick={() => void handleSubmitAnswer()}
												>
													{isSubmittingAnswer ? "Pi-Agent 正在核查源码并评分..." : "提交本轮作答并迎接下一击"}
												</button>
											</div>
										</div>
									)}
								</section>
							</div>
						)}
					</div>
				)}

				{/* TAB 03: PERSISTENT BLIND-SPOT REVIEW VAULT */}
				{activeTab === "vault" && (
					<div>
						{analytics && (
							<div className="metrics-strip">
								<div className="metric-tile">
									<div className="metric-label">SQLite 持久化盲区总数</div>
									<div className="metric-value">{analytics.totalCount}</div>
								</div>
								<div className="metric-tile">
									<div className="metric-label">P0 致命盲区待攻克</div>
									<div className="metric-value danger">{analytics.p0OpenCount}</div>
								</div>
								<div className="metric-tile">
									<div className="metric-label">待攻克 / 复盘中</div>
									<div className="metric-value amber">
										{analytics.openCount} / {analytics.reviewingCount}
									</div>
								</div>
								<div className="metric-tile">
									<div className="metric-label">盲区彻底掌握率</div>
									<div className="metric-value success">{analytics.masteryRate}%</div>
								</div>
							</div>
						)}

						<div
							className="panel"
							style={{
								marginBottom: 16,
								display: "flex",
								alignItems: "center",
								justifyContent: "space-between",
								flexWrap: "wrap",
								gap: 12,
							}}
						>
							<div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
								<select
									aria-label="按掌握状态筛选"
									className="input-select"
									style={{ width: "auto" }}
									value={vaultStatusFilter}
									onChange={(e) => setVaultStatusFilter(e.target.value as MasteryStatus | "all")}
								>
									<option value="all">全部状态</option>
									<option value="open">待攻克 (Open)</option>
									<option value="reviewing">复盘中 (Reviewing)</option>
									<option value="mastered">已掌握 (Mastered)</option>
								</select>

								<select
									aria-label="按严重度筛选"
									className="input-select"
									style={{ width: "auto" }}
									value={vaultSeverityFilter}
									onChange={(e) => setVaultSeverityFilter(e.target.value as BlindSpotSeverity | "all")}
								>
									<option value="all">全部严重等级</option>
									<option value="P0">P0 致命盲区</option>
									<option value="P1">P1 核心短板</option>
									<option value="P2">P2 细节欠缺</option>
								</select>

								<input
									aria-label="搜索盲区关键词或文件名"
									className="input-text"
									style={{ width: 240 }}
									value={vaultSearch}
									onChange={(e) => setVaultSearch(e.target.value)}
								/>
							</div>

							<a className="btn" href="/api/export/markdown" download="pi-interview-blindspots-retro.md">
								导出 Markdown 复盘报告
							</a>
						</div>

						{blindSpots.length === 0 ? (
							<section className="panel" style={{ textAlign: "center", padding: "40px 20px" }}>
								<div className="eyebrow">BLIND-SPOT VAULT EMPTY</div>
								<h3 style={{ margin: "8px 0" }}>当前筛选条件下没有盲区记录</h3>
								<p style={{ color: "var(--text-secondary)" }}>
									在「02 源码行级拷打舱」中，一旦某轮作答暴露出边界漏洞或得分低于阈值，Pi-Agent 的 `persist_blind_spot` 工具会自动将源码行快照与修复指南写入本地 SQLite 数据库。
								</p>
							</section>
						) : (
							<div className="grid-vault">
								<section className="panel" style={{ maxHeight: 680, overflow: "auto" }}>
									<div className="panel-header">
										<h3 className="panel-title">盲区队列 ({blindSpots.length})</h3>
									</div>
									<div className="vault-list">
										{blindSpots.map((spot) => (
											<button
												key={spot.id}
												type="button"
												className={`hotspot-item ${selectedBlindSpot?.id === spot.id ? "active" : ""}`}
												onClick={() => {
													setSelectedSpotId(spot.id);
													setNotesDraft(spot.userNotes);
												}}
											>
												<div
													style={{
														display: "flex",
														justifyContent: "space-between",
														alignItems: "center",
														marginBottom: 5,
													}}
												>
													<span className={`badge ${spot.severity === "P0" ? "badge-p0" : "badge-p1"}`}>
														{spot.severity}
													</span>
													<span
														className={`badge ${spot.masteryStatus === "mastered" ? "badge-ok" : spot.masteryStatus === "reviewing" ? "badge-p1" : "badge-p0"}`}
													>
														{MASTERY_LABEL[spot.masteryStatus]}
													</span>
												</div>
												<div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{spot.title}</div>
												<div
													style={{
														fontFamily: "var(--font-mono)",
														fontSize: 11,
														color: "var(--accent-strong)",
													}}
												>
													{spot.filePath}:L{spot.startLine}-L{spot.endLine}
												</div>
											</button>
										))}
									</div>
								</section>

								{selectedBlindSpot && (
									<section className="panel">
										<div className="panel-header">
											<div>
												<div className="eyebrow">
													{selectedBlindSpot.repoName} · {selectedBlindSpot.category} · 已复习{" "}
													{selectedBlindSpot.reviewCount} 次
												</div>
												<h3 className="panel-title">{selectedBlindSpot.title}</h3>
											</div>
											<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
												<button
													type="button"
													className="btn btn-sm"
													disabled={isSavingReview}
													onClick={() =>
														void handleReviewUpdate(selectedBlindSpot, {
															masteryStatus: "reviewing",
															userNotes: notesDraft,
														})
													}
												>
													标记复盘中
												</button>
												<button
													type="button"
													className="btn btn-sm btn-success"
													disabled={isSavingReview}
													onClick={() =>
														void handleReviewUpdate(selectedBlindSpot, {
															masteryStatus: "mastered",
															confidenceLevel: 5,
															userNotes: notesDraft,
														})
													}
												>
													标记已彻底掌握
												</button>
												<button
													type="button"
													className="btn btn-sm btn-danger"
													onClick={() => void handleDeleteSpot(selectedBlindSpot.id)}
												>
													移除
												</button>
											</div>
										</div>

										<div className="code-viewer" style={{ marginBottom: 14 }}>
											<div className="code-viewer-header">
												<span>
													{selectedBlindSpot.filePath}:L{selectedBlindSpot.startLine}-L{selectedBlindSpot.endLine} (
													{selectedBlindSpot.symbolName})
												</span>
												<span>下次艾宾浩斯复习: {selectedBlindSpot.nextReviewAt.slice(0, 16).replace("T", " ")}</span>
											</div>
											<pre className="code-pre">{selectedBlindSpot.codeSnippet}</pre>
										</div>

										<div style={{ display: "grid", gap: 10, marginBottom: 14 }}>
											<div className="competency-row">
												<div style={{ fontWeight: 600, color: "#fca5a5", marginBottom: 3 }}>当时暴露的核心盲点</div>
												<div style={{ fontSize: 13 }}>{selectedBlindSpot.candidateGap}</div>
											</div>
											<div className="competency-row">
												<div style={{ fontWeight: 600, color: "var(--accent-strong)", marginBottom: 3 }}>
													技术根因剖析
												</div>
												<div style={{ fontSize: 13 }}>{selectedBlindSpot.rootCause}</div>
											</div>
											<div className="competency-row">
												<div style={{ fontWeight: 600, color: "#6ee7b7", marginBottom: 3 }}>
													源码级修复与专项攻克行动指南
												</div>
												<div style={{ fontSize: 13 }}>{selectedBlindSpot.repairGuide}</div>
											</div>
											<div className="competency-row">
												<div style={{ fontWeight: 600, marginBottom: 3 }}>P7 / Staff 满分参考答法</div>
												<div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
													{selectedBlindSpot.referenceAnswer}
												</div>
											</div>
										</div>

										<div className="field-block" style={{ marginBottom: 12 }}>
											<span className="field-label">掌握自信度自评 (1-5)</span>
											<div className="chip-row">
												{[1, 2, 3, 4, 5].map((lvl) => (
													<button
														key={lvl}
														type="button"
														className={`quick-chip ${selectedBlindSpot.confidenceLevel === lvl ? "selected" : ""}`}
														onClick={() =>
															void handleReviewUpdate(selectedBlindSpot, {
																confidenceLevel: lvl,
																userNotes: notesDraft,
															})
														}
													>
														Lv.{lvl}
													</button>
												))}
											</div>
										</div>

										<div className="field-block">
											<label className="field-label" htmlFor="spot-notes-box">
												个人复盘心得与重构成果记录（持久化至本地 SQLite）
											</label>
											<textarea
												id="spot-notes-box"
												className="input-textarea"
												rows={3}
												value={notesDraft}
												onChange={(e) => setNotesDraft(e.target.value)}
											/>
											<div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
												<button
													type="button"
													className="btn btn-primary btn-sm"
													disabled={isSavingReview}
													onClick={() => void handleReviewUpdate(selectedBlindSpot, { userNotes: notesDraft })}
												>
													{isSavingReview ? "保存中..." : "保存复盘笔记"}
												</button>
											</div>
										</div>
									</section>
								)}
							</div>
						)}
					</div>
				)}
			</main>

			{showEngineModal && (
				<div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="engine-modal-title">
					<div className="modal-card">
						<div className="panel-header">
							<div>
								<div className="eyebrow">PI-AI ENGINE CONFIGURATION</div>
								<h3 id="engine-modal-title" className="panel-title">
									切换拷打推理引擎（支持零 Key 离线 AST 或在线 LLM）
								</h3>
							</div>
						</div>

						<div style={{ display: "grid", gap: 12 }}>
							<div className="field-block">
								<label className="field-label" htmlFor="cfg-mode">
									运行模式
								</label>
								<select
									id="cfg-mode"
									className="input-select"
									value={cfgMode}
									onChange={(e) => setCfgMode(e.target.value as "ast-deterministic" | "pi-ai-llm")}
								>
									<option value="ast-deterministic">
										AST Deterministic Engine（零 API Key 开箱即用，真实运行 pi-agent-core 工具链）
									</option>
									<option value="pi-ai-llm">Pi-AI Live LLM Streaming（使用 @earendil-works/pi-ai 在线大模型）</option>
								</select>
							</div>

							{cfgMode === "pi-ai-llm" && (
								<>
									<div className="field-block">
										<label className="field-label" htmlFor="cfg-provider">
											Pi-AI Provider 协议
										</label>
										<select
											id="cfg-provider"
											className="input-select"
											value={cfgProvider}
											onChange={(e) =>
												setCfgProvider(e.target.value as "openai-compatible" | "anthropic" | "google")
											}
										>
											<option value="openai-compatible">OpenAI / DeepSeek / 任意 OpenAI-Compatible</option>
											<option value="anthropic">Anthropic Messages API</option>
											<option value="google">Google Gemini Generative AI</option>
										</select>
									</div>

									<div className="field-block">
										<label className="field-label" htmlFor="cfg-model">
											模型 ID (Model ID)
										</label>
										<input
											id="cfg-model"
											className="input-text input-mono"
											value={cfgModelId}
											onChange={(e) => setCfgModelId(e.target.value)}
										/>
									</div>

									<div className="field-block">
										<label className="field-label" htmlFor="cfg-baseurl">
											API Base URL
										</label>
										<input
											id="cfg-baseurl"
											className="input-text input-mono"
											value={cfgBaseUrl}
											onChange={(e) => setCfgBaseUrl(e.target.value)}
										/>
									</div>

									<div className="field-block">
										<label className="field-label" htmlFor="cfg-apikey">
											API Key（仅保存在当前本地进程内存，不落盘）
										</label>
										<input
											id="cfg-apikey"
											type="password"
											className="input-text input-mono"
											value={cfgApiKey}
											onChange={(e) => setCfgApiKey(e.target.value)}
										/>
									</div>
								</>
							)}

							<div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 6 }}>
								<button type="button" className="btn" onClick={() => setShowEngineModal(false)}>
									取消
								</button>
								<button type="button" className="btn btn-primary" onClick={() => void handleSaveEngineConfig()}>
									应用引擎配置
								</button>
							</div>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
