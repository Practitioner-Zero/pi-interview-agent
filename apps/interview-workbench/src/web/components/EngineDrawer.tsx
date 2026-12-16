// Slide-over right drawer with live connectivity test & quick provider presets for @earendil-works/pi-ai.

import { useEffect, useState } from "react";
import type { LlmRuntimeConfig } from "../../types.ts";
import { testLlmConnectivity } from "../api.ts";

interface EngineDrawerProps {
	readonly open: boolean;
	readonly config: LlmRuntimeConfig | null;
	readonly onClose: () => void;
	readonly onSave: (payload: {
		mode: "ast-deterministic" | "pi-ai-llm";
		provider: "openai-compatible" | "anthropic" | "google";
		modelId: string;
		baseUrl: string;
		apiKey?: string;
	}) => Promise<void>;
}

interface ProviderPreset {
	readonly id: string;
	readonly label: string;
	readonly provider: "openai-compatible" | "anthropic" | "google";
	readonly baseUrl: string;
	readonly modelId: string;
}

const PROVIDER_PRESETS: readonly ProviderPreset[] = [
	{
		id: "deepseek",
		label: "DeepSeek",
		provider: "openai-compatible",
		baseUrl: "https://api.deepseek.com/v1",
		modelId: "deepseek-chat",
	},
	{
		id: "openai",
		label: "OpenAI",
		provider: "openai-compatible",
		baseUrl: "https://api.openai.com/v1",
		modelId: "gpt-4o",
	},
	{
		id: "anthropic",
		label: "Claude",
		provider: "anthropic",
		baseUrl: "https://api.anthropic.com",
		modelId: "claude-sonnet-4-5",
	},
	{
		id: "gemini",
		label: "Gemini",
		provider: "google",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		modelId: "gemini-2.5-flash",
	},
];

