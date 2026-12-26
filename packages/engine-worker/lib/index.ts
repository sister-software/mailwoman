// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The engine Worker's entry: `createMailwomanAPI` over {@link createEngineWorkerEngine},
 *   with the release pipeline loaded once per isolate and each gazetteer query
 *   sent to the `GAZETTEER` service binding.
 *
 *   The API Worker binds this Worker as `API_BACKEND`, so admission, CORS
 *   and rate limiting stay in the API Worker.
 */

import { createMailwomanAPI } from "@mailwoman/api"
import {
	ADMIN_GAZETTEER_VERSION,
	OSM_RELEASE,
	PAIR_INDEX_VERSION,
	WOF_POLYGONS_VERSION,
} from "@mailwoman/browser-runtime/resources"
import { buildEngineStamp } from "@mailwoman/core/license/stamp"
import type GazetteerWorker from "@mailwoman/gazetteer-worker"
import { ConsoleLogger } from "@mailwoman/logger"
import { LandmarkSource } from "@mailwoman/resolver-wof-wasm/remote/landmark"
import { parseSourceOrderEnv, type SourceOrder } from "mailwoman/geocode/options/source-order"
import mailwomanPackage from "mailwoman/package.json" with { type: "json" }

import { createEngineWorkerEngine } from "#engine"
import {
	createCorrectionRankerLoader,
	engineCorrectionRankerCache,
	engineScope,
	ReleasePipelineService,
} from "#services"

/**
 * The bindings `wrangler.toml` declares.
 */
export interface EngineWorkerEnv {
	/**
	 * The gazetteer Worker.
	 * Its RPC methods answer lookups from R2.
	 */
	GAZETTEER: Service<GazetteerWorker>
	/**
	 * Optional default retrieval source order (`registers-first`, `osm-first`, or `osm-first-strict`)
	 * forwarded to gazetteer street and crossing lookups and landmark resolution.
	 */
	MAILWOMAN_SOURCE_ORDER?: string
	/**
	 * Optional data-license policy (`standard`, `strict`, or comma-separated `no-*` rules)
	 * governing OpenStreetMap standardization requests.
	 */
	MAILWOMAN_DATA_POLICY?: string
}

/**
 * The engine stamp that the API attaches to every response identifies the
 * `mailwoman` package version bundled by this Worker.
 */
const ENGINE_STAMP = buildEngineStamp({ version: mailwomanPackage.version, expression: mailwomanPackage.license })

const DATA_VERSIONS = {
	adminGazetteer: ADMIN_GAZETTEER_VERSION,
	wofPolygons: WOF_POLYGONS_VERSION,
	osmRelease: OSM_RELEASE,
	pairIndex: PAIR_INDEX_VERSION,
}

export default {
	fetch(request: Request, env: EngineWorkerEnv): Promise<Response> | Response {
		let sourceOrder: SourceOrder | undefined

		try {
			sourceOrder = parseSourceOrderEnv(env.MAILWOMAN_SOURCE_ORDER)
		} catch (error) {
			ConsoleLogger.prefix("engine-worker").error({ err: error }, "Invalid MAILWOMAN_SOURCE_ORDER configuration")

			return new Response(error instanceof Error ? error.message : "Invalid MAILWOMAN_SOURCE_ORDER configuration.", {
				status: 500,
			})
		}

		const modelVersion = `v${mailwomanPackage.version}`

		const loadLearnedRankerArtifact = createCorrectionRankerLoader(
			{ read: (query) => env.GAZETTEER.readCorrectionRanker(query) },
			{
				cache: engineCorrectionRankerCache(),
				fallbackVersion: modelVersion,
			}
		)

		const engine = createEngineWorkerEngine({
			pipeline: () => engineScope().resolve(ReleasePipelineService),
			lookup: { findPlace: (query) => env.GAZETTEER.findPlace(query) },
			landmarkLayers: {
				landmarks: { find: (name) => env.GAZETTEER.findLandmarks(name, LandmarkSource.Wikidata) },
				osmPlaces: { find: (name) => env.GAZETTEER.findLandmarks(name, LandmarkSource.OpenStreetMap) },
			},
			addressPointLookup: {
				find: (query) => env.GAZETTEER.findAddressPoint(query),
			},
			streetLookup: {
				findStreets: (query) => env.GAZETTEER.findStreets(query),
				findCrossings: (query) => env.GAZETTEER.findCrossings(query),
			},
			spanIndexLookup: {
				search: (query) => env.GAZETTEER.searchSpanIndex(query),
				searchByText: (query) => env.GAZETTEER.searchSpanIndexByText(query),
			},
			loadLearnedRankerArtifact,
			...(sourceOrder ? { sourceOrder } : {}),
			...(env.MAILWOMAN_DATA_POLICY != null ? { dataPolicy: env.MAILWOMAN_DATA_POLICY } : {}),
			modelVersion,
			dataVersions: DATA_VERSIONS,
		})

		return createMailwomanAPI(engine, {
			engine: ENGINE_STAMP,
			...(env.MAILWOMAN_DATA_POLICY != null ? { dataPolicy: env.MAILWOMAN_DATA_POLICY } : {}),
		}).fetch(request)
	},
} satisfies ExportedHandler<EngineWorkerEnv>
