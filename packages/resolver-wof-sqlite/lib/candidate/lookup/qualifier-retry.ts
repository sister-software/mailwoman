// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared structured locality-qualifier retry logic for Node SQLite and WASM candidate lookups.
 *
 * Keeps bilingual slash probing, German postal disambiguators, country-scoped comma clauses,
 * and Indian dependent-locality suffix retries identical across both readers.
 */

import { countriesOfScript, hasCountry } from "@mailwoman/codex/country/sets"
import { foldHanVariants } from "@mailwoman/codex/names/script-folds"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import {
	extractCommaClauses,
	extractSlashSegments,
	parseLocalityQualifier,
	stripIndianSublocalitySuffix,
	type ParsedLocalityQualifier,
} from "#labels/locality/qualifier"
import { type NameKey, normalizeLocalityForKey } from "#labels/street/normalize"
import { rankByPrimaryPreference, type RankedRow, regionAliasMargin } from "#ranking/primary-preference"

/**
 * Maximum distance in kilometers for keeping stripped-qualifier candidates near a qualifier.
 */
export const QUALIFIER_NEARBY_MAX_KM = 50

/**
 * Describes one candidate row shape accepted by structured qualifier retries.
 */
export interface RetryCandidateRow {
	spr_id: number
	placetype_id: number
	region_id: number
	latitude: number | null
	longitude: number | null
	min_lat?: number | null
	min_lon?: number | null
	max_lat?: number | null
	max_lon?: number | null
	neg_rank: number
	is_primary?: number | null
	name_role?: string | null
	name_kind?: string | null
	name_attestation?: string | null
}

/**
 * Holds one structured retry key and its primary-only rule for containment injection.
 */
export interface ContainmentRetryKey {
	key: NameKey
	primaryOnly: boolean
}

const JAPANESE_SCRIPT_COUNTRIES = countriesOfScript("Hira")
const JAPANESE_KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u

/**
 * Holds the precomputed structured retry inputs derived from one lookup query.
 */
export interface PreparedStructuredRetries {
	hanFoldedKey: NameKey
	slashSegmentKeys: NameKey[]
	parsedQualifier: ParsedLocalityQualifier | null
	strippedNameKey: NameKey
	commaClauseKeys: NameKey[]
	inSuffixStrippedKey: NameKey
}

/**
 * Precomputes folded structured retry keys from `text` and country/parent context.
 */
export function prepareStructuredRetries(
	text: string,
	nameKey: NameKey,
	wantsPostcode: boolean,
	effectiveCountry: string | null,
	parentQualifierID: number | undefined,
	queryKeyFold: (key: NameKey) => NameKey
): PreparedStructuredRetries {
	let hanFoldedKey = "" as NameKey

	if (!wantsPostcode && !hasCountry(JAPANESE_SCRIPT_COUNTRIES, effectiveCountry) && !JAPANESE_KANA_RE.test(text)) {
		const folded = foldHanVariants(nameKey)

		if (folded !== nameKey) {
			const candidateKey = queryKeyFold(folded as NameKey)

			if (candidateKey && candidateKey !== nameKey) {
				hanFoldedKey = candidateKey
			}
		}
	}

	const slashSegmentKeys: NameKey[] = []

	if (!wantsPostcode) {
		for (const segment of extractSlashSegments(text)) {
			const key = queryKeyFold(normalizeLocalityForKey(segment))

			if (key && key !== nameKey && !slashSegmentKeys.includes(key)) {
				slashSegmentKeys.push(key)
			}
		}
	}

	const parsedQualifier = wantsPostcode ? null : parseLocalityQualifier(text, effectiveCountry)

	const strippedNameKey: NameKey = parsedQualifier
		? queryKeyFold(normalizeLocalityForKey(parsedQualifier.base))
		: ("" as NameKey)

	const commaClauseKeys: NameKey[] = []

	if (!wantsPostcode) {
		for (const clause of extractCommaClauses(text)) {
			const key = queryKeyFold(normalizeLocalityForKey(clause))

			if (key && key !== nameKey && !commaClauseKeys.includes(key)) {
				commaClauseKeys.push(key)
			}
		}
	}

	// country-branch: Indian dependent localities append postal and sublocality designators.
	const inSuffixBase =
		!wantsPostcode && effectiveCountry === "IN" && typeof parentQualifierID === "number"
			? stripIndianSublocalitySuffix(text)
			: ""

	const inSuffixStrippedKey: NameKey = inSuffixBase
		? queryKeyFold(normalizeLocalityForKey(inSuffixBase))
		: ("" as NameKey)

	return {
		hanFoldedKey,
		slashSegmentKeys,
		parsedQualifier,
		strippedNameKey,
		commaClauseKeys,
		inSuffixStrippedKey,
	}
}

