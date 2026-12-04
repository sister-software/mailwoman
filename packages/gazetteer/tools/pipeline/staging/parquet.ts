// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Memory-capped DuckDB streaming readers for the five enriched OpenStreetMap Parquet staging kinds.
 *
 * Partitions are discovered from `kind=<k>/country=<cc>/part-*.parquet` on disk
 * without hardcoding any country list.
 */

import { sortedGlob } from "@mailwoman/core/fs/readers"
import { type DuckDBConnection, type DuckDBLimits, escapeSQLString, openDuckDB } from "@mailwoman/corpus/parquet/duckdb"
import type {
	StagingAddressRow,
	StagingFeatureRow,
	StagingKind,
	StagingPlaceRow,
	StagingPOIRow,
	StagingRoadRow,
	StagingWOFEnrichment,
} from "@mailwoman/osm/tools/staging/types"
import type { PathBuilderLike } from "path-ts"

/**
 * One discovered country partition and its sorted Parquet part files.
 */
export interface StagingCountryPartition {
	/**
	 * Lowercase ISO 3166-1 alpha-2 country code (or `"xx"` for rows outside every border polygon).
	 */
	country: string
	files: string[]
}

const COUNTRY_SEGMENT = /\/country=([^/]+)\//u

function normalizeCountryFilter(countries?: readonly string[]): ReadonlySet<string> | null {
	if (!countries?.length) return null

	const codes = countries.map((code) => code.trim().toLowerCase()).filter((code) => code.length > 0)

	return codes.length ? new Set(codes) : null
}

/**
 * Discovers `kind=<kind>/country=<cc>/part-*.parquet` partitions under `stagingDir`,
 * grouped by country in sorted order.
 */
export async function discoverStagingPartitions(
	stagingDir: PathBuilderLike,
	kind: StagingKind,
	countries?: readonly string[]
): Promise<StagingCountryPartition[]> {
	const filter = normalizeCountryFilter(countries)
	const matches = await sortedGlob(stagingDir, `kind=${kind}/country=*/part-*.parquet`)
	const byCountry = new Map<string, string[]>()

	for (const file of matches) {
		const match = COUNTRY_SEGMENT.exec(file)

		if (!match) continue

		const country = match[1]!.toLowerCase()

		if (filter && !filter.has(country)) continue

		const list = byCountry.get(country)

		if (list) {
			list.push(file)
		} else {
			byCountry.set(country, [file])
		}
	}

	return [...byCountry.entries()]
		.toSorted(([left], [right]) => left.localeCompare(right))
		.map(([country, files]) => ({ country, files }))
}

/**
 * Unpacks a DuckDB `LIST`/`BIGINT[]` column into plain numbers.
 */
function unpackNumberList(raw: unknown): number[] {
	if (raw == null) return []

	const items = Array.isArray(raw) ? raw : (raw as { items?: unknown[] }).items

	if (!Array.isArray(items)) return []

	const result: number[] = []

	for (const item of items) {
		if (item == null) continue

		const value = typeof item === "bigint" ? Number(item) : Number(item)

		if (Number.isFinite(value)) {
			result.push(value)
		}
	}

	return result
}

/**
 * Unpacks a DuckDB `BIGINT[]` column into exact decimal strings for 64-bit OSM node IDs.
 */
function unpackStringIDList(raw: unknown): string[] {
	if (raw == null) return []

	const items = Array.isArray(raw) ? raw : (raw as { items?: unknown[] }).items

	if (!Array.isArray(items)) return []

	const result: string[] = []

	for (const item of items) {
		if (item == null) continue

		result.push(typeof item === "bigint" ? item.toString() : String(item))
	}

	return result
}

function nullableString(value: unknown): string | null {
	if (value == null) return null

	const text = String(value)

	return text.length ? text : null
}

function nullableNumber(value: unknown): number | null {
	if (value == null) return null

	const parsed = typeof value === "bigint" ? Number(value) : Number(value)

	return Number.isFinite(parsed) ? parsed : null
}

async function fileColumnSet(db: DuckDBConnection, file: string): Promise<Set<string>> {
	const describe = await db.runAndReadAll(`DESCRIBE SELECT * FROM read_parquet('${escapeSQLString(file)}') LIMIT 1`)

	return new Set(describe.getRowObjects().map((row) => String(row["column_name"])))
}

function enrichmentSelectClause(columns: ReadonlySet<string>): string {
	const wofIDsExpr = columns.has("wof_ids") ? "wof_ids" : "CAST([] AS BIGINT[]) AS wof_ids"
	const wofBasisExpr = columns.has("wof_basis") ? "wof_basis" : "CAST(NULL AS VARCHAR) AS wof_basis"

	const concordedExpr = columns.has("concorded_wof_id")
		? "concorded_wof_id"
		: "CAST(NULL AS BIGINT) AS concorded_wof_id"

	const basisExpr = columns.has("concordance_basis")
		? "concordance_basis"
		: "CAST(NULL AS VARCHAR) AS concordance_basis"

	return `${wofIDsExpr}, ${wofBasisExpr}, ${concordedExpr}, ${basisExpr}`
}

