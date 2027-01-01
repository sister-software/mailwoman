// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OpenStreetMap POI layer consumer over enriched `kind=poi` Parquet staging partitions.
 *
 * Maps OSM tags through `@mailwoman/poi-taxonomy`'s `osmTag` table, streams rows into
 * `buildPOIDatabase` with pre-assigned `wof_ids` written at build time into `poi_place`,
 * and records `layer_manifest` (`tier = build-local`, `ODbL-1.0`) plus res-6 `layer_coverage`.
 */

import type { DuckDBLimits } from "@mailwoman/duckdb"
import type { POISourceRow } from "@mailwoman/osm/sdk/extract/poi"
import { osmDerivedLayerManifest } from "@mailwoman/osm/tools/layer-manifest"
import {
	combineStagingTransformations,
	extractProvenanceFromStagingManifest,
	readStagingManifest,
	stagingReleaseTag,
} from "@mailwoman/osm/tools/staging/manifest"
import { STAGING_SPINE_H3_RESOLUTION, StagingKind, type StagingPOIRow } from "@mailwoman/osm/tools/staging/types"
import { wofReposPath } from "@mailwoman/platform-node/data-root"
import { readFileSize } from "@mailwoman/platform-node/fs/readers/stat"
import { readPackagedTable } from "@mailwoman/poi-taxonomy/packaged-data"
import type { POITaxonomyTable } from "@mailwoman/poi-taxonomy/types"
import type { PathBuilderLike } from "path-ts"

import { buildPOIDatabase } from "#tools/pipeline/poi/build/poi"
import { discoverStagingPartitions, streamStagingPOIs } from "#tools/pipeline/staging/parquet"
import { resolveWOFRepo } from "#whosonfirst/extract-repo"
import { OUTCOMES_REPO } from "#whosonfirst/outcomes/definition"
import { readPinnedOutcomeSpec } from "#whosonfirst/outcomes/read"
import type { CompiledOutcomeSpec, OutcomeSpecPin } from "#whosonfirst/outcomes/spec"

/**
 * Normalizes `hrt extract` station and telecom category IDs onto `@mailwoman/poi-taxonomy` IDs.
 */
const STAGING_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
	subway_station: "metro_station",
	light_rail_station: "light_rail_and_subway_station",
	telecom_tower: "tower_comms",
}

/**
 * Options for {@link buildPOIFromStaging}.
 */
export interface BuildPOIFromStagingOptions {
	stagingDir: PathBuilderLike
	out: PathBuilderLike
	countries?: readonly string[]
	sourceURL?: string
	release?: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	duckdb?: DuckDBLimits
	outcomes?: { spec: CompiledOutcomeSpec; pin: OutcomeSpecPin } | null
	onProgress?: (phase: string, message: string) => void
}

/**
 * Output summary of {@link buildPOIFromStaging}.
 */
export interface BuildPOIFromStagingResult {
	out: string
	rows: number
	skipped: number
	categories: number
	wofLinks: number
	coverageCells: number
	countries: Record<string, number>
	byCategory: Record<string, number>
	bytes: number
	wallClockMS: number
}

/**
 * Builds the `osmTag -> taxonomy category id` lookup from the packaged POI taxonomy.
 */
export async function loadOSMTagCategoryMap(): Promise<Map<string, string>> {
	const taxonomy = await readPackagedTable<POITaxonomyTable>("taxonomy.json")
	const byOSMTag = new Map<string, string>()

	for (const category of taxonomy.categories) {
		if (!category.osmTag) continue

		const key = category.osmTag.trim()

		if (key && !byOSMTag.has(key)) {
			byOSMTag.set(key, category.id)
		}
	}

	return byOSMTag
}

/**
 * Maps one staging POI row's `primaryTag` and `category` to a canonical category identifier.
 */
export function resolveStagingPOICategory(
	row: Pick<StagingPOIRow, "primaryTag" | "category">,
	osmTagMap: ReadonlyMap<string, string>
): string {
	const mapped = osmTagMap.get(row.primaryTag)

	if (mapped) return mapped

	const aliased = STAGING_CATEGORY_ALIASES[row.category]

	if (aliased) return aliased

	return row.category
}

function formatPOIStreet(row: Pick<StagingPOIRow, "addrHousenumber" | "addrStreet">): string | null {
	const street = row.addrStreet?.trim()

	if (!street) return null

	const number = row.addrHousenumber?.trim()

	return number ? `${number} ${street}` : street
}

/**
 * Converts one enriched `kind=poi` staging row into a {@link POISourceRow} with pre-assigned `wofIDs`.
 */
