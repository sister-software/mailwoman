// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file SQLite implementation of core's `AddressPointLookup`.
 */

import type { AddressPointHit, AddressPointLookup, StreetCentroidHit, StreetMatchKind } from "@mailwoman/core/resolver"
import { allRows } from "@mailwoman/core/utils"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { haversine, shortCellToInt } from "@mailwoman/spatial"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { hasColumn, indexExists } from "@mailwoman/sqlite/introspection"
import { gridDisk, latLngToCell } from "@sister.software/h3"
import type { PathBuilderLike } from "path-ts"

import { type HouseNumberForm, houseNumberForms } from "#address/number-forms"
import type { AddressPointDatabase, AddressPointTable } from "#address/point/schema"
import {
	collectAlternateLocalities,
	fallbackUnitForBase,
	postcodeProbeForms,
	postcodesAgree,
	postcodeScopeKey,
	prepareStreetScopeIndexQueries,
	searchStreetScopeIndex,
	type StreetScopeIndexQueries,
} from "#address/point/scope-search"
import {
	normalizeHouseNumberForKey,
	type NameKey,
	type StreetKey,
	type StreetKeyRules,
	streetKeyRulesOf,
	streetKeyVariants,
	streetLocaleForSurface,
	stripArrondissement,
	type StreetLocale,
} from "#labels/street/normalize"
import { hasTable, layerSnapshotDate, prepareAll, type PreparedAll, prepareGet, type PreparedGet } from "#sqlite-utils"

/**
 * The columns this lookup reads, typed from the shared {@link AddressPointTable}
 * so a writer-side rename fails to compile here.
 */
type AddressPointRow = Pick<
	AddressPointTable,
	"lat" | "lon" | "source" | "release" | "locality_norm" | "postcode" | "source_record_id" | "external_ids"
>

/**
 * Row shape read by the bounding-box fallback.
 *
 * The fallback ranks non-unit rows ahead of unit siblings and breaks ties by distance to the resolved place.
 */
type AddressPointBboxRow = AddressPointRow & Pick<AddressPointTable, "unit">

/**
 * The baseline column list every legacy and current address-point table holds.
 *
 * Optional external-ID columns (`source_record_id`, `external_ids`) are appended
 * at open time when present in the database schema.
 */
const SELECT_COLS = "lat, lon, source, release, locality_norm, postcode"

function parseExternalIDs(raw: string | null | undefined): Record<string, string> | null {
	if (!raw) return null

	const parsed = tryParsingJSON<unknown>(raw)

	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null

	const entries: Array<[string, string]> = []

	for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
		if (typeof value === "string" && value.trim()) {
			entries.push([key, value.trim()])
		}
	}

	return entries.length ? Object.fromEntries(entries) : null
}

function normalizeUnitKey(unit: string | null | undefined): string | null {
	const trimmed = unit?.trim().toLowerCase().replaceAll(/\s+/g, " ")

	return trimmed || null
}

/**
 * Maximum number of candidate rows fetched inside one bounding-box probe
 * before scope filtering and distance ranking.
 */
const BBOX_CANDIDATE_LIMIT = 64

/**
 * H3 resolution stored in `address_point.h3_cell` by the layer sealing step.
 */
const ADDRESS_POINT_H3_RESOLUTION = 9

/**
 * Cell count of a hexagonal H3 1-ring (the center cell plus its six neighbors).
 */
const H3_RING_1_CELL_COUNT = 7

/**
 * Default search radius in meters when checking whether a street runs past a coordinate.
 */
const DEFAULT_STREET_NEAR_RADIUS_M = 200

/**
 * Maximum diagonal span in kilometers allowed for a street centroid aggregate.
 *
 * Prevents multi-city or corrupt point clusters from answering as one street.
 */
const MAX_STREET_CENTROID_SPAN_KM = 25

/**
 * Minimum reported uncertainty radius in meters for a street centroid derived from address points.
 */
const MIN_STREET_CENTROID_UNCERTAINTY_M = 50

interface StreetCentroidAggregateRow {
	lat: number | null
	lon: number | null
	min_lat: number | null
	max_lat: number | null
	min_lon: number | null
	max_lon: number | null
	places: number
	n: number
	with_postcode: number
	source: string | null
	release: string | null
}

/**
 * Finds an address point by exact normalized `(street, number)` within a postcode,
 * a locality, or a bounding box.
 *
 * Query normalization uses the extract's `streetLocale`, which must match the
 * locale the extract was built with.
 * Street matching is exact after normalization.
 *
 * Scopes are tried from most to least selective: postcode, locality, locality suffix, then bounding box.
 * When several rows match, any one of them can answer, because unit siblings share the building coordinate.
 */
