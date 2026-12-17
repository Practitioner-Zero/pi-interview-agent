// Typed browser API client + SSE stream consumer for the Pi Geek Interviewer web console.

import type {
	BlindSpotAnalytics,
	BlindSpotRecord,
	BlindSpotSeverity,
	HarnessTelemetrySnapshot,
	InterviewSessionDetail,
	InterviewSessionSummary,
	JdAlignmentReport,
	JdPreset,
	LlmRuntimeConfig,
	MasteryStatus,
	RepoScanReport,
} from "../types.ts";

export interface BenchmarkEvalCase {
	readonly id: string;
	readonly name: string;
	readonly passed: boolean;
	readonly durationMs: number;
	readonly detail: string;
	readonly score?: number;
}

export interface BenchmarkEvalReport {
	readonly executedAt: string;
	readonly engineMode: "ast-deterministic" | "pi-ai-llm";
	readonly modelLabel: string;
	readonly targetRepo: string;
	readonly totalCases: number;
	readonly passedCases: number;
	readonly passRate: number;
	readonly scoreSeparation: number;
	readonly totalDurationMs: number;
	readonly cases: readonly BenchmarkEvalCase[];
	readonly telemetry: HarnessTelemetrySnapshot;
}

export interface PresetsResponse {
	readonly defaultRepoPath: string;
	readonly repoSuggestions: readonly { readonly name: string; readonly path: string }[];
	readonly jdPresets: readonly JdPreset[];
	readonly runtime: LlmRuntimeConfig;
}

export interface StreamProgressPayload {
	readonly kind: "tool_start" | "tool_end" | "text_delta" | "status";
	readonly text: string;
	readonly toolName?: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, {
		...init,
		headers: {
			"Content-Type": "application/json",
			...(init?.headers ?? {}),
		},
	});
	const data = (await response.json()) as T & { error?: string };
	if (!response.ok) {
		throw new Error(data.error ?? `Request failed (${response.status})`);
	}
	return data;
}

export function fetchPresets(): Promise<PresetsResponse> {
	return requestJson<PresetsResponse>("/api/presets");
}

export function updateLlmConfig(payload: {
	mode: "ast-deterministic" | "pi-ai-llm";
	provider: "openai-compatible" | "anthropic" | "google";
	modelId: string;
	baseUrl: string;
	apiKey?: string;
}): Promise<{ config: LlmRuntimeConfig }> {
	return requestJson<{ config: LlmRuntimeConfig }>("/api/config", {
		method: "POST",
		body: JSON.stringify(payload),
	});
}

export function runRepoScan(repoPath: string): Promise<{ scan: RepoScanReport }> {
	return requestJson<{ scan: RepoScanReport }>("/api/scan", {
		method: "POST",
		body: JSON.stringify({ repoPath }),
	});
}

export function runJdAlignment(
	repoPath: string,
	jdText: string,
	forceRescan = false,
): Promise<{ scan: RepoScanReport; alignment: JdAlignmentReport }> {
	return requestJson<{ scan: RepoScanReport; alignment: JdAlignmentReport }>("/api/align", {
		method: "POST",
		body: JSON.stringify({ repoPath, jdText, forceRescan }),
	});
}

export function fetchSessions(): Promise<{ sessions: InterviewSessionSummary[] }> {
	return requestJson<{ sessions: InterviewSessionSummary[] }>("/api/sessions");
}

export function fetchSessionDetail(sessionId: string): Promise<{ session: InterviewSessionDetail }> {
	return requestJson<{ session: InterviewSessionDetail }>(`/api/sessions/${sessionId}`);
}

export function createGrillSession(repoPath: string, jdText: string): Promise<{ session: InterviewSessionDetail }> {
	return requestJson<{ session: InterviewSessionDetail }>("/api/sessions", {
		method: "POST",
		body: JSON.stringify({ repoPath, jdText }),
	});
}

export async function submitAnswerStream(params: {
	sessionId: string;
	answer: string;
	onProgress: (event: StreamProgressPayload) => void;
}): Promise<{
	session: InterviewSessionDetail;
	createdBlindSpot: BlindSpotRecord | null;
}> {
	const response = await fetch(`/api/sessions/${params.sessionId}/answer?stream=1`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ answer: params.answer }),
	});
	if (!response.ok || !response.body) {
		const errJson = (await response.json().catch(() => ({}))) as { error?: string };
		throw new Error(errJson.error ?? `Streaming answer failed (${response.status})`);
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let finalSession: InterviewSessionDetail | null = null;
	let createdBlindSpot: BlindSpotRecord | null = null;

	while (true) {
		const { value, done } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });

		let sepIndex = buffer.indexOf("\n\n");
		while (sepIndex !== -1) {
			const rawFrame = buffer.slice(0, sepIndex);
			buffer = buffer.slice(sepIndex + 2);
			sepIndex = buffer.indexOf("\n\n");

			let eventType = "message";
			let dataPayload = "";
			for (const line of rawFrame.split("\n")) {
				if (line.startsWith("event:")) eventType = line.slice(6).trim();
				else if (line.startsWith("data:")) dataPayload += line.slice(5).trim();
			}
			if (!dataPayload) continue;
			const parsed = JSON.parse(dataPayload) as Record<string, unknown>;
			if (eventType === "progress") {
				params.onProgress(parsed as unknown as StreamProgressPayload);
			} else if (eventType === "complete") {
				const result = parsed.result as { createdBlindSpot: BlindSpotRecord | null };
				createdBlindSpot = result?.createdBlindSpot ?? null;
				finalSession = parsed.session as InterviewSessionDetail;
			} else if (eventType === "error") {
				throw new Error(String(parsed.error ?? "Unknown SSE error"));
			}
		}
	}

	if (!finalSession) {
		const reloaded = await fetchSessionDetail(params.sessionId);
		return { session: reloaded.session, createdBlindSpot };
	}
	return { session: finalSession, createdBlindSpot };
}

