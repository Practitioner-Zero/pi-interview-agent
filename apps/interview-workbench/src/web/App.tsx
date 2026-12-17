// CodeGrill v2 Studio Shell — Sidebar navigation, Light/Dark theme, 4 closed-loop views, and Engine Drawer.

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
	BlindSpotAnalytics,
	BlindSpotRecord,
	BlindSpotSeverity,
	CodeHotspot,
	HarnessTelemetrySnapshot,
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
	type BenchmarkEvalReport,
	createCustomJdPresetApi,
	createGrillSession,
	deleteCustomJdPresetApi,
	fetchBlindSpots,
	fetchPresets,
	fetchSessionDetail,
	fetchSessions,
	fetchTelemetry,
	patchBlindSpot,
	removeBlindSpot,
	runEvalBenchmarkApi,
	runJdAlignment,
	submitAnswerStream,
	updateLlmConfig,
} from "./api.ts";
import { BlindSpotVaultView } from "./components/BlindSpotVaultView.tsx";
import { EngineDrawer } from "./components/EngineDrawer.tsx";
import {
	IconActivity,
	IconMoon,
	IconScan,
	IconSliders,
	IconSun,
	IconTerminal,
	IconVault,
} from "./components/Icons.tsx";
import { InterviewRoomView } from "./components/InterviewRoomView.tsx";
import { OverviewSetupView } from "./components/OverviewSetupView.tsx";
import { TelemetryEvalView } from "./components/TelemetryEvalView.tsx";

type ActiveTab = "align" | "cockpit" | "vault" | "telemetry";
type ThemeMode = "light" | "dark";

function readInitialTheme(): ThemeMode {
	try {
		const saved = localStorage.getItem("codegrill-theme");
		if (saved === "dark" || saved === "light") return saved;
	} catch {
		// Ignore storage access errors.
	}
	return "light";
}

