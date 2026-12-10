// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Generic street-table build orchestrator and national road-source adapter registry.
 *
 * Builds schema v2 regional `streets.db` artifacts for any registered road adapter.
 * Emits the per-country `manifest.json` (`StreetLayerManifest`) and optionally updates `streets/index.json`.
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { currentSourcePath, dataRootPath } from "@mailwoman/core/data-root"
import { tryReadLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists, readFileSize } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import type { LayerManifest } from "@mailwoman/core/layers"
import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { isoDate } from "@mailwoman/core/utils"
import { stringifyJSON } from "@mailwoman/core/values/json"
import {
	parseStreetIndex,
	parseStreetLayerManifest,
	type StreetIndex,
	type StreetIndexEntry,
	type StreetLayerManifest,
	type StreetLayerRegionEntry,
} from "@mailwoman/resolver-wof-sqlite/labels/street/manifest"
import type { StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { LatLonBounds } from "@mailwoman/spatial/bbox"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath, type PathBuilderLike } from "path-ts"

import { readPlaceGrid } from "#tools/pipeline/place-grid"
import { buildStreetTable, type StreetNetworkEdge, type StreetTableCounts } from "#tools/pipeline/streets"
import {
	openRoadsAttribution,
	openRoadsStreetLayerManifest,
	OS_OPEN_ROADS_DEFAULT_RELEASE,
	OS_OPEN_ROADS_LICENSE,
	OS_OPEN_ROADS_SOURCE,
	readOpenRoadsEdges,
} from "#tools/pipeline/streets/gb-os-open-roads"
import {
	discoverTIGERStatePartitions,
	readTIGEREdges,
	TIGER_STREET_ATTRIBUTION,
	TIGER_STREET_DEFAULT_RELEASE,
	TIGER_STREET_LICENSE,
	TIGER_STREET_SOURCE,
	tigerStreetLayerManifest,
} from "#tools/pipeline/streets/us-tiger"

/**
 * Schema v2 capabilities declared by every street table emitted by {@link buildStreetSource}.
 */
export const STREET_LAYER_CAPABILITIES = ["streets", "crossings", "street-prefix", "crossing-adj", "h3-prefix"] as const

const STREET_MANIFEST_SCHEMA_VERSION = 2
const STREET_INDEX_SCHEMA_VERSION = 1

/**
 * Build provenance shared across all regions emitted in one {@link buildStreetSource} invocation.
 */
export interface StreetBuildStamp {
	release: string
	buildCmd: string
	buildSHA: string
	createdAt: string
}

/**
 * One regional (or whole-country) database planned by a {@link StreetBuildAdapter}.
 */
export interface StreetBuildRegionPlan {
	region: string
	subdivision: string | null
	filename: string
	edges: () => AsyncIterable<StreetNetworkEdge>
}

/**
 * National road-network adapter consumed by `mailwoman gazetteer build streets --source <adapter>`.
 */
export interface StreetBuildAdapter {
	readonly id: string
	readonly country: string
	readonly source: string
	readonly defaultRelease: string
	readonly license: string
	readonly attribution: string
	readonly epistemicStatus: "designated" | "observed"
	defaultInput(): string
	planRegions(input: PathBuilderLike, subdivision?: string): Promise<readonly StreetBuildRegionPlan[]>
	layerManifest(region: StreetBuildRegionPlan, stamp: StreetBuildStamp): LayerManifest
}

const gbOSOpenRoadsAdapter: StreetBuildAdapter = {
	id: "gb-os-open-roads",
	country: "GB",
	source: OS_OPEN_ROADS_SOURCE,
	defaultRelease: OS_OPEN_ROADS_DEFAULT_RELEASE,
	license: OS_OPEN_ROADS_LICENSE,
	attribution: openRoadsAttribution(),
	epistemicStatus: "designated",
	defaultInput: () => currentSourcePath("gb-os-open", "open-roads", "data").toString(),
	async planRegions(input, subdivision) {
		if (subdivision) {
			const normalized = subdivision.trim().toUpperCase()

			if (normalized !== "GB") {
				throw new Error(
					`gb-os-open-roads builds one whole-country table (region "gb"); subdivision ${subdivision} is unsupported`
				)
			}
		}

		return [
			{
				region: "gb",
				subdivision: null,
				filename: "streets.db",
				edges: () => readOpenRoadsEdges(input),
			},
		]
	},
	layerManifest(_region, stamp) {
		return openRoadsStreetLayerManifest({
			release: stamp.release,
			buildCmd: stamp.buildCmd,
			buildSHA: stamp.buildSHA,
			createdAt: stamp.createdAt,
		})
	},
}