export class AddressPointSqliteLookup<DB extends AddressPointDatabase = AddressPointDatabase>
	implements AddressPointLookup, Disposable
{
	readonly #db: DatabaseClient<DB>
	readonly #locale: StreetLocale
	readonly #rules: StreetKeyRules
	readonly #localityKeys: "full" | "abbreviated"
	readonly #localityLevel: "place" | "finest"
	readonly #sourceSnapshotDate: string | null
	readonly #byPostcode: PreparedGet<[postcode: string, street: StreetKey, number: string], AddressPointRow> | undefined
	readonly #byPostcodeUnit:
		| PreparedGet<[postcode: string, street: StreetKey, number: string, unit: string], AddressPointRow>
		| undefined
	readonly #byPostcodeLocality:
		| PreparedGet<[postcode: string, locality: NameKey, street: StreetKey, number: string], AddressPointRow>
		| undefined
	readonly #byPostcodeLocalityUnit:
		| PreparedGet<
				[postcode: string, locality: NameKey, street: StreetKey, number: string, unit: string],
				AddressPointRow
		  >
		| undefined
	/**
	 * This query counts the distinct stored localities that hold one (postcode, street, number) key.
	 * Unit siblings share a locality, so they count once.
	 */
	readonly #postcodeKeyPlaces:
		| PreparedGet<[postcode: string, street: StreetKey, number: string], { places: number }>
		| undefined
	readonly #byLocality: PreparedGet<[locality: NameKey, street: StreetKey, number: string], AddressPointRow> | undefined
	readonly #byLocalityUnit:
		| PreparedGet<[locality: NameKey, street: StreetKey, number: string, unit: string], AddressPointRow>
		| undefined
	/**
	 * This query matches the locality key by its suffix, for a `zh` query that gives the 鄉鎮市區 without its 縣市.
	 *
	 * The (street, number) index narrows the rows first, so the `LIKE` scans only rows that share the pair.
	 */
	readonly #byLocalityTail:
		| PreparedGet<[street: StreetKey, number: string, tailPattern: string], AddressPointRow>
		| undefined
	readonly #hasStreetIndex: boolean = false
	readonly #scopeIndex: StreetScopeIndexQueries | null = null
	readonly #byH3Street: ReturnType<DatabaseClient<DB>["prepare"]> | undefined
	readonly #byBbox:
		| PreparedAll<
				[street: StreetKey, number: string, minLat: number, maxLat: number, minLon: number, maxLon: number],
				AddressPointBboxRow
		  >
		| undefined
	readonly #centroidByPostcode:
		| PreparedGet<[postcode: string, street: StreetKey], StreetCentroidAggregateRow>
		| undefined
	readonly #centroidByPostcodeLocality:
		| PreparedGet<[postcode: string, locality: NameKey, street: StreetKey], StreetCentroidAggregateRow>
		| undefined
	readonly #centroidByLocality:
		| PreparedGet<[locality: NameKey, street: StreetKey], StreetCentroidAggregateRow>
		| undefined

	/**
	 * @param dbPath Extract path.
	 * @param opts.streetLocale The street-normalization locale the extract was built with.
	 * A mismatch makes every key miss.
	 * @param opts.localityKeys Whether the extract's `locality_norm` holds full place names.
	 * With `"abbreviated"`, a row's locality can select a row but never rejects one.
	 * The US situs extract uses NAD city fields.
	 * Some counties abbreviate them (`addi` for Addison).
	 * Other counties replace them with the parent town.
	 *
	 * @param opts.localityLevel The kind of place the extract stores in `locality_norm`.
	 * With `"place"`, `locality_norm` holds the place an address line gives, such as a BAN commune.
	 * With `"finest"`, `locality_norm` holds the finest place the source recorded.
	 * That place can be a part of the place the line gives.
	 * The OSM builder stores `addr:suburb` before `addr:city`, so
	 * `Teschener Weg 5, 14163 Berlin` is stored under `zehlendorf`.
	 *
	 * @param opts.cacheSizeKiB Optional SQLite page cache budget in KiB (`PRAGMA cache_size = -<KiB>`).
	 * Omit to keep SQLite's default page cache.
	 *
	 * @defaultValue The locale's own `localityKeys` rule.
	 * @defaultValue `"place"`
	 */
	constructor(
		dbPath: PathBuilderLike,
		opts: {
			streetLocale: StreetLocale
			localityKeys?: "full" | "abbreviated"
			localityLevel?: "place" | "finest"
			cacheSizeKiB?: number
		}
	) {
		this.#db = new DatabaseClient<DB>(dbPath, { readOnly: true })

		if (opts.cacheSizeKiB != null) {
			if (!Number.isInteger(opts.cacheSizeKiB) || opts.cacheSizeKiB < 1) {
				this.#db[Symbol.dispose]()

				throw new RangeError(
					`AddressPointSqliteLookup cacheSizeKiB must be a positive integer, got ${opts.cacheSizeKiB}`
				)
			}

			this.#db.exec(`PRAGMA cache_size = -${opts.cacheSizeKiB}`)
		}

		this.#locale = opts.streetLocale
		this.#rules = streetKeyRulesOf(opts.streetLocale)
		this.#localityKeys = opts.localityKeys ?? this.#rules.localityKeys
		this.#localityLevel = opts.localityLevel ?? "place"
		this.#sourceSnapshotDate = layerSnapshotDate(this.#db)

		// An extract without an `address_point` table, such as an interrupted build, makes every lookup miss.
		if (hasTable(this.#db, "address_point")) {
			const selectCols = [
				SELECT_COLS,
				...(hasColumn(this.#db, "address_point", "source_record_id") ? ["source_record_id"] : []),
				...(hasColumn(this.#db, "address_point", "external_ids") ? ["external_ids"] : []),
			].join(", ")

			this.#byPostcode = prepareGet(
				this.#db,
				`SELECT ${selectCols} FROM address_point
				 WHERE postcode = ? AND street_norm = ? AND number = ? ORDER BY unit IS NOT NULL LIMIT 1`
			)

			this.#byPostcodeUnit = prepareGet(
				this.#db,
				`SELECT ${selectCols} FROM address_point
				 WHERE postcode = ? AND street_norm = ? AND number = ? AND LOWER(TRIM(unit)) = ? LIMIT 1`
			)

			this.#byPostcodeLocality = prepareGet(
				this.#db,
				`SELECT ${selectCols} FROM address_point
				 WHERE postcode = ? AND locality_norm = ? AND street_norm = ? AND number = ? ORDER BY unit IS NOT NULL LIMIT 1`
			)

			this.#byPostcodeLocalityUnit = prepareGet(
				this.#db,
				`SELECT ${selectCols} FROM address_point
				 WHERE postcode = ? AND locality_norm = ? AND street_norm = ? AND number = ? AND LOWER(TRIM(unit)) = ? LIMIT 1`
			)

			this.#postcodeKeyPlaces = prepareGet(
				this.#db,
				`SELECT COUNT(DISTINCT locality_norm) AS places FROM address_point
				 WHERE postcode = ? AND street_norm = ? AND number = ?`
			)

			this.#byLocality = prepareGet(
				this.#db,
				`SELECT ${selectCols} FROM address_point
				 WHERE locality_norm = ? AND street_norm = ? AND number = ? ORDER BY unit IS NOT NULL LIMIT 1`
			)

			this.#byLocalityUnit = prepareGet(
				this.#db,
				`SELECT ${selectCols} FROM address_point
				 WHERE locality_norm = ? AND street_norm = ? AND number = ? AND LOWER(TRIM(unit)) = ? LIMIT 1`
			)

			this.#hasStreetIndex = indexExists(this.#db, "idx_ap_street")

			if (indexExists(this.#db, "idx_ap_h3")) {
				// The unary `+` keeps SQLite on `idx_ap_h3` rather than scanning a high-cardinality street name.
				this.#byH3Street = this.#db.prepare(
					"SELECT lat, lon FROM address_point WHERE h3_cell IN (?, ?, ?, ?, ?, ?, ?) AND +street_norm = ?"
				)
			}

			this.#byBbox = prepareAll(
				this.#db,
				`SELECT ${selectCols}, unit FROM address_point
				 WHERE street_norm = ? AND number = ? AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?
				 ORDER BY unit IS NOT NULL LIMIT ${BBOX_CANDIDATE_LIMIT}`
			)

			this.#byLocalityTail = prepareGet(
				this.#db,
				`SELECT ${selectCols} FROM address_point
				 WHERE street_norm = ? AND number = ? AND locality_norm LIKE ? LIMIT 1`
			)

			const centroidCols =
				"AVG(lat) AS lat, AVG(lon) AS lon, MIN(lat) AS min_lat, MAX(lat) AS max_lat, " +
				"MIN(lon) AS min_lon, MAX(lon) AS max_lon, COUNT(DISTINCT locality_norm) AS places, " +
				"COUNT(*) AS n, COUNT(NULLIF(postcode, '')) AS with_postcode, " +
				"MIN(source) AS source, MIN(release) AS release"

			this.#centroidByPostcode = prepareGet(
				this.#db,
				`SELECT ${centroidCols} FROM address_point WHERE postcode = ? AND street_norm = ?`
			)

			this.#centroidByPostcodeLocality = prepareGet(
				this.#db,
				`SELECT ${centroidCols} FROM address_point WHERE postcode = ? AND locality_norm = ? AND street_norm = ?`
			)

			this.#centroidByLocality = prepareGet(
				this.#db,
				`SELECT ${centroidCols} FROM address_point WHERE locality_norm = ? AND street_norm = ?`
			)

			this.#scopeIndex = prepareStreetScopeIndexQueries(this.#db)
		}
	}

	find(query: {
		street: string
		number: string
		unit?: string | null
		postcode?: string | null
		locality?: string | null
		localities?: readonly string[]
		region?: string | null
		subregion?: string | null
		near?: { lat: number; lon: number } | null
		bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
		extent?: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
	}): AddressPointHit | null {
		if (!this.#byPostcode || !this.#byLocality || !this.#byBbox) return null
		const number = normalizeHouseNumberForKey(query.number, this.#locale)

		if (!number) return null

		// A `zh` extract keys locality as 縣市 + 鄉鎮市區.
		// The parser or resolver tags 縣市 as `region` or `locality`, and 鄉鎮市區 as `subregion`.
		// The composed pair becomes the primary locality key, with bare `locality` as fallback.
		// A query with only the 鄉鎮市區 matches the stored key by its suffix.
		const scoped = this.#scopeQuery(query)

		// Step 1: exact / existing streetKeyVariants (zero overhead on exact hits).
		const surfaceLocale = streetLocaleForSurface(query.street, this.#locale)
		const variants = streetKeyVariants(query.street, surfaceLocale)

		let found: {
			row: AddressPointRow
			form: HouseNumberForm
			matchedStreet: StreetKey
			streetMatch: StreetMatchKind
		} | null = null

		for (let i = 0; i < variants.length; i++) {
			const streetNorm = variants[i]!
			const hit = this.#findForKey(streetNorm, number, scoped)

			if (hit) {
				found = { ...hit, matchedStreet: streetNorm, streetMatch: i === 0 ? "written" : "respelled" }

				break
			}
		}

		// Steps 2 & 3: canonical-alias and scoped 1-edit fuzzy recovery via `street_scope_index`.
		if (!found && this.#scopeIndex) {
			const postcodeScope = scoped.postcode ? postcodeScopeKey(scoped.postcode, this.#locale) : null
			const localityScope = scoped.locality ? this.#localityKey(scoped.locality) : null

			const recovered = searchStreetScopeIndex({
				queries: this.#scopeIndex,
				streetRaw: query.street,
				locale: surfaceLocale,
				tried: new Set(variants),
				postcodeScope,
				localityScope,
				probeInScope: (scopeKind, streetNorm) => this.#findForKeyInScope(scopeKind, streetNorm, number, scoped),
			})

			if (recovered) {
				found = {
					...recovered.hit,
					matchedStreet: recovered.matchedStreet,
					streetMatch: recovered.streetMatch,
				}
			}
		}

		// Step 4: retry alternate localities from `query.localities`, bilingual slash branches,
		// and `query.subregion` only after the primary scope missed, keeping postcode scope intact.
		if (!found) {
			const alternateLocalities = collectAlternateLocalities({
				primaryLocality: scoped.locality,
				...(scoped.localityKeys ? { triedKeys: scoped.localityKeys } : {}),
				...(query.localities ? { localities: query.localities } : {}),
				subregion: query.subregion,
				includeSubregion: !this.#rules.localityFromRegionAndSubregion,
				localityKey: (raw) => this.#localityKey(raw),
			})

			for (const altLocality of alternateLocalities) {
				const altScoped = { ...scoped, locality: altLocality, localityKeys: undefined, bbox: null, extent: null }

				for (let i = 0; i < variants.length; i++) {
					const streetNorm = variants[i]!
					const hit = this.#findForKeyInLocality(streetNorm, number, altScoped)

					if (hit) {
						found = { ...hit, matchedStreet: streetNorm, streetMatch: i === 0 ? "written" : "respelled" }

						break
					}
				}

				if (!found && this.#scopeIndex) {
					const localityScope = this.#localityKey(altLocality)

					const recovered = searchStreetScopeIndex({
						queries: this.#scopeIndex,
						streetRaw: query.street,
						locale: surfaceLocale,
						tried: new Set(variants),
						postcodeScope: null,
						localityScope,
						probeInScope: (scopeKind, streetNorm) => this.#findForKeyInScope(scopeKind, streetNorm, number, altScoped),
					})

					if (recovered) {
						found = {
							...recovered.hit,
							matchedStreet: recovered.matchedStreet,
							streetMatch: recovered.streetMatch,
						}
					}
				}

				if (found) break
			}
		}

		if (!found) return null

		const sourceRecordID = found.row.source_record_id?.trim() || null
		const externalIDs = parseExternalIDs(found.row.external_ids)

		return {
			lat: found.row.lat,
			lon: found.row.lon,
			source: found.row.source,
			release: found.row.release,
			...(this.#sourceSnapshotDate ? { sourceSnapshotDate: this.#sourceSnapshotDate } : {}),
			localityNorm: found.row.locality_norm || null,
			postcode: found.row.postcode || null,
			matchedNumber: found.form.number,
			numberMatch: found.form.match,
			matchedStreet: found.matchedStreet,
			streetMatch: found.streetMatch,
			...(sourceRecordID ? { sourceRecordID } : {}),
			...(externalIDs ? { externalIDs } : {}),
		}
	}

	#scopeQuery<
		T extends {
			locality?: string | null
			region?: string | null
			subregion?: string | null
		},
	>(query: T): T & { localityKeys?: readonly NameKey[]; localityTail?: NameKey } {
		if (!this.#rules.localityFromRegionAndSubregion) {
			return query
		}

		const loc = query.locality?.trim() || null
		const reg = query.region?.trim() || null
		const sub = query.subregion?.trim() || null
		const locKey = loc ? this.#localityKey(loc) : null
		const regKey = reg ? this.#localityKey(reg) : null
		const subKey = sub ? this.#localityKey(sub) : null

		const candidates: Array<{ raw: string; key: NameKey }> = []
		const seen = new Set<NameKey>()

		const push = (raw: string) => {
			const key = this.#localityKey(raw)

			if (!key || seen.has(key)) return

			seen.add(key)
			candidates.push({ raw, key })
		}

		if (loc && sub && locKey && subKey && !locKey.endsWith(subKey)) {
			push(`${loc}${sub}`)
		}

		if (reg && sub && regKey && subKey && !regKey.endsWith(subKey)) {
			push(`${reg}${sub}`)
		}

		if (reg && loc && regKey && locKey && !locKey.startsWith(regKey)) {
			push(`${reg}${loc}`)
		}

		if (loc) {
			push(loc)
		}

		if (candidates.length) {
			return {
				...query,
				locality: candidates[0]!.raw,
				localityKeys: candidates.map((candidate) => candidate.key),
			}
		}

		if (subKey) {
			return { ...query, localityTail: subKey }
		}

		return query
	}

	/**
	 * Probes one candidate street within a single scope (`postcode` or `locality`) using
	 * `houseNumberForms`, for Step 2 (`canonical-alias`) and Step 3 (`fuzzy-edit1`) confirmation.
	 */
	#findForKeyInScope(
		scopeKind: "postcode" | "locality",
		streetNorm: StreetKey,
		number: string,
		query: {
			street: string
			number: string
			unit?: string | null
			postcode?: string | null
			locality?: string | null
			localityKeys?: readonly NameKey[]
			localityTail?: NameKey
			near?: { lat: number; lon: number } | null
			bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
			extent?: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
		}
	): { row: AddressPointRow; form: HouseNumberForm } | null {
		for (const form of houseNumberForms(number, this.#locale)) {
			const probeQuery = this.#withBaseFallbackUnit(query, number, form)

			const row =
				scopeKind === "postcode"
					? this.#probePostcodeScope(streetNorm, form.number, probeQuery)
					: this.#probeLocalityScope(streetNorm, form.number, probeQuery)

			if (row) return { row, form }
		}

		return null
	}

	/**
	 * Probes an alternate locality candidate with postcode+locality agreement before locality-only.
	 *
	 * Refuses any row whose stored postcode contradicts `query.postcode`.
	 */
	#findForKeyInLocality(
		streetNorm: StreetKey,
		number: string,
		query: {
			unit?: string | null
			postcode?: string | null
			locality: string
		}
	): { row: AddressPointRow; form: HouseNumberForm } | null {
		const localityKey = this.#localityKey(query.locality)

		for (const form of houseNumberForms(number, this.#locale)) {
			const probeQuery = this.#withBaseFallbackUnit(query, number, form)
			const unitKey = normalizeUnitKey(probeQuery.unit)

			if (probeQuery.postcode) {
				for (const postcode of postcodeProbeForms(probeQuery.postcode, this.#locale)) {
					const row =
						(unitKey ? this.#byPostcodeLocalityUnit!(postcode, localityKey, streetNorm, form.number, unitKey) : null) ??
						this.#byPostcodeLocality!(postcode, localityKey, streetNorm, form.number)

					if (row && !this.#scopeContradicts(row, probeQuery)) {
						return { row, form }
					}
				}
			}

			const row = this.#probeLocalityScope(streetNorm, form.number, probeQuery)

			if (row) return { row, form }
		}

		return null
	}

	#withBaseFallbackUnit<T extends { unit?: string | null }>(query: T, number: string, form: HouseNumberForm): T {
		if (query.unit || form.match !== "base") return query

		const inferredUnit = fallbackUnitForBase(number, form.number)

		return inferredUnit ? { ...query, unit: inferredUnit } : query
	}

	#probePostcodeScope(
		streetNorm: StreetKey,
		number: string,
		query: {
			unit?: string | null
			postcode?: string | null
			locality?: string | null
			localityKeys?: readonly NameKey[]
			bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
		}
	): AddressPointRow | null {
		if (!query.postcode) return null

		const localityKeys = query.localityKeys ?? (query.locality ? [this.#localityKey(query.locality)] : [])
		const unitKey = normalizeUnitKey(query.unit)
		let heldBack: AddressPointRow | null = null

		for (const postcode of postcodeProbeForms(query.postcode, this.#locale)) {
			let agreeing: AddressPointRow | null = null

			for (const localityKey of localityKeys) {
				agreeing =
					(unitKey ? this.#byPostcodeLocalityUnit!(postcode, localityKey, streetNorm, number, unitKey) : null) ??
					this.#byPostcodeLocality!(postcode, localityKey, streetNorm, number)

				if (agreeing) break
			}

			const candidate =
				agreeing ??
				(unitKey ? this.#byPostcodeUnit!(postcode, streetNorm, number, unitKey) : null) ??
				this.#byPostcode!(postcode, streetNorm, number)

			if (candidate && !this.#scopeContradicts(candidate, query)) {
				return candidate
			}

			if (!heldBack && candidate && this.#isSublocalityRow(candidate, postcode, streetNorm, number, query.bbox)) {
				heldBack = candidate
			}
		}

		return heldBack
	}

	#probeLocalityScope(
		streetNorm: StreetKey,
		number: string,
		query: {
			unit?: string | null
			postcode?: string | null
			locality?: string | null
			localityKeys?: readonly NameKey[]
		}
	): AddressPointRow | null {
		const localityKeys = query.localityKeys ?? (query.locality ? [this.#localityKey(query.locality)] : [])

		if (!localityKeys.length) return null

		const unitKey = normalizeUnitKey(query.unit)

		for (const localityKey of localityKeys) {
			const candidate =
				(unitKey ? this.#byLocalityUnit!(localityKey, streetNorm, number, unitKey) : null) ??
				this.#byLocality!(localityKey, streetNorm, number)

			if (candidate && !this.#scopeContradicts(candidate, query)) {
				return candidate
			}
		}

		return null
	}

	/**
	 * Tries one normalized street key with the exact number, then fallback number forms.
	 * Each fallback runs only after the previous forms missed.
	 */
	#findForKey(
		streetNorm: StreetKey,
		number: string,
		query: {
			street: string
			number: string
			unit?: string | null
			postcode?: string | null
			locality?: string | null
			localityKeys?: readonly NameKey[]
			localityTail?: NameKey
			near?: { lat: number; lon: number } | null
			bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
			extent?: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
		}
	): { row: AddressPointRow; form: HouseNumberForm } | null {
		for (const form of houseNumberForms(number, this.#locale)) {
			const row = this.#probe(streetNorm, form.number, this.#withBaseFallbackUnit(query, number, form))

			if (row) return { row, form }
		}

		return null
	}

	/**
	 * Probes one (street, number) key by postcode, then locality, then locality suffix, then bounding box.
	 * Each scope runs only when the previous ones missed.
	 */
	#probe(
		streetNorm: StreetKey,
		number: string,
		query: {
			unit?: string | null
			postcode?: string | null
			locality?: string | null
			localityKeys?: readonly NameKey[]
			localityTail?: NameKey
			near?: { lat: number; lon: number } | null
			bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
			extent?: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
		}
	): AddressPointRow | null {
		let row: AddressPointRow | null = null
		// A postcode row stored under a different locality waits until the probe for the query's own locality misses.
		let heldBack: AddressPointRow | null = null
		const unitKey = normalizeUnitKey(query.unit)
		const localityKeys = query.localityKeys ?? (query.locality ? [this.#localityKey(query.locality)] : [])

		if (query.postcode) {
			// One postcode can cover several places with the same street and number,
			// so a row whose locality agrees with the query is tried first.
			// Probe both raw trimmed and compact normalized forms (`4413 ND` → `4413ND`).
			// The postcode-only row answers only if `#scopeContradicts` accepts it.
			for (const postcode of postcodeProbeForms(query.postcode, this.#locale)) {
				let agreeing: AddressPointRow | null = null

				for (const localityKey of localityKeys) {
					agreeing =
						(unitKey ? this.#byPostcodeLocalityUnit!(postcode, localityKey, streetNorm, number, unitKey) : null) ??
						this.#byPostcodeLocality!(postcode, localityKey, streetNorm, number)

					if (agreeing) break
				}

				const candidate =
					agreeing ??
					(unitKey ? this.#byPostcodeUnit!(postcode, streetNorm, number, unitKey) : null) ??
					this.#byPostcode!(postcode, streetNorm, number)

				if (candidate && !this.#scopeContradicts(candidate, query)) {
					row = candidate

					break
				}

				if (!heldBack && candidate && this.#isSublocalityRow(candidate, postcode, streetNorm, number, query.bbox)) {
					heldBack = candidate
				}
			}
		}

		if (!row && localityKeys.length) {
			for (const localityKey of localityKeys) {
				row =
					(unitKey ? this.#byLocalityUnit!(localityKey, streetNorm, number, unitKey) : null) ??
					this.#byLocality!(localityKey, streetNorm, number)

				if (row) break
			}
		}

		if (!row && query.localityTail && this.#byLocalityTail) {
			// A Han key contains no `%` or `_`, so the pattern matches a literal suffix.
			row = this.#byLocalityTail(streetNorm, number, `%${query.localityTail}`)
		}

		if (!row && heldBack) {
			row = heldBack
		}

		// The bounding box serves extracts whose points have no postcode or locality, such as OSM.
		// A database without the street index skips this search, because each miss would scan the whole table.
		if (!row && query.bbox && this.#hasStreetIndex) {
			const b = query.bbox
			const candidates = this.#byBbox!(streetNorm, number, b.minLat, b.maxLat, b.minLon, b.maxLon)

			const eligible = candidates.filter((candidate) => {
				// A row with its own scope that the scoped probes missed is a different address in the same box.
				if (this.#scopeContradicts(candidate, query)) return false

				// A blank-scope row states neither postcode nor locality.
				// The `query.extent` check prevents postcode-radius widening from admitting
				// a namesake row from another place.
				const blankScope = !candidate.postcode && !candidate.locality_norm

				if (blankScope && query.extent && !latLonBoundsContain(query.extent, candidate.lat, candidate.lon)) {
					return false
				}

				return true
			})

			if (eligible.length) {
				const anchorBox = query.extent ?? b

				const anchor = query.near ?? {
					lat: (anchorBox.minLat + anchorBox.maxLat) / 2,
					lon: (anchorBox.minLon + anchorBox.maxLon) / 2,
				}

				const cosLat = Math.cos((anchor.lat * Math.PI) / 180)

				eligible.sort((left, right) => {
					if (unitKey) {
						const leftMatches = Number(normalizeUnitKey(left.unit) === unitKey)
						const rightMatches = Number(normalizeUnitKey(right.unit) === unitKey)

						if (leftMatches !== rightMatches) return rightMatches - leftMatches
					}

					const unitDelta = Number(left.unit != null) - Number(right.unit != null)

					if (unitDelta !== 0) return unitDelta

					const leftDistSq = (left.lat - anchor.lat) ** 2 + ((left.lon - anchor.lon) * cosLat) ** 2
					const rightDistSq = (right.lat - anchor.lat) ** 2 + ((right.lon - anchor.lon) * cosLat) ** 2

					return leftDistSq - rightDistSq
				})

				row = eligible[0] ?? null
			}
		}

		return row
	}

	/**
	 * Folds the query's locality the way the extract's builder folded `locality_norm`.
	 *
	 * FR extracts key arrondissements at the base city, so "Paris 13e Arrondissement"
	 * and "Paris" produce the same key.
	 */
	#localityKey(locality: string): NameKey {
		const key = this.#rules.localityKey(locality)

		return this.#rules.arrondissementAtBaseCity ? stripArrondissement(key) : key
	}

	/**
	 * Returns whether the row's own postcode or locality differs from the query's.
	 *
	 * A row field that's empty never contradicts.
	 * The locality is compared only when the extract's `localityKeys` is `"full"`,
	 * because abbreviated keys would reject correct rows.
	 *
	 * Two locality keys agree when they're equal or when one is the leading words of the other.
	 * A German disambiguated name such as `Lauta b Hoyerswerda` or `Freiberg Sachs` begins with the place
	 * name that OSM's `addr:city` records, and a word boundary keeps `lauta` apart from `lautabach`.
	 *
	 * Han locality keys contain no spaces between city and district.
	 * Under `han` morphology, a prefix of at least two characters agrees directly
	 * (such as `台北市` against `台北市信義區`).
	 */
	#scopeContradicts(row: AddressPointRow, query: { postcode?: string | null; locality?: string | null }): boolean {
		if (query.postcode && row.postcode && !postcodesAgree(row.postcode, query.postcode, this.#locale)) return true

		if (this.#localityKeys === "full" && query.locality && row.locality_norm) {
			const queryKey = this.#localityKey(query.locality)

			const [shorter, longer] =
				row.locality_norm.length <= queryKey.length ? [row.locality_norm, queryKey] : [queryKey, row.locality_norm]

			const prefixAgrees =
				this.#rules.canonicalMorphology === "han"
					? shorter.length >= 2 && longer.startsWith(shorter)
					: longer.startsWith(`${shorter} `)

			return shorter !== longer && !prefixAgrees
		}

		return false
	}

	/**
	 * Returns whether a postcode row stored under a different locality lies in a part of the queried place.
	 *
	 * Only an extract whose `localityLevel` is `"finest"` can store a part of a place.
	 * In a `"place"` extract, a different stored locality is a different place.
	 *
	 * In a `"finest"` extract, the row is accepted as part of the queried place when two conditions hold.
	 *
	 * No other stored locality holds the same (postcode, street, number) key.
	 * When the caller supplies the box around the query's resolved locality, the row lies inside it.
	 *
	 * The caller probes the query's own locality before it uses this row.
	 * A postcode key that two places share therefore still answers the place the query gives.
	 */
	#isSublocalityRow(
		row: AddressPointRow,
		postcode: string,
		streetNorm: StreetKey,
		number: string,
		bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null
	): boolean {
		if (this.#localityLevel !== "finest") return false

		if (row.postcode && !postcodesAgree(row.postcode, postcode, this.#locale)) return false

		if ((this.#postcodeKeyPlaces?.(postcode, streetNorm, number)?.places ?? 0) !== 1) return false

		if (!bbox) return true

		return latLonBoundsContain(bbox, row.lat, row.lon)
	}

	/**
	 * Reports whether `query.street` sits within `query.radiusM` m of the point.
	 *
	 * Returns `false` when the extract lacks `idx_ap_h3`.
	 * An unindexed database therefore never falls back to a table scan.
	 */
	hasStreetNear(query: { street: string; lat: number; lon: number; radiusM?: number }): boolean {
		if (!this.#byH3Street) return false

		const radiusM = query.radiusM ?? DEFAULT_STREET_NEAR_RADIUS_M
		const disk = gridDisk(latLngToCell(query.lat, query.lon, ADDRESS_POINT_H3_RESOLUTION), 1).map(shortCellToInt)

		if (!disk.length) return false

		// A 1-ring around a pentagon holds 6 cells rather than 7.
		// The loop pads with the center cell so one prepared statement serves every query.
		while (disk.length < H3_RING_1_CELL_COUNT) {
			disk.push(disk[0]!)
		}

		for (const streetNorm of streetKeyVariants(query.street, streetLocaleForSurface(query.street, this.#locale))) {
			const rows = allRows<{ lat: number; lon: number }>(
				this.#byH3Street,
				disk[0]!,
				disk[1]!,
				disk[2]!,
				disk[3]!,
				disk[4]!,
				disk[5]!,
				disk[6]!,
				streetNorm
			)

			if (rows.some((row) => haversine(query.lat, query.lon, row.lat, row.lon) * 1000 <= radiusM)) {
				return true
			}
		}

		return false
	}

	/**
	 * Aggregates a street-tier centroid inside `postcode` or `locality`.
	 *
	 * When `postcode` is given, only rows in that postcode are eligible unless the matched
	 * locality rows store no postcodes at all (as in postcode-less national registers).
	 * Returns `null` when no rows match or the span exceeds {@link MAX_STREET_CENTROID_SPAN_KM}.
	 */
	findStreetCentroid(query: {
		street: string
		postcode?: string
		locality?: string
		region?: string | null
		subregion?: string | null
	}): StreetCentroidHit | null {
		if (!this.#centroidByPostcode || !this.#centroidByPostcodeLocality || !this.#centroidByLocality) return null

		const postcodeRaw = query.postcode?.trim() || null
		const explicitLocality = query.locality?.trim() || null
		const regionRaw = query.region?.trim() || null
		const subregionRaw = query.subregion?.trim() || null

		const composedLocality =
			this.#rules.localityFromRegionAndSubregion && !explicitLocality && regionRaw && subregionRaw
				? `${regionRaw}${subregionRaw}`
				: null

		const localityRaw = explicitLocality ?? composedLocality

		if (!postcodeRaw && !localityRaw) return null

		const surfaceLocale = streetLocaleForSurface(query.street, this.#locale)
		const variants = streetKeyVariants(query.street, surfaceLocale)
		const localityKey = localityRaw ? this.#localityKey(localityRaw) : null

		for (const streetNorm of variants) {
			let aggregate: StreetCentroidAggregateRow | null = null

			if (postcodeRaw) {
				for (const postcode of postcodeProbeForms(postcodeRaw, this.#locale)) {
					const byBoth = localityKey ? this.#centroidByPostcodeLocality(postcode, localityKey, streetNorm) : null

					if (byBoth && byBoth.n > 0) {
						aggregate = byBoth

						break
					}

					const byPC = this.#centroidByPostcode(postcode, streetNorm)

					if (
						byPC &&
						byPC.n > 0 &&
						(!localityKey ||
							this.#localityKeys === "abbreviated" ||
							(this.#localityLevel === "finest" && byPC.places <= 1))
					) {
						aggregate = byPC

						break
					}
				}
			}

			if (!aggregate && localityKey) {
				const byLoc = this.#centroidByLocality(localityKey, streetNorm)

				if (byLoc && byLoc.n > 0 && (!postcodeRaw || byLoc.with_postcode === 0)) {
					aggregate = byLoc
				}
			}

			if (!aggregate || aggregate.n <= 0) continue

			const { lat, lon, min_lat: minLat, max_lat: maxLat, min_lon: minLon, max_lon: maxLon } = aggregate

			if (lat == null || lon == null || minLat == null || maxLat == null || minLon == null || maxLon == null) continue

			const spanKm = haversine(minLat, minLon, maxLat, maxLon)

			if (spanKm > MAX_STREET_CENTROID_SPAN_KM) continue

			return {
				lat,
				lon,
				uncertaintyM: Math.max(MIN_STREET_CENTROID_UNCERTAINTY_M, Math.round((spanKm * 1000) / 2)),
				source: aggregate.source ?? "",
				release: aggregate.release ?? "",
				...(this.#sourceSnapshotDate ? { sourceSnapshotDate: this.#sourceSnapshotDate } : {}),
			}
		}

		return null
	}

	[Symbol.dispose](): void {
		this.#db[Symbol.dispose]()
	}
}
