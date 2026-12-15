// True TypeScript 7 native compiler AST extractor and cross-file Call Graph builder.

import { existsSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { type Node, type SourceFile, SyntaxKind } from "typescript/unstable/ast";
import {
	isArrowFunction,
	isBinaryExpression,
	isCallExpression,
	isClassDeclaration,
	isForOfStatement,
	isFunctionDeclaration,
	isFunctionExpression,
	isIdentifier,
	isImportDeclaration,
	isInterfaceDeclaration,
	isMethodDeclaration,
	isNamedImports,
	isNewExpression,
	isNoSubstitutionTemplateLiteral,
	isPropertyAccessExpression,
	isStringLiteral,
	isTypeAliasDeclaration,
	isVariableStatement,
} from "typescript/unstable/ast/is";
import { API } from "typescript/unstable/sync";
import type { CallGraphEdge, CallGraphRef, CallGraphSummary, CodeAstSignals, SymbolKind } from "./types.ts";

export interface AstSymbolCandidate {
	readonly filePath: string;
	readonly symbolName: string;
	readonly shortName: string;
	readonly symbolKind: SymbolKind;
	readonly startLine: number;
	readonly endLine: number;
	readonly lineCount: number;
	readonly signals: CodeAstSignals;
	readonly directCalls: readonly { readonly name: string; readonly line: number }[];
}

export interface AstFileParseResult {
	readonly filePath: string;
	readonly exports: readonly string[];
	readonly symbols: readonly AstSymbolCandidate[];
	readonly imports: ReadonlyMap<string, { readonly targetFile: string; readonly importedName: string }>;
}

export interface RepoAstAnalysis {
	readonly parserEngine: "ts7-native-ast";
	readonly files: ReadonlyMap<string, AstFileParseResult>;
	readonly callGraph: CallGraphSummary;
	readonly callersByKey: ReadonlyMap<string, readonly CallGraphRef[]>;
	readonly calleesByKey: ReadonlyMap<string, readonly CallGraphRef[]>;
}

function normalizeRel(repoRoot: string, absPath: string): string {
	return relative(repoRoot, absPath).split(sep).join("/");
}

function resolveRelativeImport(repoRoot: string, fromAbsFile: string, specifier: string): string | null {
	if (!specifier.startsWith(".")) return null;
	const base = resolve(dirname(fromAbsFile), specifier);
	const stripped = base.replace(/\.(?:[cm]?js|[cm]?ts|tsx|jsx)$/, "");
	const candidates = [
		base,
		`${stripped}.ts`,
		`${stripped}.tsx`,
		`${stripped}.mts`,
		`${stripped}.js`,
		`${stripped}.jsx`,
		resolve(base, "index.ts"),
		resolve(base, "index.tsx"),
		resolve(base, "index.js"),
	];
	for (const candidate of candidates) {
		if (existsSync(candidate) && statSync(candidate).isFile()) {
			return normalizeRel(repoRoot, candidate);
		}
	}
	return null;
}

function hasExportKeyword(node: Node): boolean {
	const modifiers = (node as { modifiers?: readonly Node[] }).modifiers;
	return modifiers?.some((mod) => mod.kind === SyntaxKind.ExportKeyword) ?? false;
}

function extractCalleeName(expr: Node, sourceFile: SourceFile): string | null {
	if (isIdentifier(expr)) return expr.text;
	if (isPropertyAccessExpression(expr)) {
		return expr.name.text;
	}
	const text = expr.getText(sourceFile).trim();
	if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(text)) return text;
	return null;
}

