// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Road-partition edge reader and street-table consumer over enriched `kind=road` Parquet staging files.
 *
 * Converts every road way with a street name (with its full OSM `node_ids` chain and pre-assigned `wof_ids`)
 * into a {@link StreetNetworkEdge} for {@link buildStreetTable}, avoiding re-running
 * polygon containment and writing `layer_manifest` plus measured res-6 `layer_coverage`.
 */

import { readFileSize } from "@mailwoman/core/fs/readers/stat"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { type DuckDBLimits, escapeSQLString, openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import { osmDerivedLayerManifest } from "@mailwoman/osm/tools/layer-manifest"
import {
	combineStagingTransformations,
	extractProvenanceFromStagingManifest,
	readStagingManifest,
	stagingReleaseTag,
} from "@mailwoman/osm/tools/staging/manifest"
import { STAGING_SPINE_H3_RESOLUTION, StagingKind, type StagingRoadRow } from "@mailwoman/osm/tools/staging/types"
import { streetNameForms } from "@mailwoman/osm/tools/street-names"
import type { PathBuilderLike } from "path-ts"

import { discoverStagingPartitions } from "#tools/pipeline/staging/parquet"
import { buildStreetTable, type StreetNetworkEdge, type StreetTableCounts } from "#tools/pipeline/streets"

/**
 * Options for {@link buildStreetTableFromStaging}.
 */
export interface BuildStreetTableFromStagingOptions {
	stagingDir: PathBuilderLike
	out: PathBuilderLike
	countries?: readonly string[]
	sourceURL?: string
	release?: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	duckdb?: DuckDBLimits
	/**
	 * Maximum road ways with a street name merged in one batch before splitting a
	 * country partition into equal-count longitude bands.
	 *
	 * @defaultValue 3_500_000
	 */
	maxPartitionEdges?: number
	onProgress?: (counts: StreetTableCounts) => void
	onPartition?: (country: string, index: number, total: number) => void
}

/**
 * Output summary of {@link buildStreetTableFromStaging}.
 */
export interface BuildStreetTableFromStagingResult {
	out: string
	countries: Record<string, number>
	counts: StreetTableCounts
	bytes: number
	wallClockMS: number
}

function extractAlternateStreetName(row: StagingRoadRow, rawName: string, primaryName: string): string | null {
	const bilingualForms = streetNameForms(rawName)

	if (bilingualForms.length > 2) {
		return bilingualForms[2]!
	}

	if (bilingualForms.length === 2 && bilingualForms[1] !== primaryName) {
		return bilingualForms[1]!
	}

	if (!row.tagsJSON || row.tagsJSON === "{}") return null

	const tags = tryParsingJSON<Record<string, unknown>>(row.tagsJSON)

	if (tags && typeof tags === "object" && !Array.isArray(tags)) {
		for (const key of ["alt_name", "name:en", "int_name", "official_name"]) {
			const candidate = tags[key]

			if (typeof candidate === "string") {
				const trimmed = candidate.trim()

				if (trimmed && trimmed !== primaryName) return trimmed
			}
		}
	}

	return null
}

/**
 * Converts one enriched `kind=road` staging row into a {@link StreetNetworkEdge},
 * or returns `null` when the way lacks a street name, valid coordinates, or endpoints.
 */
export function stagingRoadToEdge(row: StagingRoadRow): StreetNetworkEdge | null {
	const rawName = row.name?.trim()

	if (!rawName) return null

	if (
		!Number.isFinite(row.startLat) ||
		!Number.isFinite(row.startLon) ||
		!Number.isFinite(row.midLat) ||
		!Number.isFinite(row.midLon) ||
		!Number.isFinite(row.endLat) ||
		!Number.isFinite(row.endLon)
	) {
		return null
	}

	const startNode = row.nodeIDs.length >= 2 ? row.nodeIDs[0]! : `way:${row.elementID}:start`
	const endNode = row.nodeIDs.length >= 2 ? row.nodeIDs.at(-1)! : `way:${row.elementID}:end`
	const interiorNodes = row.nodeIDs.length > 2 ? row.nodeIDs.slice(1, -1) : undefined

	const forms = streetNameForms(rawName)
	const primaryName = forms.length > 1 ? forms[1]! : rawName
	const alternateName = extractAlternateStreetName(row, rawName, primaryName)

	return {
		name: primaryName,
		...(alternateName ? { alternateName } : {}),
		startNode,
		endNode,
		...(interiorNodes?.length ? { interiorNodes } : {}),
		start: { lat: row.startLat, lon: row.startLon },
		middle: { lat: row.midLat, lon: row.midLon },
		end: { lat: row.endLat, lon: row.endLon },
		meters: Number.isFinite(row.lengthM) && row.lengthM >= 0 ? row.lengthM : 0,
		wofIDs: row.wofIDs,
	}
}

function unpackBigIntList(raw: unknown): number[] {
	if (raw == null) return []

	const items = Array.isArray(raw) ? raw : (raw as { items?: unknown[] }).items

	if (!Array.isArray(items)) return []

	const result: number[] = []

	for (const item of items) {
		if (item == null) continue

		const parsed = typeof item === "bigint" ? Number(item) : Number(item)

		if (Number.isFinite(parsed)) {
			result.push(parsed)
		}
	}

	return result
}

function unpackInteriorJunctions(raw: unknown): Array<{ id: string; fraction: number }> {
	if (raw == null) return []

	const items = Array.isArray(raw) ? raw : (raw as { items?: unknown[] }).items

	if (!Array.isArray(items)) return []

	const result: Array<{ id: string; fraction: number }> = []

	for (const item of items) {
		if (!item || typeof item !== "object") continue

		const record = item as { nid?: unknown; frac?: unknown; entries?: Record<string, unknown> }
		const source = record.entries ?? record
		const nid = source["nid"]
		const frac = Number(source["frac"])

		if (nid == null || !Number.isFinite(frac)) continue

		result.push({ id: typeof nid === "bigint" ? nid.toString() : String(nid), fraction: frac })
	}

	return result
}

const DEFAULT_MAX_PARTITION_EDGES = 3_500_000

interface LongitudeSlice {
	minInclusive: number | null
	maxExclusive: number | null
}

function sliceWhereClause(slice: LongitudeSlice | undefined, alias = ""): string {
	if (!slice || (slice.minInclusive === null && slice.maxExclusive === null)) return ""

	const col = alias ? `${alias}.mid_lon` : "mid_lon"
	const parts: string[] = []

	if (slice.minInclusive !== null) {
		parts.push(`${col} >= ${slice.minInclusive}`)
	}

	if (slice.maxExclusive !== null) {
		parts.push(`${col} < ${slice.maxExclusive}`)
	}

	return parts.length ? ` AND ${parts.join(" AND ")}` : ""
}

/**
 * Splits a country partition into exhaustive longitude bands when its count of road
 * ways with a street name exceeds `maxPartitionEdges`.
 */
async function planLongitudeSlices(
	files: readonly string[],
	maxPartitionEdges: number,
	duckdb?: DuckDBLimits
): Promise<LongitudeSlice[]> {
	if (!files.length) return []

	using db = await openDuckDB(duckdb)

	const fileListSQL = `[${files.map((file) => `'${escapeSQLString(file)}'`).join(", ")}]`

	const countResult = await db.runAndReadAll(
		`SELECT COUNT(*) AS n FROM read_parquet(${fileListSQL}) WHERE name IS NOT NULL AND trim(name) != ''`
	)

	const namedCount = Number(countResult.getRowObjects()[0]?.["n"] ?? 0)

	if (namedCount <= maxPartitionEdges) {
		return [{ minInclusive: null, maxExclusive: null }]
	}

	const sliceCount = Math.max(2, Math.ceil(namedCount / maxPartitionEdges))

	const fractions = Array.from({ length: sliceCount - 1 }, (_, i) => (i + 1) / sliceCount)
	const quantileExprs = fractions.map((f, i) => `quantile_cont(mid_lon, ${f}) AS q${i}`).join(", ")

	const qResult = await db.runAndReadAll(
		`SELECT ${quantileExprs} FROM read_parquet(${fileListSQL}) WHERE name IS NOT NULL AND trim(name) != '' AND isfinite(mid_lon)`
	)

	const row = qResult.getRowObjects()[0] ?? {}
	const meridians: number[] = []

	for (let i = 0; i < fractions.length; i++) {
		const value = Number(row[`q${i}`])

		if (Number.isFinite(value) && (!meridians.length || value > meridians.at(-1)!)) {
			meridians.push(value)
		}
	}

	if (!meridians.length) {
		return [{ minInclusive: null, maxExclusive: null }]
	}

	const bands: LongitudeSlice[] = [{ minInclusive: null, maxExclusive: meridians[0]! }]

	for (let i = 0; i < meridians.length - 1; i++) {
		bands.push({ minInclusive: meridians[i]!, maxExclusive: meridians[i + 1]! })
	}

	bands.push({ minInclusive: meridians.at(-1)!, maxExclusive: null })

	return bands
}

/**
 * Streams {@link StreetNetworkEdge} values from `kind=road` Parquet files
 * and records per-country road-edge counts in `countryCounts`.
 *
 * Prunes degree-1 curvature and dead-end nodes inside DuckDB so only OSM nodes
 * shared by at least two road ways enter JavaScript memory.
 */
export async function* readStagingRoadEdges(
	files: readonly string[],
	options: { duckdb?: DuckDBLimits; countryCounts?: Map<string, number>; slice?: LongitudeSlice } = {}
): AsyncGenerator<StreetNetworkEdge> {
	if (!files.length) return

	using db = await openDuckDB(options.duckdb)

	const fileListSQL = `[${files.map((file) => `'${escapeSQLString(file)}'`).join(", ")}]`
	const bareSliceFilter = sliceWhereClause(options.slice)
	const aliasedSliceFilter = sliceWhereClause(options.slice, "r")

	const describe = await db.runAndReadAll(
		`DESCRIBE SELECT * FROM read_parquet('${escapeSQLString(files[0]!)}') LIMIT 1`
	)

	const hasWOFIDs = describe.getRowObjects().some((row) => String(row["column_name"]) === "wof_ids")
	const wofSelectExpr = hasWOFIDs ? "r.wof_ids" : "CAST([] AS BIGINT[]) AS wof_ids"

	await db.run(`
		CREATE TEMP TABLE shared_nodes AS
		SELECT node_id
		FROM (
			SELECT unnest(node_ids) AS node_id
			FROM read_parquet(${fileListSQL})
			WHERE name IS NOT NULL AND trim(name) != ''${bareSliceFilter}
		)
		GROUP BY node_id
		HAVING COUNT(*) >= 2
	`)

	await db.run(`
		CREATE TEMP TABLE shared_interior AS
		SELECT
			t.element_id,
			list(struct_pack(nid := t.node_id, frac := CAST(t.ord - 1 AS DOUBLE) / CAST(t.nlen - 1 AS DOUBLE)) ORDER BY t.ord) AS junctions
		FROM (
			SELECT
				element_id,
				unnest(node_ids) AS node_id,
				generate_subscripts(node_ids, 1) AS ord,
				len(node_ids) AS nlen
			FROM read_parquet(${fileListSQL})
			WHERE name IS NOT NULL AND trim(name) != '' AND len(node_ids) > 2${bareSliceFilter}
		) t
		SEMI JOIN shared_nodes s ON t.node_id = s.node_id
		WHERE t.ord > 1 AND t.ord < t.nlen
		GROUP BY t.element_id
	`)

	const stream = await db.stream(`
		SELECT
			r.element_id,
			r.country,
			r.name,
			r.start_lat,
			r.start_lon,
			r.mid_lat,
			r.mid_lon,
			r.end_lat,
			r.end_lon,
			r.length_m,
			CASE WHEN len(r.node_ids) >= 2 AND s_start.node_id IS NOT NULL THEN CAST(r.node_ids[1] AS VARCHAR) ELSE '' END AS start_node,
			CASE WHEN len(r.node_ids) >= 2 AND s_end.node_id IS NOT NULL THEN CAST(r.node_ids[len(r.node_ids)] AS VARCHAR) ELSE '' END AS end_node,
			si.junctions AS interior_junctions,
			r.tags_json,
			${wofSelectExpr}
		FROM read_parquet(${fileListSQL}) r
		LEFT JOIN shared_nodes s_start ON len(r.node_ids) >= 2 AND r.node_ids[1] = s_start.node_id
		LEFT JOIN shared_nodes s_end ON len(r.node_ids) >= 2 AND r.node_ids[len(r.node_ids)] = s_end.node_id
		LEFT JOIN shared_interior si ON r.element_id = si.element_id
		WHERE r.name IS NOT NULL AND trim(r.name) != ''${aliasedSliceFilter}
	`)

	const colNames = stream.columnNames()

	for (let chunk = await stream.fetchChunk(); chunk && chunk.rowCount > 0; chunk = await stream.fetchChunk()) {
		const rows = chunk.getRowObjects(colNames) as Array<Record<string, unknown>>

		for (const raw of rows) {
			const rawName = typeof raw["name"] === "string" ? raw["name"].trim() : ""

			if (!rawName) continue

			const startLat = Number(raw["start_lat"])
			const startLon = Number(raw["start_lon"])
			const midLat = Number(raw["mid_lat"])
			const midLon = Number(raw["mid_lon"])
			const endLat = Number(raw["end_lat"])
			const endLon = Number(raw["end_lon"])

			if (
				!Number.isFinite(startLat) ||
				!Number.isFinite(startLon) ||
				!Number.isFinite(midLat) ||
				!Number.isFinite(midLon) ||
				!Number.isFinite(endLat) ||
				!Number.isFinite(endLon)
			) {
				continue
			}

			const forms = streetNameForms(rawName)
			const primaryName = forms.length > 1 ? forms[1]! : rawName
			const tagsJSON = typeof raw["tags_json"] === "string" ? raw["tags_json"] : "{}"

			const alternateName = extractAlternateStreetName({ tagsJSON } as StagingRoadRow, rawName, primaryName)
			const interiorNodes = unpackInteriorJunctions(raw["interior_junctions"])
			const lengthM = Number(raw["length_m"])

			if (options.countryCounts) {
				const country =
					typeof raw["country"] === "string" && raw["country"].trim().length
						? raw["country"].trim().toUpperCase()
						: "XX"

				options.countryCounts.set(country, (options.countryCounts.get(country) ?? 0) + 1)
			}

			yield {
				name: primaryName,
				...(alternateName ? { alternateName } : {}),
				startNode: typeof raw["start_node"] === "string" ? raw["start_node"] : "",
				endNode: typeof raw["end_node"] === "string" ? raw["end_node"] : "",
				...(interiorNodes.length ? { interiorNodes } : {}),
				start: { lat: startLat, lon: startLon },
				middle: { lat: midLat, lon: midLon },
				end: { lat: endLat, lon: endLon },
				meters: Number.isFinite(lengthM) && lengthM >= 0 ? lengthM : 0,
				wofIDs: unpackBigIntList(raw["wof_ids"]),
			}
		}
	}
}

/**
 * Builds the sealed OpenStreetMap street and crossing database directly from
 * enriched `kind=road` Parquet staging partitions.
 */
export async function buildStreetTableFromStaging(
	options: BuildStreetTableFromStagingOptions
): Promise<BuildStreetTableFromStagingResult> {
	const startedAt = Date.now()
	const stagingManifest = await readStagingManifest(options.stagingDir)
	const partitions = await discoverStagingPartitions(options.stagingDir, StagingKind.Road, options.countries)

	if (!partitions.length) {
		throw new Error(`buildStreetTableFromStaging: no kind=road partitions found under ${String(options.stagingDir)}`)
	}

	const sourceScope = partitions.length === 1 ? partitions[0]!.country : "planet"
	const layerName = partitions.length === 1 ? `osm-streets-${partitions[0]!.country}` : "osm-streets-global"

	const provenance = extractProvenanceFromStagingManifest(stagingManifest, {
		sourceURL: options.sourceURL,
		context: `${layerName} manifest`,
	})

	const release = stagingReleaseTag(stagingManifest, options.release)

	const transformations = combineStagingTransformations(stagingManifest, [
		"filter kind=road partitions to named highway ways with valid coordinates",
		"merge same-named ways across shared OSM node_ids (endpoints and interior nodes)",
		"derive street crossings from shared OSM nodes where two normalized street names meet",
		"attach street_place and street_crossing_place memberships from pre-assigned staging wof_ids",
		"compute res-6 layer_coverage from kept street midpoints",
	])

	const countryCounts = new Map<string, number>()

	const manifest = osmDerivedLayerManifest({
		name: layerName,
		sourceScope,
		release,
		schemaVersion: 1,
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		buildCmd: options.buildCmd,
		spineKeys: {
			street: { column: "name_key" },
			wofID: "place_id",
			h3: { column: "h3_cell", resolution: STAGING_SPINE_H3_RESOLUTION },
		},
		provenance,
		transformations,
		sourceRecords: { [`openstreetmap:${sourceScope}`]: stagingManifest.by_kind["road"]?.rows ?? 0 },
	})

	const maxPartitionEdges = options.maxPartitionEdges ?? DEFAULT_MAX_PARTITION_EDGES

	// Process one country partition at a time, and split by longitude band above
	// maxPartitionEdges, so DuckDB and union-find stay within host memory.
	async function* partitionEdgeBatches(): AsyncGenerator<AsyncIterable<StreetNetworkEdge>> {
		for (let index = 0; index < partitions.length; index++) {
			const partition = partitions[index]!
			const manifestRows = stagingManifest.by_country?.[partition.country]?.by_kind?.["road"]?.rows

			const needsSliceCheck =
				options.maxPartitionEdges != null ||
				(manifestRows != null ? manifestRows > maxPartitionEdges : partition.files.length >= 100)

			const slices = needsSliceCheck
				? await planLongitudeSlices(partition.files, maxPartitionEdges, options.duckdb)
				: [{ minInclusive: null, maxExclusive: null }]

			options.onPartition?.(partition.country, index + 1, partitions.length)

			for (const slice of slices) {
				yield readStagingRoadEdges(partition.files, { duckdb: options.duckdb, countryCounts, slice })
			}
		}
	}

	const counts = await buildStreetTable({
		edgeBatches: partitionEdgeBatches(),
		countries: partitions.map((partition) => partition.country.toUpperCase()),
		useEdgeWOFIDs: true,
		manifest,
		out: options.out,
		onProgress: options.onProgress,
	})

	const bytes = await readFileSize(options.out)

	return {
		out: String(options.out),
		countries: Object.fromEntries([...countryCounts.entries()].toSorted(([a], [b]) => a.localeCompare(b))),
		counts,
		bytes,
		wallClockMS: Date.now() - startedAt,
	}
}
