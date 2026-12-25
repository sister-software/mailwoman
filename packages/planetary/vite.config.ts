// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The planetary build: one source, compiled per body.
 *
 *   Node reads `PLANETARY_BODY` here and compiles it into the client as `__PLANETARY_BODY__`.
 *   the body's icon set is the public directory. the PWA identity is the body's.
 *   There's no server side. every output is a static asset Cloudflare serves without invoking a Worker.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import { buildCommitDefine, buildInfoPlugin } from "@mailwoman/universe/site-kit/vite/build-info"
import { installablePWA } from "@mailwoman/universe/site-kit/vite/pwa"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { VitePWA } from "vite-plugin-pwa"

// The package's own `#` map rather than `./lib/…`: the config sits outside `lib/`, so a relative
// path into the emitting project cannot be rewritten by the test project that checks this file.
import { BODY_CONFIGS } from "#bodies"
import { $public } from "#env"

const body = $public.PLANETARY_BODY
const config = BODY_CONFIGS[body]

export default defineConfig({
	define: {
		...(await buildCommitDefine()),
		__PLANETARY_BODY__: stringifyJSON(body),
	},
	publicDir: `public/icons/${body}`,
	plugins: [react(), VitePWA(installablePWA(config.identity)), buildInfoPlugin({ app: `mailwoman-${body}` })],
	build: {
		outDir: "dist",
		sourcemap: true,
	},
	server: { port: 7791, strictPort: true },
})
