// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Ranks candidate rows returned under one key of `lookup.db`.
 *
 *   When several rows share a `(scope, street, number)` key, the policy prefers:
 *   1. A base building record without a sub-unit over a sub-unit outbuilding.
 *   2. Higher publisher rank from the `source` table (authoritative register first,
 *      then municipal/county/state OpenAddresses, then Overture, then OpenStreetMap).
 *   3. More precise `placement` from `detail.db` (rooftop/structure, then parcel, then access/street).
 *   4. Shorter distance to the resolved place coordinate, when supplied.
 *   5. Higher soft physical compatibility score for multi-hit ties, when supplied.
 *   6. Lower `address_id` as a deterministic tie-break across Node, browser, and Worker runtimes.
 */

import { US_UNIT_DESIGNATOR_LOOKUP } from "@mailwoman/codex/us/unit/designator"
import {
	type AddressLifecycleStatus,
	AddressPlacement,
	type AddressPointRecordName,
	type AddressPositionPreference,
} from "@mailwoman/core/resolver"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import type { AddressKeyHit } from "#address/keys/lookup"

/**
 * One row of the `source` table in `lookup.db`, as the ranking policy reads it.
 */
export interface AddressSourceInfo {
	sourceID: number
	name: string
	license?: string | null
	authority: string | null
	/**
	 * `true` when this source stores `external_ids` or customer `source_record_id` values
	 * that should be projected from `detail.db` even on single-hit matches.
	 */
	hasExternalIDs?: boolean
}

/**
 * Per-record detail columns read from `detail.db` when ranking multiple hits under one key,
 * resolving a unit-scoped query, projecting external identifiers, or reading full records.
 */
export interface AddressHitDetail {
	addressID: number
	unit: string | null
	placement: string | null
	sourceRecordID?: string | null
	externalIDs?: Readonly<Record<string, string>> | null
	certified?: number | null
	localityNorm?: string | null
	postcode?: string | null
	localityKeys?: readonly string[]
	streetRaw?: string | null
	number?: string | null
	names?: readonly AddressPointRecordName[]
	locality?: string | null
	dependentLocality?: string | null
	region?: string | null
	subregion?: string | null
	adminCode?: string | null
	authority?: string | null
	status?: AddressLifecycleStatus | null
	supersededBy?: string | null
	disputed?: boolean
}

/**
 * One key hit enriched with its source, placement, distance, and selection outcome.
 */
export interface RankedAddressCandidate {
	hit: AddressKeyHit
	source: string
	license?: string | null
	authority: string | null
	unit: string | null
	/**
	 * Raw placement text from `detail.db`, or `null` when absent or unread.
	 */
	placement: string | null
	/**
	 * Normalized placement class derived from `placement`, or `null` when absent or unread.
	 */
	placementClass: AddressPlacement | null
	/**
	 * Distance in meters from the resolved place when supplied, or `null`.
	 */
	distanceM: number | null
	/**
	 * True for the single winning candidate selected by the ranking policy.
	 */
	chosen: boolean
	/**
	 * Whether this candidate's stored unit matched `requestedUnit`, when a unit was queried.
	 */
	unitMatched?: boolean
	sourceRecordID?: string | null
	externalIDs?: Readonly<Record<string, string>> | null
	certified?: number | null
	localityNorm?: string | null
	postcode?: string | null
	hasExternalIDs?: boolean
	streetRaw?: string | null
	number?: string | null
	names?: readonly AddressPointRecordName[]
	locality?: string | null
	dependentLocality?: string | null
	region?: string | null
	subregion?: string | null
	adminCode?: string | null
	status?: AddressLifecycleStatus | null
	supersededBy?: string | null
	disputed?: boolean
}

/**
 * Ranked candidate list for one answering key level, with the chosen row and cross-source spread.
 */
export interface RankedAddressResult {
	chosen: RankedAddressCandidate
	candidates: RankedAddressCandidate[]
	/**
	 * Maximum distance in meters from the chosen candidate to any candidate from a
	 * different source, or `null` when fewer than two distinct sources answered.
	 */
	sourceDisagreementM: number | null
	/**
	 * When `requestedUnit` was non-empty, whether the chosen candidate's stored unit matched it.
	 */
	unitMatched?: boolean
}

/**
 * Context passed to {@link RankAddressKeyHitsOptions.physicalCompatibility}
 * when breaking ties among multiple competing hits under one address key.
 */
export interface AddressHitCompatibilityContext {
	readonly hit: AddressKeyHit
	readonly source: AddressSourceInfo
	readonly detail: AddressHitDetail | undefined
	readonly placementClass: AddressPlacement | null
	readonly distanceM: number | null
}

/**
 * Inputs for {@linkcode rankAddressKeyHits}.
 */