export function EngineDrawer(props: EngineDrawerProps) {
	const [mode, setMode] = useState<"ast-deterministic" | "pi-ai-llm">("ast-deterministic");
	const [provider, setProvider] = useState<"openai-compatible" | "anthropic" | "google">("openai-compatible");
	const [modelId, setModelId] = useState("deepseek-chat");
	const [baseUrl, setBaseUrl] = useState("https://api.deepseek.com/v1");
	const [apiKey, setApiKey] = useState("");
	const [saving, setSaving] = useState(false);
	const [testing, setTesting] = useState(false);
	const [testStatus, setTestStatus] = useState<{ ok: boolean; text: string } | null>(null);

	useEffect(() => {
		if (props.config && props.open) {
			setMode(props.config.mode);
			setProvider(props.config.provider);
			setModelId(props.config.modelId === "pi-ast-griller-v1" ? "deepseek-chat" : props.config.modelId);
			setBaseUrl(props.config.baseUrl);
			setTestStatus(null);
		}
	}, [props.config, props.open]);

	if (!props.open) return null;

	async function handleTestConnection(): Promise<void> {
		setTesting(true);
		setTestStatus(null);
		try {
			const res = await testLlmConnectivity({
				provider,
				baseUrl,
				modelId,
				apiKey: apiKey.trim() || undefined,
			});
			if (res.ok) {
				const modelHint =
					res.availableModels && res.availableModels.length > 0
						? ` · 可用模型: ${res.availableModels.slice(0, 3).join(", ")}`
						: "";
				setTestStatus({ ok: true, text: `连通成功 (${res.latencyMs}ms)${modelHint}` });
			} else {
				setTestStatus({ ok: false, text: `连接失败 (${res.latencyMs}ms): ${res.error ?? "未知错误"}` });
			}
		} catch (err) {
			setTestStatus({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setTesting(false);
		}
	}

	async function handleSubmit(): Promise<void> {
		setSaving(true);
		try {
			await props.onSave({
				mode,
				provider,
				modelId,
				baseUrl,
				apiKey: apiKey.trim() || undefined,
			});
			props.onClose();
		} finally {
			setSaving(false);
		}
	}

	return (
		<div className="drawer-backdrop" role="dialog" aria-modal="true" aria-labelledby="engine-drawer-heading">
			<div className="drawer-panel">
				<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
					<div>
						<h3 id="engine-drawer-heading" className="section-title">
							面试官推理引擎配置
						</h3>
						<p className="field-hint" style={{ margin: "4px 0 0" }}>
							支持零 Key 离线模式与 @earendil-works/pi-ai 在线大模型实时切换
						</p>
					</div>
					<button type="button" className="btn btn-ghost btn-sm" onClick={props.onClose}>
						关闭
					</button>
				</div>

				<div className="field">
					<span className="field-label">运行模式</span>
					<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
						<button
							type="button"
							className={`btn ${mode === "ast-deterministic" ? "btn-primary" : ""}`}
							onClick={() => setMode("ast-deterministic")}
						>
							离线零 Key 模式
						</button>
						<button
							type="button"
							className={`btn ${mode === "pi-ai-llm" ? "btn-primary" : ""}`}
							onClick={() => setMode("pi-ai-llm")}
						>
							在线大模型模式
						</button>
					</div>
					<span className="field-hint">
						{mode === "ast-deterministic"
							? "零 Token 消耗，基于 TS7 AST 与规则快速演练。"
							: "接入在线大模型自主调用源码/Git/调用图工具开展深度语义追问。"}
					</span>
				</div>

				{mode === "pi-ai-llm" && (
					<>
						<div className="field">
							<span className="field-label">快捷提供商预设</span>
							<div className="repo-pills">
								{PROVIDER_PRESETS.map((preset) => (
									<button
										key={preset.id}
										type="button"
										className={`chip ${baseUrl === preset.baseUrl ? "selected" : ""}`}
										onClick={() => {
											setProvider(preset.provider);
											setBaseUrl(preset.baseUrl);
											setModelId(preset.modelId);
										}}
									>
										{preset.label}
									</button>
								))}
							</div>
						</div>

						<div className="field">
							<label className="field-label" htmlFor="drawer-provider">
								协议类型
							</label>
							<select
								id="drawer-provider"
								className="select"
								value={provider}
								onChange={(e) => setProvider(e.target.value as "openai-compatible" | "anthropic" | "google")}
							>
								<option value="openai-compatible">OpenAI / DeepSeek / 任意 OpenAI 兼容接口</option>
								<option value="anthropic">Anthropic Messages API</option>
								<option value="google">Google Gemini API</option>
							</select>
						</div>

						<div className="field">
							<label className="field-label" htmlFor="drawer-baseurl">
								API Base URL
							</label>
							<input
								id="drawer-baseurl"
								className="input mono"
								value={baseUrl}
								onChange={(e) => setBaseUrl(e.target.value)}
							/>
						</div>

						<div className="field">
							<label className="field-label" htmlFor="drawer-model">
								模型名称 (Model ID)
							</label>
							<input
								id="drawer-model"
								className="input mono"
								value={modelId}
								onChange={(e) => setModelId(e.target.value)}
							/>
						</div>

						<div className="field">
							<label className="field-label" htmlFor="drawer-apikey">
								API Key {props.config?.hasApiKey ? "（当前进程已配置，留空保持不变）" : ""}
							</label>
							<input
								id="drawer-apikey"
								type="password"
								className="input mono"
								placeholder="sk-..."
								value={apiKey}
								onChange={(e) => setApiKey(e.target.value)}
							/>
							<span className="field-hint">Key 仅保存在当前本地进程内存，绝不落盘或提交 Git。</span>
						</div>

						<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
							<button
								type="button"
								className="btn btn-sm"
								disabled={testing || !baseUrl.trim()}
								onClick={() => void handleTestConnection()}
							>
								{testing ? "正在测试连通性..." : "测试 API 连通性"}
							</button>
							{testStatus && (
								<span
									style={{
										fontSize: 12,
										color: testStatus.ok ? "var(--emerald)" : "var(--crimson)",
									}}
								>
									{testStatus.text}
								</span>
							)}
						</div>
					</>
				)}

				<div style={{ marginTop: "auto", paddingTop: 16, display: "flex", justifyContent: "flex-end", gap: 10 }}>
					<button type="button" className="btn btn-ghost" onClick={props.onClose}>
						取消
					</button>
					<button type="button" className="btn btn-primary" disabled={saving} onClick={() => void handleSubmit()}>
						{saving ? "保存中..." : "保存并生效"}
					</button>
				</div>
			</div>
		</div>
	);
}