/**
 * Builds the ordered deduplicated retry keys for containment injection.
 */
export function buildContainmentRetryKeys(
	nameKey: NameKey,
	prepared: PreparedStructuredRetries,
	hasCountryEvidence: boolean,
	primaryOnly: boolean
): ContainmentRetryKey[] {
	const retryKeys: ContainmentRetryKey[] = []
	const seen = new Set<string>()

	const add = (key: NameKey, keyPrimaryOnly: boolean): void => {
		if (!key || key === nameKey || seen.has(key)) return
		seen.add(key)
		retryKeys.push({ key, primaryOnly: keyPrimaryOnly })
	}

	if (prepared.hanFoldedKey) {
		add(prepared.hanFoldedKey, primaryOnly)
	}

	for (const segmentKey of prepared.slashSegmentKeys) {
		add(segmentKey, primaryOnly)
	}

	if (prepared.strippedNameKey) {
		add(prepared.strippedNameKey, true)
	}

	if (hasCountryEvidence) {
		for (const clauseKey of prepared.commaClauseKeys) {
			add(clauseKey, true)
		}
	}

	if (prepared.inSuffixStrippedKey) {
		add(prepared.inSuffixStrippedKey, true)
	}

	return retryKeys
}

/**
 * Selects winning rows across per-segment bilingual slash probe results.
 *
 * Multi-segment corroborated hits win first, then primary hits, then country-scoped aliases.
 */
export function selectBilingualSlashHits<T extends RetryCandidateRow>(
	segmentHits: readonly (readonly RankedRow<T>[])[],
	options: {
		regionID: number | null
		limit: number
		idToPlacetype: ReadonlyMap<number, string>
		primaryOnly: boolean
		hasCountryEvidence: boolean
	}
): Array<RankedRow<T>> {
	const segmentCountBySPR = new Map<number, number>()
	const bestRowBySPR = new Map<number, T>()

	for (const hits of segmentHits) {
		const seenInSegment = new Set<number>()

		for (const row of hits) {
			const sprID = Number(row.spr_id)

			if (!seenInSegment.has(sprID)) {
				seenInSegment.add(sprID)
				segmentCountBySPR.set(sprID, (segmentCountBySPR.get(sprID) ?? 0) + 1)
			}

			const prev = bestRowBySPR.get(sprID)

			if (!prev || (prev.is_primary !== 1 && row.is_primary === 1)) {
				bestRowBySPR.set(sprID, row)
			}
		}
	}

	const corroborated: T[] = []

	for (const [sprID, count] of segmentCountBySPR) {
		if (count >= 2) {
			corroborated.push(bestRowBySPR.get(sprID)!)
		}
	}

	if (corroborated.length) {
		return options.regionID === null
			? rankByPrimaryPreference(corroborated, options.limit, undefined, options.idToPlacetype, true)
			: rankByPrimaryPreference(corroborated, options.limit, regionAliasMargin, options.idToPlacetype)
	}

	for (const hits of segmentHits) {
		const primaryHits = hits.filter((row) => row.is_primary === 1)

		if (primaryHits.length) return primaryHits
	}

	if (!options.primaryOnly && options.hasCountryEvidence) {
		for (const hits of segmentHits) {
			const aliasHits = hits.filter((row) => row.name_role !== "abbr" && row.name_role !== "gloss")

			if (aliasHits.length) return aliasHits
		}
	}

	return []
}

/**
 * Filters stripped-qualifier candidates within {@link QUALIFIER_NEARBY_MAX_KM} of `coords`
 * when at least one candidate sits inside that radius, and returns a proximity bias point.
 */
