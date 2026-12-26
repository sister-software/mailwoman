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

import type { ExportedHandler, R2Bucket } from "@cloudflare/workers-types"
import { createMailwomanAPI } from "@mailwoman/api/app"
import {
	ADMIN_GAZETTEER_VERSION,
	OSM_RELEASE,
	PAIR_INDEX_VERSION,
	setAssetBaseURL,
	WOF_POLYGONS_VERSION,
} from "@mailwoman/browser-runtime/resources"
import { verifyLicenseKey } from "@mailwoman/core/license/key"
import { buildEngineStamp, type EngineStamp } from "@mailwoman/core/license/stamp"
import type GazetteerWorker from "@mailwoman/gazetteer-worker"
import { trustedLicenseSigningKeys } from "@mailwoman/license/product/trust"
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
	 * Optional R2 bucket holding release manifests, weights, and FST artifacts for private replicas.
	 */
	PUBLIC_BUCKET?: R2Bucket
	/**
	 * Optional custom public asset origin overriding `https://public.mailwoman.post/mailwoman/`.
	 */
	MAILWOMAN_ASSET_BASE_URL?: string
	/**
	 * Optional commercial platform license token (`mwl1.*`).
	 *
	 * When verified offline against the trust register, stamps `LicenseRef-Commercial`.
	 */
	MAILWOMAN_LICENSE_KEY?: string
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

const DEFAULT_ENGINE_STAMP = buildEngineStamp({
	version: mailwomanPackage.version,
	expression: mailwomanPackage.license,
})

const COMMERCIAL_ENGINE_STAMP = buildEngineStamp({
	version: mailwomanPackage.version,
	expression: "LicenseRef-Commercial",
})

let cachedLicenseToken: string | null = null
let cachedEngineStamp: EngineStamp = DEFAULT_ENGINE_STAMP

async function verifyWorkerEngineStamp(licenseKey?: string): Promise<EngineStamp> {
	const trimmed = licenseKey?.trim() ?? ""

	if (!trimmed) return DEFAULT_ENGINE_STAMP

	if (trimmed === cachedLicenseToken) return cachedEngineStamp

	try {
		const verification = await verifyLicenseKey(trimmed, { trustedKeys: trustedLicenseSigningKeys() })

		cachedLicenseToken = trimmed
		cachedEngineStamp = verification.status === "valid" ? COMMERCIAL_ENGINE_STAMP : DEFAULT_ENGINE_STAMP

		return cachedEngineStamp
	} catch {
		return DEFAULT_ENGINE_STAMP
	}
}

const DATA_VERSIONS = {
	adminGazetteer: ADMIN_GAZETTEER_VERSION,
	wofPolygons: WOF_POLYGONS_VERSION,
	osmRelease: OSM_RELEASE,
	pairIndex: PAIR_INDEX_VERSION,
}

export default {
	async fetch(request: Request, env: EngineWorkerEnv): Promise<Response> {
		if (env.MAILWOMAN_ASSET_BASE_URL != null) {
			setAssetBaseURL(env.MAILWOMAN_ASSET_BASE_URL)
		}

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

		const engineStamp = await verifyWorkerEngineStamp(env.MAILWOMAN_LICENSE_KEY)

		const engine = createEngineWorkerEngine({
			pipeline: () => engineScope(env.PUBLIC_BUCKET).resolve(ReleasePipelineService),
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
			reverseLookup: {
				reverse: (query) => env.GAZETTEER.reverse(query),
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
			engine: engineStamp,
			...(env.MAILWOMAN_DATA_POLICY != null ? { dataPolicy: env.MAILWOMAN_DATA_POLICY } : {}),
		}).fetch(request)
	},
} satisfies ExportedHandler<EngineWorkerEnv>
