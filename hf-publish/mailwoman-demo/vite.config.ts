// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { copyFileTo } from "@mailwoman/core/fs/writers"
import { resolveModulePath } from "@mailwoman/core/module/resolvers"
import { repoRootPath } from "@mailwoman/core/paths"
import react from "@vitejs/plugin-react"
import { dirname, resolvePath } from "path-ts"
import { defineConfig, type Plugin } from "vite"

function stageORTWASMPlugin(): Plugin {
	return {
		name: "stage-ort-wasm",
		async writeBundle(options) {
			const outDir = options.dir ?? resolvePath(import.meta.dirname, "dist")
			const ortDist = dirname(resolveModulePath("onnxruntime-web/ort-wasm-simd-threaded.wasm"))

			for (const file of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
				await copyFileTo(resolvePath(ortDist, file), resolvePath(outDir, "ort", file))
			}
		},
	}
}

export default defineConfig({
	root: import.meta.dirname,
	base: "./",
	plugins: [react(), stageORTWASMPlugin()],
	resolve: {
		alias: {
			"demo-brand": repoRootPath("docs", "static", "img"),
		},
	},
	build: {
		outDir: resolvePath(import.meta.dirname, "dist"),
		emptyOutDir: true,
		sourcemap: false,
	},
})
