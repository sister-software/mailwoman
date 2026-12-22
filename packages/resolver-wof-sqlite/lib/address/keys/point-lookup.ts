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
	PostcodeMatchKind,
	StreetCentroidHit,
	StreetMatchKind,
} from "@mailwoman/core/resolver"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import {
	type AddressKeyAnswer,
	type AddressKeyHit,
	AddressKeyLevel,
	AddressKeyLookup,
	type AddressStatementRunner,
	DEFAULT_ADDRESS_KEY_ROW_CAP,
	MDU_ADDRESS_KEY_ROW_CAP,
} from "#address/keys/lookup"
import {
	collectQueryLocalities,
	distanceToBoundsKm,
	evaluateNeighborSuburbHits,
	localityKeysAgree,
	maxHitSpreadKm,
	nearestHitKm,
	NEIGHBOR_SUBURB_EXPAND_CAP,
	NEIGHBOR_SUBURB_MAX_DISTANCE_KM,
	NEIGHBOR_SUBURB_MAX_SPREAD_KM,
	POSTCODE_CONFLICT_NEARBY_KM,
	type RawDetailRow,
	resolveNearPoint,
	toAddressHitDetail,
} from "#address/keys/point-lookup/neighbor-suburb"
import {
	buildAddressPointRecord,
	probeDetailOptionalColumns,
	queryDetailRowsForIDs,
	readLayerSources,
	readLayerVersionProvenance,
} from "#address/keys/point-lookup/record"
import { addressPostcodeKey, isPostcodeOneEdit } from "#address/keys/postcode"
import {
	type AddressHitDetail,
	type AddressSourceInfo,
	rankAddressKeyHits,
	type RankedAddressResult,
} from "#address/keys/ranking"
import { streetLocaleForCountry } from "#labels/street/locale"
import { normalizeLocalityForKeyLocale, normalizeStreetForKey } from "#labels/street/normalize"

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
	recoveredPostcode?: string | null
	postcodeMatch?: PostcodeMatchKind
	neighborSuburb?: boolean
	neighborSuburbDistanceKm?: number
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
	readonly #sources = memoizeResettable(() => readLayerSources(this.#runner))

	readonly #manifestProvenance = memoizeResettable(() => readLayerVersionProvenance(this.#runner))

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

	readonly #detailOptionalColumns = memoizeResettable(async () => probeDetailOptionalColumns(await this.#openDetail()))

	async #queryDetailRows(
		detail: AddressStatementRunner,
		addressIDs: readonly number[],
		includeScopeFields: boolean,
		includeRecord = false
	): Promise<RawDetailRow[]> {
		if (!addressIDs.length) return []

		const optionalCols = await this.#detailOptionalColumns()

		return queryDetailRowsForIDs(detail, addressIDs, optionalCols, includeScopeFields, includeRecord)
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
		candidates: readonly AddressKeyHit[],
		includeRecord = false
	): Promise<{ hits: AddressKeyHit[]; details: Map<number, AddressHitDetail> }> {
		if (!candidates.length) return { hits: [], details: new Map() }

		const detail = await this.#openDetail()

		if (!detail) return { hits: [], details: new Map() }

		const rows = await this.#queryDetailRows(
			detail,
			candidates.map((candidate) => candidate.addressID),
			true,
			includeRecord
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
		bounds: LatLonBounds,
		includeRecord = false
	): Promise<{ hits: AddressKeyHit[]; details: Map<number, AddressHitDetail> }> {
		const inside = hits.filter((candidate) => latLonBoundsContain(bounds, candidate.lat, candidate.lon))

		return this.#unscopedRows(inside, includeRecord)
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
		placeIDs: readonly number[] | undefined,
		includeRecord = false
	): Promise<{ hits: AddressKeyHit[]; details: Map<number, AddressHitDetail> }> {
		const edgeCandidates = hits.filter(
			(candidate) => distanceToBoundsKm(extent, candidate.lat, candidate.lon) <= EXTENT_EDGE_BUFFER_KM
		)

		if (edgeCandidates.length) {
			const edgeScoped = await this.#unscopedRows(edgeCandidates, includeRecord)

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

		const nearbyScoped = await this.#unscopedRows(nearbyCandidates, includeRecord)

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
	async #readDetails(
		hits: readonly AddressKeyHit[],
		forceDetail = false,
		includeScopeFields = false,
		includeRecord = false
	): Promise<Map<number, AddressHitDetail>> {
		if (!forceDetail && hits.length <= 1) return new Map()

		if (!hits.length) return new Map()

		const detail = await this.#openDetail()

		if (!detail) return new Map()

		const rows = await this.#queryDetailRows(
			detail,
			hits.map((hit) => hit.addressID),
			includeScopeFields,
			includeRecord
		)

		return new Map(rows.map((row) => [Number(row.address_id), toAddressHitDetail(row)]))
	}

	/**
	 * Expands a saturated key once up to {@link NEIGHBOR_SUBURB_EXPAND_CAP} rows.
	 *
	 * Prevents adjacent-suburb checks from treating a truncated list as unique.
	 */
	async #expandForNeighborCheck(
		answer: AddressKeyAnswer,
		effectiveCap: number
	): Promise<readonly AddressKeyHit[] | null> {
		if (answer.hits.length < effectiveCap) return answer.hits

		const expanded = await this.#lookup.findByExactKey(
			answer.level,
			answer.scopeValue ?? null,
			answer.matchedStreet,
			answer.matchedNumber,
			NEIGHBOR_SUBURB_EXPAND_CAP + 1
		)

		if (expanded.length > NEIGHBOR_SUBURB_EXPAND_CAP) return null

		return expanded
	}

	/**
	 * Checks whether a postcode-level match contradicts every queried locality in `detail.db`.
	 *
	 * Recovers `key_locality` rows with a matching postcode, without a postcode tag,
	 * or in a compact cluster within 50 km or one edit of the stated postcode.
	 */
	async #resolvePostcodeLocalityConflict(
		queryPostcode: string | null | undefined,
		localities: readonly string[],
		matchedStreet: string,
		matchedNumber: string,
		postcodeHits: readonly AddressKeyHit[],
		rowCap: number,
		includeRecord = false
	): Promise<{
		level: AddressKeyLevel
		hits: readonly AddressKeyHit[]
		details: Map<number, AddressHitDetail>
		postcodeMatch?: PostcodeMatchKind
	} | null> {
		const detail = await this.#openDetail()

		if (!detail) return null

		const rows = await this.#queryDetailRows(
			detail,
			postcodeHits.map((hit) => hit.addressID),
			false,
			includeRecord
		)

		const locale = streetLocaleForCountry(this.#country)

		const queriedKeys = new Set(
			localities.map((value) => normalizeLocalityForKeyLocale(value, locale)).filter((key) => key.length)
		)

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
				const key = normalizeLocalityForKeyLocale(name.value ?? "", locale)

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
			true,
			includeRecord
		)

		const queriedPostcodeKey = addressPostcodeKey(this.#country, queryPostcode)
		const locRowByID = new Map(locRows.map((row) => [Number(row.address_id), row]))
		const compatibleLocHits: AddressKeyHit[] = []
		const locDetails = new Map<number, AddressHitDetail>()
		const mismatchedLocHits: AddressKeyHit[] = []
		const mismatchedDetails = new Map<number, AddressHitDetail>()
		let anyOneEditMismatch = false

		for (const hit of localityHits) {
			const row = locRowByID.get(hit.addressID)

			if (!row) continue

			const detailRow = toAddressHitDetail(row)
			const rowPostcodeKey = addressPostcodeKey(this.#country, row.postcode)

			if (rowPostcodeKey && queriedPostcodeKey && rowPostcodeKey !== queriedPostcodeKey) {
				mismatchedLocHits.push(hit)
				mismatchedDetails.set(hit.addressID, detailRow)

				if (isPostcodeOneEdit(this.#country, queriedPostcodeKey, rowPostcodeKey)) {
					anyOneEditMismatch = true
				}

				continue
			}

			compatibleLocHits.push(hit)
			locDetails.set(hit.addressID, detailRow)
		}

		if (compatibleLocHits.length) {
			return { level: AddressKeyLevel.Locality, hits: compatibleLocHits, details: locDetails }
		}

		if (mismatchedLocHits.length && maxHitSpreadKm(mismatchedLocHits) <= NEIGHBOR_SUBURB_MAX_SPREAD_KM) {
			const nearbyToPostcode = postcodeHits.some(
				(pcHit) => nearestHitKm(mismatchedLocHits, pcHit) <= POSTCODE_CONFLICT_NEARBY_KM
			)

			if (anyOneEditMismatch || nearbyToPostcode) {
				return {
					level: AddressKeyLevel.Locality,
					hits: mismatchedLocHits,
					details: mismatchedDetails,
					postcodeMatch: "unfollowed",
				}
			}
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
		const statedPostcode = query.postcode?.trim() || null

		const effectiveCap =
			requestedUnit != null ? Math.max(this.#lookup.rowCap, MDU_ADDRESS_KEY_ROW_CAP) : this.#lookup.rowCap

		const answer = await this.#lookup.find({
			street: query.street,
			number: query.number,
			...(requestedUnit != null ? { unit: requestedUnit } : {}),
			postcode: statedPostcode,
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
		let postcodeMatch: PostcodeMatchKind | undefined = answer.postcodeMatch
		let neighborSuburb = false
		let neighborSuburbDistanceKm: number | undefined

		const includeRecord = Boolean(query.includeRecord)

		const forceDetail = Boolean(
			query.includePositions ||
			query.positionPreference != null ||
			requestedUnit != null ||
			anySourceHasExternalIDs ||
			includeRecord
		)

		if (answer.level === AddressKeyLevel.Region) {
			const bounds = query.extent ?? query.bbox

			if (!bounds) return null

			const scoped = await this.#unscopedInside(answer.hits, bounds, includeRecord)

			if (scoped.hits.length) {
				eligibleHits = scoped.hits
				details = scoped.details
			} else if (!statedPostcode && query.extent && near) {
				const expanded = await this.#unscopedNearExtent(
					answer.hits,
					query.extent,
					near,
					localities,
					query.placeIDs,
					includeRecord
				)

				if (expanded.hits.length) {
					eligibleHits = expanded.hits
					details = expanded.details
				} else if (localities.length) {
					const regionHits = await this.#expandForNeighborCheck(answer, effectiveCap)

					if (regionHits) {
						const nearbyCandidates = regionHits.filter(
							(hit) => distanceToBoundsKm(query.extent!, hit.lat, hit.lon) <= NEIGHBOR_SUBURB_MAX_DISTANCE_KM
						)

						const nearbyDetails = await this.#readDetails(nearbyCandidates, true, true, includeRecord)

						const recovered = evaluateNeighborSuburbHits(nearbyCandidates, nearbyDetails, query.extent, null, true)

						if (recovered) {
							eligibleHits = recovered.hits
							details = recovered.details
							neighborSuburb = true
							neighborSuburbDistanceKm = recovered.distanceKm
						} else {
							eligibleHits = []
							details = new Map()
						}
					} else {
						eligibleHits = []
						details = new Map()
					}
				} else {
					eligibleHits = []
					details = new Map()
				}
			} else {
				eligibleHits = []
				details = new Map()
			}
		} else if (answer.level === AddressKeyLevel.Subregion && localities.length) {
			const subregionHits = await this.#expandForNeighborCheck(answer, effectiveCap)

			if (!subregionHits) return null

			const subregionDetails = await this.#readDetails(subregionHits, true, true, includeRecord)
			const locale = streetLocaleForCountry(this.#country)

			const queriedKeys = new Set(
				localities.map((value) => normalizeLocalityForKeyLocale(value, locale)).filter((key) => key.length)
			)

			const compatible: AddressKeyHit[] = []

			for (const hit of subregionHits) {
				const detail = subregionDetails.get(hit.addressID)
				const rowKeys = detail?.localityKeys ?? []

				if (rowKeys.some((key) => localityKeysAgree(queriedKeys, key))) {
					compatible.push(hit)
				} else if (!rowKeys.length && query.extent && latLonBoundsContain(query.extent, hit.lat, hit.lon)) {
					compatible.push(hit)
				}
			}

			if (compatible.length) {
				eligibleHits = compatible
				details = subregionDetails
			} else {
				const recovered = evaluateNeighborSuburbHits(subregionHits, subregionDetails, query.extent ?? null, near, false)

				if (!recovered) return null

				eligibleHits = recovered.hits
				details = recovered.details
				neighborSuburb = true
				neighborSuburbDistanceKm = recovered.distanceKm
			}
		} else if (
			answer.level === AddressKeyLevel.Postcode &&
			localities.length &&
			(answer.hits.length > 1 || (near != null && nearestHitKm(answer.hits, near) > POSTCODE_LOCALITY_CHECK_KM))
		) {
			const resolved = await this.#resolvePostcodeLocalityConflict(
				statedPostcode,
				localities,
				answer.matchedStreet,
				answer.matchedNumber,
				answer.hits,
				effectiveCap,
				includeRecord
			)

			if (resolved) {
				level = resolved.level
				eligibleHits = resolved.hits
				details = resolved.details

				if (resolved.postcodeMatch) {
					postcodeMatch = resolved.postcodeMatch
				}
			} else {
				eligibleHits = answer.hits
				details = await this.#readDetails(answer.hits, forceDetail, false, includeRecord)
			}
		} else {
			const readScopeForMissedPostcode = Boolean(statedPostcode && answer.level !== AddressKeyLevel.Postcode)

			eligibleHits = answer.hits

			details = await this.#readDetails(
				answer.hits,
				forceDetail || readScopeForMissedPostcode,
				readScopeForMissedPostcode,
				includeRecord
			)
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
				details = await this.#readDetails(expandedHits, true, Boolean(statedPostcode), includeRecord)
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

		if (statedPostcode && level !== AddressKeyLevel.Postcode && postcodeMatch == null) {
			const queriedPostcodeKey = addressPostcodeKey(this.#country, statedPostcode)
			const chosenPostcodeKey = addressPostcodeKey(this.#country, ranked.chosen.postcode)

			if (chosenPostcodeKey && queriedPostcodeKey && chosenPostcodeKey !== queriedPostcodeKey) {
				postcodeMatch = "unfollowed"
			} else if (
				!chosenPostcodeKey &&
				queriedPostcodeKey &&
				(await this.#lookup.hasAnyPostcodeRows()) &&
				!(await this.#lookup.hasPostcodeRows(queriedPostcodeKey))
			) {
				postcodeMatch = "unfollowed"
			}
		}

		const recoveredPostcode =
			level === AddressKeyLevel.Postcode && postcodeMatch === "edit1"
				? (answer.scopeValue ?? null)
				: (ranked.chosen.postcode ?? null)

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
			...(recoveredPostcode != null ? { recoveredPostcode } : {}),
			...(postcodeMatch != null ? { postcodeMatch } : {}),
			...(neighborSuburb ? { neighborSuburb: true } : {}),
			...(neighborSuburbDistanceKm != null ? { neighborSuburbDistanceKm } : {}),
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
			...(candidate.disputed ? { disputed: true } : {}),
		}))

		const includeRecord = Boolean(query.includeRecord)
		const hasExternalIDs = Boolean(chosen.hasExternalIDs || chosen.externalIDs)
		const sourceRecordID = hasExternalIDs && chosen.sourceRecordID ? chosen.sourceRecordID : null
		const certified = chosen.certified === 1 ? true : chosen.certified === 0 ? false : undefined

		const postcode =
			ranked.level === AddressKeyLevel.Postcode
				? ranked.postcodeMatch === "edit1"
					? (ranked.recoveredPostcode ?? null)
					: includeRecord
						? (chosen.postcode ?? query.postcode?.trim() ?? null)
						: (query.postcode?.trim() ?? null)
				: (ranked.recoveredPostcode ?? null)

		const record = includeRecord
			? buildAddressPointRecord(chosen, candidates, ranked.matchedNumber, postcode, this.#country)
			: undefined

		return {
			lat: chosen.hit.lat,
			lon: chosen.hit.lon,
			source: chosen.source,
			release: ranked.release,
			...(ranked.sourceSnapshotDate ? { sourceSnapshotDate: ranked.sourceSnapshotDate } : {}),
			...(chosen.placementClass != null ? { placement: chosen.placementClass } : {}),
			...(chosen.placement != null ? { rawPlacement: chosen.placement } : {}),
			localityNorm: includeRecord || hasExternalIDs || ranked.neighborSuburb ? (chosen.localityNorm ?? null) : null,
			postcode,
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
			...(ranked.postcodeMatch != null ? { postcodeMatch: ranked.postcodeMatch } : {}),
			...(ranked.neighborSuburb ? { neighborSuburb: true } : {}),
			...(ranked.neighborSuburbDistanceKm != null ? { neighborSuburbDistanceKm: ranked.neighborSuburbDistanceKm } : {}),
			...(record ? { record } : {}),
			candidates: projectedCandidates,
			sourceDisagreementM,
			...(chosen.disputed ? { disputed: true } : {}),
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
			...(hit.postcodeUnfollowed ? { postcodeUnfollowed: true } : {}),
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
			const locKey = normalizeLocalityForKeyLocale(query.locality, streetLocaleForCountry(this.#country))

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

			out.sort(
				(a, b) =>
					(a.number.toLowerCase() === numberKey ? 0 : 1) - (b.number.toLowerCase() === numberKey ? 0 : 1) ||
					haversine(near.lat, near.lon, a.lat, a.lon) - haversine(near.lat, near.lon, b.lat, b.lon)
			)
		} else {
			out.sort(
				(a, b) =>
					(a.number.toLowerCase() === numberKey ? 0 : 1) - (b.number.toLowerCase() === numberKey ? 0 : 1) ||
					a.street.localeCompare(b.street) ||
					a.number.localeCompare(b.number)
			)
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