const usTIGERAdapter: StreetBuildAdapter = {
	id: "us-tiger",
	country: "US",
	source: TIGER_STREET_SOURCE,
	defaultRelease: TIGER_STREET_DEFAULT_RELEASE,
	license: TIGER_STREET_LICENSE,
	attribution: TIGER_STREET_ATTRIBUTION,
	epistemicStatus: "designated",
	defaultInput: () => dataRootPath("census", "tiger2023-edges").toString(),
	async planRegions(input, subdivision) {
		const partitions = await discoverTIGERStatePartitions(input, { subdivision })

		return partitions.map((partition) => ({
			region: partition.region,
			subdivision: partition.subdivision,
			filename: `${partition.region}.db`,
			edges: () => readTIGEREdges(partition.counties),
		}))
	},
	layerManifest(region, stamp) {
		return tigerStreetLayerManifest({
			release: stamp.release,
			region: region.region,
			buildCmd: stamp.buildCmd,
			buildSHA: stamp.buildSHA,
			createdAt: stamp.createdAt,
		})
	},
}

/**
 * Registered national road-network adapters keyed by `--source` name.
 */
const STREET_BUILD_ADAPTERS: Readonly<Record<string, StreetBuildAdapter>> = {
	"gb-os-open-roads": gbOSOpenRoadsAdapter,
	"us-tiger": usTIGERAdapter,
}

/**
 * Valid `--source` adapter identifiers for `mailwoman gazetteer build streets`.
 */
export const STREET_BUILD_ADAPTER_IDS = ["gb-os-open-roads", "us-tiger"] as const

/**
 * Resolves a registered {@link StreetBuildAdapter} by identifier.
 *
 * Checks `extraAdapters` before the built-in registry.
 */
export function lookupStreetAdapter(
	id: string,
	extraAdapters?: Readonly<Record<string, StreetBuildAdapter>>
): StreetBuildAdapter {
	const adapter = extraAdapters?.[id] ?? STREET_BUILD_ADAPTERS[id]

	if (!adapter) {
		const available = [...Object.keys(STREET_BUILD_ADAPTERS), ...Object.keys(extraAdapters ?? {})]
			.toSorted(compareByScalarValue)
			.join(", ")

		throw new Error(`Unknown street source adapter ${stringifyJSON(id)}. Available adapters: ${available}`)
	}

	return adapter
}

/**
 * Inputs for {@link buildStreetSource}.
 */
export interface BuildStreetSourceOptions {
	/**
	 * Registered adapter id (`gb-os-open-roads`, `us-tiger`), used when `adapter` is omitted.
	 */
	source?: string
	/**
	 * Explicit adapter instance overriding registry lookup.
	 */
	adapter?: StreetBuildAdapter
	/**
	 * Source data directory.
	 * Defaults to `adapter.defaultInput()`.
	 */
	input?: PathBuilderLike
	/**
	 * Output version directory holding built `.db` files and `manifest.json`.
	 * Defaults to `<data-root>/db/streets/<cc>/<version>`.
	 */
	out?: PathBuilderLike
	/**
	 * Build version recorded in `manifest.json` and `streets/index.json`.
	 * Defaults to UTC `YYYY-MM-DD`.
	 */
	version?: string
	/**
	 * Upstream release tag recorded in `manifest.json` and `layer_manifest`.
	 * Defaults to `adapter.defaultRelease`.
	 */
	release?: string
	/**
	 * Optional region or ISO 3166-2 subdivision filter (for example `"US-NY"` or `"us-ny"`).
	 */
	subdivision?: string
	/**
	 * Optional path to `streets/index.json` updated with this country's manifest entry.
	 */
	indexPath?: PathBuilderLike
	/**
	 * Candidate gazetteer database.
	 * Defaults to `<data-root>/db/wof/candidate.db`.
	 */
	candidatePath?: PathBuilderLike
	/**
	 * Optional boundary polygon database, defaulting to `wof-polygons.db` when present.
	 */
	boundariesPath?: PathBuilderLike
	buildCmd: string
	buildSHA: string
	createdAt?: string
	onRegionProgress?: (region: string, counts: StreetTableCounts) => void
}

