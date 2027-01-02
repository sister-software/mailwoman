// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared runtime-only ranker input builder for live serving, veto passes, and training.
 *
 * Consumes runtime observations so v4 (26) and v5 (31) features match across train and serve.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import { ISO2_TO_NAME } from "@mailwoman/codex/country"
import { walkNodes } from "@mailwoman/core/decoder"
import type { GeocodeCandidate, GeocodeResult } from "@mailwoman/core/geocode"
import {
	formatPlaceID,
	isODbLPlaceID,
	isODbLSyntheticPlaceID,
	landmarkPlaceID,
	type ResolvedPlace,
} from "@mailwoman/core/resolver"
import {
	CONSTRAINED_CANDIDATE_FIELD_TAGS,
	scoreConstrainedCandidateDecode,
	type CachedViterbiDecodeState,
	type ConstrainedDecodeFields,
} from "@mailwoman/neural/decode/constrained"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { regionKeys } from "@mailwoman/resolver-wof-sqlite/labels/region"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import {
	detectRankerScript,
	isCoarseAdminPlacetype,
	isPremisePlacetype,
	isStreetPremisePlacetype,
	normalizeConstrainedDecodeGap,
	type RankerAddressScript,
	type RankerCandidateInput,
	type RankerQueryContext,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { foldForRankerComparison } from "@mailwoman/resolver/ranking/learned-ranker/helpers"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

import type { LearnedRoutingTelemetry, LearnedSpanRetrievalCandidate } from "#geocode/correction/learned-routing"

const CONSTRAINED_FIELD_TAG_SET: ReadonlySet<string> = new Set<string>(CONSTRAINED_CANDIDATE_FIELD_TAGS)

const ODBL_RETRIEVED_SOURCE_RE =
	/(?:^|[-_:/])(?:osm|openstreetmap|odbl|overture-divisions|overture-postal|ni-osm)(?:$|[-_:/])/iu

const PLACETYPE_TO_COMPONENT_TAG: Readonly<Record<string, ComponentTag>> = {
	locality: "locality",
	municipality: "locality",
	localadmin: "locality",
	borough: "locality",
	town: "locality",
	city: "locality",
	neighbourhood: "dependent_locality",
	neighborhood: "dependent_locality",
	microhood: "dependent_locality",
	macrohood: "dependent_locality",
	dependent_locality: "dependent_locality",
	suburb: "dependent_locality",
	district: "dependent_locality",
	county: "subregion",
	macrocounty: "subregion",
	subregion: "subregion",
	region: "region",
	macroregion: "region",
	state: "region",
	province: "region",
	prefecture: "region",
	country: "country",
	dependency: "country",
	postalcode: "postcode",
	postcode: "postcode",
	street: "street",
	address_point: "street",
	venue: "venue",
	poi: "venue",
	landmark: "venue",
	building: "building_name",
	building_name: "building_name",
}

/**
 * Runtime observation subset shared by live serving, veto passes, and offline ranker extraction.
 *
 * Excludes all ground-truth evaluation fields so training and serving build identical inputs.
 */
export type RankerResultObservation = Pick<
	GeocodeResult,
	"lat" | "lon" | "countryCode" | "locality" | "street" | "postcode" | "region" | "hierarchy"
> &
	Partial<
		Pick<GeocodeResult, "input" | "resolution_tier" | "house_number" | "venue" | "components" | "disputed" | "rooftop">
	> & {
		readonly candidates: readonly (GeocodeResult["candidates"][number] & {
			readonly population?: number | null
		})[]
	}

/**
 * Reconciled premise classification for street, house-number, and venue states.
 *
 * `hasStatedStreetAndNumber` matches standardization's strict street check.
 * `hasStatedStreetOrNumber` catches partial street or house-number queries.
 *
 * `hasStatedVenue` catches venue queries on coarse admin candidates.
 * `hasUnresolvedPremise` is true when stated premises lack a premise candidate.
 */
export interface QueryPremiseClassification {
	readonly hasStatedStreet: boolean
	readonly hasStatedHouseNumber: boolean
	readonly hasStatedVenue: boolean
	readonly hasStatedStreetAndNumber: boolean
	readonly hasStatedStreetOrNumber: boolean
	readonly hasStreetPremiseCandidates: boolean
	readonly hasPremiseCandidates: boolean
	readonly hasUnresolvedPremise: boolean
}

/**
 * Runtime-only options accepted by {@link buildRankerInputFromResult}.
 */
export interface BuildRankerInputOptions {
	readonly tree?: AddressTree | null
	readonly countryScope?: string | null
	readonly detectedScript?: RankerAddressScript | null
	readonly cachedViterbiDecodeState?: CachedViterbiDecodeState | null
	readonly populationByPlaceID?: ReadonlyMap<string, number> | null
	readonly excludeOSMSources?: boolean
	readonly telemetry?: LearnedRoutingTelemetry
}

/**
 * Complete runtime ranker input shared across training, calibration, live serving, and veto passes.
 */
export interface BuiltRankerInput {
	readonly query: RankerQueryContext
	readonly candidates: RankerCandidateInput[]
	readonly sourceByID: Map<string, string | null>
	readonly shouldConsultRanker: boolean
}

interface TreeCandidateMatchSignals {
	readonly exactMatch?: boolean
	readonly fuzzyMatch?: boolean
	readonly matchedAlias?: boolean
}

/**
 * Classifies stated premise components against the resolved tier and candidate placetypes.
 *
 * @public
 */
export function classifyQueryPremise(
	result: {
		readonly street?: string | null
		readonly house_number?: string | null
		readonly venue?: string | null
		readonly components?: Readonly<Record<string, string | undefined>> | null
		readonly resolution_tier?: GeocodeResult["resolution_tier"] | null
	},
	candidates: readonly Pick<RankerCandidateInput, "placetype">[]
): QueryPremiseClassification {
	const hasStatedStreet = Boolean(result.street?.trim() || result.components?.["street"]?.trim())
	const hasStatedHouseNumber = Boolean(result.house_number?.trim() || result.components?.["house_number"]?.trim())
	const hasStatedVenue = Boolean(result.venue?.trim() || result.components?.["venue"]?.trim())
	const hasStatedStreetAndNumber = hasStatedStreet && hasStatedHouseNumber
	const hasStatedStreetOrNumber = hasStatedStreet || hasStatedHouseNumber
	const hasStreetPremiseCandidates = candidates.some((cand) => isStreetPremisePlacetype(cand.placetype))
	const hasPremiseCandidates = candidates.some((cand) => isPremisePlacetype(cand.placetype))
	const isCoarseTier = result.resolution_tier === "admin" || result.resolution_tier === "postcode"

	let hasUnresolvedPremise = false

	if (hasStatedStreetOrNumber) {
		hasUnresolvedPremise = isCoarseTier || (candidates.length > 0 && !hasStreetPremiseCandidates)
	} else if (hasStatedVenue && isCoarseTier && !hasPremiseCandidates) {
		hasUnresolvedPremise = true
	}

	return {
		hasStatedStreet,
		hasStatedHouseNumber,
		hasStatedVenue,
		hasStatedStreetAndNumber,
		hasStatedStreetOrNumber,
		hasStreetPremiseCandidates,
		hasPremiseCandidates,
		hasUnresolvedPremise,
	}
}

/**
 * Reports whether a query stated a street, house number, or venue without premise-level resolution.
 *
 * @public
 */
export function computeHasUnresolvedPremise(
	result: {
		readonly street?: string | null
		readonly house_number?: string | null
		readonly venue?: string | null
		readonly components?: Readonly<Record<string, string | undefined>> | null
		readonly resolution_tier?: GeocodeResult["resolution_tier"] | null
	},
	candidates: readonly Pick<RankerCandidateInput, "placetype">[]
): boolean {
	return classifyQueryPremise(result, candidates).hasUnresolvedPremise
}

/**
 * Builds the short text span queried against `span-embed.mwn1` and the GBDT ranker.
 */
export function buildQuerySpanForRetrieval(
	result: Pick<RankerResultObservation, "street" | "locality" | "input">
): string {
	return result.street?.trim() || result.locality?.trim() || result.input?.trim() || ""
}

/**
 * Reports whether `candidates` includes street or address-point entries in the premise candidate space.
 */
export function hasPremiseRankerCandidates(candidates: readonly Pick<RankerCandidateInput, "placetype">[]): boolean {
	return candidates.some((cand) => isStreetPremisePlacetype(cand.placetype))
}

/**
 * Reports whether two region surface forms refer to the same subdivision.
 *
 * Expands ISO and postal abbreviations such as `PA` and `Pennsylvania` or `ON` and `Ontario`.
 */
export function rankerRegionsAgree(
	left: string | null | undefined,
	right: string | null | undefined,
	countryAlpha2?: string | null
): boolean {
	if (!left?.trim() || !right?.trim()) return false

	const leftKeys = regionKeys(left, countryAlpha2)
	const rightKeys = regionKeys(right, countryAlpha2)

	for (const key of leftKeys) {
		if (key && rightKeys.has(key)) return true
	}

	const leftNorm = normalizeLocalityForKey(left)
	const rightNorm = normalizeLocalityForKey(right)

	return Boolean(leftNorm && rightNorm && leftNorm === rightNorm)
}

/**
 * Normalizes and compares two postcode strings using `addressPostcodeKey`.
 *
 * Ensures formatting spaces (such as `"DN2 4PE"` vs `"DN24PE"`) never register as mismatches or fuzzy hits.
 */
export function rankerPostcodesMatch(
	countryCode: string | null | undefined,
	left: string | null | undefined,
	right: string | null | undefined
): boolean {
	if (!left?.trim() || !right?.trim()) return false

	const cc = countryCode?.trim().toUpperCase() ?? ""
	const leftKey = addressPostcodeKey(cc, left)
	const rightKey = addressPostcodeKey(cc, right)

	return Boolean(leftKey && rightKey && leftKey === rightKey)
}

/**
 * Computes the canonical ranker candidate identifier shared across training, serving, and ordering.
 */
export function rankerCandidateID(cand: Pick<GeocodeCandidate, "placeID" | "tag" | "name" | "countryCode">): string {
	return cand.placeID ?? `${cand.tag}:${cand.name}:${cand.countryCode ?? ""}`
}

function addCandidateFieldValue(
	fields: Partial<Record<ComponentTag, string[]>>,
	tag: ComponentTag,
	value: string | null | undefined
): void {
	const trimmed = value?.trim()

	if (!trimmed) return

	const existing = fields[tag]

	if (!existing) {
		fields[tag] = [trimmed]

		return
	}

	if (!existing.includes(trimmed)) {
		existing.push(trimmed)
	}
}

function candidateFieldsForConstrainedDecode(
	candidate: Pick<RankerCandidateInput, "name" | "placetype" | "postcode" | "countryCode" | "matchedAlias">,
	sourceCandidate?: Pick<GeocodeCandidate, "tag" | "value" | "matchedAlias"> | null,
	retrievedCandidate?: Pick<LearnedSpanRetrievalCandidate, "houseNumber" | "unit"> | null
): ConstrainedDecodeFields {
	const fields: Partial<Record<ComponentTag, string[]>> = {}
	const placetypeKey = candidate.placetype?.trim().toLowerCase() ?? ""

	const primaryTag: ComponentTag | null =
		PLACETYPE_TO_COMPONENT_TAG[placetypeKey] ??
		(sourceCandidate?.tag != null && CONSTRAINED_FIELD_TAG_SET.has(sourceCandidate.tag)
			? (sourceCandidate.tag as ComponentTag)
			: null)

	if (primaryTag != null) {
		addCandidateFieldValue(fields, primaryTag, candidate.name)

		if ((candidate.matchedAlias === true || sourceCandidate?.matchedAlias === true) && sourceCandidate?.value) {
			addCandidateFieldValue(fields, primaryTag, sourceCandidate.value)
		}
	}

	addCandidateFieldValue(fields, "postcode", candidate.postcode)
	addCandidateFieldValue(fields, "house_number", retrievedCandidate?.houseNumber)
	addCandidateFieldValue(fields, "unit", retrievedCandidate?.unit)

	const countryCode = candidate.countryCode?.trim().toUpperCase()

	if (primaryTag === "country" && countryCode) {
		const canonicalCountry = ISO2_TO_NAME.get(countryCode)

		if (canonicalCountry) {
			addCandidateFieldValue(fields, "country", canonicalCountry)
		}

		addCandidateFieldValue(fields, "country", countryCode)
	}

	return fields
}

function attachConstrainedDecodeSignals(
	candidates: readonly RankerCandidateInput[],
	options: {
		readonly cachedViterbiDecodeState?: CachedViterbiDecodeState | null
		readonly resultCandidates?: readonly Pick<
			GeocodeCandidate,
			"placeID" | "tag" | "name" | "value" | "countryCode" | "matchedAlias"
		>[]
		readonly retrievedCandidates?: readonly LearnedSpanRetrievalCandidate[]
		readonly telemetry?: LearnedRoutingTelemetry
	}
): RankerCandidateInput[] {
	const decodeState = options.cachedViterbiDecodeState

	if (decodeState == null || !candidates.length) {
		return [...candidates]
	}

	const resultCandidates = options.resultCandidates ?? []
	const retrievedByID = new Map<string, LearnedSpanRetrievalCandidate>()

	for (const hit of options.retrievedCandidates ?? []) {
		retrievedByID.set(hit.id, hit)
	}

	const resultByPlaceID = new Map<string, (typeof resultCandidates)[number]>()

	for (const entry of resultCandidates) {
		if (entry.placeID != null && !resultByPlaceID.has(entry.placeID)) {
			resultByPlaceID.set(entry.placeID, entry)
		}
	}

	return candidates.map((cand, index) => {
		const byIndex = index < resultCandidates.length ? resultCandidates[index] : undefined

		const sourceCandidate =
			(byIndex != null && byIndex.name === cand.name ? byIndex : undefined) ?? resultByPlaceID.get(cand.id) ?? null

		const retrievedCandidate = retrievedByID.get(cand.id) ?? null
		const candidateFields = candidateFieldsForConstrainedDecode(cand, sourceCandidate, retrievedCandidate)

		const scored = scoreConstrainedCandidateDecode({
			viterbiInput: decodeState.viterbiInput,
			labels: decodeState.labels,
			unconstrainedScore: decodeState.unconstrainedScore,
			tokens: decodeState.tokens,
			candidateFields,
		})

		if (options.telemetry != null) {
			options.telemetry.constrainedDecodeCalls = (options.telemetry.constrainedDecodeCalls ?? 0) + 1
		}

		return {
			...cand,
			constrainedDecodeGap: normalizeConstrainedDecodeGap(scored.gap, scored.constrainedTokenCount),
			hasConstrainedDecodeSignal: true,
		}
	})
}

function resolvePlaceEntryID(entry: Partial<ResolvedPlace>): string | null {
	if (entry.id == null || entry.id === 0 || entry.id === "") return null

	if (entry.placetype === "venue") return landmarkPlaceID(entry.id)

	return typeof entry.id === "number" ? formatPlaceID(entry.id) : `wof:${entry.id}`
}

function collectCandidatePopulationsFromTree(tree: AddressTree | null | undefined): Map<string, number> {
	const populations = new Map<string, number>()

	if (!tree) return populations

	const record = (placeID: string | null | undefined, pop: unknown): void => {
		if (!placeID || typeof pop !== "number" || !Number.isFinite(pop) || pop <= 0) return

		if (!populations.has(placeID)) {
			populations.set(placeID, pop)
		}
	}

	for (const node of walkNodes(tree.roots)) {
		record(node.placeID, node.metadata?.["resolver_population"])

		for (const list of [node.alternatives, node.considered]) {
			if (!Array.isArray(list)) continue

			for (const entry of list as readonly Partial<ResolvedPlace>[]) {
				record(resolvePlaceEntryID(entry), entry.population)
			}
		}
	}

	return populations
}

function collectCandidateMatchSignalsFromTree(
	tree: AddressTree | null | undefined
): Map<string, TreeCandidateMatchSignals> {
	const signals = new Map<string, TreeCandidateMatchSignals>()

	if (!tree) return signals

	const record = (placeID: string | null | undefined, next: TreeCandidateMatchSignals): void => {
		if (!placeID) return

		if (next.exactMatch == null && next.fuzzyMatch == null && next.matchedAlias == null) return

		const existing = signals.get(placeID)

		if (!existing) {
			signals.set(placeID, next)

			return
		}

		signals.set(placeID, {
			...(existing.exactMatch != null
				? { exactMatch: existing.exactMatch }
				: next.exactMatch != null
					? { exactMatch: next.exactMatch }
					: {}),
			...(existing.fuzzyMatch === true || next.fuzzyMatch === true ? { fuzzyMatch: true } : {}),
			...(existing.matchedAlias === true || next.matchedAlias === true ? { matchedAlias: true } : {}),
		})
	}

	for (const node of walkNodes(tree.roots)) {
		const meta = node.metadata

		if (meta) {
			record(node.placeID, {
				...(typeof meta["resolver_exact_match"] === "boolean" ? { exactMatch: meta["resolver_exact_match"] } : {}),
				...(meta["resolver_fuzzy_match"] === true ? { fuzzyMatch: true } : {}),
				...(meta["resolver_matched_alias"] === true ? { matchedAlias: true } : {}),
			})
		}

		for (const list of [node.alternatives, node.considered]) {
			if (!Array.isArray(list)) continue

			for (const entry of list as readonly Partial<ResolvedPlace>[]) {
				record(resolvePlaceEntryID(entry), {
					...(typeof entry.exactMatch === "boolean" ? { exactMatch: entry.exactMatch } : {}),
					...(entry.fuzzyMatch === true ? { fuzzyMatch: true } : {}),
					...(entry.matchedAlias === true ? { matchedAlias: true } : {}),
				})
			}
		}
	}

	return signals
}

function treeHasDisputedAddressPoint(tree: AddressTree | null | undefined): boolean {
	if (!tree) return false

	for (const node of walkNodes(tree.roots)) {
		const apMeta = node.metadata?.["address_point"] as Record<string, unknown> | undefined

		if (!apMeta) continue

		if (apMeta["disputed"] === true) return true

		const apRecord = apMeta["record"] as Record<string, unknown> | undefined

		if (apRecord?.["disputed"] === true) return true
	}

	return false
}

function computeCandidateParentAgreement(params: {
	readonly placeID: string | null
	readonly queryRegion: string | null
	readonly countryScope: string | null
	readonly hierarchy: RankerResultObservation["hierarchy"]
	readonly winningHierarchyIDs: ReadonlySet<string>
}): boolean | null {
	const { placeID, queryRegion, countryScope, hierarchy, winningHierarchyIDs } = params

	if (queryRegion == null || !queryRegion.trim()) return null

	if (placeID == null || !winningHierarchyIDs.has(placeID)) return null

	const regionEntries = hierarchy.filter(
		(entry) => entry.tag === "region" || entry.tag === "prefecture" || entry.tag === "subregion"
	)

	const matchesQuery = (entry: { readonly name: string; readonly value: string }): boolean =>
		rankerRegionsAgree(entry.name, queryRegion, countryScope) ||
		rankerRegionsAgree(entry.value, queryRegion, countryScope)

	if (regionEntries.some((entry) => entry.in_winner_lineage !== false && matchesQuery(entry))) {
		return true
	}

	if (regionEntries.some((entry) => entry.in_winner_lineage === false && matchesQuery(entry))) {
		return false
	}

	return null
}

function isPostcodeCandidateType(placetype: string | null | undefined, tag?: string | null): boolean {
	const pt = placetype?.trim().toLowerCase() ?? ""

	return pt === "postalcode" || pt === "postcode" || tag === "postcode"
}

function normalizedCandidateSpanExactMatch(params: {
	readonly candidateName: string
	readonly comparisonSpan: string
	readonly placetype: string | null | undefined
	readonly tag?: string | null
	readonly countryCode: string | null | undefined
}): boolean {
	const { candidateName, comparisonSpan, placetype, tag, countryCode } = params

	if (!candidateName.trim() || !comparisonSpan.trim()) return false

	if (isPostcodeCandidateType(placetype, tag)) {
		return rankerPostcodesMatch(countryCode, candidateName, comparisonSpan)
	}

	const normCand = normalizeLocalityForKey(candidateName)
	const normSpan = normalizeLocalityForKey(comparisonSpan)

	if (normCand && normSpan && normCand === normSpan) return true

	const foldedCand = foldForRankerComparison(candidateName, { country: countryCode })
	const foldedSpan = foldForRankerComparison(comparisonSpan, { country: countryCode })

	return Boolean(foldedCand && foldedSpan && foldedCand === foldedSpan)
}

function deriveCandidateMatchFlags(params: {
	readonly candidateName: string
	readonly comparisonSpan: string
	readonly placetype: string | null | undefined
	readonly tag?: string | null
	readonly countryCode: string | null | undefined
	readonly candidateMatchedAlias: boolean
	readonly treeSignals: TreeCandidateMatchSignals | undefined
}): { readonly exactMatch: boolean; readonly fuzzyMatch: boolean; readonly matchedAlias: boolean } {
	const { candidateName, comparisonSpan, placetype, tag, countryCode, candidateMatchedAlias, treeSignals } = params
	const matchedAlias = candidateMatchedAlias || treeSignals?.matchedAlias === true
	const isPostcode = isPostcodeCandidateType(placetype, tag)

	const normalizedExact = normalizedCandidateSpanExactMatch({
		candidateName,
		comparisonSpan,
		placetype,
		tag,
		countryCode,
	})

	// Normalized postcode equivalence ("DN2 4PE" === "DN24PE") never sets `hasFuzzyMatch = 1`.
	if (isPostcode && normalizedExact) {
		return { exactMatch: true, fuzzyMatch: false, matchedAlias }
	}

	if (treeSignals?.fuzzyMatch === true) {
		return { exactMatch: false, fuzzyMatch: true, matchedAlias }
	}

	if (treeSignals?.exactMatch != null) {
		const exactMatch = treeSignals.exactMatch && !matchedAlias
		const fuzzyMatch = !treeSignals.exactMatch && !matchedAlias && !normalizedExact

		return { exactMatch, fuzzyMatch, matchedAlias }
	}

	if (matchedAlias) {
		return { exactMatch: false, fuzzyMatch: false, matchedAlias: true }
	}

	return normalizedExact
		? { exactMatch: true, fuzzyMatch: false, matchedAlias: false }
		: { exactMatch: false, fuzzyMatch: true, matchedAlias: false }
}

interface CandidateAssemblyContext {
	readonly result: RankerResultObservation
	readonly queryPostcode: string | null
	readonly queryRegion: string | null
	readonly countryScope: string | null
	readonly resultDisputed: boolean
	readonly fallbackComparisonSpan: string
	readonly winningHierarchyIDs: ReadonlySet<string>
	readonly populationsByPlaceID: ReadonlyMap<string, number>
	readonly matchSignalsByPlaceID: ReadonlyMap<string, TreeCandidateMatchSignals>
}

function buildDeterministicCandidate(
	cand: RankerResultObservation["candidates"][number],
	id: string,
	ctx: CandidateAssemblyContext
): RankerCandidateInput {
	const population =
		typeof cand.population === "number" && Number.isFinite(cand.population) && cand.population > 0
			? cand.population
			: cand.placeID != null
				? (ctx.populationsByPlaceID.get(cand.placeID) ?? null)
				: null

	const parentAgreement = computeCandidateParentAgreement({
		placeID: cand.placeID,
		queryRegion: ctx.queryRegion,
		countryScope: ctx.countryScope,
		hierarchy: ctx.result.hierarchy,
		winningHierarchyIDs: ctx.winningHierarchyIDs,
	})

	const candPostcode = cand.placetype === "postalcode" ? cand.name : null
	const effectiveCountry = ctx.countryScope ?? cand.countryCode?.trim().toUpperCase() ?? null

	const postcodeAgreement =
		ctx.queryPostcode != null && candPostcode != null
			? rankerPostcodesMatch(effectiveCountry, candPostcode, ctx.queryPostcode)
			: null

	const matchFlags = deriveCandidateMatchFlags({
		candidateName: cand.name,
		comparisonSpan: cand.value?.trim() || ctx.fallbackComparisonSpan,
		placetype: cand.placetype,
		tag: cand.tag,
		countryCode: effectiveCountry,
		candidateMatchedAlias: cand.matchedAlias === true,
		treeSignals: cand.placeID != null ? ctx.matchSignalsByPlaceID.get(cand.placeID) : undefined,
	})

	return {
		id,
		name: cand.name,
		placetype: cand.placetype,
		countryCode: cand.countryCode,
		baseScore: typeof cand.score === "number" && Number.isFinite(cand.score) ? cand.score : null,
		population,
		postcode: candPostcode,
		parentAgreement,
		postcodeAgreement,
		lat: cand.lat,
		lon: cand.lon,
		exactMatch: matchFlags.exactMatch,
		fuzzyMatch: matchFlags.fuzzyMatch,
		matchedAlias: matchFlags.matchedAlias,
		outsideScope: cand.outsideScope === true,
		isCoarseAdmin: isCoarseAdminPlacetype(cand.placetype),
		isDisputedCoordinate: ctx.resultDisputed && isStreetPremisePlacetype(cand.placetype),
	}
}

function mergeRetrievedCandidate(
	hit: LearnedSpanRetrievalCandidate,
	existing: RankerCandidateInput | undefined,
	ctx: CandidateAssemblyContext
): RankerCandidateInput {
	const hitDisputed =
		hit.isDisputedCoordinate != null
			? hit.isDisputedCoordinate === true
			: ctx.resultDisputed && isStreetPremisePlacetype(hit.placetype)

	if (existing != null) {
		const mergedPostcode = hit.postcode ?? existing.postcode ?? null
		const effectiveCountry = ctx.countryScope ?? hit.countryCode ?? existing.countryCode ?? null

		const mergedPostcodeAgreement =
			existing.postcodeAgreement != null
				? existing.postcodeAgreement
				: ctx.queryPostcode != null && mergedPostcode != null
					? rankerPostcodesMatch(effectiveCountry, mergedPostcode, ctx.queryPostcode)
					: null

		return {
			...existing,
			embedCosine: hit.embedCosine,
			...(hit.postcode != null ? { postcode: hit.postcode } : {}),
			...(mergedPostcodeAgreement != null ? { postcodeAgreement: mergedPostcodeAgreement } : {}),
			...(hit.population != null ? { population: hit.population } : {}),
			...(hit.lat != null ? { lat: hit.lat } : {}),
			...(hit.lon != null ? { lon: hit.lon } : {}),
			...(hit.h3Cell != null ? { h3Cell: hit.h3Cell } : {}),
			...(hit.spatialContext != null ? { spatialContext: hit.spatialContext } : {}),
			isDisputedCoordinate: existing.isDisputedCoordinate === true || hitDisputed,
		}
	}

	const effectiveCountry = ctx.countryScope ?? hit.countryCode?.trim().toUpperCase() ?? null
	const hitPostcode = hit.postcode ?? (hit.placetype === "postalcode" ? hit.name : null)

	const postcodeAgreement =
		ctx.queryPostcode != null && hitPostcode != null
			? rankerPostcodesMatch(effectiveCountry, hitPostcode, ctx.queryPostcode)
			: null

	const matchFlags = deriveCandidateMatchFlags({
		candidateName: hit.name,
		comparisonSpan: ctx.fallbackComparisonSpan,
		placetype: hit.placetype ?? null,
		countryCode: effectiveCountry,
		candidateMatchedAlias: false,
		treeSignals: undefined,
	})

	return {
		id: hit.id,
		name: hit.name,
		placetype: hit.placetype ?? null,
		countryCode: hit.countryCode ?? null,
		baseScore: null,
		postcode: hitPostcode,
		postcodeAgreement,
		population: hit.population ?? null,
		lat: hit.lat ?? null,
		lon: hit.lon ?? null,
		...(hit.h3Cell != null ? { h3Cell: hit.h3Cell } : {}),
		...(hit.spatialContext != null ? { spatialContext: hit.spatialContext } : {}),
		embedCosine: hit.embedCosine,
		exactMatch: matchFlags.exactMatch,
		fuzzyMatch: matchFlags.fuzzyMatch,
		matchedAlias: matchFlags.matchedAlias,
		outsideScope: false,
		isCoarseAdmin: isCoarseAdminPlacetype(hit.placetype),
		isDisputedCoordinate: hitDisputed,
	}
}

function shouldConsultRankerForResult(
	result: Pick<RankerResultObservation, "resolution_tier">,
	candidates: readonly Pick<RankerCandidateInput, "placetype">[]
): boolean {
	if (!candidates.length) return false

	if (result.resolution_tier === "address_point" && !hasPremiseRankerCandidates(candidates)) {
		return false
	}

	return true
}

function buildRankerQuerySpan(
	result: Pick<RankerResultObservation, "candidates" | "locality" | "postcode" | "street" | "input">,
	candidates: readonly Pick<RankerCandidateInput, "placetype">[]
): string {
	if (hasPremiseRankerCandidates(candidates)) {
		return buildQuerySpanForRetrieval(result)
	}

	return (
		result.candidates[0]?.value?.trim() ||
		result.locality?.trim() ||
		result.postcode?.trim() ||
		result.street?.trim() ||
		result.input?.trim() ||
		""
	)
}

/**
 * Builds the complete runtime-only ranker query context and candidate inputs from a geocode result.
 *
 * Shared by live serving, veto passes, and offline ranker extraction.
 * Guarantees bit-identical v4 (26-column) and v5 (31-column) features without train/serve skew.
 */
export function buildRankerInputFromResult(
	result: RankerResultObservation,
	retrieved: readonly LearnedSpanRetrievalCandidate[] = [],
	options: BuildRankerInputOptions = {}
): BuiltRankerInput {
	const excludeOSMSources = options.excludeOSMSources === true

	const visibleResultCandidates = excludeOSMSources
		? result.candidates.filter((cand) => !isODbLPlaceID(cand.placeID) && !isODbLPlaceID(rankerCandidateID(cand)))
		: result.candidates

	const visibleRetrieved = excludeOSMSources
		? retrieved.filter(
				(hit) =>
					!isODbLPlaceID(hit.id) &&
					!isODbLSyntheticPlaceID(hit.recordID) &&
					!(hit.source != null && ODBL_RETRIEVED_SOURCE_RE.test(hit.source))
			)
		: retrieved

	const out: RankerCandidateInput[] = []
	const byID = new Map<string, number>()
	const sourceByID = new Map<string, string | null>()

	const winningHierarchyIDs = new Set(
		result.hierarchy
			.filter((entry) => entry.in_winner_lineage !== false && entry.placeID != null)
			.map((entry) => entry.placeID!)
	)

	const ctx: CandidateAssemblyContext = {
		result,
		queryPostcode: result.postcode?.trim() || null,
		queryRegion: result.region?.trim() || null,
		countryScope: (options.countryScope ?? result.countryCode)?.trim().toUpperCase() || null,
		resultDisputed: Boolean(result.disputed || result.rooftop?.disputed || treeHasDisputedAddressPoint(options.tree)),
		fallbackComparisonSpan:
			visibleResultCandidates[0]?.value?.trim() ||
			result.locality?.trim() ||
			result.postcode?.trim() ||
			result.street?.trim() ||
			result.input?.trim() ||
			"",
		winningHierarchyIDs,
		populationsByPlaceID: options.populationByPlaceID ?? collectCandidatePopulationsFromTree(options.tree),
		matchSignalsByPlaceID: collectCandidateMatchSignalsFromTree(options.tree),
	}

	for (const cand of visibleResultCandidates) {
		const id = rankerCandidateID(cand)

		if (byID.has(id)) continue

		byID.set(id, out.length)
		sourceByID.set(id, cand.placeID?.startsWith("wof:") ? "whosonfirst" : null)
		out.push(buildDeterministicCandidate(cand, id, ctx))
	}

	for (const hit of visibleRetrieved) {
		if (hit.source != null) {
			sourceByID.set(hit.id, hit.source)
		} else if (!sourceByID.has(hit.id)) {
			sourceByID.set(hit.id, hit.id.startsWith("wof:") ? "whosonfirst" : null)
		}

		const existingIdx = byID.get(hit.id)

		if (existingIdx != null) {
			out[existingIdx] = mergeRetrievedCandidate(hit, out[existingIdx], ctx)
		} else {
			byID.set(hit.id, out.length)
			out.push(mergeRetrievedCandidate(hit, undefined, ctx))
		}
	}

	const shouldConsultRanker = shouldConsultRankerForResult(result, out)

	const candidates =
		shouldConsultRanker && options.cachedViterbiDecodeState != null
			? attachConstrainedDecodeSignals(out, {
					cachedViterbiDecodeState: options.cachedViterbiDecodeState,
					resultCandidates: visibleResultCandidates,
					retrievedCandidates: visibleRetrieved,
					...(options.telemetry != null ? { telemetry: options.telemetry } : {}),
				})
			: out

	const querySpan = buildRankerQuerySpan({ ...result, candidates: visibleResultCandidates }, candidates)
	const scriptInput = result.input?.trim() || buildQuerySpanForRetrieval(result) || querySpan
	const script = options.detectedScript ?? detectRankerScript(scriptInput)

	const inputIsValidInGazetteer = candidates.some((cand) => {
		if (cand.outsideScope === true || cand.exactMatch !== true) return false

		const candCountry = cand.countryCode?.trim().toUpperCase() || null

		if (ctx.countryScope != null && candCountry != null && candCountry !== ctx.countryScope) {
			return false
		}

		return normalizedCandidateSpanExactMatch({
			candidateName: cand.name,
			comparisonSpan: querySpan,
			placetype: cand.placetype,
			countryCode: ctx.countryScope ?? candCountry,
		})
	})

	const query: RankerQueryContext = {
		text: querySpan,
		countryScope: ctx.countryScope,
		script,
		postcode: ctx.queryPostcode,
		regionQualifier: ctx.queryRegion,
		isStreet: hasPremiseRankerCandidates(candidates),
		hasUnresolvedPremise: computeHasUnresolvedPremise(result, candidates),
		inputIsValidInGazetteer,
	}

	return {
		query,
		candidates,
		sourceByID,
		shouldConsultRanker,
	}
}
