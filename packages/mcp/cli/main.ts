#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { filingLandscape, plausibilityCheck, type BDCDatabase } from "@mailwoman/bdc"
import { readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import type { PipelineResult } from "@mailwoman/core/pipeline"
import { isPresent } from "@mailwoman/core/values/objects"
import { familyRollup } from "@mailwoman/filer/family-rollup"
import { filerLookup } from "@mailwoman/filer/filer-lookup"
import { toFRN, type FRN } from "@mailwoman/filer/frn"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { getPOICategory } from "@mailwoman/poi-taxonomy"
import { emitOverpassQL, resolveOverpassTagSet } from "@mailwoman/poi-taxonomy/overpass"
import { placesIntersecting, WOFPolygonStore, type WOFPlacetype } from "@mailwoman/resolver-wof-sqlite"
import type { POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { createRuntimePipeline, type RuntimePipeline } from "mailwoman/engine/runtime-pipeline"
import { aggregatePOIs } from "mailwoman/poi/aggregate"
import { dirname } from "path-ts"

import {
	closeCore,
	geocodeRunThroughCore,
	geocodeThroughCore,
	loadCore,
	loadParserOnly,
	resolveDefaultAdminDBPath,
	resolveDefaultPOIDBPath,
	resolveDefaultPOIRollupsDBPath,
	resolveDefaultPolygonsDBPath,
} from "#cli/core"
import {
	assertBDCDatabaseExists,
	assertDatabaseExists,
	assertFilerDatabaseExists,
	assertPOIDatabaseExists,
	openBDCDatabaseIfPresent,
	openFilerDatabaseIfPresent,
	openPlausibilityPOIDeps,
} from "#layer-guards"
import { createMCPServer, MCP_SERVER_VERSION } from "#server"
import type { MCPToolDeps } from "#tools"

const { values } = parseArguments({
	options: {
		"poi-db": { type: "string" },
		"poi-rollups-db": { type: "string" },
		telecom: { type: "boolean", default: false },
		"all-tools": { type: "boolean", default: false },
		help: { type: "boolean", short: "h", default: false },
		version: { type: "boolean", short: "v", default: false },
	},
	allowPositionals: true,
})

if (values.help) {
	process.stdout.write(
		[
			`mailwoman-mcp ${MCP_SERVER_VERSION} — Mailwoman MCP server over stdio`,
			"",
			"Usage: mailwoman-mcp [options]",
			"",
			"Options:",
			"  --poi-db <path>          Override poi.db path (default: auto-discovered from $MAILWOMAN_DATA_ROOT/db/poi/poi.db)",
			"  --poi-rollups-db <path>  Override poi-rollups.db path (default: auto-discovered from $MAILWOMAN_DATA_ROOT/db/poi/poi-rollups.db)",
			"  --telecom        Also register the four US FCC broadband/filer tools",
			"  --all-tools      Alias for --telecom (register every tool)",
			"  -v, --version    Print server version and exit",
			"  -h, --help       Print this help text and exit",
			"",
		].join("\n")
	)

	process.exit(0)
}

if (values.version) {
	process.stdout.write(`${MCP_SERVER_VERSION}\n`)
	process.exit(0)
}

const explicitCLIPOIDB = values["poi-db"] ?? null
const explicitCLIPOIRollupsDB = values["poi-rollups-db"] ?? null
const includeTelecom = Boolean(values.telecom || values["all-tools"])

const MAX_CACHED_PIPELINES = 8
const MAX_CACHED_POLYGON_STORES = 8
const poiPipelines = new Map<string, RuntimePipeline>()
const polygonStores = new Map<string, WOFPolygonStore>()

function getPolygonStore(dbPath: string): WOFPolygonStore {
	const existing = polygonStores.get(dbPath)

	if (existing) {
		polygonStores.delete(dbPath)
		polygonStores.set(dbPath, existing)

		return existing
	}

	const store = new WOFPolygonStore({ path: dbPath })

	polygonStores.set(dbPath, store)

	while (polygonStores.size > MAX_CACHED_POLYGON_STORES) {
		const oldest = polygonStores.entries().next().value

		if (!oldest) break
		polygonStores.delete(oldest[0])
		oldest[1][Symbol.dispose]()
	}

	return store
}

async function getPoiPipeline(dbPath: string | null, strict: boolean): Promise<RuntimePipeline> {
	const key = `${strict ? "strict:" : ""}${dbPath ?? ""}`
	const cached = poiPipelines.get(key)

	if (cached) {
		poiPipelines.delete(key)
		poiPipelines.set(key, cached)

		return cached
	}

	const { classifier, resolver } = await loadCore()

	const pipeline = createRuntimePipeline({
		classifier,
		resolver,
		poiQueryKind: dbPath ? { poiDatabasePath: dbPath, strict } : "extract",
	})

	poiPipelines.set(key, pipeline)

	while (poiPipelines.size > MAX_CACHED_PIPELINES) {
		const oldest = poiPipelines.entries().next().value

		if (!oldest) break
		poiPipelines.delete(oldest[0])
		await oldest[1][Symbol.asyncDispose]()
	}

	return pipeline
}

function compactParseResult(result: PipelineResult) {
	return {
		input: result.input,
		normalized: result.normalized.normalized,
		locale: result.locale,
		kind: result.kind,
		tree: result.tree,
		...(result.poiIntent ? { poiIntent: result.poiIntent } : {}),
		faults: result.faults,
	}
}

const deps: MCPToolDeps = {
	async parse(text, opts) {
		let result: PipelineResult

		if (opts?.poi) {
			const dbPath = await resolveDefaultPOIDBPath(explicitCLIPOIDB)

			if (explicitCLIPOIDB) {
				await assertPOIDatabaseExists("mailwoman_parse", explicitCLIPOIDB, {
					allowedRoots: [dirname(explicitCLIPOIDB)],
				})
			}

			const pipeline = await getPoiPipeline(dbPath, Boolean(explicitCLIPOIDB))
			result = await pipeline(text)
		} else {
			const parser = await loadParserOnly()
			result = await parser.parse(text)
		}

		return opts?.verbose ? result : compactParseResult(result)
	},

	async geocode(text, opts) {
		const { result, applied } = await geocodeRunThroughCore(text, opts?.parent ?? null)

		// The tool states the locale and country scope behind the answer, so an agent can tell a default decided it.
		return { ...result, applied }
	},

	async poiSearch(q) {
		const callerPath = q.poiDatabasePath ?? null
		const explicitPath = callerPath ?? explicitCLIPOIDB

		if (explicitPath) {
			await assertPOIDatabaseExists(
				"mailwoman_poi_search",
				explicitPath,
				callerPath == null && explicitCLIPOIDB ? { allowedRoots: [dirname(explicitCLIPOIDB)] } : undefined
			)
		}

		const dbPath = explicitPath ?? (await resolveDefaultPOIDBPath(null))
		const pipeline = await getPoiPipeline(dbPath, Boolean(dbPath))

		const result = await pipeline(q.query, {
			poi: {
				...(typeof q.limit === "number" ? { limit: q.limit } : {}),
				...(typeof q.offset === "number" ? { offset: q.offset } : {}),
				...(typeof q.radiusM === "number" ? { radiusM: q.radiusM } : {}),
			},
		})

		return result.poiIntent ?? { type: "abstain", reason: "not_poi_shaped" }
	},

	async poiAggregate(q) {
		const callerRollups = q.rollupsDatabasePath ?? null
		const explicitRollups = callerRollups ?? explicitCLIPOIRollupsDB

		if (explicitRollups) {
			await assertDatabaseExists(
				"mailwoman_poi_aggregate",
				"poi-rollups.db",
				explicitRollups,
				callerRollups == null && explicitCLIPOIRollupsDB
					? { allowedRoots: [dirname(explicitCLIPOIRollupsDB)] }
					: undefined
			)
		}

		const rollupsPath = explicitRollups ?? (await resolveDefaultPOIRollupsDBPath(null))

		if (!rollupsPath) {
			throw new Error(
				"mailwoman_poi_aggregate: no poi-rollups.db found. Build it with `mailwoman gazetteer build poi rollups` " +
					"or pass `rollups_database_path` / `--poi-rollups-db`."
			)
		}

		if (q.adminDatabasePath) {
			await assertDatabaseExists("mailwoman_poi_aggregate", "admin gazetteer", q.adminDatabasePath)
		}

		const adminPath = await resolveDefaultAdminDBPath(q.adminDatabasePath)

		using rollupsDB = new DatabaseClient<POIRollupDatabase>(rollupsPath, { readOnly: true })
		using adminDB = adminPath ? new DatabaseClient<PopulationDatabase>(adminPath, { readOnly: true }) : null

		return await aggregatePOIs(
			{
				category: q.category,
				groupBy: q.groupBy,
				country: q.country ?? null,
				grouping: q.grouping ?? null,
				includeTranscontinental: q.includeTranscontinental,
				metric: q.metric,
				limit: q.limit,
				includeDiagnostics: q.includeDiagnostics,
			},
			{ rollupsDB, adminDB }
		)
	},

	async overpassExport(query) {
		const pipeline = await getPoiPipeline(null, false)
		const result = await pipeline(query)
		const poiIntent = result.poiIntent

		if (!poiIntent || poiIntent.type !== "intent") {
			const reason = poiIntent?.type === "abstain" ? `: ${poiIntent.reason}` : ""

			throw new Error(
				`mailwoman_overpass_export: query is not POI-shaped (${poiIntent?.type ?? "no poi intent"}${reason})`
			)
		}

		const { subject } = poiIntent.intent

		if (subject.kind === "category") {
			const tagSets = subject.categoryIDs
				.map((id) => resolveOverpassTagSet(id, getPOICategory))
				.filter((set): set is string[] => Array.isArray(set) && set.length > 0)

			if (tagSets.length !== subject.categoryIDs.length) {
				const missing = subject.categoryIDs.filter((id) => !resolveOverpassTagSet(id, getPOICategory))

				throw new Error(
					`mailwoman_overpass_export: no OpenStreetMap tag mapping exists for category ${missing.join(", ")}`
				)
			}

			return emitOverpassQL(poiIntent.intent, { osmTagSets: tagSets })
		}

		return emitOverpassQL(poiIntent.intent)
	},

	async layerManifest(databasePath) {
		await assertDatabaseExists("mailwoman_layer_manifest", "database", databasePath)

		using db = new DatabaseClient<layerschemadatabase>(databasePath, { readOnly: true })

		const manifest = await readLayerManifest(db)

		const coverage = tableExists(db, "layer_coverage")
			? await db
					.selectFrom("layer_coverage")
					.select((eb) => [
						eb.fn.count<number>("h3_cell").as("surveyedCellCount"),
						eb.fn.avg<number>("completeness").as("averageCompleteness"),
						eb.fn.sum<number>("observed_rows").as("totalObservedRows"),
					])
					.executeTakeFirst()
			: null

		return { manifest, coverage }
	},

	async placesInBBox(q) {
		const adminPath = await resolveDefaultAdminDBPath(q.adminDatabasePath)

		if (!adminPath) {
			throw new Error(
				"mailwoman_places_in_bbox: no admin gazetteer database found. Pass `admin_database_path` or place " +
					"`admin-global-priority.db` under `$MAILWOMAN_DATA_ROOT/db/wof/` (built with `mailwoman gazetteer build admin`)."
			)
		}

		await assertDatabaseExists("mailwoman_places_in_bbox", "admin gazetteer", adminPath)

		const polygonsPath = await resolveDefaultPolygonsDBPath(q.polygonsDatabasePath)

		if (q.polygonsDatabasePath) {
			await assertDatabaseExists("mailwoman_places_in_bbox", "polygon sidecar", q.polygonsDatabasePath)
		}

		using adminDB = new DatabaseClient<WOFDatabase>(adminPath, { readOnly: true })
		const polygonStore = polygonsPath ? getPolygonStore(polygonsPath) : null
		const [minLon, minLat, maxLon, maxLat] = q.bbox

		const places = placesIntersecting(
			adminDB,
			{ minLon, minLat, maxLon, maxLat },
			{
				...(q.depth ? { depth: q.depth as WOFPlacetype } : {}),
				...(q.placetypes?.length ? { placetypes: q.placetypes as WOFPlacetype[] } : {}),
				...(typeof q.limit === "number" ? { limit: q.limit } : {}),
				polygonStore,
			}
		)

		return {
			bbox: q.bbox,
			count: places.length,
			polygonsAvailable: Boolean(polygonStore),
			places,
		}
	},

	async bdcFilingLandscape(q) {
		await assertBDCDatabaseExists("mailwoman_bdc_filing_landscape", q.databasePath)

		using db = new DatabaseClient<BDCDatabase>(q.databasePath, { readOnly: true })

		return await filingLandscape(db, {
			geoids: q.geoids ?? undefined,
			h3Cells: q.h3Cells ?? undefined,
		})
	},

	async plausibilityCheck(q) {
		const bdcDB = await openBDCDatabaseIfPresent(q.bdcDatabasePath ?? undefined)
		const poi = await openPlausibilityPOIDeps(q.poiDatabasePath ?? undefined)

		try {
			return await plausibilityCheck(
				{
					address: q.address ?? undefined,
					point: q.point ?? undefined,
					geoid: q.geoid ?? undefined,
					technologyCode: q.technologyCode,
					claimedDownloadMbps: q.claimedDownloadMbps,
				},
				{ bdcDB, poi, geocode: geocodeThroughCore }
			)
		} finally {
			bdcDB?.destroy()
			poi?.schemadb.destroy()
		}
	},

	async filerLookup(q) {
		await assertFilerDatabaseExists("mailwoman_filer_lookup", q.databasePath)

		using db = (await openFilerDatabaseIfPresent(q.databasePath))!

		let frn: FRN | null = null

		if (q.frn != null) {
			const parsed = toFRN(q.frn)

			if (!parsed) {
				throw new Error(`mailwoman_filer_lookup: "${q.frn}" is not a valid FRN`)
			}

			frn = parsed
		}

		return await filerLookup(db, {
			frn,
			form499ID: q.form499ID ?? undefined,
			bdcProviderID: q.bdcProviderID ?? undefined,
			asOf: q.asOf ?? undefined,
		})
	},

	async filerFamily(q) {
		await assertFilerDatabaseExists("mailwoman_filer_family", q.databasePath)

		using db = (await openFilerDatabaseIfPresent(q.databasePath))!

		return await familyRollup(db, {
			familyID: q.familyID ?? undefined,
			nodeID: q.nodeID ?? undefined,
			asOf: q.asOf ?? undefined,
		})
	},
}

const server = createMCPServer(deps, { includeTelecom })
const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js")

let closing = false

/**
 * Closes what the tools opened: each pipeline's scope first, then the session whose resolver they read.
 */
async function shutdown(): Promise<void> {
	if (closing) return

	closing = true

	const pipelines = [...poiPipelines.values()].filter(isPresent)

	poiPipelines.clear()

	for (const pipeline of pipelines) {
		await pipeline[Symbol.asyncDispose]()
	}

	for (const store of polygonStores.values()) {
		store[Symbol.dispose]()
	}

	polygonStores.clear()

	await closeCore()
}

// The client closing its end of the transport ends the server, as a signal does.
server.server.onclose = () => void shutdown()

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.once(signal, () => void shutdown().finally(() => process.exit(0)))
}

await server.connect(new StdioServerTransport())
