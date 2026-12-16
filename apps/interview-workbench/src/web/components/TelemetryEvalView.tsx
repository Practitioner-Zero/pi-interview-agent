// Dedicated Harness Telemetry, TS7 AST Cross-File Call Graph, and 5-Case Benchmark/Eval view.

import type { HarnessTelemetrySnapshot, RepoScanReport } from "../../types.ts";
import type { BenchmarkEvalReport } from "../api.ts";
import { IconActivity, IconGitBranch, IconPlay } from "./Icons.tsx";

interface TelemetryEvalViewProps {
	readonly telemetry: HarnessTelemetrySnapshot | null;
	readonly scanReport: RepoScanReport | null;
	readonly evalReport: BenchmarkEvalReport | null;
	readonly isRunningEval: boolean;
	readonly onRefreshTelemetry: () => void;
	readonly onRunBenchmark: (forceOffline: boolean) => void;
}

export function TelemetryEvalView(props: TelemetryEvalViewProps) {
	const t = props.telemetry;
	const cg = props.scanReport?.callGraph;

	return (
		<div className="view-enter">
			<div className="page-header-bar">
				<div>
					<h1 className="page-h1">Harness 遥测、调用图与评测</h1>
					<p className="page-desc">
						实时观测 `@earendil-works/pi-telemetry` 指标、Harness 安全防护命中记录、TS7 跨文件 Call Graph 与 5 项基准评测。
					</p>
				</div>
				<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
					<button type="button" className="btn" onClick={props.onRefreshTelemetry}>
						<IconActivity size={14} />
						<span>刷新遥测</span>
					</button>
					<button
						type="button"
						className="btn btn-primary"
						disabled={props.isRunningEval}
						onClick={() => props.onRunBenchmark(true)}
					>
						<IconPlay size={14} />
						<span>{props.isRunningEval ? "正在运行 5 项评测..." : "运行 5 项 Benchmark 评测"}</span>
					</button>
				</div>
			</div>

			{/* Telemetry KPI Row */}
			<section className="vault-kpi-row tabular" aria-label="Pi-Telemetry 实时指标">
				<div className="surface kpi-card">
					<div className="kpi-label">已记录 Telemetry Spans</div>
					<div className="kpi-value">{t?.totalSpans ?? 0}</div>
					<div className="field-hint">会话 {t?.sessionsStarted ?? 0} · 评估 {t?.roundsEvaluated ?? 0} 轮</div>
				</div>
				<div className="surface kpi-card">
					<div className="kpi-label">beforeToolCall 拦截次数</div>
					<div className="kpi-value" style={{ color: "var(--crimson)" }}>
						{t?.toolCallsBlocked ?? 0}
					</div>
					<div className="field-hint">敏感路径 / 超预算工具拦截</div>
				</div>
				<div className="surface kpi-card">
					<div className="kpi-label">afterToolCall 密钥脱敏数</div>
					<div className="kpi-value" style={{ color: "var(--emerald)" }}>
						{t?.secretsRedacted ?? 0}
					</div>
					<div className="field-hint">自动掩码 sk-/gho_/Bearer</div>
				</div>
				<div className="surface kpi-card">
					<div className="kpi-label">平均单轮评估耗时</div>
					<div className="kpi-value" style={{ color: "var(--accent)" }}>
						{t?.avgRoundDurationMs ?? 0} ms
					</div>
					<div className="field-hint">finishTurn 强制补库 {t?.finishTurnEnforcements ?? 0} 次</div>
				</div>
			</section>

			{/* Live 5-Case Benchmark Eval Panel */}
			<section className="surface surface-pad" style={{ marginBottom: 20 }}>
				<div className="section-head">
					<div>
						<h2 className="section-title">Benchmark / Eval 5 项基准评测结果</h2>
						<span className="section-sub">
							{props.evalReport
								? `上次运行 ${props.evalReport.executedAt.slice(0, 19).replace("T", " ")} · 引擎 ${props.evalReport.engineMode} · 区分度 +${props.evalReport.scoreSeparation} pts`
								: "点击右上角「运行 5 项 Benchmark 评测」实时验证 AST 调用图、三档作答区分度与安全钩子"}
						</span>
					</div>
					{props.evalReport && (
						<span className={`tag mono tabular ${props.evalReport.passRate === 100 ? "tag-emerald" : "tag-crimson"}`}>
							{props.evalReport.passedCases}/{props.evalReport.totalCases} PASS ({props.evalReport.passRate}%)
						</span>
					)}
				</div>

				{!props.evalReport ? (
					<div className="empty-inline">尚未执行本会话的 Benchmark 评测，点击上方按钮即可在几秒内完成全链路自测。</div>
				) : (
					<div className="eval-table-wrap">
						<table className="eval-table">
							<thead>
								<tr>
									<th>评测用例</th>
									<th>状态</th>
									<th>得分</th>
									<th>耗时</th>
									<th>实测详情</th>
								</tr>
							</thead>
							<tbody>
								{props.evalReport.cases.map((c) => (
									<tr key={c.id}>
										<td>
											<div style={{ fontWeight: 500 }}>{c.name}</div>
											<div className="mono section-sub">{c.id}</div>
										</td>
										<td>
											<span className={`tag mono ${c.passed ? "tag-emerald" : "tag-crimson"}`}>
												{c.passed ? "PASS" : "FAIL"}
											</span>
										</td>
										<td className="mono tabular">{c.score !== undefined ? `${c.score}/100` : "—"}</td>
										<td className="mono tabular">{c.durationMs}ms</td>
										<td className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
											{c.detail}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>

			{/* TS7 AST Cross-File Call Graph Explorer */}
			<div className="audit-grid">
				<section className="surface surface-pad">
					<div className="section-head">
						<div>
							<h2 className="section-title">核心架构枢纽 (AST Call Graph Top Hubs)</h2>
							<span className="section-sub">
								{cg
									? `解析器: ${props.scanReport?.parserEngine} · 符号 ${cg.totalSymbols} · 总边 ${cg.totalEdges} · 跨文件边 ${cg.crossFileEdges}`
									: "请先在「项目体检」扫描任意代码仓库"}
							</span>
						</div>
					</div>

					{!cg || cg.topHubs.length === 0 ? (
						<div className="empty-inline">暂无调用图枢纽数据，请先在「项目体检」运行仓库扫描。</div>
					) : (
						<div className="hub-list">
							{cg.topHubs.map((hub) => (
								<div key={`${hub.filePath}:${hub.symbolName}`} className="hub-row">
									<div style={{ minWidth: 0 }}>
										<div className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
											{hub.symbolName}
										</div>
										<div className="mono section-sub" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
											{hub.filePath}
										</div>
									</div>
									<div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
										<span className="tag tag-accent mono tabular">fan-in {hub.fanIn}</span>
										<span className="tag mono tabular">fan-out {hub.fanOut}</span>
									</div>
								</div>
							))}
						</div>
					)}
				</section>

				<section className="surface surface-pad">
					<div className="section-head">
						<div>
							<h2 className="section-title">跨文件调用边采样 (Cross-File Edges)</h2>
							<span className="section-sub">Caller → Callee 真实依赖链路</span>
						</div>
					</div>

					{!cg || cg.sampleCrossFileEdges.length === 0 ? (
						<div className="empty-inline">暂无跨文件调用边数据。</div>
					) : (
						<div className="edge-list">
							{cg.sampleCrossFileEdges.slice(0, 12).map((edge, idx) => (
								<div key={`${edge.callerFile}-${edge.calleeFile}-${idx}`} className="edge-row mono">
									<span className="edge-node">
										<IconGitBranch size={12} /> {edge.callerSymbol} ({edge.callerFile}:L{edge.callerLine})
									</span>
									<span className="edge-arrow">→</span>
									<span className="edge-target">
										{edge.calleeSymbol} ({edge.calleeFile})
									</span>
								</div>
							))}
						</div>
					)}
				</section>
			</div>
		</div>
	);
}