export function fetchBlindSpots(filters: {
	status?: MasteryStatus | "all";
	severity?: BlindSpotSeverity | "all";
	search?: string;
}): Promise<{ blindSpots: BlindSpotRecord[]; analytics: BlindSpotAnalytics }> {
	const qs = new URLSearchParams();
	if (filters.status) qs.set("status", filters.status);
	if (filters.severity) qs.set("severity", filters.severity);
	if (filters.search) qs.set("search", filters.search);
	return requestJson<{ blindSpots: BlindSpotRecord[]; analytics: BlindSpotAnalytics }>(
		`/api/blindspots?${qs.toString()}`,
	);
}

export function patchBlindSpot(
	id: string,
	payload: { masteryStatus?: MasteryStatus; confidenceLevel?: number; userNotes?: string },
): Promise<{ blindSpot: BlindSpotRecord; analytics: BlindSpotAnalytics }> {
	return requestJson<{ blindSpot: BlindSpotRecord; analytics: BlindSpotAnalytics }>(`/api/blindspots/${id}`, {
		method: "PATCH",
		body: JSON.stringify(payload),
	});
}

export function removeBlindSpot(id: string): Promise<{ deleted: boolean; analytics: BlindSpotAnalytics }> {
	return requestJson<{ deleted: boolean; analytics: BlindSpotAnalytics }>(`/api/blindspots/${id}`, {
		method: "DELETE",
	});
}

export function deleteSession(id: string): Promise<{ deleted: boolean }> {
	return requestJson<{ deleted: boolean }>(`/api/sessions/${id}`, {
		method: "DELETE",
	});
}

export function fetchTelemetry(): Promise<{ telemetry: HarnessTelemetrySnapshot }> {
	return requestJson<{ telemetry: HarnessTelemetrySnapshot }>("/api/telemetry");
}

export function runEvalBenchmarkApi(params: {
	repoPath?: string;
	forceOffline?: boolean;
} = {}): Promise<{ report: BenchmarkEvalReport }> {
	return requestJson<{ report: BenchmarkEvalReport }>("/api/eval", {
		method: "POST",
		body: JSON.stringify(params),
	});
}

export function pickLocalDirectory(initialDir?: string): Promise<{ canceled: boolean; path?: string }> {
	return requestJson<{ canceled: boolean; path?: string }>("/api/pick-directory", {
		method: "POST",
		body: JSON.stringify({ initialDir }),
	});
}

export interface DirectoryEntry {
	readonly name: string;
	readonly path: string;
	readonly isGitRepo: boolean;
	readonly hasPackageJson: boolean;
}

export interface BrowseDirectoryResponse {
	readonly currentPath: string;
	readonly parentPath: string | null;
	readonly drives: readonly string[];
	readonly entries: readonly DirectoryEntry[];
}

export function browseLocalDirectoryApi(dir?: string): Promise<BrowseDirectoryResponse> {
	const qs = dir ? `?dir=${encodeURIComponent(dir)}` : "";
	return requestJson<BrowseDirectoryResponse>(`/api/fs/list${qs}`);
}

export function createCustomJdPresetApi(payload: {
	title: string;
	companyStyle?: string;
	jdText: string;
}): Promise<{ preset: JdPreset; jdPresets: readonly JdPreset[] }> {
	return requestJson<{ preset: JdPreset; jdPresets: readonly JdPreset[] }>("/api/jd-presets", {
		method: "POST",
		body: JSON.stringify(payload),
	});
}

export function deleteCustomJdPresetApi(id: string): Promise<{ deleted: boolean; jdPresets: readonly JdPreset[] }> {
	return requestJson<{ deleted: boolean; jdPresets: readonly JdPreset[] }>(`/api/jd-presets/${encodeURIComponent(id)}`, {
		method: "DELETE",
	});
}

export function testLlmConnectivity(payload: {
	provider: "openai-compatible" | "anthropic" | "google";
	baseUrl: string;
	modelId: string;
	apiKey?: string;
}): Promise<{ ok: boolean; latencyMs: number; availableModels?: readonly string[]; error?: string }> {
	return requestJson<{ ok: boolean; latencyMs: number; availableModels?: readonly string[]; error?: string }>(
		"/api/config/test",
		{
			method: "POST",
			body: JSON.stringify(payload),
		},
	);
}
