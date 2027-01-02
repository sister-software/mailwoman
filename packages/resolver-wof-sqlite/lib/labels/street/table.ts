// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The street table's schema and reads: merged streets and their crossings,
 *   with each row tied to the places that hold it by Who's On First id.
 *
 *   The builder, a native reader and a Worker's range reader share these statements.
 *   The file holds no database client, so a Worker bundle can import it.
 *
 *   A read clusters on the written name, so a range reader fetches one run of pages for each lookup.
 */

import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { normalizeStreetForKey } from "#labels/street/normalize"

/**
 * One merged street: road links with one name, joined through a shared node.
 */
export interface StreetTable {
	id: number
	name: string
	latitude: number
	longitude: number
	/**
	 * The merged street's length in meters.
	 */
	meters: number
	/**
	 * A flat JSON array, `[lat0, lon0, lat1, lon1, …]`, with the midpoint of each road link.
	 */
	points: string
}

/**
 * One name a street is read under, with the street's extent so a search near
 * a point skips distant namesakes.
 */
export interface StreetNameTable {
	name_key: string
	street_id: number
	min_lat: number
	max_lat: number
	min_lon: number
	max_lon: number
}

/**
 * One place that holds part of a street, with the street's point inside that place.
 */
export interface StreetPlaceTable {
	name_key: string
	place_id: number
	street_id: number
	latitude: number
	longitude: number
}

/**
 * One location where two streets with different names meet.
 */
export interface StreetCrossingTable {
	/**
	 * The lower of the two name keys, in code-unit order.
	 */
	a_key: string
	b_key: string
	id: number
	latitude: number
	longitude: number
	/**
	 * The shared nodes merged into this location.
	 */
	nodes: number
}

/**
 * One place that holds a crossing.
 */
export interface StreetCrossingPlaceTable {
	crossing_id: number
	place_id: number
}

/**
 * One covering place-scoped street prefix row for autocomplete range seeks by `(place_id, name_key)`.
 */
export interface StreetPlacePrefixTable {
	place_id: number
	name_key: string
	street_id: number
	name: string
	latitude: number
	longitude: number
	meters: number
}

/**
 * One bidirectional crossing adjacency row for autocomplete range seeks by `(street_id, other_key)`.
 */
export interface StreetCrossingAdjTable {
	street_id: number
	other_key: string
	other_name: string
	crossing_id: number
	latitude: number
	longitude: number
	nodes: number
}

/**
 * One covering H3 resolution-5 spatial street prefix row for viewport-scoped autocomplete.
 */
export interface StreetH3PrefixTable {
	h3_res5: number
	name_key: string
	street_id: number
	name: string
	latitude: number
	longitude: number
	meters: number
}

export interface StreetTableDatabase {
	street: StreetTable
	street_name: StreetNameTable
	street_place: StreetPlaceTable
	street_crossing: StreetCrossingTable
	street_crossing_place: StreetCrossingPlaceTable
	street_place_prefix: StreetPlacePrefixTable
	street_crossing_adj: StreetCrossingAdjTable
	street_h3_prefix: StreetH3PrefixTable
}

/**
 * Creates the schema v2 tables, clustered on the keys the geocoding and autocomplete reads seek.
 */
