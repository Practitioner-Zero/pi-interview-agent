// Circular readiness/score SVG ring and lightweight inline markdown formatter for interviewer dialogue.

import type { ReactNode } from "react";

interface ScoreRingProps {
	readonly score: number;
	readonly size?: number;
	readonly label?: string;
}

export function ScoreRing({ score, size = 104, label = "匹配度" }: ScoreRingProps) {
	const clamped = Math.max(0, Math.min(100, Math.round(score)));
	const stroke = 7;
	const radius = (size - stroke) / 2;
	const circumference = 2 * Math.PI * radius;
	const dashOffset = circumference * (1 - clamped / 100);
	const strokeColor = clamped >= 78 ? "var(--emerald)" : clamped >= 55 ? "var(--accent)" : "var(--crimson)";

	return (
		<div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
			<svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={`${label} ${clamped} 分`}>
				<circle
					cx={size / 2}
					cy={size / 2}
					r={radius}
					fill="none"
					stroke="rgba(255,255,255,0.07)"
					strokeWidth={stroke}
				/>
				<circle
					cx={size / 2}
					cy={size / 2}
					r={radius}
					fill="none"
					stroke={strokeColor}
					strokeWidth={stroke}
					strokeLinecap="round"
					strokeDasharray={circumference}
					strokeDashoffset={dashOffset}
					transform={`rotate(-90 ${size / 2} ${size / 2})`}
					style={{ transition: "stroke-dashoffset 500ms cubic-bezier(0.22, 1, 0.36, 1)" }}
				/>
			</svg>
			<div
				style={{
					position: "absolute",
					inset: 0,
					display: "flex",
					flexDirection: "column",
					alignItems: "center",
					justifyContent: "center",
				}}
			>
				<span className="mono tabular" style={{ fontSize: 26, fontWeight: 700, lineHeight: 1 }}>
					{clamped}
				</span>
				<span style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>{label}</span>
			</div>
		</div>
	);
}

/** Renders inline **bold** and `code` spans inside interviewer prose cleanly without raw markdown noise. */
export function FormattedProse({ text }: { readonly text: string }) {
	const nodes: ReactNode[] = [];
	const rx = /(\*\*[^*]+\*\*|`[^`]+`)/g;
	let last = 0;
	let key = 0;

	for (const match of text.matchAll(rx)) {
		const idx = match.index ?? 0;
		if (idx > last) nodes.push(text.slice(last, idx));
		const token = match[0];
		if (token.startsWith("**") && token.endsWith("**")) {
			nodes.push(
				<strong key={key++} style={{ color: "var(--text-primary)", fontWeight: 600 }}>
					{token.slice(2, -2)}
				</strong>,
			);
		} else if (token.startsWith("`") && token.endsWith("`")) {
			nodes.push(
				<code key={key++} className="inline-code">
					{token.slice(1, -1)}
				</code>,
			);
		}
		last = idx + token.length;
	}
	if (last < text.length) nodes.push(text.slice(last));
	return <>{nodes}</>;
}
