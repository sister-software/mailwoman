// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Internal candidate-building, retrieval, and result-ordering helpers for learned routing.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import { ISO2_TO_NAME } from "@mailwoman/codex/country"
import { AbbreviationToDirectional } from "@mailwoman/codex/us"
import { walkNodes, type AddressTree } from "@mailwoman/core/decoder"
import { type GeocodeCandidate, type GeocodeResult, StandardizationAction } from "@mailwoman/core/geocode"
import { formatPlaceID, type ResolvedPlace } from "@mailwoman/core/resolver"
import {
	CONSTRAINED_CANDIDATE_FIELD_TAGS,
	scoreConstrainedCandidateDecode,
	type CachedViterbiDecodeState,
	type ConstrainedDecodeFields,
} from "@mailwoman/neural/decode/constrained"
import { openRaBitQIndex, RaBitQFormatError, RaBitQHeaderMismatchError } from "@mailwoman/neural/rabitq"
import { regionKeys } from "@mailwoman/resolver-wof-sqlite/labels/region"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import {
	isCoarseAdminPlacetype,
	LearnedRankerAction,
	normalizeConstrainedDecodeGap,
	type LearnedRankerResult,
	type RankerAddressScript,
	type RankerCandidateInput,
} from "@mailwoman/resolver/ranking/learned-ranker"

import type {
	LearnedCorrectionRoutingOptions,
	LearnedRoutingDiagnostic,
	LearnedRoutingTelemetry,
	LearnedSpanRetrievalCandidate,
} from "#geocode/correction/learned-routing"

const DEFAULT_RETRIEVAL_TOP_K = 8
const PREMISE_PLACETYPES: ReadonlySet<string> = new Set(["address_point", "street", "venue"])

const CONSTRAINED_FIELD_TAG_SET: ReadonlySet<string> = new Set<string>(CONSTRAINED_CANDIDATE_FIELD_TAGS)

const PLACETYPE_TO_COMPONENT_TAG: Readonly<Record<string, ComponentTag>> = {
	locality: "locality",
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

/**
 * Builds structured candidate fields for {@link scoreConstrainedCandidateDecode} using only
 * the candidate's own attributes so training and serving compute identical constraints.
 */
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

/**
 * Attaches `constrainedDecodeGap` and `hasConstrainedDecodeSignal` when cached emissions exist.
 *
 * Shared by live serving (`learned-routing.ts`) and offline feature extraction (`features.ts`).
 */
export function attachConstrainedDecodeSignals(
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

/**
 * Reports whether a query stated a street or house number without premise-level resolution.
 */
export function computeHasUnresolvedPremise(
	result: {
		readonly street?: string | null
		readonly house_number?: string | null
		readonly components?: Readonly<Record<string, string | undefined>> | null
		readonly resolution_tier?: GeocodeResult["resolution_tier"] | null
	},
	candidates: readonly Pick<RankerCandidateInput, "placetype">[]
): boolean {
	const statedPremise = Boolean(
		result.street?.trim() ||
		result.house_number?.trim() ||
		result.components?.["street"]?.trim() ||
		result.components?.["house_number"]?.trim()
	)

	if (!statedPremise) return false

	if (result.resolution_tier === "admin" || result.resolution_tier === "postcode") {
		return true
	}

	if (
		candidates.length &&
		candidates.every((cand) => cand.placetype != null && !PREMISE_PLACETYPES.has(cand.placetype))
	) {
		return true
	}

	return false
}

/**
 * Collects positive WOF `population` values from a resolved {@link AddressTree}'s nodes,
 * alternatives, and considered places keyed by `placeID`.
 */
export function collectCandidatePopulationsFromTree(tree: AddressTree | null | undefined): Map<string, number> {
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
				if (entry?.id == null || entry.id === 0 || entry.id === "") continue

				const placeID = typeof entry.id === "number" ? formatPlaceID(entry.id) : `wof:${entry.id}`

				record(placeID, entry.population)
			}
		}
	}

	return populations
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
 * Evaluates whether a candidate's winning hierarchy lineage agrees with the query's region qualifier.
 */