/**
 * Summary returned by {@link buildStreetSource}.
 */
export interface BuildStreetSourceResult {
	adapter: string
	country: string
	version: string
	release: string
	outDir: string
	manifestPath: string
	indexPath: string | null
	manifest: StreetLayerManifest
	index: StreetIndex | null
	regions: ReadonlyArray<{
		region: string
		subdivision: string | null
		path: string
		bytes: number
		sha256: string
		counts: StreetTableCounts
	}>
}

function readStreetTableBounds(dbPath: string): LatLonBounds | undefined {
	using db = new DatabaseClient<StreetTableDatabase>(dbPath, { readOnly: true })

	const row = db
		.prepare(
			"SELECT MIN(min_lat) AS minLat, MAX(max_lat) AS maxLat, MIN(min_lon) AS minLon, MAX(max_lon) AS maxLon FROM street_name"
		)
		.get() as {
		minLat: number | null
		maxLat: number | null
		minLon: number | null
		maxLon: number | null
	} | null

	if (
		!row ||
		typeof row.minLat !== "number" ||
		typeof row.maxLat !== "number" ||
		typeof row.minLon !== "number" ||
		typeof row.maxLon !== "number"
	) {
		return undefined
	}

	return {
		minLat: row.minLat,
		maxLat: row.maxLat,
		minLon: row.minLon,
		maxLon: row.maxLon,
	}
}

function unionLatLonBounds(list: ReadonlyArray<LatLonBounds | undefined>): LatLonBounds | undefined {
	let minLat = Infinity
	let maxLat = -Infinity
	let minLon = Infinity
	let maxLon = -Infinity
	let count = 0

	for (const bounds of list) {
		if (!bounds) continue

		minLat = Math.min(minLat, bounds.minLat)
		maxLat = Math.max(maxLat, bounds.maxLat)
		minLon = Math.min(minLon, bounds.minLon)
		maxLon = Math.max(maxLon, bounds.maxLon)

		count++
	}

	return count > 0 ? { minLat, maxLat, minLon, maxLon } : undefined
}

/**
 * Creates or updates a `streets/index.json` catalog with `manifest`'s country entry and union bounding box.
 */
export async function updateStreetIndex(
	indexPath: PathBuilderLike,
	manifest: StreetLayerManifest,
	updatedAt = new Date().toISOString()
): Promise<StreetIndex> {
	const resolvedIndexPath = resolvePath(indexPath)
	const existingRaw = await tryReadLocalJSONFile<unknown>(resolvedIndexPath)
	const existing = existingRaw === null ? null : parseStreetIndex(existingRaw)

	if (existingRaw !== null && !existing) {
		throw new Error(`Invalid existing street index JSON at ${resolvedIndexPath}`)
	}

	const cc = manifest.country.toUpperCase()
	const bbox = unionLatLonBounds(manifest.regions.map((region) => region.bbox))

	const mergedEntries: Record<string, StreetIndexEntry> = {
		...existing?.countries,
		[cc]: {
			version: manifest.version,
			manifest: `streets/${cc.toLowerCase()}/${manifest.version}/manifest.json`,
			...(bbox ? { bbox } : {}),
		},
	}

	const countries: Record<string, StreetIndexEntry> = {}

	for (const code of Object.keys(mergedEntries).toSorted(compareByScalarValue)) {
		countries[code] = mergedEntries[code]!
	}

	const updated: StreetIndex = {
		schemaVersion: STREET_INDEX_SCHEMA_VERSION,
		updatedAt,
		countries,
	}

	await makeDirectories(resolvePath(resolvedIndexPath, ".."))
	await writeLocalJSONFileAtomically(updated, resolvedIndexPath)

	return updated
}

/**
 * Builds schema v2 regional street databases and writes `manifest.json`.
 *
 * Updates `streets/index.json` when `options.indexPath` is set.
 * Preserves prior regions for the same country and version in `manifest.json`.
 */
