// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Container entrypoint serving the unified Mailwoman HTTP and OGC API.
 *
 * Binds `::` on port `9895` by default (`MAILWOMAN_HOST`/`HOST` and `MAILWOMAN_PORT`/`PORT`).
 *
 * `MAILWOMAN_ENABLE` and `MAILWOMAN_PROFILE` select capabilities and skip unused gazetteer startup.
 */

import {
	createMailwomanAPI,
	MAILWOMAN_API_DOC_INFO,
	parseAPIProfile,
	parseCapabilityList,
	resolveCapabilities,
} from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { createCapabilityEngine } from "mailwoman/engine/api"
import { createStatelessOGCEngine } from "mailwoman/engine/ogc"
import { resolveCandidateDBPath } from "mailwoman/engine/resolver-backend"
import { $public } from "mailwoman/env"
import { resolveContainerListenOptions } from "mailwoman/env/listen"

const { hostname: HOST, port: PORT } = resolveContainerListenOptions()
const DATA_ROOT = dataRootPath()

const explicitCapabilities = $public.MAILWOMAN_ENABLE ? parseCapabilityList($public.MAILWOMAN_ENABLE) : null
const explicitProfile = $public.MAILWOMAN_PROFILE ? parseAPIProfile($public.MAILWOMAN_PROFILE) : null

const resolvedCapabilities = resolveCapabilities({
	capabilities: explicitCapabilities,
	profile: explicitProfile,
})

const needsGeocode = resolvedCapabilities === null || resolvedCapabilities.has("geocode")
const candidateDB = needsGeocode ? await resolveCandidateDBPath(null, DATA_ROOT) : null

// country-branch: the candidate gazetteer covers every country, and without it the
// session reads the WOF admin extracts under a caller scope of US.
// The countries an extract's own manifest states would replace the literal.
const extractScope = candidateDB ? {} : { defaultCountry: "US" }

// The image answers queries from every country, so the session reads zero country scope off its locale.
const serveEngine = await createCapabilityEngine({
	dataRoot: DATA_ROOT,
	countryScope: "none",
	...(resolvedCapabilities ? { capabilities: resolvedCapabilities } : {}),
	...($public.MAILWOMAN_TILES_DIR ? { tilesDir: $public.MAILWOMAN_TILES_DIR } : {}),
	...extractScope,
})

if (resolvedCapabilities && !needsGeocode) {
	console.error(
		`[mailwoman] capabilities [${[...resolvedCapabilities].join(", ")}] active — gazetteer volume not required`
	)
} else if (serveEngine.preflight.ok) {
	console.error(`[mailwoman] gazetteer found — /geocode + /standardize + /batch enabled (data root: ${DATA_ROOT})`)
} else if (serveEngine.engine.parse) {
	console.error(
		`[mailwoman] no gazetteer at ${DATA_ROOT} — booting parse-only (/geocode + /batch answer 503).\n` +
			`[mailwoman] mount one read-only to enable geocoding: docker run -v <host-data>:/data:ro …`
	)
}

// Forward parse, parse-batch, geocode, standardize, batch, reverse, health, and readiness.
// The engine's tree-resolve and HTTP reload operations stay unrouted in the container image.
const { parse, parseBatch, geocode, standardize, batch, reverse, health, readiness } = serveEngine.engine
const mountOGC = resolvedCapabilities === null || resolvedCapabilities.has("ogc")

const app = createMailwomanAPI(
	{
		health,
		...(readiness ? { readiness } : {}),
		...(parse ? { parse } : {}),
		...(parseBatch ? { parseBatch } : {}),
		...(geocode ? { geocode } : {}),
		...(standardize ? { standardize } : {}),
		...(batch ? { batch } : {}),
		...(reverse ? { reverse } : {}),
	},
	{
		batchMax: Math.max(1, $public.MAILWOMAN_BATCH_MAX),
		docInfo: MAILWOMAN_API_DOC_INFO,
		dataPolicy: $public.MAILWOMAN_DATA_POLICY ?? null,
		...(resolvedCapabilities ? { capabilities: resolvedCapabilities } : {}),
		...(serveEngine.tiles ? { tiles: { provider: serveEngine.tiles } } : {}),
		...(mountOGC
			? {
					ogc: {
						engine: serveEngine.ogc?.engine ?? createStatelessOGCEngine(),
						serveItems: serveEngine.ogc?.serveItems ?? false,
					},
				}
			: {}),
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

process.on("SIGHUP", () => {
	if (draining) return

	void serveEngine.engine.reload?.()
})
