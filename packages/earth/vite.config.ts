// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The Earth build: React, the PWA manifest and service worker, plus `build.json`.
 *
 *   There's no server side.
 *   Every output is a static asset Cloudflare serves without invoking a Worker.
 */

import { buildCommitDefine, buildInfoPlugin } from "@mailwoman/universe/site-kit/vite/build-info"
import { installablePWA } from "@mailwoman/universe/site-kit/vite/pwa"
import { stageSQLiteRuntimePlugin } from "@mailwoman/universe/site-kit/vite/stage-sqlite-runtime"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { VitePWA } from "vite-plugin-pwa"

/**
 * Cross-origin isolation headers matching `public/_headers` so local Vite dev and preview
 * servers enable `SharedArrayBuffer` and match production's `earth.mailwoman.post` behavior.
 */
const CROSS_ORIGIN_ISOLATION_HEADERS = {
	"Cross-Origin-Opener-Policy": "same-origin",
	"Cross-Origin-Embedder-Policy": "require-corp",
}

export default defineConfig({
	// The service worker labels its caches after the build's commit, so a deploy starts each cache empty.
	define: await buildCommitDefine(),
	plugins: [
		react(),
		stageSQLiteRuntimePlugin("public/sqlite"),
		VitePWA(
			installablePWA({
				origin: "https://earth.mailwoman.post/",
				name: "Mailwoman",
				shortName: "Mailwoman",
				themeColor: "#0b1020",
				// index.html repeats this text in its description meta.
				description:
					"Type a messy address and see where it is. Mailwoman parses and geocodes on your device with a compact neural model and open map data, works offline once loaded, and shows how precise each answer is and where it came from.",
				categories: ["navigation", "utilities"],
				maskableIcon: "/icon-maskable-512.png",
				// Lazy 3D, Draco, point-reader, parser-worker, and SQLite chunks cache on first use
				// via the service worker's `/assets/*` CacheFirst and `/sqlite/*` NetworkFirst routes.
				precacheIgnores: [
					"assets/Scene3D-*.js",
					"assets/layer-*.js",
					"assets/draco_decoder-*.js",
					"assets/draco_wasm_wrapper-*.js",
					"assets/reading-*.js",
					"assets/loader-*.js",
					"assets/parser-worker-*.js",
					"assets/extrude-worker-*.js",
					"assets/out-*.js",
					"assets/deserialize-web-*.js",
					"assets/autocomplete-*.js",
					"assets/resolver-*.js",
					"assets/pipeline-*.js",
					"assets/schema-*.js",
					"assets/ImperativePanelHost-*.js",
					"assets/ImperativePanelHost-*.css",
					"assets/standard-panels-*.js",
					"assets/lookdev-panels-*.js",
					"assets/glb-normalize-*.js",
					"sqlite/**",
				],
			})
		),
		buildInfoPlugin({ app: "mailwoman-earth" }),
	],
	build: {
		outDir: "dist",
		sourcemap: true,
	},
	server: { port: 7781, strictPort: true, headers: CROSS_ORIGIN_ISOLATION_HEADERS },
	preview: { headers: CROSS_ORIGIN_ISOLATION_HEADERS },
})
