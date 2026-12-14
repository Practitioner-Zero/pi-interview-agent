// Immersive 1v1 source-line mock interview room with anchored CodeStage, conversational turns, and live SSE progress.

import { type KeyboardEvent, useState } from "react";
import type {
	BlindSpotRecord,
	InterviewRoundRecord,
	InterviewSessionDetail,
	InterviewSessionSummary,
} from "../../types.ts";
import { CodeStage } from "./CodeStage.tsx";
import { FormattedProse } from "./RadarScoreRing.tsx";

interface InterviewRoomViewProps {
	readonly sessions: readonly InterviewSessionSummary[];
	readonly activeSession: InterviewSessionDetail | null;
	readonly focusedRound: InterviewRoundRecord | null;
	readonly pendingRound: InterviewRoundRecord | null;
	readonly answerInput: string;
	readonly isStartingSession: boolean;
	readonly isSubmittingAnswer: boolean;
	readonly liveAgentLogs: readonly string[];
	readonly lastCapturedSpot: BlindSpotRecord | null;
	readonly onSelectSession: (id: string) => void;
	readonly onStartNewSession: () => void;
	readonly onChangeAnswer: (val: string) => void;
	readonly onSubmitAnswer: () => void;
	readonly onOpenBlindSpot: (spot: BlindSpotRecord) => void;
}

const STAGE_BADGE: Readonly<Record<string, string>> = {
	probe: "一轮初探",
	follow_up_depth: "二轮深挖",
	stress_boundary: "三轮极限施压",
};