export function computeCandidateParentAgreement(params: {
	readonly placeID: string | null
	readonly queryRegion: string | null
	readonly countryScope: string | null
	readonly hierarchy: readonly {
		readonly tag: string
		readonly value: string
		readonly name: string
		readonly placeID: string | null
		readonly in_winner_lineage?: boolean | null
	}[]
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

/**
 * Opposite directional pairs that embedding similarity or GBDT ranker scores may never override.
 */
export const OPPOSITE_DIRECTIONALS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
	["north", new Set(["south", "southeast", "southwest"])],
	["south", new Set(["north", "northeast", "northwest"])],
	["east", new Set(["west", "northwest", "southwest"])],
	["west", new Set(["east", "northeast", "southeast"])],
	["northeast", new Set(["southwest", "south", "west"])],
	["southwest", new Set(["northeast", "north", "east"])],
	["northwest", new Set(["southeast", "south", "east"])],
	["southeast", new Set(["northwest", "north", "west"])],
])

/**
 * Normalizes a house-number string for hard-invariant comparison.
 */
export function normalizeHouseNumberToken(value: string | null | undefined): string | null {
	if (value == null) return null

	const cleaned = value.trim().toLowerCase().replaceAll(/\s+/gu, "")

	return cleaned.length ? cleaned : null
}

/**
 * Normalizes a unit designator string for hard-invariant comparison.
 */