export interface RankAddressKeyHitsOptions {
	sources: ReadonlyMap<number, AddressSourceInfo>
	details?: ReadonlyMap<number, AddressHitDetail>
	near?: { lat: number; lon: number } | null
	/**
	 * Optional publisher-rank override (lower ranks first).
	 * Defaults to {@linkcode publisherRankOf}.
	 */
	sourceRank?: (source: AddressSourceInfo) => number
	/**
	 * Optional preferred placement class ranked ahead of other placement classes
	 * while preserving deterministic tie-breaks.
	 */
	positionPreference?: AddressPositionPreference | null
	/**
	 * Optional sub-unit requested by the caller, such as `"Apt 200"`.
	 *
	 * Rows matching the requested unit rank ahead of base-building rows.
	 * Base-building rows rank ahead of non-matching units.
	 *
	 * A base-building fallback never sets `unitMatched` to `true`.
	 */
	requestedUnit?: string | null
	/**
	 * Optional soft physical compatibility tiebreaker invoked when `hits.length > 1`
	 * and primary unit, placement, publisher, authority, and distance ranks are equal.
	 *
	 * Higher finite numbers rank earlier; `null`, `undefined`, and non-finite values score 0.
	 * Never invoked on a singleton hit and never excludes any candidate.
	 */
	physicalCompatibility?: ((candidate: AddressHitCompatibilityContext) => number | null | undefined) | null
}

const MUNICIPAL_OA_PATTERN = /(?:^|\/)(?:city_of_|town_of_|village_of_|city|town|incorporated)/iu
const STATEWIDE_OA_PATTERN = /(?:^|\/)(?:statewide|countrywide)/iu

const ENTRANCE_PLACEMENT_PATTERN = /entr[ée]e|entrance|cage d'escalier|door/iu
const ROOFTOP_PLACEMENT_PATTERN = /rooftop|structure|building|b[âa]timent|logement/iu
const PARCEL_PLACEMENT_PATTERN = /parcel|parcelle|property|site|\blot\b/iu
const ACCESS_PLACEMENT_PATTERN = /access|driveway|street|segment|interpolat|d[ée]livrance|service|geocod/iu

/**
 * Assigns a publisher rank from a `source` table row, lower numbers first.
 *
 * Authoritative registers (`usgov-nad`, `ban:*`, `gnaf:*`, etc.) rank 0,
 * ahead of OpenAddresses municipal (10), county/regional (20), and statewide (30) runs,
 * followed by Overture (40) and OpenStreetMap (50).
 */
export function publisherRankOf(source: Pick<AddressSourceInfo, "name">): number {
	const name = source.name.trim().toLowerCase()

	if (name.startsWith("openstreetmap:")) return 50

	if (name.startsWith("overture:")) return 40

	if (name.startsWith("openaddresses:")) {
		const member = name.slice("openaddresses:".length)

		if (MUNICIPAL_OA_PATTERN.test(member)) return 10

		if (STATEWIDE_OA_PATTERN.test(member)) return 30

		return 20
	}

	return 0
}

/**
 * Classifies a raw `detail.db` placement string into a normalized {@link AddressPlacement} class.
 *
 * Absence and unrecognized strings return {@link AddressPlacement.Unknown}.
 */
export function classifyPlacement(raw: string | null | undefined): AddressPlacement {
	const text = raw?.trim()

	if (!text) return AddressPlacement.Unknown

	if (ENTRANCE_PLACEMENT_PATTERN.test(text)) return AddressPlacement.Entrance

	if (ROOFTOP_PLACEMENT_PATTERN.test(text)) return AddressPlacement.Rooftop

	// Check access before parcel so composite labels such as "Property Access" classify as access.
	if (ACCESS_PLACEMENT_PATTERN.test(text)) return AddressPlacement.Access

	if (PARCEL_PLACEMENT_PATTERN.test(text)) return AddressPlacement.Parcel

	return AddressPlacement.Unknown
}

function defaultPlacementRank(kind: AddressPlacement): number {
	switch (kind) {
		case AddressPlacement.Entrance:
		case AddressPlacement.Rooftop:
			return 0
		case AddressPlacement.Parcel:
			return 1
		case AddressPlacement.Access:
			return 2
		case AddressPlacement.Unknown:
			return 3
	}
}

/**
 * Assigns a placement precision rank from `detail.db`'s `placement` text, lowest first.
 *
 * Without `positionPreference`, entrance and rooftop both rank 0 and parcel ranks 1.
 * Access ranks 2, and unknown or absent placement ranks 3.
 *
 * With `positionPreference`, the matching class ranks 0 ahead of every other class.
 * The remaining classes keep their relative default precision order.
 */
export function placementRankOf(
	placement: string | null | undefined,
	positionPreference?: AddressPositionPreference | null
): number {
	const kind = classifyPlacement(placement)
	const base = defaultPlacementRank(kind)

	if (!positionPreference) return base

	return kind === positionPreference ? 0 : base + 1
}

