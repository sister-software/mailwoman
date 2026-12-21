// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The resolver's address-point tier, answered from an address layer's `lookup.db`
 *   through `AddressKeyLookup` and ranked by publisher, placement, and distance.
 */

import { memoizeResettable } from "@mailwoman/core/async/memoize"
import type {
	AddressLifecycleStatus,
	AddressPointCandidate,
	AddressPointHit,
	AddressPointLookup,
	NumberMatchKind,
	StreetCentroidHit,
	StreetMatchKind,
} from "@mailwoman/core/resolver"
import { parseJSONStrict, tryParsingJSON } from "@mailwoman/core/values/json"
import { type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import {
	type AddressKeyHit,
	AddressKeyLevel,
	AddressKeyLookup,
	type AddressStatementRunner,
	DEFAULT_ADDRESS_KEY_ROW_CAP,
	MDU_ADDRESS_KEY_ROW_CAP,
} from "#address/keys/lookup"
import { addressPostcodeKey } from "#address/keys/postcode"
import {
	type AddressHitDetail,
	type AddressSourceInfo,
	rankAddressKeyHits,
	type RankedAddressResult,
} from "#address/keys/ranking"
import { streetLocaleForCountry } from "#labels/street/locale"
import { normalizeLocalityForKey, normalizeStreetForKey, streetKeyRulesOf } from "#labels/street/normalize"

/**
 * Either an already-open `detail.db` statement runner or a lazy opener invoked only when
 * multiple candidates need `unit`/`placement` ranking or a region hit needs scope verification.
 */
export type DetailRunnerSource = AddressStatementRunner | (() => Promise<AddressStatementRunner | null>) | null

/**
 * Options for {@linkcode AddressKeyPointLookup}.
 */
export interface AddressKeyPointLookupOptions {
	country: string
	detail?: DetailRunnerSource
	rowCap?: number
	/**
	 * Optional publisher-rank override (lower numbers rank first).
	 */
	sourceRank?: (source: AddressSourceInfo) => number
}

/**
 * Full ranked answer returned by {@linkcode AddressKeyPointLookup.findRanked}.
 */
export interface AddressKeyPointRankedAnswer extends RankedAddressResult {
	level: AddressKeyLevel
	release: string
	sourceSnapshotDate: string | null
	matchedNumber: string
	numberMatch: NumberMatchKind
	matchedStreet: string
	streetMatch: StreetMatchKind
	matchedStatus?: AddressLifecycleStatus
	currentStreet?: string
}

/**
 * One house-number + street prefix completion from `lookup.db`.
 */
export interface AddressPrefixHit {
	number: string
	street: string
	lat: number
	lon: number
	source: string
	postcode?: string
	locality?: string
}

/**
 * Query for scoped address-layer prefix autocomplete (`"1600 Penn..."`, `"10 Down..."`).
 */
export interface AddressPrefixQuery {
	houseNumber: string
	streetPrefix: string
	postcode?: string | null
	locality?: string | null
	placeIDs?: readonly number[]
	near?: { lat: number; lon: number }
	limit?: number
}

function collectQueryLocalities(
	query: {
		locality?: string | null
		localities?: readonly string[]
		region?: string | null
		subregion?: string | null
	},
	country: string
): string[] {
	const result: string[] = []
	const seen = new Set<string>()

	const push = (value: string | null | undefined) => {
		const trimmed = value?.trim()

		if (!trimmed || seen.has(trimmed)) return

		seen.add(trimmed)
		result.push(trimmed)
	}

	if (streetKeyRulesOf(streetLocaleForCountry(country)).localityFromRegionAndSubregion) {
		const loc = query.locality?.trim() || null
		const reg = query.region?.trim() || null
		const sub = query.subregion?.trim() || null

		if (loc && sub && !loc.endsWith(sub)) {
			push(`${loc}${sub}`)
		}

		if (reg && sub && !reg.endsWith(sub)) {
			push(`${reg}${sub}`)
		}

		if (reg && loc && !loc.startsWith(reg)) {
			push(`${reg}${loc}`)
		}
	}

	push(query.locality)

	for (const value of query.localities ?? []) {
		push(value)
	}

	return result
}

function resolveNearPoint(
	query: Pick<Parameters<AddressPointLookup["find"]>[0], "near" | "bbox" | "extent">
): { lat: number; lon: number } | null {
	if (query.near) return query.near

	const box = query.extent ?? query.bbox

	if (!box) return null

	return {
		lat: (box.minLat + box.maxLat) / 2,
		lon: (box.minLon + box.maxLon) / 2,
	}
}

/**
 * An {@link AddressPointLookup} over one region's `lookup.db`.
 *
 * A postcode, locality, place, or subregion key answers by ranking every candidate
 * row under the key (base building over sub-unit, publisher rank from `source`,
 * `placement` from `detail.db`, then distance to the resolved place) and reporting
 * all candidates alongside cross-source disagreement.
 *
 * A region key matches a street and number anywhere in the file.
 * It answers only with rows inside the box the resolver passes around the resolved
 * locality whose `detail.db` record states no postcode and no locality.
 *
 * With no box, or with no `detail.db` to read, a region key doesn't answer.
 */
export class AddressKeyPointLookup implements AddressPointLookup {
	readonly #country: string
	readonly #runner: AddressStatementRunner
	readonly #detailSource: DetailRunnerSource
	readonly #lookup: AddressKeyLookup
	readonly #sourceRank: ((source: AddressSourceInfo) => number) | undefined

	/**
	 * The `source` table, read once.
	 * A failed read is retried by the next lookup.
	 */
	readonly #sources = memoizeResettable(() =>
		this.#runner
			.query<{
				source_id: number
				name: string
				authority: string | null
				has_external_ids?: number | null
			}>("SELECT * FROM source", [])
			.then(
				(rows) =>
					new Map<number, AddressSourceInfo>(
						rows.map((row) => [
							Number(row.source_id),
							{
								sourceID: Number(row.source_id),
								name: String(row.name),
								authority: row.authority == null ? null : String(row.authority),
								...(Number(row.has_external_ids ?? 0) === 1 ? { hasExternalIDs: true } : {}),
							},
						])
					)
			)
	)

	/**
	 * The layer release version and optional snapshot date from `layer_manifest`, read once.
	 * A failed read is retried by the next lookup.
	 */
	readonly #manifestProvenance = memoizeResettable(() =>
		this.#runner
			.query<{ version?: unknown; source_snapshot_date?: unknown }>("SELECT * FROM layer_manifest LIMIT 1", [])
			.then((rows) => {
				const row = rows[0]
				const version = typeof row?.version === "string" && row.version.trim() ? row.version.trim() : null

				if (!version) throw new Error("lookup.db holds no layer_manifest version")

				const rawSnapshotDate = row?.source_snapshot_date

				const sourceSnapshotDate =
					typeof rawSnapshotDate === "string" && rawSnapshotDate.trim() ? rawSnapshotDate.trim() : null

				return { release: version, sourceSnapshotDate }
			})
	)

	/**
	 * Lazily resolves the `detail.db` runner on first need, caching the opened handle.
	 */
	readonly #openDetail = memoizeResettable(async (): Promise<AddressStatementRunner | null> => {
		if (!this.#detailSource) return null

		if (typeof this.#detailSource === "function") {
			return this.#detailSource()
		}

		return this.#detailSource
	})

	/**
	 * Checks once per opened `detail.db` handle whether optional `external_ids` and `certified`
	 * columns exist so legacy sealed `detail.db` artifacts keep answering without throwing.
	 */
	readonly #detailOptionalColumns = memoizeResettable(
		async (): Promise<{ externalIDs: boolean; certified: boolean }> => {
			const detail = await this.#openDetail()

			if (!detail) return { externalIDs: false, certified: false }

			const rows = await detail.query<{ name: string }>("SELECT name FROM pragma_table_info('address')", [])
			const names = new Set(rows.map((row) => String(row.name)))

			return {
				externalIDs: names.has("external_ids"),
				certified: names.has("certified"),
			}
		}
	)

	async #queryDetailRows(
		detail: AddressStatementRunner,
		addressIDs: readonly number[],
		includeScopeFields: boolean
	): Promise<RawDetailRow[]> {
		if (!addressIDs.length) return []

		const optionalCols = await this.#detailOptionalColumns()

		const columns = [
			"address_id",
			"source_record_id",
			"unit",
			"placement",
			"names",
			...(includeScopeFields ? ["postcode"] : []),
			...(optionalCols.externalIDs ? ["external_ids"] : []),
			...(optionalCols.certified ? ["certified"] : []),
		].join(", ")

		const results: RawDetailRow[] = []

		for (let offset = 0; offset < addressIDs.length; offset += DETAIL_ID_BATCH_SIZE) {
			const batch = addressIDs.slice(offset, offset + DETAIL_ID_BATCH_SIZE)
			const placeholders = batch.map(() => "?").join(", ")

			const rows = await detail.query<RawDetailRow>(
				`SELECT ${columns} FROM address WHERE address_id IN (${placeholders})`,
				batch
			)

			results.push(...rows)
		}

		return results
	}

	constructor(runner: AddressStatementRunner, options: AddressKeyPointLookupOptions) {
		this.#country = options.country.toUpperCase()
		this.#runner = runner
		this.#detailSource = options.detail ?? null
		this.#sourceRank = options.sourceRank

		this.#lookup = new AddressKeyLookup(runner, {
			country: options.country,
			...(options.rowCap != null ? { rowCap: options.rowCap } : {}),
		})
	}

	/**
	 * Filters region-key rows to those whose `detail.db` record states no postcode
	 * and no locality, paired with the detail rows read for ranking.
	 */
	async #unscopedRows(
		candidates: readonly AddressKeyHit[]
	): Promise<{ hits: AddressKeyHit[]; details: Map<number, AddressHitDetail> }> {
		if (!candidates.length) return { hits: [], details: new Map() }

		const detail = await this.#openDetail()

		if (!detail) return { hits: [], details: new Map() }

		const rows = await this.#queryDetailRows(
			detail,
			candidates.map((candidate) => candidate.addressID),
			true
		)

		const rowByID = new Map(rows.map((row) => [Number(row.address_id), row]))
		const eligible: AddressKeyHit[] = []
		const details = new Map<number, AddressHitDetail>()

		for (const candidate of candidates) {
			const row = rowByID.get(candidate.addressID)

			if (!row) throw new Error(`detail.db holds no address ${candidate.addressID} for a lookup.db key row`)

			const statesLocality = parseJSONStrict<Array<{ level: string }>>(row.names).some(
				(name) => name.level === "locality" || name.level === "dependent_locality"
			)

			if (!row.postcode && !statesLocality) {
				eligible.push(candidate)
				details.set(candidate.addressID, toAddressHitDetail(row))
			}
		}

		return { hits: eligible, details }
	}

	/**
	 * Every region-key row inside `bounds` whose `detail.db` record states no postcode
	 * and no locality, paired with the detail rows read for ranking.
	 */
	async #unscopedInside(
		hits: readonly AddressKeyHit[],
		bounds: LatLonBounds
	): Promise<{ hits: AddressKeyHit[]; details: Map<number, AddressHitDetail> }> {
		const inside = hits.filter((candidate) => latLonBoundsContain(bounds, candidate.lat, candidate.lon))

		return this.#unscopedRows(inside)
	}

	/**
	 * Recovers unscoped region-key rows outside a tight locality extent when no postcode was stated.
	 *
	 * First checks a narrow edge buffer around `extent` for urban-edge points outside a tight gazetteer box.
	 * When that misses and `lookup.db` holds zero rows under the queried locality names and place IDs,
	 * checks unscoped rows within {@link UNINDEXED_PLACE_RADIUS_KM} that form one compact cluster.
	 */
	async #unscopedNearExtent(
		hits: readonly AddressKeyHit[],
		extent: LatLonBounds,
		near: { lat: number; lon: number },
		localities: readonly string[],
		placeIDs: readonly number[] | undefined
	): Promise<{ hits: AddressKeyHit[]; details: Map<number, AddressHitDetail> }> {
		const edgeCandidates = hits.filter(
			(candidate) => distanceToBoundsKm(extent, candidate.lat, candidate.lon) <= EXTENT_EDGE_BUFFER_KM
		)

		if (edgeCandidates.length) {
			const edgeScoped = await this.#unscopedRows(edgeCandidates)

			if (edgeScoped.hits.length && maxHitSpreadKm(edgeScoped.hits) <= MAX_UNSCOPED_CLUSTER_SPREAD_KM) {
				return edgeScoped
			}
		}

		if (!localities.length && !placeIDs?.length) return { hits: [], details: new Map() }

		const nearbyCandidates = hits.filter(
			(candidate) => haversine(near.lat, near.lon, candidate.lat, candidate.lon) <= UNINDEXED_PLACE_RADIUS_KM
		)

		if (!nearbyCandidates.length) return { hits: [], details: new Map() }

		const hasScoped = await this.#lookup.hasScopedRows({
			localities,
			...(placeIDs?.length ? { placeIDs } : {}),
		})

		if (hasScoped) return { hits: [], details: new Map() }

		const nearbyScoped = await this.#unscopedRows(nearbyCandidates)

		if (!nearbyScoped.hits.length || maxHitSpreadKm(nearbyScoped.hits) > MAX_UNSCOPED_CLUSTER_SPREAD_KM) {
			return { hits: [], details: new Map() }
		}

		return nearbyScoped
	}

	/**
	 * Reads per-hit details from `detail.db` in chunked queries.
	 *
	 * Default single-hit matches on sources without external IDs skip `detail.db`.
	 */
	async #readDetails(hits: readonly AddressKeyHit[], forceDetail = false): Promise<Map<number, AddressHitDetail>> {
		if (!forceDetail && hits.length <= 1) return new Map()

		if (!hits.length) return new Map()

		const detail = await this.#openDetail()

		if (!detail) return new Map()

		const rows = await this.#queryDetailRows(
			detail,
			hits.map((hit) => hit.addressID),
			false
		)

		return new Map(rows.map((row) => [Number(row.address_id), toAddressHitDetail(row)]))
	}

	/**
	 * Checks whether a postcode-level match in a multi-municipality postcode contradicts
	 * every queried locality in `detail.db`, and recovers the matching `key_locality` rows
	 * when those rows record either a matching postcode or no postcode tag.
	 */
	async #resolvePostcodeLocalityConflict(
		queryPostcode: string | null | undefined,
		localities: readonly string[],
		matchedStreet: string,
		matchedNumber: string,
		postcodeHits: readonly AddressKeyHit[],
		rowCap: number
	): Promise<{
		level: AddressKeyLevel
		hits: readonly AddressKeyHit[]
		details: Map<number, AddressHitDetail>
	} | null> {
		const detail = await this.#openDetail()

		if (!detail) return null

		const rows = await this.#queryDetailRows(
			detail,
			postcodeHits.map((hit) => hit.addressID),
			false
		)

		const queriedKeys = new Set(localities.map((value) => normalizeLocalityForKey(value)).filter((key) => key.length))

		if (!queriedKeys.size) return null

		const reusedDetails = new Map<number, AddressHitDetail>()
		let anyCompatible = false

		for (const row of rows) {
			reusedDetails.set(Number(row.address_id), toAddressHitDetail(row))

			const localityNames = parseJSONStrict<Array<{ level: string; value?: string }>>(row.names).filter(
				(name) => name.level === "locality" || name.level === "dependent_locality"
			)

			if (!localityNames.length) {
				anyCompatible = true

				continue
			}

			for (const name of localityNames) {
				const key = normalizeLocalityForKey(name.value ?? "")

				if (key && localityKeysAgree(queriedKeys, key)) {
					anyCompatible = true

					break
				}
			}
		}

		if (anyCompatible) {
			return { level: AddressKeyLevel.Postcode, hits: postcodeHits, details: reusedDetails }
		}

		const localityHits = await this.#lookup.findInLocalities(localities, matchedStreet, matchedNumber, rowCap)

		if (!localityHits.length) {
			return { level: AddressKeyLevel.Postcode, hits: postcodeHits, details: reusedDetails }
		}

		const locRows = await this.#queryDetailRows(
			detail,
			localityHits.map((hit) => hit.addressID),
			true
		)

		const queriedPostcodeKey = addressPostcodeKey(this.#country, queryPostcode)
		const locRowByID = new Map(locRows.map((row) => [Number(row.address_id), row]))
		const compatibleLocHits: AddressKeyHit[] = []
		const locDetails = new Map<number, AddressHitDetail>()

		for (const hit of localityHits) {
			const row = locRowByID.get(hit.addressID)

			if (!row) continue

			const rowPostcodeKey = addressPostcodeKey(this.#country, row.postcode)

			if (rowPostcodeKey && queriedPostcodeKey && rowPostcodeKey !== queriedPostcodeKey) continue

			compatibleLocHits.push(hit)
			locDetails.set(hit.addressID, toAddressHitDetail(row))
		}

		if (compatibleLocHits.length) {
			return { level: AddressKeyLevel.Locality, hits: compatibleLocHits, details: locDetails }
		}

		return { level: AddressKeyLevel.Postcode, hits: postcodeHits, details: reusedDetails }
	}

	/**
	 * Runs the keyed lookup and returns every ranked candidate row with the chosen
	 * row marked, or `null` when no eligible row answers.
	 */
	async findRanked(query: Parameters<AddressPointLookup["find"]>[0]): Promise<AddressKeyPointRankedAnswer | null> {
		const localities = collectQueryLocalities(query, this.#country)
		const near = resolveNearPoint(query)
		const requestedUnit = query.unit?.trim() ? query.unit.trim() : null

		const effectiveCap =
			requestedUnit != null ? Math.max(this.#lookup.rowCap, MDU_ADDRESS_KEY_ROW_CAP) : this.#lookup.rowCap

		const answer = await this.#lookup.find({
			street: query.street,
			number: query.number,
			...(requestedUnit != null ? { unit: requestedUnit } : {}),
			postcode: query.postcode ?? null,
			localities,
			...(query.placeIDs?.length ? { placeIDs: query.placeIDs } : {}),
			subregion: query.subregion ?? null,
		})

		if (!answer) return null

		const [sources, manifest] = await Promise.all([this.#sources(), this.#manifestProvenance()])
		const anySourceHasExternalIDs = answer.hits.some((hit) => sources.get(hit.sourceID)?.hasExternalIDs === true)

		let level = answer.level
		let eligibleHits: readonly AddressKeyHit[]
		let details: Map<number, AddressHitDetail>

		const forceDetail = Boolean(
			query.includePositions || query.positionPreference != null || requestedUnit != null || anySourceHasExternalIDs
		)

		if (answer.level === AddressKeyLevel.Region) {
			const bounds = query.extent ?? query.bbox

			if (!bounds) return null

			const scoped = await this.#unscopedInside(answer.hits, bounds)

			if (scoped.hits.length) {
				eligibleHits = scoped.hits
				details = scoped.details
			} else if (!query.postcode?.trim() && query.extent && near) {
				const expanded = await this.#unscopedNearExtent(answer.hits, query.extent, near, localities, query.placeIDs)

				eligibleHits = expanded.hits
				details = expanded.details
			} else {
				eligibleHits = []
				details = new Map()
			}
		} else if (
			answer.level === AddressKeyLevel.Postcode &&
			localities.length &&
			(answer.hits.length > 1 || (near != null && minHitDistanceKm(answer.hits, near) > POSTCODE_LOCALITY_CHECK_KM))
		) {
			const resolved = await this.#resolvePostcodeLocalityConflict(
				query.postcode,
				localities,
				answer.matchedStreet,
				answer.matchedNumber,
				answer.hits,
				effectiveCap
			)

			if (resolved) {
				level = resolved.level
				eligibleHits = resolved.hits
				details = resolved.details
			} else {
				eligibleHits = answer.hits
				details = await this.#readDetails(answer.hits, forceDetail)
			}
		} else {
			eligibleHits = answer.hits
			details = await this.#readDetails(answer.hits, forceDetail)
		}

		// When a base-building query (no unit stated) hits `rowCap` and every fetched row is a sub-unit
		// of an MDU tower, expand once to locate a base-building row (`unit IS NULL`) past `rowCap`.
		if (
			requestedUnit == null &&
			level !== AddressKeyLevel.Region &&
			eligibleHits.length >= this.#lookup.rowCap &&
			details.size &&
			eligibleHits.every((hit) => Boolean(details.get(hit.addressID)?.unit?.trim()))
		) {
			const expandedHits = await this.#lookup.findByExactKey(
				level,
				answer.scopeValue ?? null,
				answer.matchedStreet,
				answer.matchedNumber,
				MDU_ADDRESS_KEY_ROW_CAP
			)

			if (expandedHits.length > eligibleHits.length) {
				eligibleHits = expandedHits
				details = await this.#readDetails(expandedHits, true)
			}
		}

		if (!eligibleHits.length) return null

		const ranked = rankAddressKeyHits(eligibleHits, {
			sources,
			details,
			near,
			...(this.#sourceRank ? { sourceRank: this.#sourceRank } : {}),
			...(query.positionPreference ? { positionPreference: query.positionPreference } : {}),
			...(requestedUnit != null ? { requestedUnit } : {}),
		})

		return {
			...ranked,
			level,
			release: manifest.release,
			sourceSnapshotDate: manifest.sourceSnapshotDate,
			matchedNumber: answer.matchedNumber,
			numberMatch: answer.numberMatch,
			matchedStreet: answer.matchedStreet,
			streetMatch: answer.streetMatch,
			...(answer.matchedStatus != null ? { matchedStatus: answer.matchedStatus } : {}),
			...(answer.currentStreet != null ? { currentStreet: answer.currentStreet } : {}),
		}
	}

	async find(query: Parameters<AddressPointLookup["find"]>[0]): Promise<AddressPointHit | null> {
		const ranked = await this.findRanked(query)

		if (!ranked) return null

		const { chosen, candidates, sourceDisagreementM } = ranked
		const candidateLimit = Math.max(this.#lookup.rowCap, DEFAULT_ADDRESS_KEY_ROW_CAP)

		const projectedCandidates: AddressPointCandidate[] = candidates.slice(0, candidateLimit).map((candidate) => ({
			lat: candidate.hit.lat,
			lon: candidate.hit.lon,
			source: candidate.source,
			...(candidate.authority != null ? { authority: candidate.authority } : {}),
			...(candidate.unit != null ? { unit: candidate.unit } : {}),
			placement: candidate.placement,
			...(candidate.placementClass != null ? { placementClass: candidate.placementClass } : {}),
			distanceM: candidate.distanceM,
			chosen: candidate.chosen,
		}))

		const hasExternalIDs = Boolean(chosen.hasExternalIDs || chosen.externalIDs)
		const sourceRecordID = hasExternalIDs && chosen.sourceRecordID ? chosen.sourceRecordID : null
		const certified = chosen.certified === 1 ? true : chosen.certified === 0 ? false : undefined

		return {
			lat: chosen.hit.lat,
			lon: chosen.hit.lon,
			source: chosen.source,
			release: ranked.release,
			...(ranked.sourceSnapshotDate ? { sourceSnapshotDate: ranked.sourceSnapshotDate } : {}),
			...(chosen.placementClass != null ? { placement: chosen.placementClass } : {}),
			...(chosen.placement != null ? { rawPlacement: chosen.placement } : {}),
			localityNorm: hasExternalIDs ? (chosen.localityNorm ?? null) : null,
			postcode: ranked.level === AddressKeyLevel.Postcode ? (query.postcode?.trim() ?? null) : null,
			matchedNumber: ranked.matchedNumber,
			numberMatch: ranked.numberMatch,
			matchedStreet: ranked.matchedStreet,
			streetMatch: ranked.streetMatch,
			...(sourceRecordID ? { sourceRecordID } : {}),
			...(chosen.externalIDs ? { externalIDs: chosen.externalIDs } : {}),
			...(ranked.unitMatched != null ? { unitMatched: ranked.unitMatched } : {}),
			...(certified != null ? { certified } : {}),
			...(ranked.matchedStatus != null ? { matchedStatus: ranked.matchedStatus } : {}),
			...(ranked.currentStreet != null ? { currentStreet: ranked.currentStreet } : {}),
			candidates: projectedCandidates,
			sourceDisagreementM,
		}
	}

	async findStreetCentroid(query: {
		street: string
		postcode?: string
		locality?: string
		region?: string | null
		subregion?: string | null
		placeIDs?: readonly number[]
	}): Promise<StreetCentroidHit | null> {
		const hit = await this.#lookup.findStreet({
			street: query.street,
			postcode: query.postcode ?? null,
			localities: collectQueryLocalities(query, this.#country),
			...(query.placeIDs?.length ? { placeIDs: query.placeIDs } : {}),
		})

		if (!hit) return null

		const spanKm = haversine(hit.minLat, hit.minLon, hit.maxLat, hit.maxLon)

		if (!Number.isFinite(spanKm) || spanKm > MAX_STREET_CENTROID_SPAN_KM) return null

		const [sources, manifest] = await Promise.all([this.#sources(), this.#manifestProvenance()])
		const source = sources.size === 1 ? ([...sources.values()][0]?.name ?? "address-layer") : "address-layer"

		return {
			lat: hit.lat,
			lon: hit.lon,
			uncertaintyM: Math.max(MIN_STREET_CENTROID_UNCERTAINTY_M, Math.round((spanKm * 1000) / 2)),
			source,
			release: manifest.release,
			...(manifest.sourceSnapshotDate ? { sourceSnapshotDate: manifest.sourceSnapshotDate } : {}),
			matchedStreet: hit.matchedStreet,
			...(hit.streetMatch != null ? { streetMatch: hit.streetMatch } : {}),
		}
	}

	/**
	 * Completes `"1600 Penn..."` or `"10 Down..."` against existing `lookup.db` tables
	 * (`key_postcode`, `key_locality`, `key_place`, `key_region`, and `street_*` aggregates)
	 * in 1–2 B-tree range reads without opening `detail.db`.
	 */
	async findAddressPrefixes(query: AddressPrefixQuery): Promise<AddressPrefixHit[]> {
		const numberKey = query.houseNumber.trim().toLowerCase()
		const streetKey = String(normalizeStreetForKey(query.streetPrefix))

		if (!numberKey || !streetKey) return []

		const limit = Math.min(20, Math.max(1, Math.trunc(query.limit ?? 8)))
		const scanLimit = limit * 4

		interface KeyRow {
			street: string
			number: string
			lat: number
			lon: number
			source_id: number
		}

		let rows: KeyRow[] = []

		if (query.postcode) {
			const pc = addressPostcodeKey(query.postcode, this.#country)

			if (pc) {
				rows = await this.#runner.query<KeyRow>(
					"SELECT street, number, lat, lon, source_id FROM key_postcode WHERE scope = ? AND street >= ? AND street < ? AND number >= ? AND number < ? LIMIT ?",
					[pc, streetKey, `${streetKey}\uFFFD`, numberKey, `${numberKey}\uFFFD`, scanLimit]
				)
			}
		}

		if (!rows.length && query.placeIDs?.length) {
			const placeholders = query.placeIDs.map(() => "?").join(", ")

			rows = await this.#runner.query<KeyRow>(
				`SELECT street, number, lat, lon, source_id FROM key_place WHERE wof_id IN (${placeholders}) AND street >= ? AND street < ? AND number >= ? AND number < ? LIMIT ?`,
				[...query.placeIDs, streetKey, `${streetKey}\uFFFD`, numberKey, `${numberKey}\uFFFD`, scanLimit]
			)
		}

		if (!rows.length && query.locality) {
			const locKey = normalizeLocalityForKey(query.locality)

			if (locKey) {
				rows = await this.#runner.query<KeyRow>(
					"SELECT street, number, lat, lon, source_id FROM key_locality WHERE scope = ? AND street >= ? AND street < ? AND number >= ? AND number < ? LIMIT ?",
					[locKey, streetKey, `${streetKey}\uFFFD`, numberKey, `${numberKey}\uFFFD`, scanLimit]
				)
			}
		}

		if (!rows.length && query.near) {
			rows = await this.#runner.query<KeyRow>(
				"SELECT street, number, lat, lon, source_id FROM key_region WHERE street >= ? AND street < ? AND number >= ? AND number < ? LIMIT ?",
				[streetKey, `${streetKey}\uFFFD`, numberKey, `${numberKey}\uFFFD`, scanLimit * 2]
			)
		}

		if (!rows.length) return []

		const sources = await this.#sources().catch(() => new Map<number, AddressSourceInfo>())
		const deduped = new Map<string, AddressPrefixHit>()

		for (const row of rows) {
			const key = `${row.number}\u0000${row.street}`

			const hit: AddressPrefixHit = {
				number: String(row.number),
				street: String(row.street),
				lat: Number(row.lat),
				lon: Number(row.lon),
				source: sources.get(Number(row.source_id))?.name ?? "address-layer",
				...(query.postcode ? { postcode: query.postcode } : {}),
				...(query.locality ? { locality: query.locality } : {}),
			}

			const existing = deduped.get(key)

			if (!existing) {
				deduped.set(key, hit)
			} else if (query.near) {
				const dOld = haversine(query.near.lat, query.near.lon, existing.lat, existing.lon)
				const dNew = haversine(query.near.lat, query.near.lon, hit.lat, hit.lon)

				if (dNew < dOld) {
					deduped.set(key, hit)
				}
			}
		}

		const out = [...deduped.values()]

		if (query.near && out.length > 1) {
			const near = query.near

			out.sort((a, b) => {
				const aExactNum = a.number.toLowerCase() === numberKey ? 0 : 1
				const bExactNum = b.number.toLowerCase() === numberKey ? 0 : 1

				if (aExactNum !== bExactNum) return aExactNum - bExactNum

				return haversine(near.lat, near.lon, a.lat, a.lon) - haversine(near.lat, near.lon, b.lat, b.lon)
			})
		} else {
			out.sort((a, b) => {
				const aExactNum = a.number.toLowerCase() === numberKey ? 0 : 1
				const bExactNum = b.number.toLowerCase() === numberKey ? 0 : 1

				if (aExactNum !== bExactNum) return aExactNum - bExactNum

				return a.street.localeCompare(b.street) || a.number.localeCompare(b.number)
			})
		}

		return out.slice(0, limit)
	}
}