function inspectAstBody(rootNode: Node, sourceFile: SourceFile): {
	signals: CodeAstSignals;
	directCalls: { name: string; line: number }[];
} {
	let branchCount = 0;
	let awaitCount = 0;
	let tryCatchCount = 0;
	let loopCount = 0;
	let maxCallbackDepth = 0;
	let abortSignalRefs = 0;
	let collectionAllocations = 0;
	let unsafeTypeCasts = 0;
	const externalCallSet = new Set<string>();
	const directCalls: { name: string; line: number }[] = [];

	function walk(node: Node, callbackDepth: number): void {
		if (callbackDepth > maxCallbackDepth) maxCallbackDepth = callbackDepth;

		switch (node.kind) {
			case SyntaxKind.IfStatement:
			case SyntaxKind.ConditionalExpression:
			case SyntaxKind.CaseClause:
			case SyntaxKind.CatchClause:
				branchCount += 1;
				break;
			case SyntaxKind.BinaryExpression: {
				if (isBinaryExpression(node)) {
					const op = node.operatorToken.kind;
					if (
						op === SyntaxKind.AmpersandAmpersandToken ||
						op === SyntaxKind.BarBarToken ||
						op === SyntaxKind.QuestionQuestionToken
					) {
						branchCount += 1;
					}
				}
				break;
			}
			case SyntaxKind.AwaitExpression:
				awaitCount += 1;
				break;
			case SyntaxKind.ForOfStatement: {
				loopCount += 1;
				if (isForOfStatement(node) && node.awaitModifier) awaitCount += 1;
				break;
			}
			case SyntaxKind.ForStatement:
			case SyntaxKind.ForInStatement:
			case SyntaxKind.WhileStatement:
			case SyntaxKind.DoStatement:
				loopCount += 1;
				break;
			case SyntaxKind.TryStatement:
				tryCatchCount += 1;
				break;
			case SyntaxKind.AsExpression:
			case SyntaxKind.TypeAssertionExpression:
				unsafeTypeCasts += 1;
				break;
			case SyntaxKind.NewExpression: {
				if (isNewExpression(node)) {
					const callee = node.expression.getText(sourceFile);
					if (callee === "Map" || callee === "Set" || callee === "WeakMap" || callee === "Promise") {
						collectionAllocations += 1;
					}
					if (callee === "AbortController") {
						abortSignalRefs += 1;
					}
					if (callee === "DatabaseSync" || callee === "WebSocket") {
						externalCallSet.add(`new ${callee}`);
					}
					const short = extractCalleeName(node.expression, sourceFile);
					if (short && directCalls.length < 40) {
						const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
						directCalls.push({ name: short, line });
					}
				}
				break;
			}
			case SyntaxKind.Identifier: {
				if (isIdentifier(node)) {
					if (node.text === "AbortSignal" || node.text === "signal" || node.text === "abortController") {
						abortSignalRefs += 1;
					}
				}
				break;
			}
			case SyntaxKind.CallExpression: {
				if (isCallExpression(node)) {
					const calleeFull = node.expression.getText(sourceFile);
					if (
						/^(fetch|execFileSync|execSync|spawn|readFileSync|writeFileSync|createServer|registerHooks|queueMicrotask|setTimeout)/.test(
							calleeFull,
						) ||
						/\.(prepare|exec|prompt|subscribe|enqueue|drain|push|streamSimple)$/.test(calleeFull)
					) {
						externalCallSet.add(calleeFull.slice(0, 42));
					}
					const short = extractCalleeName(node.expression, sourceFile);
					if (short && directCalls.length < 40) {
						const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
						directCalls.push({ name: short, line });
					}
				}
				break;
			}
		}

		const isNestedFn =
			node !== rootNode && (isArrowFunction(node) || isFunctionExpression(node) || isFunctionDeclaration(node));
		const nextDepth = isNestedFn ? callbackDepth + 1 : callbackDepth;
		node.forEachChild((child) => walk(child, nextDepth));
	}

	walk(rootNode, 0);

	return {
		signals: {
			branchCount,
			awaitCount,
			tryCatchCount,
			loopCount,
			callbackDepth: maxCallbackDepth,
			abortSignalRefs,
			collectionAllocations,
			unsafeTypeCasts,
			externalCalls: [...externalCallSet].slice(0, 6),
		},
		directCalls,
	};
}

/**
 * Parses TypeScript/JavaScript files using the real TypeScript 7 native compiler AST (`typescript/unstable/sync`)
 * and builds a cross-file directed Call Graph across declarations and relative imports.
 */
