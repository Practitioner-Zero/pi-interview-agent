// IDE-grade syntax-highlighted source viewer with line gutter, spotlight line, and collapsible Pi-Agent tool trace.

import { type ReactNode, useMemo, useState } from "react";
import type { AgentToolTrace } from "../../types.ts";

interface CodeStageProps {
	readonly filePath: string;
	readonly symbolName: string;
	readonly startLine: number;
	readonly endLine: number;
	readonly snippet: string;
	readonly spotlightLine?: number;
	readonly metaRight?: string;
	readonly toolTraces?: readonly AgentToolTrace[];
}

const TOKEN_PATTERN =
	/(\/\/.*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|private|protected|public|readonly|return|static|switch|this|throw|true|try|type|typeof|undefined|var|void|while)\b|\b(?:Promise|Map|Set|WeakMap|AbortController|AbortSignal|Error|Record|Array|Date|URL|Buffer|number|string|boolean|unknown|never|any)\b|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_$][a-zA-Z0-9_$]*(?=\s*\())/g;

function highlightCodeLine(code: string): ReactNode[] {
	const parts: ReactNode[] = [];
	let lastIndex = 0;
	let keyIdx = 0;

	for (const match of code.matchAll(TOKEN_PATTERN)) {
		const idx = match.index ?? 0;
		if (idx > lastIndex) {
			parts.push(code.slice(lastIndex, idx));
		}
		const token = match[0];
		let cls = "";
		if (token.startsWith("//") || token.startsWith("/*")) cls = "tok-cmt";
		else if (token.startsWith('"') || token.startsWith("'") || token.startsWith("`")) cls = "tok-str";
		else if (/^\d/.test(token)) cls = "tok-num";
		else if (
			/^(Promise|Map|Set|WeakMap|AbortController|AbortSignal|Error|Record|Array|Date|URL|Buffer|number|string|boolean|unknown|never|any)$/.test(
				token,
			)
		) {
			cls = "tok-type";
		} else if (
			/^(async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|private|protected|public|readonly|return|static|switch|this|throw|true|try|type|typeof|undefined|var|void|while)$/.test(
				token,
			)
		) {
			cls = "tok-kw";
		} else {
			cls = "tok-fn";
		}
		parts.push(
			<span key={keyIdx++} className={cls}>
				{token}
			</span>,
		);
		lastIndex = idx + token.length;
	}
	if (lastIndex < code.length) {
		parts.push(code.slice(lastIndex));
	}
	return parts;
}

interface ParsedLine {
	readonly lineNo: number | null;
	readonly rawCode: string;
}

function parseSnippetLines(snippet: string): ParsedLine[] {
	return snippet.split("\n").map((line) => {
		const m = /^L(\d+)\s*\|\s?(.*)$/.exec(line);
		if (m?.[1]) {
			return { lineNo: Number.parseInt(m[1], 10), rawCode: m[2] ?? "" };
		}
		return { lineNo: null, rawCode: line };
	});
}

export function CodeStage(props: CodeStageProps) {
	const [copied, setCopied] = useState(false);
	const [showTraces, setShowTraces] = useState(false);

	const parsedLines = useMemo(() => parseSnippetLines(props.snippet), [props.snippet]);

	const autoSpotlightLine = useMemo(() => {
		if (props.spotlightLine) return props.spotlightLine;
		const hit = parsedLines.find(
			(l) =>
				l.lineNo !== null &&
				/\b(await|new\s+(Map|Set|WeakMap)|AbortController|AbortSignal|throw|catch|drain|enqueue)\b/.test(l.rawCode),
		);
		return hit?.lineNo ?? props.startLine;
	}, [parsedLines, props.spotlightLine, props.startLine]);

	async function handleCopyAnchor(): Promise<void> {
		const anchor = `${props.filePath}:L${props.startLine}-L${props.endLine}`;
		try {
			await navigator.clipboard.writeText(anchor);
			setCopied(true);
			setTimeout(() => setCopied(false), 1600);
		} catch {
			// Ignore clipboard permission errors in non-HTTPS contexts.
		}
	}

	return (
		<div>
			<div className="code-stage">
				<div className="code-stage-bar">
					<div className="code-breadcrumb">
						<span className="window-dots" aria-hidden="true">
							<span />
							<span />
							<span />
						</span>
						<span className="code-path" title={props.filePath}>
							{props.filePath}
						</span>
						<span className="code-range-badge tabular">
							L{props.startLine}–L{props.endLine}
						</span>
					</div>
					<div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
						{props.metaRight && <span className="section-sub mono">{props.metaRight}</span>}
						<button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleCopyAnchor()}>
							{copied ? "已复制行锚点" : props.symbolName}
						</button>
					</div>
				</div>

				<div className="code-body" role="region" aria-label={`源码片段 ${props.filePath}`}>
					{parsedLines.map((line, index) => {
						const isSpotlight = line.lineNo !== null && line.lineNo === autoSpotlightLine;
						return (
							<div key={`${line.lineNo ?? "meta"}-${index}`} className={`code-line ${isSpotlight ? "spotlight" : ""}`}>
								<span className="code-ln">{line.lineNo ?? "···"}</span>
								<span className="code-src">{line.lineNo !== null ? highlightCodeLine(line.rawCode) : line.rawCode}</span>
							</div>
						);
					})}
				</div>
			</div>

			{props.toolTraces && props.toolTraces.length > 0 && (
				<div style={{ marginTop: 10 }}>
					<button
						type="button"
						className="trace-toggle"
						onClick={() => setShowTraces((v) => !v)}
						aria-expanded={showTraces}
					>
						<span>
							Pi-Agent 源码核查调用链 <strong className="mono tabular">({props.toolTraces.length})</strong>
						</span>
						<span>{showTraces ? "收起" : "展开详情"}</span>
					</button>
					{showTraces && (
						<div className="trace-panel">
							{props.toolTraces.map((trace) => (
								<div key={trace.toolCallId}>
									<div>
										<span style={{ color: "var(--accent)", fontWeight: 600 }}>{trace.toolName}</span>(
										<span>{trace.argsSummary}</span>) ·{" "}
										<span className="tabular" style={{ color: "var(--text-muted)" }}>
											{trace.durationMs}ms
										</span>
									</div>
									<div style={{ color: "var(--text-muted)", fontSize: 11 }}>{trace.outputPreview}</div>
								</div>
							))}
						</div>
					)}
				</div>
			)}
		</div>
	);
}