export function stagingPOIToSourceRow(row: StagingPOIRow, osmTagMap: ReadonlyMap<string, string>): POISourceRow {
	const category = resolveStagingPOICategory(row, osmTagMap)
	const country = row.country?.trim().toUpperCase() || "XX"

	return {
		name: row.name?.trim() || null,
		category,
		brandWikidata: row.brandWikidata?.trim() || null,
		latitude: row.lat,
		longitude: row.lon,
		country,
		confidence: 1,
		gersID: null,
		street: formatPOIStreet(row),
		wofIDs: row.wofIDs,
	}
}

async function resolveDefaultOutcomes(): Promise<{ spec: CompiledOutcomeSpec; pin: OutcomeSpecPin } | undefined> {
	const repo = await resolveWOFRepo(wofReposPath(), OUTCOMES_REPO.name).catch(() => null)

	if (!repo) return undefined

	return readPinnedOutcomeSpec(repo)
}

/**
 * Builds the sealed build-local OpenStreetMap POI database directly from enriched
 * `kind=poi` Parquet staging partitions.
 */
export async function buildPOIFromStaging(options: BuildPOIFromStagingOptions): Promise<BuildPOIFromStagingResult> {
	const startedAt = Date.now()
	const stagingManifest = await readStagingManifest(options.stagingDir)
	const partitions = await discoverStagingPartitions(options.stagingDir, StagingKind.POI, options.countries)

	if (!partitions.length) {
		throw new Error(`buildPOIFromStaging: no kind=poi partitions found under ${String(options.stagingDir)}`)
	}

	const files = partitions.flatMap((partition) => partition.files)
	const sourceScope = partitions.length === 1 ? partitions[0]!.country : "planet"
	const layerName = partitions.length === 1 ? `osm-poi-${partitions[0]!.country}` : "osm-poi-global"

	const provenance = extractProvenanceFromStagingManifest(stagingManifest, {
		sourceURL: options.sourceURL,
		context: `${layerName} manifest`,
	})

	const release = stagingReleaseTag(stagingManifest, options.release)
	const osmTagMap = await loadOSMTagCategoryMap()

	const transformations = combineStagingTransformations(stagingManifest, [
		"map OSM primary_tag values through @mailwoman/poi-taxonomy osmTag table",
		"cluster POI rows on (h3_cell, category_id, neg_rank, rowid_key) at H3 resolution 9",
		"write pre-assigned Who's On First place IDs into poi_place at build time",
		"compute res-6 layer_coverage from kept POI rows",
	])

	const manifestOverride = osmDerivedLayerManifest({
		name: layerName,
		sourceScope,
		release,
		schemaVersion: 1,
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		buildCmd: options.buildCmd,
		spineKeys: {
			h3: { column: "h3_cell", resolution: STAGING_SPINE_H3_RESOLUTION },
			wofID: "place_id",
		},
		provenance,
		transformations,
		sourceRecords: { [`openstreetmap:${sourceScope}`]: stagingManifest.by_kind["poi"]?.rows ?? 0 },
	})

	const byCategory = new Map<string, number>()
	let wofLinks = 0

	async function* rows(): AsyncGenerator<POISourceRow> {
		for await (const raw of streamStagingPOIs(files, options.duckdb)) {
			const mapped = stagingPOIToSourceRow(raw, osmTagMap)

			if (Number.isFinite(mapped.latitude) && Number.isFinite(mapped.longitude)) {
				const category = mapped.category ?? "uncategorized"

				byCategory.set(category, (byCategory.get(category) ?? 0) + 1)
				wofLinks += mapped.wofIDs?.length ?? 0
			}

			yield mapped
		}
	}

	const outcomes = options.outcomes === null ? undefined : (options.outcomes ?? (await resolveDefaultOutcomes()))

	const built = await buildPOIDatabase({
		rows: rows(),
		out: options.out,
		release,
		buildSHA: options.buildSHA,
		createdAt: options.createdAt,
		source: "osm",
		manifestOverride,
		...(outcomes ? { outcomes } : {}),
		onProgress: options.onProgress,
	})

	const bytes = await readFileSize(built.out)

	return {
		out: built.out,
		rows: built.rows,
		skipped: built.skipped,
		categories: built.categories,
		wofLinks,
		coverageCells: built.coverageCells,
		countries: Object.fromEntries([...built.countries.entries()].toSorted(([a], [b]) => a.localeCompare(b))),
		byCategory: Object.fromEntries([...byCategory.entries()].toSorted(([a], [b]) => a.localeCompare(b))),
		bytes,
		wallClockMS: Date.now() - startedAt,
	}
}