export function normalizeUnitToken(value: string | null | undefined): string | null {
	if (value == null) return null

	const cleaned = value
		.trim()
		.toLowerCase()
		.replace(/^(?:apt|apartment|suite|ste|unit|lot|fl|floor|rm|room|bldg|building|#)\.?\s*/u, "")
		.replaceAll(/\s+/gu, "")

	return cleaned.length ? cleaned : null
}

/**
 * Extracts a canonical leading or trailing directional word from a street or directional span.
 */
export function extractCanonicalDirectional(streetOrDir: string | null | undefined): string | null {
	if (streetOrDir == null) return null

	const trimmed = streetOrDir.trim()

	if (!trimmed) return null

	const direct = AbbreviationToDirectional.get(trimmed.toUpperCase())

	if (direct) return direct.toLowerCase().replaceAll(" ", "")

	const tokens = trimmed
		.replaceAll(/[.,]/gu, " ")
		.split(/\s+/u)
		.filter((token) => token.length > 0)

	if (!tokens.length) return null

	const first = AbbreviationToDirectional.get(tokens[0]!.toUpperCase())

	if (first && tokens.length > 1) {
		return first.toLowerCase().replaceAll(" ", "")
	}

	const last = AbbreviationToDirectional.get(tokens.at(-1)!.toUpperCase())

	if (last && tokens.length > 1) {
		return last.toLowerCase().replaceAll(" ", "")
	}

	return null
}

/**
 * Computes the effective per-script allowlist from routing options and artifact metadata.
 */
export function resolveEffectiveAllowedScripts(
	optionScripts?: readonly RankerAddressScript[] | null,
	artifactScripts?: readonly RankerAddressScript[] | null
): ReadonlySet<RankerAddressScript> | null {
	if (optionScripts != null && artifactScripts != null) {
		const artifactSet = new Set<RankerAddressScript>(artifactScripts)

		return new Set<RankerAddressScript>(optionScripts.filter((script) => artifactSet.has(script)))
	}

	if (optionScripts != null) return new Set<RankerAddressScript>(optionScripts)

	if (artifactScripts != null) return new Set<RankerAddressScript>(artifactScripts)

	return null
}

/**
 * Builds the short text span queried against `span-embed.mwn1` and the GBDT ranker.
 */
export function buildQuerySpanForRetrieval(result: GeocodeResult): string {
	return result.street?.trim() || result.locality?.trim() || result.input.trim()
}

/**
 * Reports whether `candidates` includes street or address-point entries in the premise candidate space.
 */
export function hasPremiseRankerCandidates(candidates: readonly RankerCandidateInput[]): boolean {
	return candidates.some((cand) => cand.placetype === "address_point" || cand.placetype === "street")
}

/**
 * Reports whether the calibrated GBDT ranker applies to `result` and `candidates`.
 *
 * Scopes the WOF admin-place ranker away from overriding corroborated `address_point` results
 * unless a premise-level (`address_point` or `street`) candidate set is present.
 */
export function shouldConsultRankerForResult(
	result: GeocodeResult,
	candidates: readonly RankerCandidateInput[]
): boolean {
	if (!candidates.length) return false

	if (result.resolution_tier === "address_point" && !hasPremiseRankerCandidates(candidates)) {
		return false
	}

	return true
}

/**
 * Selects the query span aligned with the candidate space being ranked.
 *
 * Uses the street span for premise candidates and the matched locality or admin span for WOF places.
 */
export function buildRankerQuerySpan(result: GeocodeResult, candidates: readonly RankerCandidateInput[]): string {
	if (hasPremiseRankerCandidates(candidates)) {
		return buildQuerySpanForRetrieval(result)
	}

	return (
		result.candidates[0]?.value?.trim() ||
		result.locality?.trim() ||
		result.postcode?.trim() ||
		result.street?.trim() ||
		result.input.trim()
	)
}

/**
 * Extracts an ISO 3166-1 alpha-2 country code from `scopeKey`, or `null` when unscoped.
 */
export function extractCountryFromScopeKey(scopeKey: string): string | null {
	const trimmed = scopeKey.trim()

	const prefixed = /^country:([A-Za-z]{2})$/u.exec(trimmed)

	if (prefixed) {
		const cc = prefixed[1]!.toUpperCase()

		return cc === "ZZ" ? null : cc
	}

	const scoped = /^([A-Za-z]{2})(?::|$)/u.exec(trimmed)

	if (scoped) {
		const cc = scoped[1]!.toUpperCase()

		return cc === "ZZ" ? null : cc
	}

	return null
}

function buildScopeKey(result: GeocodeResult): string {
	const cc = (result.countryCode ?? "ZZ").trim().toUpperCase()
	const pc = result.postcode?.trim().toUpperCase().replaceAll(/\s+/gu, "")

	if (pc) return `${cc}:pc:${pc}`

	const loc = result.locality?.trim().toLowerCase()

	if (loc) return `${cc}:loc:${loc}`

	return `${cc}:global`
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

/**
 * Merges deterministic geocode candidates and retrieved span-embed hits into ranker inputs.
 */
export function buildRankerCandidatesFromResult(
	result: GeocodeResult,
	retrieved: readonly LearnedSpanRetrievalCandidate[],
	tree?: AddressTree | null
): { readonly candidates: RankerCandidateInput[]; readonly sourceByID: Map<string, string | null> } {
	const out: RankerCandidateInput[] = []
	const byID = new Map<string, number>()
	const sourceByID = new Map<string, string | null>()
	const populationsByPlaceID = collectCandidatePopulationsFromTree(tree)
	const queryRegion = result.region?.trim() || null
	const countryScope = result.countryCode?.trim().toUpperCase() || null
	const resultDisputed = Boolean(result.disputed || result.rooftop?.disputed || treeHasDisputedAddressPoint(tree))

	const winningHierarchyIDs = new Set(
		result.hierarchy
			.filter((entry) => entry.in_winner_lineage !== false && entry.placeID != null)
			.map((entry) => entry.placeID!)
	)

	for (const cand of result.candidates) {
		const id = cand.placeID ?? `${cand.tag}:${cand.name}:${cand.countryCode ?? ""}`

		byID.set(id, out.length)
		sourceByID.set(id, cand.placeID?.startsWith("wof:") ? "whosonfirst" : null)

		const population = cand.placeID != null ? (populationsByPlaceID.get(cand.placeID) ?? null) : null

		const parentAgreement = computeCandidateParentAgreement({
			placeID: cand.placeID,
			queryRegion,
			countryScope,
			hierarchy: result.hierarchy,
			winningHierarchyIDs,
		})

		out.push({
			id,
			name: cand.name,
			placetype: cand.placetype,
			countryCode: cand.countryCode,
			baseScore: cand.score,
			population,
			postcode: cand.placetype === "postalcode" ? cand.name : null,
			parentAgreement,
			lat: cand.lat,
			lon: cand.lon,
			exactMatch: cand.matchedAlias ? false : true,
			matchedAlias: cand.matchedAlias ?? false,
			outsideScope: cand.outsideScope ?? false,
			isCoarseAdmin: isCoarseAdminPlacetype(cand.placetype),
			isDisputedCoordinate: resultDisputed && (cand.placetype === "address_point" || cand.placetype === "street"),
		})
	}

	for (const hit of retrieved) {
		const existingIdx = byID.get(hit.id)

		if (hit.source != null) {
			sourceByID.set(hit.id, hit.source)
		} else if (!sourceByID.has(hit.id)) {
			sourceByID.set(hit.id, hit.id.startsWith("wof:") ? "whosonfirst" : null)
		}

		const hitDisputed =
			hit.isDisputedCoordinate != null
				? hit.isDisputedCoordinate === true
				: resultDisputed && (hit.placetype === "address_point" || hit.placetype === "street")

		if (existingIdx != null) {
			const existing = out[existingIdx]!

			out[existingIdx] = {
				...existing,
				embedCosine: hit.embedCosine,
				...(hit.postcode != null ? { postcode: hit.postcode } : {}),
				...(hit.population != null ? { population: hit.population } : {}),
				...(hit.lat != null ? { lat: hit.lat } : {}),
				...(hit.lon != null ? { lon: hit.lon } : {}),
				...(hit.h3Cell != null ? { h3Cell: hit.h3Cell } : {}),
				...(hit.spatialContext != null ? { spatialContext: hit.spatialContext } : {}),
				isDisputedCoordinate: existing.isDisputedCoordinate === true || hitDisputed,
			}
		} else {
			byID.set(hit.id, out.length)

			out.push({
				id: hit.id,
				name: hit.name,
				placetype: hit.placetype ?? null,
				countryCode: hit.countryCode ?? null,
				baseScore: null,
				postcode: hit.postcode ?? null,
				population: hit.population ?? null,
				lat: hit.lat ?? null,
				lon: hit.lon ?? null,
				...(hit.h3Cell != null ? { h3Cell: hit.h3Cell } : {}),
				...(hit.spatialContext != null ? { spatialContext: hit.spatialContext } : {}),
				embedCosine: hit.embedCosine,
				fuzzyMatch: true,
				isCoarseAdmin: isCoarseAdminPlacetype(hit.placetype),
				isDisputedCoordinate: hitDisputed,
			})
		}
	}

	return { candidates: out, sourceByID }
}

/**
 * Executes scoped `span-embed.mwn1` + `RBQ1` retrieval with privacy-cache bypass and error degradation.
 */
export async function retrieveSpanCandidates(
	result: GeocodeResult,
	options: LearnedCorrectionRoutingOptions,
	privateOrBYOD: boolean,
	telemetry: LearnedRoutingTelemetry,
	emit: (diagnostic: LearnedRoutingDiagnostic) => void,
	isPrivateContext: (
		res: GeocodeResult,
		opts: Pick<LearnedCorrectionRoutingOptions, "isPrivateOrBYODQuery">,
		cands?: readonly LearnedSpanRetrievalCandidate[]
	) => boolean
): Promise<LearnedSpanRetrievalCandidate[]> {
	const retriever = options.spanEmbedRetriever

	if (!retriever) return []

	const spanText = buildQuerySpanForRetrieval(result)
	const scopeKey = buildScopeKey(result)
	const topK = options.topK ?? DEFAULT_RETRIEVAL_TOP_K
	const indexVersion = retriever.scopeIndexVersion?.(scopeKey) ?? retriever.indexVersion ?? "unversioned"
	const cacheKey = `${indexVersion}|topK=${topK}|${scopeKey}|${spanText}`

	if (options.sharedRetrievalCache != null) {
		if (privateOrBYOD) {
			telemetry.privacyBypassedSharedCache = true

			emit({
				code: "privacy_cache_bypassed",
				message: "Bypassed shared retrieval cache for private or BYOD query context.",
			})
		} else {
			const cachedHits = options.sharedRetrievalCache.get(cacheKey)

			if (cachedHits) return [...cachedHits]
		}
	}

	const retrieved: LearnedSpanRetrievalCandidate[] = []

	try {
		telemetry.spanEmbedCalls += 1
		const queryVec = await retriever.embedSpan(spanText)

		const scopeBlob = await retriever.loadScopeBlob(scopeKey)

		if (!scopeBlob) return []

		if (scopeBlob.fromCache !== true) {
			telemetry.rabitqBlobReads += 1
		}

		const index = openRaBitQIndex(scopeBlob.bytes, scopeBlob.expectedBinding, scopeBlob.rotation)

		for (const hit of index.search(queryVec, topK)) {
			const resolved = scopeBlob.resolveHit(hit)

			if (resolved != null) {
				retrieved.push(resolved)
			}
		}
	} catch (error) {
		if (error instanceof RaBitQHeaderMismatchError) {
			telemetry.degradedFromRaBitQError = true

			emit({
				code: "rabitq_header_mismatch",
				message: error.message,
				degradedToDeterministic: true,
				mismatches: error.mismatches,
			})

			return []
		}

		if (error instanceof RaBitQFormatError) {
			telemetry.degradedFromRaBitQError = true

			emit({
				code: "rabitq_format_error",
				message: error.message,
				degradedToDeterministic: true,
			})

			return []
		}

		telemetry.degradedFromRaBitQError = true

		emit({
			code: "rabitq_format_error",
			message: error instanceof Error ? error.message : String(error),
			degradedToDeterministic: true,
		})

		return []
	}

	const hasBYODHit = isPrivateContext(result, options, retrieved)

	if (options.sharedRetrievalCache != null && !privateOrBYOD && !hasBYODHit) {
		options.sharedRetrievalCache.set(cacheKey, [...retrieved])
	} else if (options.sharedRetrievalCache != null && hasBYODHit && !privateOrBYOD) {
		telemetry.privacyBypassedSharedCache = true

		emit({
			code: "privacy_cache_bypassed",
			message: "Bypassed shared retrieval cache write because retrieved candidates contain BYOD records.",
		})
	}

	return retrieved
}

/**
 * Reports whether `telemetry` recorded any learned-routing call.
 */
export function hasLearnedRoutingCalls(telemetry: LearnedRoutingTelemetry): boolean {
	return (
		telemetry.gbdtRankerCalls > 0 ||
		telemetry.spanEmbedCalls > 0 ||
		telemetry.rabitqBlobReads > 0 ||
		telemetry.detailDBReads > 0 ||
		(telemetry.constrainedDecodeCalls ?? 0) > 0 ||
		(telemetry.rankerVetoCalls ?? 0) > 0
	)
}

/**
 * Merges one geocode pass's telemetry into the request-level accumulator.
 */
export function mergeLearnedRoutingTelemetry(
	target: LearnedRoutingTelemetry,
	pass: LearnedRoutingTelemetry,
	hasPriorPass: boolean
): void {
	target.gbdtRankerCalls += pass.gbdtRankerCalls
	target.spanEmbedCalls += pass.spanEmbedCalls
	target.rabitqBlobReads += pass.rabitqBlobReads
	target.detailDBReads += pass.detailDBReads
	target.constrainedDecodeCalls = (target.constrainedDecodeCalls ?? 0) + (pass.constrainedDecodeCalls ?? 0)
	target.rankerVetoCalls = (target.rankerVetoCalls ?? 0) + (pass.rankerVetoCalls ?? 0)
	target.hardInvariantBlocks += pass.hardInvariantBlocks
	target.degradedFromRaBitQError ||= pass.degradedFromRaBitQError
	target.privacyBypassedSharedCache ||= pass.privacyBypassedSharedCache

	const zeroCallsAcrossRequest = !hasLearnedRoutingCalls(target)

	target.exactPathShortCircuited = hasPriorPass
		? target.exactPathShortCircuited && pass.exactPathShortCircuited && zeroCallsAcrossRequest
		: pass.exactPathShortCircuited && zeroCallsAcrossRequest
}

/**
 * Reorders `result.candidates` and updates coordinates when the ranker adopts a winning candidate.
 */
export function applyLearnedCandidateOrderingToResult(
	result: GeocodeResult,
	rankerResult: LearnedRankerResult,
	admissibleRetrieved: readonly LearnedSpanRetrievalCandidate[]
): void {
	if (rankerResult.abstained || !rankerResult.winner) return

	const winnerID = rankerResult.winner.id

	const existingIdx = result.candidates.findIndex(
		(cand) => (cand.placeID ?? `${cand.tag}:${cand.name}:${cand.countryCode ?? ""}`) === winnerID
	)

	if (existingIdx > 0) {
		const promoted = result.candidates[existingIdx]!

		const reordered: GeocodeCandidate[] = [
			promoted,
			...result.candidates.slice(0, existingIdx),
			...result.candidates.slice(existingIdx + 1),
		]

		result.candidates = reordered
		result.lat = promoted.lat
		result.lon = promoted.lon
		result.countryCode = promoted.countryCode ?? result.countryCode
	} else if (existingIdx === -1) {
		const hit = admissibleRetrieved.find((cand) => cand.id === winnerID)

		if (hit && hit.lat != null && hit.lon != null) {
			const promoted: GeocodeCandidate = {
				name: hit.name,
				tag: result.street ? "street" : "locality",
				value: buildQuerySpanForRetrieval(result),
				placetype: hit.placetype ?? (result.street ? "street" : "locality"),
				lat: hit.lat,
				lon: hit.lon,
				countryCode: hit.countryCode ?? result.countryCode,
				placeID: hit.id,
				score: rankerResult.winner.rawLogit,
			}

			result.candidates = [promoted, ...result.candidates]
			result.lat = hit.lat
			result.lon = hit.lon
			result.countryCode = hit.countryCode ?? result.countryCode
		}
	}

	if (
		result.standardized?.action === StandardizationAction.Fix &&
		rankerResult.action === LearnedRankerAction.Confirm
	) {
		result.standardized.action = StandardizationAction.Confirm
	}
}

/**
 * Builds the `sourceByID` map pairing geocode and retrieved candidate IDs with their source label.
 */
export function sourceMapForRankerCandidates(
	result: GeocodeResult,
	retrievedCandidates: readonly LearnedSpanRetrievalCandidate[]
): Map<string, string | null> {
	const sourceByID = new Map<string, string | null>()

	for (const cand of result.candidates) {
		const id = cand.placeID ?? `${cand.tag}:${cand.name}:${cand.countryCode ?? ""}`

		sourceByID.set(id, cand.placeID?.startsWith("wof:") ? "whosonfirst" : null)
	}

	for (const hit of retrievedCandidates) {
		if (hit.source != null) {
			sourceByID.set(hit.id, hit.source)
		}
	}

	return sourceByID
}

/**
 * Evaluates a candidate list with the GBDT ranker during the standardization `FIX` veto pass.
 */
export function buildVetoRankerQuery(
	result: GeocodeResult,
	candidates: readonly RankerCandidateInput[],
	detectedScript: RankerAddressScript | null,
	detectScript: (text: string) => RankerAddressScript
): {
	readonly text: string
	readonly countryScope: string | null
	readonly script: RankerAddressScript
	readonly postcode: string | null
	readonly regionQualifier: string | null
	readonly isStreet: boolean
	readonly hasUnresolvedPremise: boolean
} {
	const isPremiseCandidateSpace = hasPremiseRankerCandidates(candidates)
	const querySpan = buildRankerQuerySpan(result, candidates)

	return {
		text: querySpan,
		countryScope: result.countryCode,
		script: detectedScript ?? detectScript(result.input || querySpan),
		postcode: result.postcode,
		regionQualifier: result.region,
		isStreet: isPremiseCandidateSpace,
		hasUnresolvedPremise: computeHasUnresolvedPremise(result, candidates),
	}
}