const MAX_STREET_CENTROID_SPAN_KM = 25
const MIN_STREET_CENTROID_UNCERTAINTY_M = 50
const POSTCODE_LOCALITY_CHECK_KM = 2
const EXTENT_EDGE_BUFFER_KM = 2
const UNINDEXED_PLACE_RADIUS_KM = 15
const MAX_UNSCOPED_CLUSTER_SPREAD_KM = 2
const DETAIL_ID_BATCH_SIZE = 500

interface RawDetailRow {
	address_id: number
	source_record_id?: string | null
	unit: string | null
	placement: string | null
	names: string
	postcode?: string | null
	external_ids?: string | null
	certified?: number | null
}

function parseExternalIDsJSON(raw: string | null | undefined): Record<string, string> | null {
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

function firstLocalityNormFromNames(rawNames: string | null | undefined): string | null {
	if (!rawNames) return null

	const parsed = tryParsingJSON<Array<{ level?: string; value?: string }>>(rawNames)

	if (!Array.isArray(parsed)) return null

	for (const entry of parsed) {
		if ((entry.level === "locality" || entry.level === "dependent_locality") && typeof entry.value === "string") {
			const normalized = normalizeLocalityForKey(entry.value)

			if (normalized) return normalized
		}
	}

	return null
}

function toAddressHitDetail(row: RawDetailRow): AddressHitDetail {
	const sourceRecordID =
		typeof row.source_record_id === "string" && row.source_record_id.trim() ? row.source_record_id.trim() : null

	const externalIDs = parseExternalIDsJSON(row.external_ids)
	const certified = row.certified === 1 || row.certified === 0 ? row.certified : null
	const localityNorm = firstLocalityNormFromNames(row.names)

	return {
		addressID: Number(row.address_id),
		unit: row.unit == null ? null : String(row.unit),
		placement: row.placement == null ? null : String(row.placement),
		...(sourceRecordID ? { sourceRecordID } : {}),
		...(externalIDs ? { externalIDs } : {}),
		...(certified != null ? { certified } : {}),
		...(localityNorm ? { localityNorm } : {}),
	}
}

function distanceToBoundsKm(bounds: LatLonBounds, lat: number, lon: number): number {
	const clampedLat = Math.min(Math.max(lat, bounds.minLat), bounds.maxLat)
	const clampedLon = Math.min(Math.max(lon, bounds.minLon), bounds.maxLon)

	return haversine(lat, lon, clampedLat, clampedLon)
}

function maxHitSpreadKm(hits: readonly AddressKeyHit[]): number {
	let maxSpread = 0

	for (let i = 0; i < hits.length; i++) {
		const left = hits[i]!

		for (let j = i + 1; j < hits.length; j++) {
			const right = hits[j]!
			const distance = haversine(left.lat, left.lon, right.lat, right.lon)

			if (distance > maxSpread) {
				maxSpread = distance
			}
		}
	}

	return maxSpread
}

function minHitDistanceKm(hits: readonly AddressKeyHit[], near: { lat: number; lon: number }): number {
	let best = Number.POSITIVE_INFINITY

	for (const hit of hits) {
		const distance = haversine(near.lat, near.lon, hit.lat, hit.lon)

		if (distance < best) {
			best = distance
		}
	}

	return best
}

function localityKeysAgree(queriedKeys: ReadonlySet<string>, candidateKey: string): boolean {
	if (queriedKeys.has(candidateKey)) return true

	for (const queried of queriedKeys) {
		if (queried.startsWith(`${candidateKey} `) || candidateKey.startsWith(`${queried} `)) {
			return true
		}
	}

	return false
}