export const STREET_TABLE_DDL = `
	CREATE TABLE street (
		id INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		meters REAL NOT NULL,
		points TEXT NOT NULL
	);
	CREATE TABLE street_name (
		name_key TEXT NOT NULL,
		street_id INTEGER NOT NULL,
		min_lat REAL NOT NULL,
		max_lat REAL NOT NULL,
		min_lon REAL NOT NULL,
		max_lon REAL NOT NULL,
		PRIMARY KEY (name_key, street_id)
	) WITHOUT ROWID;
	CREATE TABLE street_place (
		name_key TEXT NOT NULL,
		place_id INTEGER NOT NULL,
		street_id INTEGER NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		PRIMARY KEY (name_key, place_id, street_id)
	) WITHOUT ROWID;
	CREATE TABLE street_crossing (
		a_key TEXT NOT NULL,
		b_key TEXT NOT NULL,
		id INTEGER NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		nodes INTEGER NOT NULL,
		PRIMARY KEY (a_key, b_key, id)
	) WITHOUT ROWID;
	CREATE TABLE street_crossing_place (
		crossing_id INTEGER NOT NULL,
		place_id INTEGER NOT NULL,
		PRIMARY KEY (crossing_id, place_id)
	) WITHOUT ROWID;
	CREATE TABLE street_place_prefix (
		place_id INTEGER NOT NULL,
		name_key TEXT NOT NULL,
		street_id INTEGER NOT NULL,
		name TEXT NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		meters REAL NOT NULL,
		PRIMARY KEY (place_id, name_key, street_id)
	) WITHOUT ROWID;
	CREATE TABLE street_crossing_adj (
		street_id INTEGER NOT NULL,
		other_key TEXT NOT NULL,
		other_name TEXT NOT NULL,
		crossing_id INTEGER NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		nodes INTEGER NOT NULL,
		PRIMARY KEY (street_id, other_key, crossing_id)
	) WITHOUT ROWID;
	CREATE TABLE street_h3_prefix (
		h3_res5 INTEGER NOT NULL,
		name_key TEXT NOT NULL,
		street_id INTEGER NOT NULL,
		name TEXT NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		meters REAL NOT NULL,
		PRIMARY KEY (h3_res5, name_key, street_id)
	) WITHOUT ROWID;
`

/**
 * One way of reading a street.
 */
export interface StreetTableHit {
	streetID: number
	name: string
	lat: number
	lon: number
	meters: number
	/**
	 * Meters from the point the query searched near, or `null` for a query by place.
	 */
	distanceM: number | null
}

/**
 * One location where two streets meet.
 */
export interface CrossingHit {
	lat: number
	lon: number
	nodes: number
}

/**
 * A point to search around, with its radius in meters.
 */
export interface StreetTableArea {
	lat: number
	lon: number
	radiusM: number
}

export interface StreetTableQuery {
	street: string
	/**
	 * Optional ISO 3166-1 alpha-2 country code routing the lookup to that country's permissive street table.
	 */
	country?: string
	/**
	 * The Who's On First ids of the places that may hold the street.
	 */
	places?: readonly number[]
	/**
	 * The area a street must pass through.
	 * A query holds this or `places`.
	 */
	near?: StreetTableArea
}

export interface CrossingTableQuery {
	first: string
	second: string
	/**
	 * Optional ISO 3166-1 alpha-2 country code routing the lookup to that country's permissive street table.
	 */
	country?: string
	/**
	 * The places that may hold the crossing, or every place when absent.
	 */
	places?: readonly number[]
	/**
	 * Optional search area restricting crossings to a radius around a point,
	 * used for postcode-scoped intersections or places outside a polygon.
	 */
	near?: StreetTableArea
}

/**
 * Reads the street table.
 *
 * A failed read throws, because an empty answer claims the table holds no such street.
 */
export interface StreetTableLookup {
	findStreets(query: StreetTableQuery): Promise<StreetTableHit[]>
	findCrossings(query: CrossingTableQuery): Promise<CrossingHit[]>
}

/**
 * The most rows one lookup returns.
 */
export const STREET_TABLE_ROW_LIMIT = 50

/**
 * Default maximum number of street prefix or crossing completions returned.
 */
export const STREET_PREFIX_DEFAULT_LIMIT = 10

/**
 * Query for schema v2 street-prefix autocomplete (`street_place_prefix` / `street_h3_prefix`).
 */
export interface StreetPrefixQuery {
	prefix: string
	/**
	 * Optional ISO 3166-1 alpha-2 country code routing the lookup to a country's permissive street table.
	 */
	country?: string
	/**
	 * Who's On First place IDs to scope `street_place_prefix` lookups.
	 */
	places?: readonly number[]
	/**
	 * Single short H3 resolution-5 cell (`shortCellToInt(latLngToCell(lat, lon, 5))`) for `street_h3_prefix`.
	 */
	h3Cell?: number
	/**
	 * Optional list of short H3 resolution-5 cells (such as center + k-ring neighbors) for `street_h3_prefix`.
	 */
	h3Cells?: readonly number[]
	/**
	 * Optional viewport center for proximity ordering and permissive region selection.
	 */
	near?: { lat: number; lon: number }
	limit?: number
}

/**
 * One street prefix completion returned from schema v2 `street_place_prefix` or `street_h3_prefix`.
 */
