import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vitest/config";
import baseConfig from "../../vitest.base.ts";

export default mergeConfig(
	baseConfig,
	defineConfig({
		resolve: {
			alias: [
				{
					find: /^@earendil-works\/pi-schema$/,
					replacement: fileURLToPath(new URL("../../packages/schema/src/index.ts", import.meta.url)),
				},
				{
					find: /^@earendil-works\/pi-schema\/formats$/,
					replacement: fileURLToPath(new URL("../../packages/schema/src/formats/index.ts", import.meta.url)),
				},
			],
		},
		test: {
			include: ["apps/interview-workbench/test/**/*.test.ts", "test/**/*.test.ts"],
			testTimeout: 30_000,
		},
	}),
);
