// Bundles the React 19 + TypeScript Web Console into dist/web using esbuild.

import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webSrcDir = resolve(appRoot, "src/web");
const outDir = resolve(appRoot, "dist/web");

/** Compiles `src/web/main.tsx` and copies static HTML/CSS assets to `dist/web`. */
export async function buildWebBundle(): Promise<void> {
	mkdirSync(outDir, { recursive: true });
	await build({
		entryPoints: [resolve(webSrcDir, "main.tsx")],
		outfile: resolve(outDir, "app.js"),
		bundle: true,
		format: "esm",
		platform: "browser",
		target: ["es2022"],
		jsx: "automatic",
		sourcemap: true,
		minify: false,
		define: {
			"process.env.NODE_ENV": '"production"',
		},
	});
	copyFileSync(resolve(webSrcDir, "index.html"), resolve(outDir, "index.html"));
	copyFileSync(resolve(webSrcDir, "styles.css"), resolve(outDir, "styles.css"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	buildWebBundle()
		.then(() => {
			console.log(`Built React web console -> ${outDir}`);
		})
		.catch((err) => {
			console.error("Failed to build web console:", err);
			process.exitCode = 1;
		});
}
