// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Container entrypoint serving the unified Mailwoman HTTP and OGC API.
 *
 * The server binds `::` (dual-stack IPv6 and IPv4) on port `9895` by default.
 * `MAILWOMAN_HOST` (or `HOST`) overrides the bind host.
 * `MAILWOMAN_PORT` (or `PORT`) overrides the TCP port.
 *
 * The engine is the one `mailwoman serve` builds.
 * `createServeEngine` composes one geocode session shared by the native and OGC routes.
 *
 * The API parser needs bundled English weights and returns `501` when absent.
 *
 * Geocode and batch need a gazetteer at `$MAILWOMAN_DATA_ROOT` and return `503` without one.
 */

import { createMailwomanAPI, MAILWOMAN_API_DOC_INFO } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"
import { dataRootPath } from "@mailwoman/core/data-root"
import { createServeEngine } from "mailwoman/engine/api"
import { createStatelessOGCEngine } from "mailwoman/engine/ogc"
import { resolveCandidateDBPath } from "mailwoman/engine/resolver-backend"
import { $public } from "mailwoman/env"
import { resolveContainerListenOptions } from "mailwoman/env/listen"

const { hostname: HOST, port: PORT } = resolveContainerListenOptions()
const DATA_ROOT = dataRootPath()

const candidateDB = await resolveCandidateDBPath()

// country-branch: the candidate gazetteer covers every country, and without it the
// session reads the WOF admin extracts under a caller scope of US.
// The countries an extract's own manifest states would replace the literal.
const extractScope = candidateDB ? {} : { defaultCountry: "US" }

// The image answers queries from every country, so the session reads zero country scope off its locale.
const serveEngine = await createServeEngine({ countryScope: "none", ...extractScope })

if (serveEngine.preflight.ok) {
	console.error(`[mailwoman] gazetteer found — /geocode + /batch enabled (data root: ${DATA_ROOT})`)
} else if (serveEngine.engine.parse) {
	console.error(
		`[mailwoman] no gazetteer at ${DATA_ROOT} — booting parse-only (/geocode + /batch answer 503).\n` +
			`[mailwoman] mount one read-only to enable geocoding: docker run -v <host-data>:/data:ro …`
	)
}

// The image serves parse, parse-batch, geocode, batch, reverse, and health endpoints.
// It also mounts OGC API Common, Search, and DGGS.
// The engine's tree-resolve and reload operations stay unrouted here.
const { parse, parseBatch, geocode, batch, reverse, health } = serveEngine.engine

const app = createMailwomanAPI(
	{
		health,
		...(parse ? { parse } : {}),
		...(parseBatch ? { parseBatch } : {}),
		...(geocode ? { geocode } : {}),
		...(batch ? { batch } : {}),
		...(reverse ? { reverse } : {}),
	},
	{
		batchMax: Math.max(1, $public.MAILWOMAN_BATCH_MAX),
		docInfo: MAILWOMAN_API_DOC_INFO,
		ogc: {
			engine: serveEngine.ogc?.engine ?? createStatelessOGCEngine(),
			serveItems: serveEngine.ogc?.serveItems ?? false,
		},
	}
)

// The handle lives as long as the process.
// A `using` binding at module scope would dispose it, and close the server,
// as soon as this module finished evaluating.
// `shutdown` disposes it instead, and then the engine's session and classifier.
const handle = await serveNode({
	fetch: app.fetch,
	port: PORT,
	hostname: HOST,
})

let draining = false

const shutdown = () => {
	if (draining) return
	draining = true

	console.error("[mailwoman] draining")

	void handle[Symbol.asyncDispose]()
		.then(() => serveEngine[Symbol.asyncDispose]())
		.finally(() => process.exit(0))
}

process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
