// Preload hook mapping @earendil-works/* workspace imports directly to TypeScript sources under Node 24+.

import { existsSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { extname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

interface TsConfig {
	readonly compilerOptions?: {
		readonly paths?: Readonly<Record<string, readonly string[]>>;
	};
}

interface SourceAlias {
	readonly pattern: string;
	readonly prefix: string;
	readonly suffix: string;
	readonly replacements: readonly string[];
}

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

function loadRepositoryAliases(directory: string, prefix: string): SourceAlias[] {
	const tsconfigPath = resolve(directory, "tsconfig.json");
	const tsconfig = JSON.parse(readFileSync(tsconfigPath, "utf8")) as TsConfig;
	const paths = tsconfig.compilerOptions?.paths;
	if (!paths) return [];
	return Object.entries(paths)
		.filter(([pattern]) => pattern.startsWith(prefix))
		.map(([pattern, replacements]) => {
			const wildcard = pattern.indexOf("*");
			return {
				pattern,
				prefix: wildcard === -1 ? pattern : pattern.slice(0, wildcard),
				suffix: wildcard === -1 ? "" : pattern.slice(wildcard + 1),
				replacements: replacements.map((replacement) => relative(repositoryRoot, resolve(directory, replacement))),
			};
		});
}

const aliases: SourceAlias[] = loadRepositoryAliases(repositoryRoot, "@earendil-works/").sort(
	(left, right) => right.pattern.length - left.pattern.length,
);

function matchAlias(alias: SourceAlias, specifier: string): string | undefined {
	if (!alias.pattern.includes("*")) return specifier === alias.pattern ? "" : undefined;
	if (!specifier.startsWith(alias.prefix) || !specifier.endsWith(alias.suffix)) return undefined;
	return specifier.slice(alias.prefix.length, specifier.length - alias.suffix.length);
}

function resolveSourcePath(replacement: string): string | undefined {
	const basePath = resolve(repositoryRoot, replacement);
	const rootPrefix = repositoryRoot.endsWith(sep) ? repositoryRoot : `${repositoryRoot}${sep}`;
	if (!basePath.startsWith(rootPrefix)) return undefined;
	const extension = extname(basePath);
	const sourceExtension =
		extension === ".js" ? ".ts" : extension === ".mjs" ? ".mts" : extension === ".cjs" ? ".cts" : undefined;
	const candidates = sourceExtension
		? [basePath, `${basePath.slice(0, -extension.length)}${sourceExtension}`]
		: extension === ".ts" || extension === ".mts" || extension === ".cts" || extension === ".json"
			? [basePath]
			: [basePath, `${basePath}.ts`, resolve(basePath, "index.ts")];
	for (const candidate of candidates) {
		if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
	}
	return undefined;
}

registerHooks({
	resolve(specifier, context, nextResolve) {
		for (const alias of aliases) {
			const wildcard = matchAlias(alias, specifier);
			if (wildcard === undefined) continue;
			for (const replacement of alias.replacements) {
				const resolved = resolveSourcePath(replacement.replace("*", wildcard));
				if (resolved) return { url: pathToFileURL(resolved).href, shortCircuit: true };
			}
		}
		return nextResolve(specifier, context);
	},
});