const GENERIC_UNIT_DESIGNATORS = new Set(["unit", "no", "num", "number", "nr", "#"])

const EXTRA_UNIT_DESIGNATORS = new Map<string, string>([
	["appt", "APARTMENT"],
	["appartement", "APARTMENT"],
	["ap", "APARTMENT"],
	["whg", "APARTMENT"],
	["wohnung", "APARTMENT"],
	["flat", "FLAT"],
	["flt", "FLAT"],
])

function normalizeUnitSurface(raw: string | null | undefined): string {
	return (raw ?? "")
		.trim()
		.toLowerCase()
		.replaceAll(/\s+/gu, " ")
		.replace(/^#\s*/u, "# ")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

function parseUnitDesignatorAndValue(normalized: string): { designator: string | null; value: string } {
	if (!normalized) return { designator: null, value: "" }

	if (normalized.startsWith("# ")) {
		return { designator: null, value: normalized.slice(2).trim() }
	}

	const tokens = normalized.split(" ")

	if (tokens.length < 2) {
		return { designator: null, value: normalized }
	}

	const firstClean = tokens[0]!.replace(/\.+$/u, "")

	const rest = tokens.slice(1).join(" ").replace(/^#\s*/u, "").trim()

	if (!rest) return { designator: null, value: normalized }

	if (GENERIC_UNIT_DESIGNATORS.has(firstClean)) {
		return { designator: null, value: rest }
	}

	const canonical = EXTRA_UNIT_DESIGNATORS.get(firstClean) ?? US_UNIT_DESIGNATOR_LOOKUP.get(firstClean) ?? null

	if (canonical) {
		return { designator: canonical, value: rest }
	}

	return { designator: null, value: normalized }
}

/**
 * Reports whether a caller's requested unit matches a record's stored `detail.db.unit`.
 *
 * Matches normalized text and equivalent designator spellings such as `"Apt 200"` and `"#200"`.
 * Refuses mismatched designator classes such as `"Floor 2"` against `"Apt 2"`.
 * Returns `false` when the stored unit is `null` or empty.
 */
function unitsMatch(requestedUnit: string, storedUnit: string | null | undefined): boolean {
	const leftNorm = normalizeUnitSurface(requestedUnit)
	const rightNorm = normalizeUnitSurface(storedUnit)

	if (!leftNorm || !rightNorm) return false

	if (leftNorm === rightNorm) return true

	const left = parseUnitDesignatorAndValue(leftNorm)
	const right = parseUnitDesignatorAndValue(rightNorm)

	if (!left.value || left.value !== right.value) return false

	if (left.designator == null || right.designator == null) return true

	return left.designator === right.designator
}

/**
 * Ranks every candidate hit returned by one key level and marks the winning candidate.
 *
 * @throws When `hits` is empty or when a hit references a `sourceID` absent from `options.sources`.
 */
export function rankAddressKeyHits(
	hits: readonly AddressKeyHit[],
	options: RankAddressKeyHitsOptions
): RankedAddressResult {
	if (!hits.length) {
		throw new Error("rankAddressKeyHits requires at least one hit")
	}

	const rankSource = options.sourceRank ?? publisherRankOf
	const requestedUnit = options.requestedUnit?.trim() ? options.requestedUnit.trim() : null

	const entries = hits.map((hit) => {
		const sourceInfo = options.sources.get(hit.sourceID)

		if (!sourceInfo) {
			throw new Error(`lookup.db holds a key row of source ${hit.sourceID}, which its source table lacks`)
		}

		const detail = options.details?.get(hit.addressID)
		const unit = detail?.unit?.trim() ? detail.unit.trim() : null
		const placement = detail?.placement?.trim() ? detail.placement.trim() : null
		const placementClass = placement != null ? classifyPlacement(placement) : null
		const positionPreference = options.positionPreference ?? null
		const matchedUnit = requestedUnit != null ? unitsMatch(requestedUnit, unit) : false

		// When a unit is requested: matching unit (0) > base building without unit (1) > other unit (2).
		// When no unit is requested: base building without unit (0) > sub-unit (1).
		const unitRank = requestedUnit != null ? (matchedUnit ? 0 : unit === null ? 1 : 2) : unit !== null ? 1 : 0

		const distanceM = options.near
			? Math.round(haversine(hit.lat, hit.lon, options.near.lat, options.near.lon, "meters") * 100) / 100
			: null

		return {
			hit,
			sourceInfo,
			unitRank,
			matchedUnit,
			preferenceMismatch: positionPreference ? (placementClass === positionPreference ? 0 : 1) : 0,
			sourceRank: rankSource(sourceInfo),
			hasAuthority: sourceInfo.authority?.trim() ? 0 : 1,
			placementRank: placementRankOf(placement, positionPreference),
			unit,
			placement,
			placementClass,
			distanceM,
			sourceRecordID: detail?.sourceRecordID ?? null,
			externalIDs: detail?.externalIDs ?? null,
			certified: detail?.certified ?? null,
			localityNorm: detail?.localityNorm ?? null,
			postcode: detail?.postcode ?? null,
			streetRaw: detail?.streetRaw ?? null,
			number: detail?.number ?? null,
			names: detail?.names,
			locality: detail?.locality ?? null,
			dependentLocality: detail?.dependentLocality ?? null,
			region: detail?.region ?? null,
			subregion: detail?.subregion ?? null,
			adminCode: detail?.adminCode ?? null,
			detailAuthority: detail?.authority ?? null,
			status: detail?.status ?? null,
			supersededBy: detail?.supersededBy ?? null,
			disputed: Boolean(hit.disputed || detail?.disputed),
		}
	})

	if (entries.length > 1) {
		const compatibilityScores = new Map<(typeof entries)[number], number>()

		const physicalScoreOf = (entry: (typeof entries)[number]): number => {
			const scorer = options.physicalCompatibility

			if (!scorer) return 0

			const cached = compatibilityScores.get(entry)

			if (cached != null) return cached

			const raw = scorer({
				hit: entry.hit,
				source: entry.sourceInfo,
				detail: options.details?.get(entry.hit.addressID),
				placementClass: entry.placementClass,
				distanceM: entry.distanceM,
			})

			const score = typeof raw === "number" && Number.isFinite(raw) ? raw : 0

			compatibilityScores.set(entry, score)

			return score
		}

		entries.sort((left, right) => {
			return (
				left.unitRank - right.unitRank ||
				left.preferenceMismatch - right.preferenceMismatch ||
				left.sourceRank - right.sourceRank ||
				left.hasAuthority - right.hasAuthority ||
				left.placementRank - right.placementRank ||
				(left.distanceM ?? 0) - (right.distanceM ?? 0) ||
				physicalScoreOf(right) - physicalScoreOf(left) ||
				left.hit.sourceID - right.hit.sourceID ||
				left.hit.addressID - right.hit.addressID
			)
		})
	}

	const candidates: RankedAddressCandidate[] = entries.map((entry, index) => ({
		hit: entry.hit,
		source: entry.sourceInfo.name,
		...(entry.sourceInfo.license != null ? { license: entry.sourceInfo.license } : {}),
		authority: entry.detailAuthority ?? entry.sourceInfo.authority,
		unit: entry.unit,
		placement: entry.placement,
		placementClass: entry.placementClass,
		distanceM: entry.distanceM,
		chosen: index === 0,
		...(requestedUnit != null ? { unitMatched: entry.matchedUnit } : {}),
		...(entry.sourceRecordID ? { sourceRecordID: entry.sourceRecordID } : {}),
		...(entry.externalIDs ? { externalIDs: entry.externalIDs } : {}),
		...(entry.certified != null ? { certified: entry.certified } : {}),
		...(entry.localityNorm ? { localityNorm: entry.localityNorm } : {}),
		...(entry.postcode ? { postcode: entry.postcode } : {}),
		...(entry.sourceInfo.hasExternalIDs ? { hasExternalIDs: true } : {}),
		...(entry.streetRaw != null ? { streetRaw: entry.streetRaw } : {}),
		...(entry.number != null ? { number: entry.number } : {}),
		...(entry.names ? { names: entry.names } : {}),
		...(entry.locality != null ? { locality: entry.locality } : {}),
		...(entry.dependentLocality != null ? { dependentLocality: entry.dependentLocality } : {}),
		...(entry.region != null ? { region: entry.region } : {}),
		...(entry.subregion != null ? { subregion: entry.subregion } : {}),
		...(entry.adminCode != null ? { adminCode: entry.adminCode } : {}),
		...(entry.status != null ? { status: entry.status } : {}),
		...(entry.supersededBy != null ? { supersededBy: entry.supersededBy } : {}),
		...(entry.disputed ? { disputed: true } : {}),
	}))

	const chosen = candidates[0]!
	let sourceDisagreementM: number | null = null

	for (let i = 1; i < candidates.length; i++) {
		const other = candidates[i]!

		if (other.source === chosen.source) continue

		const gapM =
			Math.round(haversine(chosen.hit.lat, chosen.hit.lon, other.hit.lat, other.hit.lon, "meters") * 100) / 100

		sourceDisagreementM = sourceDisagreementM === null ? gapM : Math.max(sourceDisagreementM, gapM)
	}

	return {
		chosen,
		candidates,
		sourceDisagreementM,
		...(requestedUnit != null ? { unitMatched: Boolean(chosen.unitMatched) } : {}),
	}
}
