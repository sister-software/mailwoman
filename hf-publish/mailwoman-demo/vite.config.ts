// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { repoRootPath } from "@mailwoman/core/paths"
import react from "@vitejs/plugin-react"
import { resolvePath } from "path-ts"
import { defineConfig } from "vite"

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
})