export function InterviewRoomView(props: InterviewRoomViewProps) {
	const [showIntentHint, setShowIntentHint] = useState(false);

	function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
		if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
			e.preventDefault();
			props.onSubmitAnswer();
		}
	}

	const currentStage = props.focusedRound?.stage ?? "probe";

	return (
		<div>
			{/* Session Header & Progression Stepper */}
			<section className="surface room-header">
				<div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
					{props.sessions.length > 0 ? (
						<select
							aria-label="切换面试场次"
							className="select"
							style={{ width: "auto", minWidth: 300 }}
							value={props.activeSession?.id ?? ""}
							onChange={(e) => props.onSelectSession(e.target.value)}
						>
							{props.sessions.map((s) => (
								<option key={s.id} value={s.id}>
									{s.repoName} · {s.jdTitle} ({s.answeredCount} 轮{s.overallScore !== null ? ` · ${s.overallScore}分` : ""})
								</option>
							))}
						</select>
					) : (
						<span className="section-sub">暂无历史面试场次</span>
					)}

					{props.activeSession && (
						<div className="stepper" aria-label="当前拷打阶段">
							<span className={`step-dot ${currentStage === "probe" ? "current" : "done"}`}>1. 一轮初探</span>
							<span className={`step-dot ${currentStage === "follow_up_depth" ? "current" : currentStage === "stress_boundary" ? "done" : ""}`}>
								2. 二轮深挖
							</span>
							<span className={`step-dot ${currentStage === "stress_boundary" ? "current" : ""}`}>3. 极限施压</span>
						</div>
					)}
				</div>

				<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
					{props.activeSession?.overallScore !== null && props.activeSession?.overallScore !== undefined && (
						<span className="tag tag-accent mono tabular">本场均分 {props.activeSession.overallScore}</span>
					)}
					<button
						type="button"
						className="btn btn-primary"
						disabled={props.isStartingSession}
						onClick={props.onStartNewSession}
					>
						{props.isStartingSession ? "正在准备新场次..." : "开启新一场面试"}
					</button>
				</div>
			</section>

			{!props.activeSession || !props.focusedRound ? (
				<section className="surface empty-studio">
					<h3>面试室已就绪</h3>
					<p>
						点击右上角「开启新一场面试」，面试官 Agent 将自动读取你目标仓库的核心源码行与近期 Git 提交记录，发起首轮深度追问。
					</p>
					<button
						type="button"
						className="btn btn-primary btn-lg"
						disabled={props.isStartingSession}
						onClick={props.onStartNewSession}
					>
						开始首轮源码拷打
					</button>
				</section>
			) : (
				<div className="room-layout">
					{/* Left Sticky IDE Code Stage */}
					<aside className="room-left-sticky">
						<div className="surface surface-pad">
							<div className="section-head">
								<div>
									<h2 className="section-title">当前拷打源码锚点</h2>
									<span className="section-sub mono">
										Round {props.focusedRound.roundIndex} · {STAGE_BADGE[props.focusedRound.stage] ?? props.focusedRound.stage}
									</span>
								</div>
								<span className="tag tag-accent mono tabular">
									L{props.focusedRound.startLine}–L{props.focusedRound.endLine}
								</span>
							</div>

							<CodeStage
								filePath={props.focusedRound.filePath}
								symbolName={props.focusedRound.symbolName}
								startLine={props.focusedRound.startLine}
								endLine={props.focusedRound.endLine}
								snippet={props.focusedRound.codeSnippet}
								toolTraces={props.focusedRound.toolTraces}
							/>
						</div>
					</aside>

					{/* Right Conversational Interrogation Stream */}
					<section className="surface surface-pad">
						<div className="section-head">
							<div>
								<h2 className="section-title">{props.activeSession.jdTitle}</h2>
								<span className="section-sub">{props.activeSession.modelLabel}</span>
							</div>
							<span className={`tag ${props.activeSession.status === "completed" ? "tag-emerald" : "tag-accent"}`}>
								{props.activeSession.status === "completed" ? "本场已结束" : `第 ${props.focusedRound.roundIndex} 轮进行中`}
							</span>
						</div>

						{props.lastCapturedSpot && (
							<div className="alert-bar" style={{ marginBottom: 16 }}>
								<span>
									已自动归档 [{props.lastCapturedSpot.severity}] 盲区至复盘库：
									<strong> {props.lastCapturedSpot.title}</strong>
								</span>
								<button
									type="button"
									className="btn btn-sm btn-crimson"
									onClick={() => props.onOpenBlindSpot(props.lastCapturedSpot!)}
								>
									去复盘
								</button>
							</div>
						)}

						<div className="dialogue-stream">
							{props.activeSession.rounds.map((round) => (
								<article key={round.id} className="turn-block">
									<div className="msg-interviewer">
										<div className="avatar-interviewer" aria-hidden="true">
											P7
										</div>
										<div>
											<div className="msg-meta">
												<span className="msg-role">
													架构面试官 · Round {round.roundIndex}（{STAGE_BADGE[round.stage] ?? round.stage}）
												</span>
												<span className="mono section-sub">
													{round.filePath}:L{round.startLine}
												</span>
											</div>
											<div className="msg-prose">
												<FormattedProse text={round.question} />
											</div>
										</div>
									</div>

									{round.userAnswer !== null && (
										<>
											<div className="msg-candidate">{round.userAnswer}</div>

											<div className="eval-card">
												{round.dimensions && (
													<div className="eval-metrics tabular">
														<div className="eval-metric">
															<div className="eval-metric-label">本轮综合</div>
															<div
																className="eval-metric-num"
																style={{
																	color:
																		(round.score ?? 0) >= 78
																			? "var(--emerald)"
																			: (round.score ?? 0) >= 60
																				? "var(--accent)"
																				: "var(--crimson)",
																}}
															>
																{round.score}
															</div>
														</div>
														<div className="eval-metric">
															<div className="eval-metric-label">原理准确</div>
															<div className="eval-metric-num">{round.dimensions.accuracy}</div>
														</div>
														<div className="eval-metric">
															<div className="eval-metric-label">边界异常</div>
															<div className="eval-metric-num">{round.dimensions.boundary}</div>
														</div>
														<div className="eval-metric">
															<div className="eval-metric-label">架构取舍</div>
															<div className="eval-metric-num">{round.dimensions.tradeoff}</div>
														</div>
													</div>
												)}

												<div className="msg-prose" style={{ fontSize: 13 }}>
													<FormattedProse text={`**面试官点评：** ${round.critique ?? ""}`} />
												</div>

												{round.referencePoints.length > 0 && (
													<details style={{ marginTop: 10, fontSize: 12.5, color: "var(--text-secondary)" }}>
														<summary style={{ cursor: "pointer", color: "var(--accent)" }}>查看高分参考思路</summary>
														<ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
															{round.referencePoints.map((pt) => (
																<li key={pt}>{pt}</li>
															))}
														</ul>
													</details>
												)}
											</div>
										</>
									)}
								</article>
							))}
						</div>

						{/* Live SSE Streaming Activity */}
						{props.isSubmittingAnswer && props.liveAgentLogs.length > 0 && (
							<div className="trace-panel" style={{ marginTop: 14 }}>
								{props.liveAgentLogs.map((log, i) => (
									<div key={`${i}-${log}`} style={{ color: "var(--text-secondary)" }}>
										› {log}
									</div>
								))}
							</div>
						)}

						{/* Floating Candidate Answer Composer */}
						{props.pendingRound && (
							<div className="composer-box">
								<textarea
									aria-label="输入你的面试作答"
									className="composer-textarea"
									placeholder="结合左侧源码行号、状态流转、并发取消边界与架构取舍作答..."
									value={props.answerInput}
									disabled={props.isSubmittingAnswer}
									onKeyDown={handleKeyDown}
									onChange={(e) => props.onChangeAnswer(e.target.value)}
								/>

								{showIntentHint && (
									<div
										style={{
											marginTop: 6,
											padding: "8px 10px",
											borderRadius: 6,
											background: "rgba(232,122,62,0.08)",
											fontSize: 12,
											color: "var(--text-secondary)",
										}}
									>
										<strong style={{ color: "var(--accent)" }}>本题考察意图：</strong>
										{props.pendingRound.intent}
									</div>
								)}

								<div className="composer-footer">
									<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
										<button
											type="button"
											className="btn btn-ghost btn-sm"
											onClick={() => setShowIntentHint((v) => !v)}
										>
											{showIntentHint ? "隐藏考察提示" : "查看考察提示"}
										</button>
										<span className="field-hint tabular">
											{props.answerInput.trim().length} 字 · Ctrl + Enter 提交
										</span>
									</div>

									<button
										type="button"
										className="btn btn-primary"
										disabled={props.isSubmittingAnswer || !props.answerInput.trim()}
										onClick={props.onSubmitAnswer}
									>
										{props.isSubmittingAnswer ? "面试官核查源码评分中..." : "提交回答"}
									</button>
								</div>
							</div>
						)}
					</section>
				</div>
			)}
		</div>
	);
}