function readEnrichment(row: Record<string, unknown>): StagingWOFEnrichment {
	return {
		wofIDs: unpackNumberList(row["wof_ids"]),
		wofBasis: nullableString(row["wof_basis"]),
		concordedWOFID: nullableNumber(row["concorded_wof_id"]),
		concordanceBasis: nullableString(row["concordance_basis"]),
	}
}

async function* streamParquetRows<T>(
	files: readonly string[],
	limits: DuckDBLimits | undefined,
	buildSQL: (escapedPath: string, columns: ReadonlySet<string>) => string,
	mapRow: (row: Record<string, unknown>) => T
): AsyncGenerator<T> {
	if (!files.length) return

	using db = await openDuckDB(limits)

	for (const file of files) {
		const columns = await fileColumnSet(db, file)
		const sql = buildSQL(escapeSQLString(file), columns)
		const stream = await db.stream(sql)
		const colNames = stream.columnNames()

		for (let chunk = await stream.fetchChunk(); chunk && chunk.rowCount > 0; chunk = await stream.fetchChunk()) {
			const rows = chunk.getRowObjects(colNames) as Array<Record<string, unknown>>

			for (const row of rows) {
				yield mapRow(row)
			}
		}
	}
}

/**
 * Streams enriched `kind=road` rows from the given Parquet part files.
 */
export function streamStagingRoads(files: readonly string[], limits?: DuckDBLimits): AsyncGenerator<StagingRoadRow> {
	return streamParquetRows(
		files,
		limits,
		(escaped, columns) =>
			`SELECT element_type, element_id, country, name, highway, ref_tag, ` +
			`start_lat, start_lon, mid_lat, mid_lon, end_lat, end_lon, length_m, node_ids, ` +
			`addr_postcode, addr_city, tags_json, ${enrichmentSelectClause(columns)} ` +
			`FROM read_parquet('${escaped}')`,
		(row) => ({
			elementType: String(row["element_type"] ?? "way"),
			elementID: Number(row["element_id"]),
			country: nullableString(row["country"]),
			name: nullableString(row["name"]),
			highway: String(row["highway"] ?? ""),
			refTag: nullableString(row["ref_tag"]),
			startLat: Number(row["start_lat"]),
			startLon: Number(row["start_lon"]),
			midLat: Number(row["mid_lat"]),
			midLon: Number(row["mid_lon"]),
			endLat: Number(row["end_lat"]),
			endLon: Number(row["end_lon"]),
			lengthM: Number(row["length_m"]),
			nodeIDs: unpackStringIDList(row["node_ids"]),
			addrPostcode: nullableString(row["addr_postcode"]),
			addrCity: nullableString(row["addr_city"]),
			tagsJSON: String(row["tags_json"] ?? "{}"),
			...readEnrichment(row),
		})
	)
}

/**
 * Streams enriched `kind=address` rows from the given Parquet part files.
 */
export function streamStagingAddresses(
	files: readonly string[],
	limits?: DuckDBLimits
): AsyncGenerator<StagingAddressRow> {
	return streamParquetRows(
		files,
		limits,
		(escaped, columns) =>
			`SELECT element_type, element_id, geometry_kind, country, lat, lon, ` +
			`housenumber, housename, street, place, unit, flats, postcode, city, suburb, ` +
			`subdistrict, district, province, state, country_tag, interpolation, name, is_building, tags_json, ` +
			`${enrichmentSelectClause(columns)} ` +
			`FROM read_parquet('${escaped}')`,
		(row) => ({
			elementType: String(row["element_type"] ?? "node"),
			elementID: Number(row["element_id"]),
			geometryKind: String(row["geometry_kind"] ?? "point"),
			country: nullableString(row["country"]),
			lat: Number(row["lat"]),
			lon: Number(row["lon"]),
			housenumber: nullableString(row["housenumber"]),
			housename: nullableString(row["housename"]),
			street: nullableString(row["street"]),
			place: nullableString(row["place"]),
			unit: nullableString(row["unit"]),
			flats: nullableString(row["flats"]),
			postcode: nullableString(row["postcode"]),
			city: nullableString(row["city"]),
			suburb: nullableString(row["suburb"]),
			subdistrict: nullableString(row["subdistrict"]),
			district: nullableString(row["district"]),
			province: nullableString(row["province"]),
			state: nullableString(row["state"]),
			countryTag: nullableString(row["country_tag"]),
			interpolation: nullableString(row["interpolation"]),
			name: nullableString(row["name"]),
			isBuilding: Boolean(row["is_building"]),
			tagsJSON: String(row["tags_json"] ?? "{}"),
			...readEnrichment(row),
		})
	)
}

