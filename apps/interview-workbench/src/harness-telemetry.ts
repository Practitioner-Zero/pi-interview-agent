// Typed @earendil-works/pi-telemetry schema, in-memory span/metric collector, and Harness security/redaction guards.

import {
	createTypedMetrics,
	createTypedSpanStarter,
	defineTelemetrySchema,
	InMemoryTelemetryContext,
} from "@earendil-works/pi-telemetry";
import type { HarnessTelemetrySnapshot } from "./types.ts";

export const INTERVIEW_TELEMETRY_SCHEMA = defineTelemetrySchema({
	version: 1,
	spans: {
		"interview.session.start": {
			description: "Scans repository AST/CallGraph, aligns JD, and generates Round 1 grilling question",
			parents: { kind: "root_or_external" },
			startAttributes: {
				"repo.name": { type: "string", description: "Target repository name", required: true },
				"engine.mode": { type: "string", description: "ast-deterministic or pi-ai-llm", required: true },
			},
			endAttributes: {
				"ast.parser": { type: "string", description: "ts7-native-ast or lexical-fallback" },
				"callgraph.cross_file_edges": { type: "number", description: "Cross-file AST call graph edge count" },
				"jd.alignment_score": { type: "number", description: "Overall JD alignment score" },
			},
			status: { default: "ok", errorWhen: "Session initialization throws" },
		},
		"interview.round.evaluate": {
			description: "Runs pi-agent-core answer evaluation with beforeToolCall/afterToolCall/finishTurn hooks",
			parents: { kind: "root_or_external" },
			startAttributes: {
				"round.index": { type: "number", description: "1-based round number", required: true },
				"round.stage": { type: "string", description: "probe | follow_up_depth | stress_boundary", required: true },
				"engine.mode": { type: "string", description: "ast-deterministic or pi-ai-llm", required: true },
			},
			endAttributes: {
				"eval.score": { type: "number", description: "Final evaluated round score (0-100)" },
				"eval.blindspot_persisted": { type: "boolean", description: "Whether a blind spot was persisted" },
				"harness.tool_calls": { type: "number", description: "Number of tool calls executed in this round" },
			},
			status: { default: "ok", errorWhen: "Round evaluation throws" },
		},
	},
	metrics: {
		"interview.sessions.started": {
			kind: "counter",
			description: "Total mock interview sessions initialized",
			attributes: {
				"engine.mode": { type: "string", description: "Engine mode", required: true },
			},
		},
		"interview.rounds.evaluated": {
			kind: "counter",
			description: "Total candidate answers evaluated",
			attributes: {
				"round.stage": { type: "string", description: "Grilling stage", required: true },
			},
		},
		"interview.hooks.tool_blocked": {
			kind: "counter",
			description: "Tool calls blocked by Harness beforeToolCall trust boundary or budget guard",
			attributes: {
				reason: { type: "string", description: "Block reason tag", required: true },
			},
		},
		"interview.hooks.secrets_redacted": {
			kind: "counter",
			description: "Secret tokens redacted by Harness afterToolCall output filter",
			attributes: {
				tool: { type: "string", description: "Tool name", required: true },
			},
		},
		"interview.hooks.finish_turn_enforced": {
			kind: "counter",
			description: "Turns continued by Harness finishTurn blind-spot enforcement gate",
			attributes: {
				stage: { type: "string", description: "Grilling stage", required: true },
			},
		},
		"interview.round.duration_ms": {
			kind: "histogram",
			unit: "ms",
			description: "End-to-end duration of a single grilling evaluation turn",
			attributes: {
				"engine.mode": { type: "string", description: "Engine mode", required: true },
			},
		},
	},
});

const SENSITIVE_FILE_PATTERNS: readonly RegExp[] = [
	/(?:^|[\\/])\.env(?:\.[^\\/]*)?$/i,
	/(?:^|[\\/])\.npmrc$/i,
	/\.(?:pem|key|p12|pfx|jks|keystore)$/i,
	/(?:^|[\\/])id_(?:rsa|ed25519|ecdsa)(?:\.pub)?$/i,
	/(?:^|[\\/])(?:credentials|secrets|service-account)[^\\/]*\.json$/i,
];