export interface StreetPrefixHit {
	streetID: number
	name: string
	nameKey: string
	lat: number
	lon: number
	meters: number
	placeID?: number
}

/**
 * Query for schema v2 crossing-street autocomplete (`street_crossing_adj`).
 */
export interface CrossingCompletionQuery {
	firstStreet: string
	/**
	 * Optional prefix for the intersecting street.
	 *
	 * When empty or omitted, the lookup returns every street crossing `firstStreet`.
	 */
	secondPrefix?: string
	/**
	 * Optional ISO 3166-1 alpha-2 country code routing the lookup to a country's permissive street table.
	 */
	country?: string
	/**
	 * Who's On First place IDs scoping `firstStreet`.
	 */
	places?: readonly number[]
	/**
	 * Short H3 resolution-5 cell scoping `firstStreet` when `places` is absent.
	 */
	h3Cell?: number
	/**
	 * Optional search area / viewport point scoping `firstStreet` and ranking crossings by proximity.
	 */
	near?: StreetTableArea | { lat: number; lon: number }
	limit?: number
}

/**
 * One intersecting street completion returned from schema v2 `street_crossing_adj`.
 */
export interface CrossingCompletionHit {
	crossingID: number
	firstStreet: string
	secondStreet: string
	secondKey: string
	lat: number
	lon: number
	nodes: number
}

/**
 * Clamps a caller-provided prefix autocomplete limit into `[1, STREET_TABLE_ROW_LIMIT]`.
 */
export function clampStreetPrefixLimit(limit: number | undefined): number {
	if (typeof limit !== "number" || !Number.isFinite(limit)) return STREET_PREFIX_DEFAULT_LIMIT

	return Math.min(STREET_TABLE_ROW_LIMIT, Math.max(1, Math.trunc(limit)))
}

/**
 * Statement and parameters for place-scoped street prefix autocomplete over `street_place_prefix`.
 */
export function streetPlacePrefixStatement(
	prefix: string,
	places: readonly number[],
	limit = STREET_PREFIX_DEFAULT_LIMIT
): [string, Array<string | number>] {
	const key = String(normalizeStreetForKey(prefix))
	const capped = clampStreetPrefixLimit(limit)

	return [
		`SELECT place_id, name_key, street_id, name, latitude, longitude, meters
		 FROM street_place_prefix
		 WHERE place_id IN (${placeholders(places)})
		   AND name_key >= ? AND name_key < ?
		 ORDER BY name_key ASC, meters DESC
		 LIMIT ?`,
		[...places, key, `${key}\uFFFD`, capped],
	]
}

/**
 * Statement and parameters for H3 res-5 spatial street prefix autocomplete over `street_h3_prefix`.
 */
export function streetH3PrefixStatement(
	prefix: string,
	h3Cells: readonly number[],
	limit = STREET_PREFIX_DEFAULT_LIMIT
): [string, Array<string | number>] {
	const key = String(normalizeStreetForKey(prefix))
	const capped = clampStreetPrefixLimit(limit)

	return [
		`SELECT street_id, name_key, name, latitude, longitude, meters
		 FROM street_h3_prefix
		 WHERE h3_res5 IN (${placeholders(h3Cells)})
		   AND name_key >= ? AND name_key < ?
		 ORDER BY name_key ASC, meters DESC
		 LIMIT ?`,
		[...h3Cells, key, `${key}\uFFFD`, capped],
	]
}

/**
 * Statement and parameters for bidirectional crossing-street completions over `street_crossing_adj`.
 */
export function crossingAdjStatement(
	streetIDs: readonly number[],
	secondPrefix: string | undefined,
	limit = STREET_PREFIX_DEFAULT_LIMIT
): [string, Array<string | number>] {
	const key = secondPrefix ? String(normalizeStreetForKey(secondPrefix)) : ""
	const capped = clampStreetPrefixLimit(limit)

	if (!key) {
		return [
			`SELECT street_id, other_key, other_name, crossing_id, latitude, longitude, nodes
			 FROM street_crossing_adj
			 WHERE street_id IN (${placeholders(streetIDs)})
			 ORDER BY nodes DESC, other_key ASC
			 LIMIT ?`,
			[...streetIDs, capped],
		]
	}

	return [
		`SELECT street_id, other_key, other_name, crossing_id, latitude, longitude, nodes
		 FROM street_crossing_adj
		 WHERE street_id IN (${placeholders(streetIDs)})
		   AND other_key >= ? AND other_key < ?
		 ORDER BY other_key ASC, nodes DESC
		 LIMIT ?`,
		[...streetIDs, key, `${key}\uFFFD`, capped],
	]
}

