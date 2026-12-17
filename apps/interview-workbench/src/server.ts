// HTTP REST + SSE API server and React Web Console host for Pi Geek Interviewer.

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BlindSpotStore } from "./blindspot-store.ts";
import { runInterviewBenchmark } from "./eval-benchmark.ts";
import { type GrillStreamProgressEvent, InterviewGrillerService } from "./griller-agent.ts";
import { alignJdWithRepo, BUILTIN_JD_PRESETS } from "./jd-aligner.ts";
import { readRepoLineWindow, scanRepository } from "./repo-scanner.ts";
import type { BlindSpotSeverity, JdAlignmentReport, MasteryStatus, RepoScanReport } from "./types.ts";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRootDir = resolve(appDir, "../..");
const distWebDir = resolve(appDir, "dist/web");

const MIME_TYPES: Readonly<Record<string, string>> = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".map": "application/json; charset=utf-8",
};

export interface ServerHandle {
	readonly server: Server;
	readonly port: number;
	readonly url: string;
	readonly store: BlindSpotStore;
	readonly griller: InterviewGrillerService;
	close: () => Promise<void>;
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
		total += buf.length;
		if (total > 4 * 1024 * 1024) {
			throw new Error("Request body exceeds 4MB limit");
		}
		chunks.push(buf);
	}
	const raw = Buffer.concat(chunks).toString("utf8").trim();
	if (!raw) return {} as T;
	return JSON.parse(raw) as T;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
	const body = JSON.stringify(payload);
	res.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
		"Access-Control-Allow-Origin": "*",
		"Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type",
	});
	res.end(body);
}