/** Returns true if a relative or absolute path targets sensitive credentials that Harness beforeToolCall must block. */
export function isSensitiveFilePath(filePath: string): boolean {
	const normalized = filePath.trim().replace(/\\/g, "/");
	return SENSITIVE_FILE_PATTERNS.some((pattern) => pattern.test(normalized));
}

const SECRET_TOKEN_PATTERNS: readonly RegExp[] = [
	/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}\b/g,
	/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
	/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
	/\bAIza[0-9A-Za-z_-]{28,}\b/g,
	/\bBearer\s+[A-Za-z0-9._-]{20,}\b/g,
];

/** Scans tool output text and masks leaked API keys/tokens before they reach the LLM transcript. */
export function redactSecretsInText(input: string): { redactedText: string; redactionCount: number } {
	let redactionCount = 0;
	let output = input;
	for (const rx of SECRET_TOKEN_PATTERNS) {
		output = output.replace(rx, () => {
			redactionCount += 1;
			return "[REDACTED_SECRET]";
		});
	}
	return { redactedText: output, redactionCount };
}

/** Collects typed @earendil-works/pi-telemetry spans and counters for the interview Harness. */
export class InterviewHarnessTelemetry {
	public readonly context: InMemoryTelemetryContext;
	public readonly startSpan: ReturnType<typeof createTypedSpanStarter<readonly [typeof INTERVIEW_TELEMETRY_SCHEMA]>>;
	public readonly metrics: ReturnType<typeof createTypedMetrics<readonly [typeof INTERVIEW_TELEMETRY_SCHEMA]>>;

	private sessionsStarted = 0;
	private roundsEvaluated = 0;
	private toolCallsBlocked = 0;
	private secretsRedacted = 0;
	private finishTurnEnforcements = 0;
	private roundDurations: number[] = [];

	constructor() {
		this.context = new InMemoryTelemetryContext();
		this.startSpan = createTypedSpanStarter(this.context, [INTERVIEW_TELEMETRY_SCHEMA] as const);
		this.metrics = createTypedMetrics(this.context.metrics, [INTERVIEW_TELEMETRY_SCHEMA] as const);
	}

	recordSessionStarted(mode: string): void {
		this.sessionsStarted += 1;
		this.metrics.counter("interview.sessions.started").add(1, { "engine.mode": mode });
	}

	recordRoundEvaluated(stage: string, mode: string, durationMs: number): void {
		this.roundsEvaluated += 1;
		this.roundDurations.push(durationMs);
		if (this.roundDurations.length > 200) this.roundDurations.shift();
		this.metrics.counter("interview.rounds.evaluated").add(1, { "round.stage": stage });
		this.metrics.histogram("interview.round.duration_ms").record(durationMs, { "engine.mode": mode });
	}

	recordToolBlocked(reason: string): void {
		this.toolCallsBlocked += 1;
		this.metrics.counter("interview.hooks.tool_blocked").add(1, { reason });
	}

	recordSecretsRedacted(toolName: string, count: number): void {
		if (count <= 0) return;
		this.secretsRedacted += count;
		this.metrics.counter("interview.hooks.secrets_redacted").add(count, { tool: toolName });
	}

	recordFinishTurnEnforced(stage: string): void {
		this.finishTurnEnforcements += 1;
		this.metrics.counter("interview.hooks.finish_turn_enforced").add(1, { stage });
	}

	getSnapshot(): HarnessTelemetrySnapshot {
		const spans = this.context.getSpans();
		const avgRoundDurationMs =
			this.roundDurations.length > 0
				? Math.round(this.roundDurations.reduce((a, b) => a + b, 0) / this.roundDurations.length)
				: 0;

		return {
			totalSpans: spans.length,
			sessionsStarted: this.sessionsStarted,
			roundsEvaluated: this.roundsEvaluated,
			toolCallsBlocked: this.toolCallsBlocked,
			secretsRedacted: this.secretsRedacted,
			finishTurnEnforcements: this.finishTurnEnforcements,
			avgRoundDurationMs,
			recentSpans: spans.slice(-12).map((s) => ({
				name: s.name,
				durationMs: avgRoundDurationMs,
				status: s.status.status,
				attributes: s.attributes,
			})),
		};
	}
}