/**
 * Returns the sorted pair of keys a crossing is stored under.
 */
export function crossingKeys(first: string, second: string): [string, string] {
	const a = String(normalizeStreetForKey(first))
	const b = String(normalizeStreetForKey(second))

	return a < b ? [a, b] : [b, a]
}

const placeholders = (values: readonly unknown[]) => values.map(() => "?").join(", ")

/**
 * The statement and parameters that read a street's rows inside the given places.
 */
export function streetsInPlacesStatement(street: string, places: readonly number[]): [string, Array<string | number>] {
	return [
		`SELECT DISTINCT s.id AS id, s.name AS name, p.latitude AS latitude, p.longitude AS longitude, s.meters AS meters, s.points AS points
		 FROM street_place p JOIN street s ON s.id = p.street_id
		 WHERE p.name_key = ? AND p.place_id IN (${placeholders(places)})
		 LIMIT ${STREET_TABLE_ROW_LIMIT}`,
		[String(normalizeStreetForKey(street)), ...places],
	]
}

const METERS_PER_DEGREE_LATITUDE = 111_320

/**
 * The statement and parameters that read every street with this name whose extent reaches the area.
 */
export function streetsNearStatement(street: string, area: StreetTableArea): [string, Array<string | number>] {
	const latSpan = area.radiusM / METERS_PER_DEGREE_LATITUDE
	const lonSpan = latSpan / Math.max(Math.cos((area.lat * Math.PI) / 180), 0.01)

	return [
		`SELECT s.id AS id, s.name AS name, s.points AS points, s.meters AS meters
		 FROM street_name n JOIN street s ON s.id = n.street_id
		 WHERE n.name_key = ? AND n.max_lat >= ? AND n.min_lat <= ? AND n.max_lon >= ? AND n.min_lon <= ?
		 LIMIT ${STREET_TABLE_ROW_LIMIT}`,
		[
			String(normalizeStreetForKey(street)),
			area.lat - latSpan,
			area.lat + latSpan,
			area.lon - lonSpan,
			area.lon + lonSpan,
		],
	]
}

/**
 * The statement and parameters that read a crossing, inside the given places when there are any.
 */
export function crossingsStatement(query: CrossingTableQuery): [string, Array<string | number>] {
	const [a, b] = crossingKeys(query.first, query.second)

	if (!query.places?.length) {
		return [
			`SELECT latitude, longitude, nodes FROM street_crossing WHERE a_key = ? AND b_key = ? LIMIT ${STREET_TABLE_ROW_LIMIT}`,
			[a, b],
		]
	}

	return [
		`SELECT DISTINCT c.latitude AS latitude, c.longitude AS longitude, c.nodes AS nodes
		 FROM street_crossing c JOIN street_crossing_place p ON p.crossing_id = c.id
		 WHERE c.a_key = ? AND c.b_key = ? AND p.place_id IN (${placeholders(query.places)})
		 LIMIT ${STREET_TABLE_ROW_LIMIT}`,
		[a, b, ...query.places],
	]
}

/**
 * The statement and parameters that read every crossing between two streets inside the given bounding area.
 */
export function crossingsNearStatement(
	first: string,
	second: string,
	area: StreetTableArea
): [string, Array<string | number>] {
	const [a, b] = crossingKeys(first, second)
	const latSpan = area.radiusM / METERS_PER_DEGREE_LATITUDE
	const lonSpan = latSpan / Math.max(Math.cos((area.lat * Math.PI) / 180), 0.01)

	return [
		`SELECT id, latitude, longitude, nodes
		 FROM street_crossing
		 WHERE a_key = ? AND b_key = ?
		   AND latitude >= ? AND latitude <= ?
		   AND longitude >= ? AND longitude <= ?
		 LIMIT ${STREET_TABLE_ROW_LIMIT}`,
		[a, b, area.lat - latSpan, area.lat + latSpan, area.lon - lonSpan, area.lon + lonSpan],
	]
}

/**
 * Row shape returned by {@link streetsInPlacesStatement}.
 */