export function App() {
	const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
	const [activeTab, setActiveTab] = useState<ActiveTab>("align");
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	// Workspace presets & LLM engine state
	const [repoPath, setRepoPath] = useState("");
	const [repoSuggestions, setRepoSuggestions] = useState<readonly { name: string; path: string }[]>([]);
	const [jdPresets, setJdPresets] = useState<readonly JdPreset[]>([]);
	const [selectedPresetId, setSelectedPresetId] = useState("");
	const [jdText, setJdText] = useState("");
	const [runtimeConfig, setRuntimeConfig] = useState<LlmRuntimeConfig | null>(null);
	const [engineDrawerOpen, setEngineDrawerOpen] = useState(false);

	// Audit & JD alignment state
	const [isScanning, setIsScanning] = useState(false);
	const [scanReport, setScanReport] = useState<RepoScanReport | null>(null);
	const [alignmentReport, setAlignmentReport] = useState<JdAlignmentReport | null>(null);
	const [inspectedHotspotId, setInspectedHotspotId] = useState<string | null>(null);

	// Interview room state
	const [sessions, setSessions] = useState<readonly InterviewSessionSummary[]>([]);
	const [activeSession, setActiveSession] = useState<InterviewSessionDetail | null>(null);
	const [isStartingSession, setIsStartingSession] = useState(false);
	const [answerInput, setAnswerInput] = useState("");
	const [isSubmittingAnswer, setIsSubmittingAnswer] = useState(false);
	const [liveAgentLogs, setLiveAgentLogs] = useState<readonly string[]>([]);
	const [lastCapturedSpot, setLastCapturedSpot] = useState<BlindSpotRecord | null>(null);

	// Blind-spot vault state
	const [blindSpots, setBlindSpots] = useState<readonly BlindSpotRecord[]>([]);
	const [analytics, setAnalytics] = useState<BlindSpotAnalytics | null>(null);
	const [vaultStatusFilter, setVaultStatusFilter] = useState<MasteryStatus | "all">("all");
	const [vaultSeverityFilter, setVaultSeverityFilter] = useState<BlindSpotSeverity | "all">("all");
	const [vaultSearch, setVaultSearch] = useState("");
	const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
	const [notesDraft, setNotesDraft] = useState("");
	const [isSavingReview, setIsSavingReview] = useState(false);

	// Telemetry & Benchmark Eval state
	const [telemetry, setTelemetry] = useState<HarnessTelemetrySnapshot | null>(null);
	const [evalReport, setEvalReport] = useState<BenchmarkEvalReport | null>(null);
	const [isRunningEval, setIsRunningEval] = useState(false);

	useEffect(() => {
		document.documentElement.setAttribute("data-theme", theme);
		try {
			localStorage.setItem("codegrill-theme", theme);
		} catch {
			// Ignore storage errors.
		}
	}, [theme]);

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

	const refreshSessions = useCallback(async () => {
		try {
			const res = await fetchSessions();
			setSessions(res.sessions);
		} catch {
			// Ignore background list refresh issues.
		}
	}, []);

	const refreshTelemetry = useCallback(async () => {
		try {
			const res = await fetchTelemetry();
			setTelemetry(res.telemetry);
		} catch {
			// Ignore background telemetry fetch errors.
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
				if (presets.jdPresets[0]) {
					setSelectedPresetId(presets.jdPresets[0].id);
					setJdText(presets.jdPresets[0].jdText);
				}
				const sessRes = await fetchSessions();
				setSessions(sessRes.sessions);
				if (sessRes.sessions[0]) {
					const detail = await fetchSessionDetail(sessRes.sessions[0].id);
					setActiveSession(detail.session);
					setRepoPath(detail.session.repoPath);
					setScanReport(detail.session.scan);
					setAlignmentReport(detail.session.alignment);
					setInspectedHotspotId(
						detail.session.alignment.grillTargets[0]?.hotspot.id ?? detail.session.scan.hotspots[0]?.id ?? null,
					);
				}
				await refreshTelemetry();
			} catch (err) {
				setErrorMsg(err instanceof Error ? err.message : String(err));
			}
		})();
	}, [refreshTelemetry]);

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

	async function handleRunAlignment(): Promise<void> {
		setErrorMsg(null);
		setIsScanning(true);
		try {
			const res = await runJdAlignment(repoPath, jdText, true);
			setScanReport(res.scan);
			setAlignmentReport(res.alignment);
			setInspectedHotspotId(res.alignment.grillTargets[0]?.hotspot.id ?? res.scan.hotspots[0]?.id ?? null);
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		} finally {
			setIsScanning(false);
		}
	}

	async function handleStartInterview(): Promise<void> {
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
			await refreshSessions();
			await refreshTelemetry();
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		} finally {
			setIsStartingSession(false);
		}
	}

	async function handleSelectSession(sessionId: string): Promise<void> {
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
		setLiveAgentLogs(["正在通过 Pi-Agent 核查源码行与跨文件调用链..."]);
		setLastCapturedSpot(null);
		try {
			const outcome = await submitAnswerStream({
				sessionId: activeSession.id,
				answer: answerInput.trim(),
				onProgress: (evt) => {
					if (evt.kind === "tool_start" || evt.kind === "status") {
						setLiveAgentLogs((prev) => [...prev.slice(-5), evt.text]);
					}
				},
			});
			setActiveSession(outcome.session);
			setAnswerInput("");
			if (outcome.createdBlindSpot) {
				setLastCapturedSpot(outcome.createdBlindSpot);
			}
			await refreshSessions();
			await refreshVault();
			await refreshTelemetry();
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		} finally {
			setIsSubmittingAnswer(false);
			setLiveAgentLogs([]);
		}
	}

	async function handleUpdateReview(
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

	async function handleDeleteSpot(id: string): Promise<void> {
		setErrorMsg(null);
		try {
			await removeBlindSpot(id);
			setSelectedSpotId(null);
			await refreshVault();
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		}
	}

	async function handleSaveEngine(payload: {
		mode: "ast-deterministic" | "pi-ai-llm";
		provider: "openai-compatible" | "anthropic" | "google";
		modelId: string;
		baseUrl: string;
		apiKey?: string;
	}): Promise<void> {
		const res = await updateLlmConfig(payload);
		setRuntimeConfig(res.config);
	}

	async function handleCreateCustomJd(payload: {
		title: string;
		companyStyle: string;
		jdText: string;
	}): Promise<void> {
		setErrorMsg(null);
		try {
			const res = await createCustomJdPresetApi(payload);
			setJdPresets(res.jdPresets);
			setSelectedPresetId(res.preset.id);
			setJdText(res.preset.jdText);
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		}
	}

	async function handleDeleteCustomJd(id: string): Promise<void> {
		setErrorMsg(null);
		try {
			const res = await deleteCustomJdPresetApi(id);
			setJdPresets(res.jdPresets);
			if (selectedPresetId === id && res.jdPresets[0]) {
				setSelectedPresetId(res.jdPresets[0].id);
				setJdText(res.jdPresets[0].jdText);
			}
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		}
	}

	async function handleRunBenchmark(forceOffline: boolean): Promise<void> {
		setErrorMsg(null);
		setIsRunningEval(true);
		try {
			const res = await runEvalBenchmarkApi({ forceOffline });
			setEvalReport(res.report);
			await refreshTelemetry();
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		} finally {
			setIsRunningEval(false);
		}
	}

	const openCount = analytics ? analytics.openCount + analytics.reviewingCount : 0;

	return (
		<div className="app-layout">
			{/* Left Slim Product Sidebar */}
			<aside className="sidebar" aria-label="主导航栏">
				<div className="sidebar-brand">
					<span className="brand-mark" aria-hidden="true">
						&gt;_
					</span>
					<div>
						<div className="brand-name">CodeGrill</div>
						<div className="brand-sub">源码级模拟面试官</div>
					</div>
				</div>

				<nav className="sidebar-nav">
					<button
						type="button"
						className={`sidebar-item ${activeTab === "align" ? "active" : ""}`}
						onClick={() => setActiveTab("align")}
					>
						<span className="sidebar-item-left">
							<IconScan />
							<span>项目体检</span>
						</span>
					</button>

					<button
						type="button"
						className={`sidebar-item ${activeTab === "cockpit" ? "active" : ""}`}
						onClick={() => setActiveTab("cockpit")}
					>
						<span className="sidebar-item-left">
							<IconTerminal />
							<span>模拟面试室</span>
						</span>
					</button>

					<button
						type="button"
						className={`sidebar-item ${activeTab === "vault" ? "active" : ""}`}
						onClick={() => setActiveTab("vault")}
					>
						<span className="sidebar-item-left">
							<IconVault />
							<span>盲区复盘库</span>
						</span>
						{openCount > 0 && <span className="nav-counter tabular">{openCount}</span>}
					</button>

					<button
						type="button"
						className={`sidebar-item ${activeTab === "telemetry" ? "active" : ""}`}
						onClick={() => {
							setActiveTab("telemetry");
							void refreshTelemetry();
						}}
					>
						<span className="sidebar-item-left">
							<IconActivity />
							<span>遥测与评测</span>
						</span>
					</button>
				</nav>

				<div className="sidebar-footer">
					<button type="button" className="engine-card-btn" onClick={() => setEngineDrawerOpen(true)}>
						<div className="engine-status-row">
							<span>
								<span className={`live-dot ${runtimeConfig?.mode === "pi-ai-llm" ? "" : "offline"}`} />
								{runtimeConfig?.mode === "pi-ai-llm" ? "在线模型已就绪" : "离线零 Key 模式"}
							</span>
							<IconSliders size={14} />
						</div>
						<div className="mono section-sub" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
							{runtimeConfig?.mode === "pi-ai-llm" ? runtimeConfig.modelId : "点击配置 DeepSeek / LLM"}
						</div>
					</button>

					<button
						type="button"
						className="theme-toggle-btn"
						onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
					>
						<span>{theme === "light" ? "切换暗色模式" : "切换浅色模式"}</span>
						{theme === "light" ? <IconMoon /> : <IconSun />}
					</button>
				</div>
			</aside>

			{/* Main Content Stage */}
			<main className="studio-content">
				{errorMsg && (
					<div className="alert-bar" role="alert">
						<span>{errorMsg}</span>
						<button type="button" className="btn btn-sm btn-ghost" onClick={() => setErrorMsg(null)}>
							关闭
						</button>
					</div>
				)}

				{activeTab === "align" && (
					<div className="view-enter">
						<OverviewSetupView
							repoPath={repoPath}
							repoSuggestions={repoSuggestions}
							jdPresets={jdPresets}
							selectedPresetId={selectedPresetId}
							jdText={jdText}
							isScanning={isScanning}
							isStartingSession={isStartingSession}
							scanReport={scanReport}
							alignmentReport={alignmentReport}
							inspectedHotspot={inspectedHotspot}
							onChangeRepoPath={setRepoPath}
							onSelectPreset={(preset) => {
								setSelectedPresetId(preset.id);
								setJdText(preset.jdText);
							}}
							onChangeJdText={(text) => {
								setSelectedPresetId("custom");
								setJdText(text);
							}}
							onCreateCustomJd={handleCreateCustomJd}
							onDeleteCustomJd={handleDeleteCustomJd}
							onSelectHotspot={setInspectedHotspotId}
							onRunAlignment={() => void handleRunAlignment()}
							onStartInterview={() => void handleStartInterview()}
						/>
					</div>
				)}

				{activeTab === "cockpit" && (
					<div className="view-enter">
						<InterviewRoomView
							sessions={sessions}
							activeSession={activeSession}
							focusedRound={focusedRound}
							pendingRound={pendingRound}
							answerInput={answerInput}
							isStartingSession={isStartingSession}
							isSubmittingAnswer={isSubmittingAnswer}
							liveAgentLogs={liveAgentLogs}
							lastCapturedSpot={lastCapturedSpot}
							onSelectSession={(id) => void handleSelectSession(id)}
							onStartNewSession={() => void handleStartInterview()}
							onChangeAnswer={setAnswerInput}
							onSubmitAnswer={() => void handleSubmitAnswer()}
							onOpenBlindSpot={(spot) => {
								setSelectedSpotId(spot.id);
								setNotesDraft(spot.userNotes);
								setActiveTab("vault");
							}}
						/>
					</div>
				)}

				{activeTab === "vault" && (
					<div className="view-enter">
						<BlindSpotVaultView
							blindSpots={blindSpots}
							analytics={analytics}
							statusFilter={vaultStatusFilter}
							severityFilter={vaultSeverityFilter}
							searchQuery={vaultSearch}
							selectedSpot={selectedBlindSpot}
							notesDraft={notesDraft}
							isSaving={isSavingReview}
							onChangeStatusFilter={setVaultStatusFilter}
							onChangeSeverityFilter={setVaultSeverityFilter}
							onChangeSearch={setVaultSearch}
							onSelectSpot={(spot) => {
								setSelectedSpotId(spot.id);
								setNotesDraft(spot.userNotes);
							}}
							onChangeNotes={setNotesDraft}
							onUpdateReview={(spot, patch) => void handleUpdateReview(spot, patch)}
							onDeleteSpot={(id) => void handleDeleteSpot(id)}
						/>
					</div>
				)}

				{activeTab === "telemetry" && (
					<TelemetryEvalView
						telemetry={telemetry}
						scanReport={scanReport}
						evalReport={evalReport}
						isRunningEval={isRunningEval}
						onRefreshTelemetry={() => void refreshTelemetry()}
						onRunBenchmark={(offline) => void handleRunBenchmark(offline)}
					/>
				)}
			</main>

			<EngineDrawer
				open={engineDrawerOpen}
				config={runtimeConfig}
				onClose={() => setEngineDrawerOpen(false)}
				onSave={handleSaveEngine}
			/>
		</div>
	);
}