/**
 * Streams enriched `kind=poi` rows from the given Parquet part files.
 */
export function streamStagingPOIs(files: readonly string[], limits?: DuckDBLimits): AsyncGenerator<StagingPOIRow> {
	return streamParquetRows(
		files,
		limits,
		(escaped, columns) =>
			`SELECT element_type, element_id, country, name, category, primary_tag, wikidata, brand_wikidata, ` +
			`lat, lon, addr_housenumber, addr_street, addr_postcode, addr_city, tags_json, ` +
			`${enrichmentSelectClause(columns)} ` +
			`FROM read_parquet('${escaped}')`,
		(row) => ({
			elementType: String(row["element_type"] ?? "node"),
			elementID: Number(row["element_id"]),
			country: nullableString(row["country"]),
			name: nullableString(row["name"]),
			category: String(row["category"] ?? ""),
			primaryTag: String(row["primary_tag"] ?? ""),
			wikidata: nullableString(row["wikidata"]),
			brandWikidata: nullableString(row["brand_wikidata"]),
			lat: Number(row["lat"]),
			lon: Number(row["lon"]),
			addrHousenumber: nullableString(row["addr_housenumber"]),
			addrStreet: nullableString(row["addr_street"]),
			addrPostcode: nullableString(row["addr_postcode"]),
			addrCity: nullableString(row["addr_city"]),
			tagsJSON: String(row["tags_json"] ?? "{}"),
			...readEnrichment(row),
		})
	)
}

/**
 * Streams enriched `kind=place` rows from the given Parquet part files.
 */
export function streamStagingPlaces(files: readonly string[], limits?: DuckDBLimits): AsyncGenerator<StagingPlaceRow> {
	return streamParquetRows(
		files,
		limits,
		(escaped, columns) =>
			`SELECT element_type, element_id, country, place, admin_level, boundary, name, wikidata, population, ` +
			`lat, lon, bbox_w, bbox_s, bbox_e, bbox_n, tags_json, ${enrichmentSelectClause(columns)} ` +
			`FROM read_parquet('${escaped}')`,
		(row) => ({
			elementType: String(row["element_type"] ?? "node"),
			elementID: Number(row["element_id"]),
			country: nullableString(row["country"]),
			place: nullableString(row["place"]),
			adminLevel: nullableString(row["admin_level"]),
			boundary: nullableString(row["boundary"]),
			name: nullableString(row["name"]),
			wikidata: nullableString(row["wikidata"]),
			population: nullableNumber(row["population"]),
			lat: Number(row["lat"]),
			lon: Number(row["lon"]),
			bboxW: Number(row["bbox_w"]),
			bboxS: Number(row["bbox_s"]),
			bboxE: Number(row["bbox_e"]),
			bboxN: Number(row["bbox_n"]),
			tagsJSON: String(row["tags_json"] ?? "{}"),
			...readEnrichment(row),
		})
	)
}

/**
 * Streams enriched `kind=feature` rows filtered to `collection` (for example, `"power"`).
 */
export function streamStagingFeatures(
	files: readonly string[],
	collection: string,
	limits?: DuckDBLimits
): AsyncGenerator<StagingFeatureRow> {
	const escapedCollection = escapeSQLString(collection)

	return streamParquetRows(
		files,
		limits,
		(escaped, columns) =>
			`SELECT collection, element_type, element_id, geometry_kind, country, name, kind_tag, ` +
			`lat, lon, bbox_w, bbox_s, bbox_e, bbox_n, tags_json, ${enrichmentSelectClause(columns)} ` +
			`FROM read_parquet('${escaped}') WHERE collection = '${escapedCollection}'`,
		(row) => ({
			collection: String(row["collection"] ?? collection),
			elementType: String(row["element_type"] ?? "node"),
			elementID: Number(row["element_id"]),
			geometryKind: String(row["geometry_kind"] ?? "point"),
			country: nullableString(row["country"]),
			name: nullableString(row["name"]),
			kindTag: String(row["kind_tag"] ?? ""),
			lat: Number(row["lat"]),
			lon: Number(row["lon"]),
			bboxW: Number(row["bbox_w"]),
			bboxS: Number(row["bbox_s"]),
			bboxE: Number(row["bbox_e"]),
			bboxN: Number(row["bbox_n"]),
			tagsJSON: String(row["tags_json"] ?? "{}"),
			...readEnrichment(row),
		})
	)
}
