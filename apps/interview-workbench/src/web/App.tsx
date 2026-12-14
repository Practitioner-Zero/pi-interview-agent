// CodeGrill Studio Shell — orchestrates Project Audit, 1v1 Interview Room, Blind-Spot Vault, and Engine Drawer.

import { useCallback, useEffect, useMemo, useState } from "react";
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
import { BlindSpotVaultView } from "./components/BlindSpotVaultView.tsx";
import { EngineDrawer } from "./components/EngineDrawer.tsx";
import { InterviewRoomView } from "./components/InterviewRoomView.tsx";
import { OverviewSetupView } from "./components/OverviewSetupView.tsx";

type ActiveTab = "align" | "cockpit" | "vault";

export function App() {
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
		setLiveAgentLogs(["正在通过 Pi-Agent 核查目标源码行与上下文..."]);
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

	const openCount = analytics ? analytics.openCount + analytics.reviewingCount : 0;

	return (
		<div className="app-shell">
			<header className="studio-nav">
				<div className="studio-nav-inner">
					<div className="brand-lockup">
						<span className="brand-mark" aria-hidden="true">
							&gt;_
						</span>
						<span className="brand-name">CodeGrill</span>
						<span className="brand-tag">源码级模拟面试室</span>
					</div>

					<nav className="nav-segmented" aria-label="主导航">
						<button
							type="button"
							className={`nav-pill ${activeTab === "align" ? "active" : ""}`}
							onClick={() => setActiveTab("align")}
						>
							项目体检
						</button>
						<button
							type="button"
							className={`nav-pill ${activeTab === "cockpit" ? "active" : ""}`}
							onClick={() => setActiveTab("cockpit")}
						>
							模拟面试室
						</button>
						<button
							type="button"
							className={`nav-pill ${activeTab === "vault" ? "active" : ""}`}
							onClick={() => setActiveTab("vault")}
						>
							<span>盲区复盘库</span>
							{openCount > 0 && <span className="nav-counter tabular">{openCount}</span>}
						</button>
					</nav>

					<div className="nav-right">
						<button type="button" className="engine-trigger" onClick={() => setEngineDrawerOpen(true)}>
							<span className={`live-dot ${runtimeConfig?.mode === "pi-ai-llm" ? "" : "offline"}`} />
							<span>
								{runtimeConfig?.mode === "pi-ai-llm" ? runtimeConfig.modelId : "离线引擎 · 配置模型"}
							</span>
						</button>
					</div>
				</div>
			</header>

			<main className="studio-main">
				{errorMsg && (
					<div className="alert-bar" role="alert">
						<span>{errorMsg}</span>
						<button type="button" className="btn btn-sm btn-ghost" onClick={() => setErrorMsg(null)}>
							关闭
						</button>
					</div>
				)}

				{activeTab === "align" && (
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
						onSelectHotspot={setInspectedHotspotId}
						onRunAlignment={() => void handleRunAlignment()}
						onStartInterview={() => void handleStartInterview()}
					/>
				)}

				{activeTab === "cockpit" && (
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
				)}

				{activeTab === "vault" && (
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