export interface StreetInPlaceRow {
	id: number
	name: string
	latitude: number
	longitude: number
	meters: number
}

/**
 * Row shape returned by {@link streetsNearStatement}.
 */
export interface StreetNearRow {
	id: number
	name: string
	points: string
	meters: number
}

/**
 * Row shape returned by {@link streetPlacePrefixStatement} and {@link streetH3PrefixStatement}.
 */
export interface StreetPrefixRow {
	place_id?: number
	street_id: number
	name_key: string
	name: string
	latitude: number
	longitude: number
	meters: number
}

/**
 * Row shape returned by {@link crossingAdjStatement}.
 */
export interface CrossingAdjRow {
	street_id: number
	other_key: string
	other_name: string
	crossing_id: number
	latitude: number
	longitude: number
	nodes: number
}

/**
 * Deduplicates and ranks street prefix rows by exact match, then proximity to `near` or street length.
 */
export function rankStreetPrefixRows(
	rows: readonly StreetPrefixRow[],
	key: string,
	limit: number,
	near?: { readonly lat: number; readonly lon: number } | null
): StreetPrefixHit[] {
	if (!rows.length) return []

	const deduped = new Map<string, StreetPrefixHit>()

	for (const row of rows) {
		const existing = deduped.get(row.name_key)

		if (!existing || row.meters > existing.meters) {
			deduped.set(row.name_key, {
				streetID: row.street_id,
				name: row.name,
				nameKey: row.name_key,
				lat: row.latitude,
				lon: row.longitude,
				meters: row.meters,
				...(typeof row.place_id === "number" ? { placeID: row.place_id } : {}),
			})
		}
	}

	const hits = [...deduped.values()]

	if (near && hits.length > 1) {
		hits.sort((a, b) => {
			const aExact = a.nameKey === key ? 0 : 1
			const bExact = b.nameKey === key ? 0 : 1

			if (aExact !== bExact) return aExact - bExact

			return (
				haversine(near.lat, near.lon, a.lat, a.lon, "meters") - haversine(near.lat, near.lon, b.lat, b.lon, "meters")
			)
		})
	} else {
		hits.sort((a, b) => {
			const aExact = a.nameKey === key ? 0 : 1
			const bExact = b.nameKey === key ? 0 : 1

			if (aExact !== bExact) return aExact - bExact

			return b.meters - a.meters || a.nameKey.localeCompare(b.nameKey)
		})
	}

	return hits.slice(0, limit)
}

/**
 * Deduplicates and ranks crossing completion rows by proximity to `near` or merged-node count.
 */
export function rankCrossingCompletionRows(
	rows: readonly CrossingAdjRow[],
	seedByID: ReadonlyMap<number, string>,
	fallbackFirstStreet: string,
	limit: number,
	near?: { readonly lat: number; readonly lon: number } | null
): CrossingCompletionHit[] {
	if (!rows.length) return []

	const deduped = new Map<string, CrossingCompletionHit>()

	for (const row of rows) {
		const firstStreet = seedByID.get(row.street_id) ?? fallbackFirstStreet

		const hit: CrossingCompletionHit = {
			crossingID: row.crossing_id,
			firstStreet,
			secondStreet: row.other_name,
			secondKey: row.other_key,
			lat: row.latitude,
			lon: row.longitude,
			nodes: row.nodes,
		}

		const existing = deduped.get(row.other_key)

		if (!existing) {
			deduped.set(row.other_key, hit)

			continue
		}

		if (near) {
			const existingDist = haversine(near.lat, near.lon, existing.lat, existing.lon, "meters")
			const nextDist = haversine(near.lat, near.lon, hit.lat, hit.lon, "meters")

			if (nextDist < existingDist) {
				deduped.set(row.other_key, hit)
			}
		} else if (hit.nodes > existing.nodes) {
			deduped.set(row.other_key, hit)
		}
	}

	const results = [...deduped.values()]

	if (near) {
		results.sort(
			(a, b) =>
				haversine(near.lat, near.lon, a.lat, a.lon, "meters") - haversine(near.lat, near.lon, b.lat, b.lon, "meters")
		)
	} else {
		results.sort((a, b) => b.nodes - a.nodes || a.secondKey.localeCompare(b.secondKey))
	}

	return results.slice(0, limit)
}