export async function buildStreetSource(options: BuildStreetSourceOptions): Promise<BuildStreetSourceResult> {
	const adapter = options.adapter ?? (options.source ? lookupStreetAdapter(options.source) : null)

	if (!adapter) {
		throw new Error("buildStreetSource: pass either source or adapter")
	}

	const createdAt = options.createdAt ?? new Date().toISOString()
	const version = options.version ?? isoDate(new Date(createdAt))
	const release = options.release ?? adapter.defaultRelease
	const input = options.input ?? adapter.defaultInput()
	const cc = adapter.country.toLowerCase()
	const outDir = resolvePath(options.out ?? dataRootPath("db", "streets", cc, version))

	const planned = await adapter.planRegions(input, options.subdivision)

	if (!planned.length) {
		const scopeNote = options.subdivision ? ` matching subdivision ${options.subdivision}` : ""

		throw new Error(`Street adapter ${adapter.id} found no inputs under ${input}${scopeNote}`)
	}

	await makeDirectories(outDir)

	const candidatePath = options.candidatePath ?? wofDatabasePath("candidate.db")
	const defaultBoundaries = wofDatabasePath("wof-polygons.db")

	const boundariesPath =
		options.boundariesPath ?? ((await pathExists(defaultBoundaries)) ? defaultBoundaries : undefined)

	const placeGrid = readPlaceGrid({
		candidatePath,
		boundariesPath,
		countries: [adapter.country],
	})

	const stamp: StreetBuildStamp = {
		release,
		buildCmd: options.buildCmd,
		buildSHA: options.buildSHA,
		createdAt,
	}

	const builtRegions: Array<{
		entry: StreetLayerRegionEntry
		path: string
		bytes: number
		sha256: string
		counts: StreetTableCounts
	}> = []

	for (const plan of planned) {
		const dbPath = resolvePath(outDir, plan.filename)

		const counts = await buildStreetTable({
			edges: plan.edges(),
			countries: [adapter.country],
			candidatePath,
			boundariesPath,
			placeGrid,
			manifest: adapter.layerManifest(plan, stamp),
			out: dbPath,
			onProgress: options.onRegionProgress ? (progress) => options.onRegionProgress!(plan.region, progress) : undefined,
		})

		const [bytes, sha256] = await Promise.all([readFileSize(dbPath), sha256File(dbPath)])
		const bbox = readStreetTableBounds(dbPath)

		builtRegions.push({
			path: dbPath,
			bytes,
			sha256,
			counts,
			entry: {
				region: plan.region,
				subdivision: plan.subdivision,
				...(bbox ? { bbox } : {}),
				file: {
					path: `streets/${cc}/${version}/${plan.filename}`,
					bytes,
					sha256,
				},
			},
		})
	}

	const manifestPath = resolvePath(outDir, "manifest.json")
	const existingRaw = await tryReadLocalJSONFile<unknown>(manifestPath)
	const existingManifest = existingRaw === null ? null : parseStreetLayerManifest(existingRaw)

	const regionMap = new Map<string, StreetLayerRegionEntry>()

	if (existingManifest && existingManifest.country === adapter.country && existingManifest.version === version) {
		for (const prior of existingManifest.regions) {
			regionMap.set(prior.region, prior)
		}
	}

	for (const built of builtRegions) {
		regionMap.set(built.entry.region, built.entry)
	}

	const manifest: StreetLayerManifest = {
		schemaVersion: STREET_MANIFEST_SCHEMA_VERSION,
		country: adapter.country,
		version,
		source: adapter.source,
		release,
		license: adapter.license,
		attribution: adapter.attribution,
		epistemicStatus: adapter.epistemicStatus,
		capabilities: [...STREET_LAYER_CAPABILITIES],
		regions: [...regionMap.values()].toSorted((left, right) => compareByScalarValue(left.region, right.region)),
	}

	await writeLocalJSONFileAtomically(manifest, manifestPath)

	const indexPath = options.indexPath ? resolvePath(options.indexPath) : null
	const index = indexPath ? await updateStreetIndex(indexPath, manifest, createdAt) : null

	return {
		adapter: adapter.id,
		country: adapter.country,
		version,
		release,
		outDir,
		manifestPath,
		indexPath,
		manifest,
		index,
		regions: builtRegions.map((built) => ({
			region: built.entry.region,
			subdivision: built.entry.subdivision,
			path: built.path,
			bytes: built.bytes,
			sha256: built.sha256,
			counts: built.counts,
		})),
	}
}