function writeSseEvent(res: ServerResponse, event: string, data: unknown): void {
	res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function listWindowsDrives(): string[] {
	if (process.platform !== "win32") return ["/"];
	const drives: string[] = [];
	for (const letter of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
		const root = `${letter}:\\`;
		try {
			if (existsSync(root)) drives.push(root);
		} catch {
			// Skip inaccessible drive letters.
		}
	}
	return drives.length > 0 ? drives : ["C:\\"];
}

function browseLocalDirectory(requestedDir?: string): {
	currentPath: string;
	parentPath: string | null;
	drives: string[];
	entries: { name: string; path: string; isGitRepo: boolean; hasPackageJson: boolean }[];
} {
	const currentPath = requestedDir && existsSync(requestedDir) ? resolve(requestedDir) : resolve(repoRootDir, "..");
	const parentCandidate = dirname(currentPath);
	const parentPath = parentCandidate !== currentPath ? parentCandidate : null;
	const entries: { name: string; path: string; isGitRepo: boolean; hasPackageJson: boolean }[] = [];

	try {
		const dirEntries = readdirSync(currentPath, { withFileTypes: true });
		for (const entry of dirEntries) {
			if (!entry.isDirectory()) continue;
			if (entry.name === "node_modules" || entry.name === "$RECYCLE.BIN" || entry.name === "System Volume Information") {
				continue;
			}
			const fullPath = join(currentPath, entry.name);
			let isGitRepo = false;
			let hasPackageJson = false;
			try {
				isGitRepo = existsSync(join(fullPath, ".git"));
				hasPackageJson = existsSync(join(fullPath, "package.json"));
			} catch {
				// Ignore permission errors on protected OS folders.
			}
			entries.push({ name: entry.name, path: fullPath, isGitRepo, hasPackageJson });
		}
	} catch {
		// Return empty entries if directory is unreadable.
	}

	entries.sort((a, b) => Number(b.isGitRepo) - Number(a.isGitRepo) || a.name.localeCompare(b.name));
	return {
		currentPath,
		parentPath,
		drives: listWindowsDrives(),
		entries: entries.slice(0, 120),
	};
}

function openNativeFolderDialog(initialDir?: string): Promise<{ canceled: boolean; path?: string }> {
	return new Promise((resolveDialog, rejectDialog) => {
		const startPath = initialDir && existsSync(initialDir) ? resolve(initialDir) : repoRootDir;

		if (process.platform === "win32") {
			const escaped = startPath.replace(/'/g, "''");
			// Compatible with Windows PowerShell 5.1 (.NET 4.8) — avoids .NET Core-only UseDescriptionForTitle
			const script = [
				"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
				"Add-Type -AssemblyName System.Windows.Forms",
				"$owner = New-Object System.Windows.Forms.Form",
				"$owner.TopMost = $true",
				"$owner.StartPosition = 'CenterScreen'",
				"$owner.Opacity = 0",
				"$owner.ShowInTaskbar = $false",
				"$owner.Show()",
				"$owner.Activate()",
				"$dlg = New-Object System.Windows.Forms.FolderBrowserDialog",
				"$dlg.Description = '选择本地代码仓库文件夹'",
				"$dlg.ShowNewFolderButton = $false",
				`$dlg.SelectedPath = '${escaped}'`,
				"if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {",
				"  [Console]::Write($dlg.SelectedPath)",
				"}",
				"$owner.Close()",
				"$owner.Dispose()",
			].join("; ");

			execFile(
				"powershell.exe",
				["-NoProfile", "-Sta", "-Command", script],
				{ encoding: "utf8", timeout: 120_000 },
				(err, stdout) => {
					if (err) {
						rejectDialog(new Error(`无法打开系统文件夹选择器: ${err.message}`));
						return;
					}
					const picked = stdout.trim();
					if (!picked) resolveDialog({ canceled: true });
					else resolveDialog({ canceled: false, path: picked });
				},
			);
			return;
		}

		if (process.platform === "darwin") {
			execFile(
				"osascript",
				["-e", 'POSIX path of (choose folder with prompt "选择本地代码仓库文件夹")'],
				{ encoding: "utf8", timeout: 120_000 },
				(err, stdout) => {
					if (err) {
						resolveDialog({ canceled: true });
						return;
					}
					const picked = stdout.trim().replace(/\/+$/, "");
					resolveDialog(picked ? { canceled: false, path: picked } : { canceled: true });
				},
			);
			return;
		}

		execFile(
			"zenity",
			["--file-selection", "--directory", "--title=选择本地代码仓库文件夹", `--filename=${startPath}/`],
			{ encoding: "utf8", timeout: 120_000 },
			(err, stdout) => {
				if (err) {
					resolveDialog({ canceled: true });
					return;
				}
				const picked = stdout.trim();
				resolveDialog(picked ? { canceled: false, path: picked } : { canceled: true });
			},
		);
	});
}

function discoverSiblingRepos(): { name: string; path: string }[] {
	const suggestions: { name: string; path: string }[] = [
		{ name: "pi-interview-agent (当前二开工作区)", path: repoRootDir },
		{ name: "packages/agent (pi-agent-core 源码)", path: resolve(repoRootDir, "packages/agent") },
		{ name: "apps/interview-workbench (面试官二开核心)", path: appDir },
	];
	const parentWorkspace = resolve(repoRootDir, "..");
	try {
		for (const entry of readdirSync(parentWorkspace, { withFileTypes: true })) {
			if (!entry.isDirectory() || entry.name === "pi-interview-agent" || entry.name.startsWith(".")) continue;
			const full = join(parentWorkspace, entry.name);
			if (existsSync(join(full, "package.json")) || existsSync(join(full, ".git"))) {
				suggestions.push({ name: entry.name, path: full });
			}
			if (suggestions.length >= 8) break;
		}
	} catch {
		// Ignore parent read permission errors.
	}
	return suggestions;
}

/** Starts the HTTP REST + SSE server and static React console host. */
export async function startWorkbenchServer(options: {
	port?: number;
	host?: string;
	dbPath?: string;
} = {}): Promise<ServerHandle> {
	const host = options.host ?? "127.0.0.1";
	const requestedPort = options.port ?? 4310;
	const store = new BlindSpotStore(
		options.dbPath ?? resolve(repoRootDir, ".pi-interview", "interview-workbench.sqlite"),
	);
	const griller = new InterviewGrillerService(store);
	const scanCache = new Map<string, RepoScanReport>();

	const server = createServer(async (req, res) => {
		if (req.method === "OPTIONS") {
			res.writeHead(204, {
				"Access-Control-Allow-Origin": "*",
				"Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
				"Access-Control-Allow-Headers": "Content-Type",
			});
			res.end();
			return;
		}

		const parsedUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? `${host}:${requestedPort}`}`);
		const pathname = parsedUrl.pathname;

		try {
			if (req.method === "GET" && pathname === "/api/health") {
				sendJson(res, 200, {
					ok: true,
					service: "pi-interview-workbench",
					dbPath: store.dbPath,
					runtime: griller.getRuntimeConfig(),
				});
				return;
			}

			if (req.method === "GET" && pathname === "/api/telemetry") {
				sendJson(res, 200, {
					telemetry: griller.getTelemetrySnapshot(),
				});
				return;
			}

			if (req.method === "GET" && pathname === "/api/config") {
				sendJson(res, 200, { config: griller.getRuntimeConfig() });
				return;
			}

			if (req.method === "POST" && pathname === "/api/config") {
				const body = await readJsonBody<{
					mode?: "ast-deterministic" | "pi-ai-llm";
					provider?: "openai-compatible" | "anthropic" | "google";
					modelId?: string;
					baseUrl?: string;
					apiKey?: string;
				}>(req);
				const updated = griller.updateRuntimeConfig(body);
				sendJson(res, 200, { config: updated });
				return;
			}

			if (req.method === "POST" && pathname === "/api/config/test") {
				const body = await readJsonBody<{
					provider?: "openai-compatible" | "anthropic" | "google";
					baseUrl?: string;
					modelId?: string;
					apiKey?: string;
				}>(req);
				const baseUrl = (body.baseUrl ?? "").trim().replace(/\/+$/, "");
				const apiKey = (body.apiKey ?? "").trim();
				const provider = body.provider ?? "openai-compatible";
				if (!baseUrl) {
					sendJson(res, 400, { ok: false, error: "API Base URL 不能为空" });
					return;
				}
				const started = Date.now();
				try {
					const probeUrl =
						provider === "openai-compatible"
							? `${baseUrl}/models`
							: provider === "google"
								? `${baseUrl}/models?key=${encodeURIComponent(apiKey)}`
								: `${baseUrl}/v1/models`;
					const headers: Record<string, string> = {};
					if (provider === "anthropic" && apiKey) {
						headers["x-api-key"] = apiKey;
						headers["anthropic-version"] = "2023-06-01";
					} else if (provider === "openai-compatible" && apiKey) {
						headers.Authorization = `Bearer ${apiKey}`;
					}
					const probeRes = await fetch(probeUrl, {
						method: "GET",
						headers,
						signal: AbortSignal.timeout(8000),
					});
					const latencyMs = Date.now() - started;
					if (!probeRes.ok) {
						sendJson(res, 200, {
							ok: false,
							latencyMs,
							error: `HTTP ${probeRes.status} ${probeRes.statusText}`,
						});
						return;
					}
					const json = (await probeRes.json().catch(() => ({}))) as { data?: { id?: string }[] };
					const models = Array.isArray(json.data)
						? json.data.map((m) => m.id).filter((id): id is string => typeof id === "string")
						: [];
					sendJson(res, 200, {
						ok: true,
						latencyMs,
						availableModels: models.slice(0, 12),
					});
				} catch (err) {
					sendJson(res, 200, {
						ok: false,
						latencyMs: Date.now() - started,
						error: err instanceof Error ? err.message : String(err),
					});
				}
				return;
			}

			if (req.method === "POST" && pathname === "/api/pick-directory") {
				const body = await readJsonBody<{ initialDir?: string }>(req);
				const result = await openNativeFolderDialog(body.initialDir);
				sendJson(res, 200, result);
				return;
			}

			if (req.method === "POST" && pathname === "/api/eval") {
				const body = await readJsonBody<{ repoPath?: string; forceOffline?: boolean }>(req);
				const report = await runInterviewBenchmark({
					targetRepo: body.repoPath?.trim() || appDir,
					forceOffline: body.forceOffline ?? true,
				});
				sendJson(res, 200, { report });
				return;
			}

			if (req.method === "GET" && pathname === "/api/presets") {
				const customJds = store.listCustomJdPresets();
				sendJson(res, 200, {
					defaultRepoPath: repoRootDir,
					repoSuggestions: discoverSiblingRepos(),
					jdPresets: [...customJds, ...BUILTIN_JD_PRESETS],
					runtime: griller.getRuntimeConfig(),
				});
				return;
			}

			if (req.method === "POST" && pathname === "/api/jd-presets") {
				const body = await readJsonBody<{
					title?: string;
					companyStyle?: string;
					level?: string;
					jdText?: string;
				}>(req);
				const created = store.createCustomJdPreset({
					title: body.title ?? "",
					companyStyle: body.companyStyle,
					level: body.level,
					jdText: body.jdText ?? "",
				});
				sendJson(res, 201, {
					preset: created,
					jdPresets: [...store.listCustomJdPresets(), ...BUILTIN_JD_PRESETS],
				});
				return;
			}

			const jdDeleteMatch = /^\/api\/jd-presets\/([A-Za-z0-9-]+)$/.exec(pathname);
			if (req.method === "DELETE" && jdDeleteMatch?.[1]) {
				const deleted = store.deleteCustomJdPreset(jdDeleteMatch[1]);
				sendJson(res, 200, {
					deleted,
					jdPresets: [...store.listCustomJdPresets(), ...BUILTIN_JD_PRESETS],
				});
				return;
			}

			if (req.method === "GET" && pathname === "/api/fs/list") {
				const dir = parsedUrl.searchParams.get("dir") ?? undefined;
				sendJson(res, 200, browseLocalDirectory(dir));
				return;
			}

			if (req.method === "POST" && pathname === "/api/scan") {
				const body = await readJsonBody<{ repoPath?: string; focusSubpath?: string }>(req);
				const targetRepo = (body.repoPath ?? "").trim() || repoRootDir;
				const scan = scanRepository(targetRepo, {
					focusSubpath: body.focusSubpath?.trim() || undefined,
				});
				scanCache.set(scan.repoPath, scan);
				sendJson(res, 200, { scan });
				return;
			}

			if (req.method === "POST" && pathname === "/api/align") {
				const body = await readJsonBody<{ repoPath?: string; jdText?: string; forceRescan?: boolean }>(req);
				const targetRepo = resolve((body.repoPath ?? "").trim() || repoRootDir);
				const scan = !body.forceRescan && scanCache.has(targetRepo) ? scanCache.get(targetRepo)! : scanRepository(targetRepo);
				scanCache.set(scan.repoPath, scan);
				const alignment: JdAlignmentReport = alignJdWithRepo(body.jdText ?? "", scan);
				sendJson(res, 200, { scan, alignment });
				return;
			}

			if (req.method === "POST" && pathname === "/api/file-lines") {
				const body = await readJsonBody<{
					repoPath: string;
					filePath: string;
					startLine: number;
					endLine: number;
				}>(req);
				const window = readRepoLineWindow(body.repoPath, body.filePath, body.startLine, body.endLine);
				sendJson(res, 200, window);
				return;
			}

			if (req.method === "GET" && pathname === "/api/sessions") {
				sendJson(res, 200, { sessions: store.listSessions() });
				return;
			}

			if (req.method === "POST" && pathname === "/api/sessions") {
				const body = await readJsonBody<{ repoPath?: string; jdText?: string }>(req);
				const targetRepo = resolve((body.repoPath ?? "").trim() || repoRootDir);
				const cachedScan = scanCache.get(targetRepo);
				const session = await griller.startSession({
					repoPath: targetRepo,
					jdText: body.jdText ?? "",
					precomputedScan: cachedScan,
				});
				scanCache.set(session.scan.repoPath, session.scan);
				sendJson(res, 201, { session });
				return;
			}

			const sessionDetailMatch = /^\/api\/sessions\/([0-9a-fA-F-]+)$/.exec(pathname);
			if (req.method === "GET" && sessionDetailMatch?.[1]) {
				const detail = store.getSessionDetail(sessionDetailMatch[1]);
				if (!detail) {
					sendJson(res, 404, { error: "Session not found" });
					return;
				}
				sendJson(res, 200, { session: detail });
				return;
			}

			if (req.method === "DELETE" && sessionDetailMatch?.[1]) {
				const deleted = store.deleteSession(sessionDetailMatch[1]);
				sendJson(res, 200, { deleted });
				return;
			}

			const answerMatch = /^\/api\/sessions\/([0-9a-fA-F-]+)\/answer$/.exec(pathname);
			if (req.method === "POST" && answerMatch?.[1]) {
				const sessionId = answerMatch[1];
				const body = await readJsonBody<{ answer?: string }>(req);
				const answerText = (body.answer ?? "").trim();
				if (!answerText) {
					sendJson(res, 400, { error: "作答内容不能为空" });
					return;
				}

				const useStream = parsedUrl.searchParams.get("stream") === "1";
				if (useStream) {
					res.writeHead(200, {
						"Content-Type": "text/event-stream; charset=utf-8",
						"Cache-Control": "no-cache, no-transform",
						Connection: "keep-alive",
						"Access-Control-Allow-Origin": "*",
					});
					const onProgress = (evt: GrillStreamProgressEvent) => {
						writeSseEvent(res, "progress", evt);
					};
					try {
						const result = await griller.submitAnswer({
							sessionId,
							answer: answerText,
							onProgress,
						});
						const updatedSession = store.getSessionDetail(sessionId);
						writeSseEvent(res, "complete", { result, session: updatedSession });
					} catch (err) {
						const message = err instanceof Error ? err.message : String(err);
						writeSseEvent(res, "error", { error: message });
					}
					res.end();
					return;
				}

				const result = await griller.submitAnswer({ sessionId, answer: answerText });
				const updatedSession = store.getSessionDetail(sessionId);
				sendJson(res, 200, { result, session: updatedSession });
				return;
			}

			if (req.method === "GET" && pathname === "/api/blindspots") {
				const masteryStatus = (parsedUrl.searchParams.get("status") ?? "all") as MasteryStatus | "all";
				const severity = (parsedUrl.searchParams.get("severity") ?? "all") as BlindSpotSeverity | "all";
				const search = parsedUrl.searchParams.get("search") ?? "";
				const repoName = parsedUrl.searchParams.get("repo") ?? "";
				sendJson(res, 200, {
					blindSpots: store.listBlindSpots({ masteryStatus, severity, search, repoName }),
					analytics: store.getBlindSpotAnalytics(),
				});
				return;
			}

			const blindSpotMatch = /^\/api\/blindspots\/([0-9a-fA-F-]+)$/.exec(pathname);
			if (req.method === "PATCH" && blindSpotMatch?.[1]) {
				const body = await readJsonBody<{
					masteryStatus?: MasteryStatus;
					confidenceLevel?: number;
					userNotes?: string;
				}>(req);
				const updated = store.updateBlindSpotReview(blindSpotMatch[1], body);
				sendJson(res, 200, {
					blindSpot: updated,
					analytics: store.getBlindSpotAnalytics(),
				});
				return;
			}

			if (req.method === "DELETE" && blindSpotMatch?.[1]) {
				const deleted = store.deleteBlindSpot(blindSpotMatch[1]);
				sendJson(res, 200, {
					deleted,
					analytics: store.getBlindSpotAnalytics(),
				});
				return;
			}

			if (req.method === "GET" && pathname === "/api/export/markdown") {
				const sessionId = parsedUrl.searchParams.get("sessionId") ?? undefined;
				const markdown = store.exportMarkdownReport(sessionId);
				res.writeHead(200, {
					"Content-Type": "text/markdown; charset=utf-8",
					"Content-Disposition": 'attachment; filename="pi-interview-blindspots-retro.md"',
					"Access-Control-Allow-Origin": "*",
				});
				res.end(markdown);
				return;
			}

			// Serve bundled React Web Console static files.
			if (req.method === "GET") {
				const cleanRel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
				const candidate = resolve(distWebDir, cleanRel);
				if (candidate.startsWith(distWebDir) && existsSync(candidate) && statSync(candidate).isFile()) {
					const mime = MIME_TYPES[extname(candidate).toLowerCase()] ?? "application/octet-stream";
					res.writeHead(200, {
						"Content-Type": mime,
						"Cache-Control": "no-cache",
					});
					res.end(readFileSync(candidate));
					return;
				}
				const indexHtml = resolve(distWebDir, "index.html");
				if (!pathname.startsWith("/api/") && existsSync(indexHtml)) {
					res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
					res.end(readFileSync(indexHtml));
					return;
				}
			}

			sendJson(res, 404, { error: `Route not found: ${req.method} ${pathname}` });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			sendJson(res, 500, { error: message });
		}
	});

	await new Promise<void>((resolveListen, rejectListen) => {
		server.once("error", rejectListen);
		server.listen(requestedPort, host, () => resolveListen());
	});

	const addr = server.address();
	const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;

	return {
		server,
		port: actualPort,
		url: `http://${host}:${actualPort}`,
		store,
		griller,
		close: () =>
			new Promise<void>((resolveClose) => {
				server.close(() => {
					store.close();
					resolveClose();
				});
				server.closeAllConnections();
			}),
	};
}