export function filterQualifierRowsByCoords<T extends RetryCandidateRow>(
	rows: Array<RankedRow<T>>,
	coords: { lat: number; lon: number }
): { rows: Array<RankedRow<T>>; biasPoint: { lat: number; lon: number; weight: number } } {
	const nearby = rows.filter(
		(row) =>
			row.latitude != null &&
			row.longitude != null &&
			!(row.latitude === 0 && row.longitude === 0) &&
			haversine(row.latitude, row.longitude, coords.lat, coords.lon) <= QUALIFIER_NEARBY_MAX_KM
	)

	return {
		rows: nearby.length ? nearby : rows,
		biasPoint: { lat: coords.lat, lon: coords.lon, weight: 1 },
	}
}

/**
 * Supplies synchronous candidate probes and containment checks for {@link runStructuredRetriesSync}.
 */
export interface SyncRetryCallbacks<T extends RetryCandidateRow> {
	probe: (key: NameKey, regionID: number | null) => Array<RankedRow<T>>
	agreesWithParent: (row: T, regionID: number | null) => boolean
	filterByRegionName: (rows: Array<RankedRow<T>>, regionName: string) => Array<RankedRow<T>>
	filterByPlaceContainer: (rows: Array<RankedRow<T>>, placeQualifier: string) => Array<RankedRow<T>>
	placeCoordinates: (placeQualifier: string) => { lat: number; lon: number } | null
}

/**
 * Runs the four structured locality-qualifier retry stages synchronously for Node SQLite.
 */
export function runStructuredRetriesSync<T extends RetryCandidateRow>(
	nameKey: NameKey,
	prepared: PreparedStructuredRetries,
	options: {
		regionID: number | null
		limit: number
		idToPlacetype: ReadonlyMap<number, string>
		primaryOnly: boolean
		hasCountryEvidence: boolean
	},
	callbacks: SyncRetryCallbacks<T>
): { rows: Array<RankedRow<T>>; qualifierBiasPoint: { lat: number; lon: number; weight: number } | null } {
	const { regionID } = options

	if (prepared.hanFoldedKey && prepared.hanFoldedKey !== nameKey) {
		const hanHits = callbacks
			.probe(prepared.hanFoldedKey, regionID)
			.filter((row) => callbacks.agreesWithParent(row, regionID))

		if (hanHits.length) return { rows: hanHits, qualifierBiasPoint: null }
	}

	if (prepared.slashSegmentKeys.length >= 2) {
		const segmentHits = prepared.slashSegmentKeys.map((segmentKey) =>
			callbacks.probe(segmentKey, regionID).filter((row) => callbacks.agreesWithParent(row, regionID))
		)

		const slashRows = selectBilingualSlashHits(segmentHits, options)

		if (slashRows.length) return { rows: slashRows, qualifierBiasPoint: null }
	}

	if (prepared.parsedQualifier && prepared.strippedNameKey && prepared.strippedNameKey !== nameKey) {
		let rows = callbacks
			.probe(prepared.strippedNameKey, regionID)
			.filter((row) => row.is_primary === 1 && callbacks.agreesWithParent(row, regionID))

		let qualifierBiasPoint: { lat: number; lon: number; weight: number } | null = null

		if (rows.length > 1 && prepared.parsedQualifier.regionName) {
			rows = callbacks.filterByRegionName(rows, prepared.parsedQualifier.regionName)
		}

		if (rows.length > 1 && prepared.parsedQualifier.placeQualifier) {
			rows = callbacks.filterByPlaceContainer(rows, prepared.parsedQualifier.placeQualifier)

			if (rows.length > 1) {
				const coords = callbacks.placeCoordinates(prepared.parsedQualifier.placeQualifier)

				if (coords) {
					const filtered = filterQualifierRowsByCoords(rows, coords)
					rows = filtered.rows
					qualifierBiasPoint = filtered.biasPoint
				}
			}
		}

		if (rows.length) return { rows, qualifierBiasPoint }
	}

	if (options.hasCountryEvidence && prepared.commaClauseKeys.length) {
		for (const clauseKey of prepared.commaClauseKeys) {
			const hits = callbacks
				.probe(clauseKey, regionID)
				.filter((row) => row.is_primary === 1 && callbacks.agreesWithParent(row, regionID))

			if (hits.length) return { rows: hits, qualifierBiasPoint: null }
		}
	}

	if (prepared.inSuffixStrippedKey && prepared.inSuffixStrippedKey !== nameKey) {
		const hits = callbacks
			.probe(prepared.inSuffixStrippedKey, regionID)
			.filter((row) => row.is_primary === 1 && callbacks.agreesWithParent(row, regionID))

		if (hits.length) return { rows: hits, qualifierBiasPoint: null }
	}

	return { rows: [], qualifierBiasPoint: null }
}

