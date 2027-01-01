// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { repoRootPath } from "@mailwoman/platform-node/paths"
import react from "@vitejs/plugin-react"
import { resolvePath } from "path-ts"
import { defineConfig } from "vite"

const CROSS_ORIGIN_ISOLATION_HEADERS = {
	"Cross-Origin-Opener-Policy": "same-origin",
	"Cross-Origin-Embedder-Policy": "require-corp",
	"Cross-Origin-Resource-Policy": "cross-origin",
}

export default defineConfig({
	root: import.meta.dirname,
	base: "./",
	plugins: [react()],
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
	server: { port: 7783, strictPort: true, headers: CROSS_ORIGIN_ISOLATION_HEADERS },
	preview: { port: 7773, strictPort: true, headers: CROSS_ORIGIN_ISOLATION_HEADERS },
})