export function analyzeRepositoryAstAndCallGraph(
	repoRoot: string,
	tsFiles: readonly { readonly absPath: string; readonly relPath: string }[],
): RepoAstAnalysis {
	const filesMap = new Map<string, AstFileParseResult>();
	const symbolIndexByFileAndShort = new Map<string, AstSymbolCandidate>();
	const globalSymbolsByShort = new Map<string, AstSymbolCandidate[]>();

	if (tsFiles.length === 0) {
		return {
			parserEngine: "ts7-native-ast",
			files: filesMap,
			callGraph: { totalSymbols: 0, totalEdges: 0, crossFileEdges: 0, topHubs: [], sampleCrossFileEdges: [] },
			callersByKey: new Map(),
			calleesByKey: new Map(),
		};
	}

	const syntheticConfigPath = resolve(repoRoot, "tsconfig.pi-interview-ast.synthetic.json");
	const syntheticConfig = JSON.stringify({
		compilerOptions: {
			noResolve: true,
			noLib: true,
			types: [],
			jsx: "preserve",
			allowJs: true,
		},
		files: tsFiles.map((f) => f.absPath),
	});

	const api = new API({
		cwd: repoRoot,
		fs: {
			fileExists: (fileName) => (resolve(fileName) === syntheticConfigPath ? true : undefined),
			readFile: (fileName) => (resolve(fileName) === syntheticConfigPath ? syntheticConfig : undefined),
		},
	});

	try {
		const project = api.updateSnapshot({ openProjects: [syntheticConfigPath] }).getProject(syntheticConfigPath);
		if (!project) {
			throw new Error("TypeScript 7 AST snapshot did not return synthetic project");
		}
		const program = project.program;

		for (const fileInfo of tsFiles) {
			const sourceFile = program.getSourceFile(fileInfo.absPath);
			if (!sourceFile) continue;

			const exports: string[] = [];
			const symbols: AstSymbolCandidate[] = [];
			const imports = new Map<string, { targetFile: string; importedName: string }>();

			function addSymbol(node: Node, symbolName: string, shortName: string, symbolKind: SymbolKind): void {
				const startLine = sourceFile!.getLineAndCharacterOfPosition(node.getStart(sourceFile!)).line + 1;
				const endLine = sourceFile!.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
				const lineCount = endLine - startLine + 1;
				const { signals, directCalls } = inspectAstBody(node, sourceFile!);
				const candidate: AstSymbolCandidate = {
					filePath: fileInfo.relPath,
					symbolName,
					shortName,
					symbolKind,
					startLine,
					endLine,
					lineCount,
					signals,
					directCalls,
				};
				symbols.push(candidate);
				symbolIndexByFileAndShort.set(`${fileInfo.relPath}::${shortName}`, candidate);
				const list = globalSymbolsByShort.get(shortName) ?? [];
				list.push(candidate);
				globalSymbolsByShort.set(shortName, list);
			}

			for (const stmt of sourceFile.statements) {
				if (isImportDeclaration(stmt)) {
					const modSpec = stmt.moduleSpecifier;
					if (isStringLiteral(modSpec) || isNoSubstitutionTemplateLiteral(modSpec)) {
						const targetFile = resolveRelativeImport(repoRoot, fileInfo.absPath, modSpec.text);
						if (targetFile && stmt.importClause) {
							if (stmt.importClause.name) {
								imports.set(stmt.importClause.name.text, {
									targetFile,
									importedName: stmt.importClause.name.text,
								});
							}
							const bindings = stmt.importClause.namedBindings;
							if (bindings && isNamedImports(bindings)) {
								for (const el of bindings.elements) {
									const localName = el.name.text;
									const importedName = el.propertyName ? el.propertyName.text : localName;
									imports.set(localName, { targetFile, importedName });
								}
							}
						}
					}
				} else if (isFunctionDeclaration(stmt) && stmt.name) {
					if (hasExportKeyword(stmt) && exports.length < 10) exports.push(stmt.name.text);
					addSymbol(stmt, stmt.name.text, stmt.name.text, "function");
				} else if (isClassDeclaration(stmt) && stmt.name) {
					const className = stmt.name.text;
					if (hasExportKeyword(stmt) && exports.length < 10) exports.push(className);
					addSymbol(stmt, className, className, "class");
					for (const member of stmt.members) {
						if (isMethodDeclaration(member) && member.name) {
							const methodShort = member.name.getText(sourceFile);
							addSymbol(member, `${className}.${methodShort}`, methodShort, "method");
						}
					}
				} else if (isVariableStatement(stmt)) {
					const isExp = hasExportKeyword(stmt);
					for (const decl of stmt.declarationList.declarations) {
						if (isIdentifier(decl.name)) {
							const varName = decl.name.text;
							if (isExp && exports.length < 10) exports.push(varName);
							if (decl.initializer && (isArrowFunction(decl.initializer) || isFunctionExpression(decl.initializer))) {
								addSymbol(decl, varName, varName, "arrow-fn");
							}
						}
					}
				} else if (isInterfaceDeclaration(stmt) || isTypeAliasDeclaration(stmt)) {
					if (hasExportKeyword(stmt) && exports.length < 10) exports.push(stmt.name.text);
				}
			}

			filesMap.set(fileInfo.relPath, {
				filePath: fileInfo.relPath,
				exports,
				symbols,
				imports,
			});
		}
	} finally {
		api.close();
	}

	// Build directed Call Graph edges by resolving import bindings first, then same-file symbols, then unique repo symbols.
	const callersMap = new Map<string, CallGraphRef[]>();
	const calleesMap = new Map<string, CallGraphRef[]>();
	const allEdges: CallGraphEdge[] = [];
	const edgeDedup = new Set<string>();

	for (const fileEntry of filesMap.values()) {
		for (const caller of fileEntry.symbols) {
			const callerKey = `${caller.filePath}::${caller.symbolName}`;
			for (const call of caller.directCalls) {
				let target: AstSymbolCandidate | undefined;

				const imported = fileEntry.imports.get(call.name);
				if (imported) {
					target = symbolIndexByFileAndShort.get(`${imported.targetFile}::${imported.importedName}`);
				}
				if (!target) {
					target = symbolIndexByFileAndShort.get(`${caller.filePath}::${call.name}`);
				}
				if (!target) {
					const candidates = globalSymbolsByShort.get(call.name);
					if (candidates && candidates.length === 1) {
						target = candidates[0];
					}
				}

				if (!target) continue;
				const calleeKey = `${target.filePath}::${target.symbolName}`;
				if (calleeKey === callerKey) continue;

				const edgeId = `${callerKey}->${calleeKey}`;
				if (edgeDedup.has(edgeId)) continue;
				edgeDedup.add(edgeId);

				const isCrossFile = caller.filePath !== target.filePath;
				allEdges.push({
					callerFile: caller.filePath,
					callerSymbol: caller.symbolName,
					callerLine: call.line,
					calleeFile: target.filePath,
					calleeSymbol: target.symbolName,
					isCrossFile,
				});

				const callerList = callersMap.get(calleeKey) ?? [];
				callerList.push({ filePath: caller.filePath, symbolName: caller.symbolName, line: call.line });
				callersMap.set(calleeKey, callerList);

				const calleeList = calleesMap.get(callerKey) ?? [];
				calleeList.push({ filePath: target.filePath, symbolName: target.symbolName, line: target.startLine });
				calleesMap.set(callerKey, calleeList);
			}
		}
	}

	const crossFileEdges = allEdges.filter((e) => e.isCrossFile);
	const hubList: { filePath: string; symbolName: string; fanIn: number; fanOut: number }[] = [];
	let totalSymbols = 0;

	for (const fileEntry of filesMap.values()) {
		for (const sym of fileEntry.symbols) {
			totalSymbols += 1;
			const key = `${sym.filePath}::${sym.symbolName}`;
			const fanIn = callersMap.get(key)?.length ?? 0;
			const fanOut = calleesMap.get(key)?.length ?? 0;
			if (fanIn > 0 || fanOut > 0) {
				hubList.push({ filePath: sym.filePath, symbolName: sym.symbolName, fanIn, fanOut });
			}
		}
	}

	hubList.sort((a, b) => b.fanIn * 2 + b.fanOut - (a.fanIn * 2 + a.fanOut));

	return {
		parserEngine: "ts7-native-ast",
		files: filesMap,
		callGraph: {
			totalSymbols,
			totalEdges: allEdges.length,
			crossFileEdges: crossFileEdges.length,
			topHubs: hubList.slice(0, 12),
			sampleCrossFileEdges: crossFileEdges.slice(0, 20),
		},
		callersByKey: callersMap,
		calleesByKey: calleesMap,
	};
}