/**
 * Supplies async candidate probes and containment checks for {@link runStructuredRetriesAsync}.
 */
export interface AsyncRetryCallbacks<T extends RetryCandidateRow> {
	probe: (key: NameKey, regionID: number | null) => Promise<Array<RankedRow<T>>>
	filterByParent: (rows: Array<RankedRow<T>>, regionID: number | null) => Promise<Array<RankedRow<T>>>
	filterByRegionName: (rows: Array<RankedRow<T>>, regionName: string) => Promise<Array<RankedRow<T>>>
	filterByPlaceContainer: (rows: Array<RankedRow<T>>, placeQualifier: string) => Promise<Array<RankedRow<T>>>
	placeCoordinates: (placeQualifier: string) => Promise<{ lat: number; lon: number } | null>
}

/**
 * Runs the four structured locality-qualifier retry stages asynchronously for browser/Worker WASM.
 */
export async function runStructuredRetriesAsync<T extends RetryCandidateRow>(
	nameKey: NameKey,
	prepared: PreparedStructuredRetries,
	options: {
		regionID: number | null
		limit: number
		idToPlacetype: ReadonlyMap<number, string>
		primaryOnly: boolean
		hasCountryEvidence: boolean
	},
	callbacks: AsyncRetryCallbacks<T>
): Promise<{ rows: Array<RankedRow<T>>; qualifierBiasPoint: { lat: number; lon: number; weight: number } | null }> {
	const { regionID } = options

	if (prepared.hanFoldedKey && prepared.hanFoldedKey !== nameKey) {
		const hanHits = await callbacks.filterByParent(await callbacks.probe(prepared.hanFoldedKey, regionID), regionID)

		if (hanHits.length) return { rows: hanHits, qualifierBiasPoint: null }
	}

	if (prepared.slashSegmentKeys.length >= 2) {
		const segmentHits: Array<Array<RankedRow<T>>> = []

		for (const segmentKey of prepared.slashSegmentKeys) {
			segmentHits.push(await callbacks.filterByParent(await callbacks.probe(segmentKey, regionID), regionID))
		}

		const slashRows = selectBilingualSlashHits(segmentHits, options)

		if (slashRows.length) return { rows: slashRows, qualifierBiasPoint: null }
	}

	if (prepared.parsedQualifier && prepared.strippedNameKey && prepared.strippedNameKey !== nameKey) {
		let rows = (
			await callbacks.filterByParent(await callbacks.probe(prepared.strippedNameKey, regionID), regionID)
		).filter((row) => row.is_primary === 1)

		let qualifierBiasPoint: { lat: number; lon: number; weight: number } | null = null

		if (rows.length > 1 && prepared.parsedQualifier.regionName) {
			rows = await callbacks.filterByRegionName(rows, prepared.parsedQualifier.regionName)
		}

		if (rows.length > 1 && prepared.parsedQualifier.placeQualifier) {
			rows = await callbacks.filterByPlaceContainer(rows, prepared.parsedQualifier.placeQualifier)

			if (rows.length > 1) {
				const coords = await callbacks.placeCoordinates(prepared.parsedQualifier.placeQualifier)

				if (coords) {
					const filtered = filterQualifierRowsByCoords(rows, coords)
					rows = filtered.rows
					qualifierBiasPoint = filtered.biasPoint
				}
			}
		}

		if (rows.length) return { rows, qualifierBiasPoint }
	}

	if (options.hasCountryEvidence && prepared.commaClauseKeys.length) {
		for (const clauseKey of prepared.commaClauseKeys) {
			const hits = (await callbacks.filterByParent(await callbacks.probe(clauseKey, regionID), regionID)).filter(
				(row) => row.is_primary === 1
			)

			if (hits.length) return { rows: hits, qualifierBiasPoint: null }
		}
	}

	if (prepared.inSuffixStrippedKey && prepared.inSuffixStrippedKey !== nameKey) {
		const hits = (
			await callbacks.filterByParent(await callbacks.probe(prepared.inSuffixStrippedKey, regionID), regionID)
		).filter((row) => row.is_primary === 1)

		if (hits.length) return { rows: hits, qualifierBiasPoint: null }
	}

	return { rows: [], qualifierBiasPoint: null }
}
