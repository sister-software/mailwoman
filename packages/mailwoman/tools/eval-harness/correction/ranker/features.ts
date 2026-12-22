// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Production candidate-list feature extraction and labeling for ranker training and calibration.
 *
 * Counts valid alternate names and acceptable WOF or component matches as positives.
 * Labels wrong-scope, singleton-mismatch, same-postcode, and missing-gold lists as `no_match`.
 */

import { ISO2_TO_NAME } from "@mailwoman/codex/country"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import {
	extractRankerFeatureMatrix,
	isCoarseAdminPlacetype,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	type LearnedRankerFeatureSchemaVersion,
	type RankerCandidateInput,
	type RankerQueryContext,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import type { LearnedSpanRetrievalCandidate } from "#geocode/correction/learned-routing"
import {
	attachConstrainedDecodeSignals,
	computeCandidateParentAgreement,
	computeHasUnresolvedPremise,
	hasPremiseRankerCandidates,
} from "#geocode/correction/learned-routing/helpers"
import type { HeadroomCaseTruth } from "#tools/eval-harness/correction/headroom/types"
import type { CorrectionCategory, CorrectionEvalCase, ExpectedComponents } from "#tools/eval-harness/correction/schema"

const LOCALITY_CENTROID_TOLERANCE_M = 25_000

// country-branch: City-state jurisdictions omit a separate locality line in postal and LEI records,
// so a locality candidate matching the jurisdiction name is accepted when country and postcode agree.
// Replace with a codex table when city-state postal conventions are cataloged in `@mailwoman/codex`.
const CITY_STATE_ALIASES: Readonly<Record<string, readonly string[]>> = {
	SG: ["Singapore"],
	MC: ["Monaco"],
	VA: ["Vatican City", "Holy See", "Citta del Vaticano"],
	SM: ["San Marino"],
	GI: ["Gibraltar"],
	HK: ["Hong Kong"],
	MO: ["Macao", "Macau"],
}

/**
 * One extracted production candidate list with gold labels for training, calibration, or evaluation.
 */
export interface CandidateListExample {
	readonly caseID: string
	readonly entityGroupID: string
	readonly source: string
	readonly country: string
	readonly script: string
	readonly category: CorrectionCategory
	readonly expectAbstain: boolean
	readonly resolutionTier?: GeocodeResult["resolution_tier"]
	readonly query: RankerQueryContext
	readonly candidates: readonly RankerCandidateInput[]
	readonly positiveCandidateIndices: readonly number[]
	readonly isMissingGold: boolean
	readonly deterministicTop1Correct: boolean
	readonly anyTopKCorrect: boolean
}

/**
 * Training feature matrix and balanced class weights constructed from {@link CandidateListExample} rows.
 */
export interface RankerTrainingMatrix {
	readonly X: number[][]
	readonly y: number[]
	readonly w: number[]
	readonly queryCount: number
	readonly positiveCandidateRows: number
	readonly negativeCandidateRows: number
	readonly noMatchPositiveRows: number
	readonly noMatchNegativeRows: number
}

function firstExpectedComponent(components: ExpectedComponents | null, key: string): string | null {
	if (components == null) return null

	const raw = components[key]

	if (raw == null) return null

	if (Array.isArray(raw)) {
		const joined = raw.join(" ").trim()

		return joined.length ? joined : null
	}

	const trimmed = raw.trim()

	return trimmed.length ? trimmed : null
}

function foldedNameMatches(left: string | null | undefined, right: string | null | undefined): boolean {
	if (!left || !right) return false

	const a = normalizeLocalityForKey(left) || foldKeyText(left)
	const b = normalizeLocalityForKey(right) || foldKeyText(right)

	return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)))
}

function rankerPostcodesAgree(
	country: string,
	left: string | null | undefined,
	right: string | null | undefined
): boolean {
	if (!left || !right) return false

	const a = addressPostcodeKey(country, left) || foldKeyText(left).replaceAll(" ", "")
	const b = addressPostcodeKey(country, right) || foldKeyText(right).replaceAll(" ", "")

	return Boolean(a && b && a === b)
}

/**
 * Reports whether `example` falls inside the admin-place ranker's serving scope.
 *
 * Skips `address_point` rows without premise candidates, matching `shouldConsultRankerForResult`.
 */
export function isRankerTrainingExampleEligible(
	example: Pick<CandidateListExample, "resolutionTier" | "candidates">
): boolean {
	if (example.resolutionTier === "address_point" && !hasPremiseRankerCandidates(example.candidates)) {
		return false
	}

	return true
}

interface MatchableCandidate {
	readonly placeID: string | null
	readonly name: string
	readonly placetype: string | null
	readonly countryCode: string | null
	readonly lat: number | null
	readonly lon: number | null
	readonly outsideScope?: boolean
}

interface GoldMatchObservationContext {
	readonly obsPostcode: string | null
	readonly hasPostalcodeCandidate: boolean
}

function isWOFPostalcodeCase(item: CorrectionEvalCase, truth: HeadroomCaseTruth): boolean {
	if (truth.wofRecord?.placetype === "postalcode") return true

	if (item.source === "wof-postalcode" || item.source.startsWith("wof-postalcode-")) return true

	if (item.caseID.startsWith("wof-postalcode") || item.entityGroupID.startsWith("wof-postalcode")) return true

	return false
}

function matchesCityStateLocality(countryCode: string, candidateName: string): boolean {
	const aliases = CITY_STATE_ALIASES[countryCode]

	if (!aliases) return false

	if (aliases.some((alias) => foldedNameMatches(candidateName, alias))) return true

	const canonical = ISO2_TO_NAME.get(countryCode)

	return canonical != null && foldedNameMatches(candidateName, canonical)
}

function candidateMatchesGold(
	cand: MatchableCandidate,
	item: CorrectionEvalCase,
	truth: HeadroomCaseTruth,
	obsCtx: GoldMatchObservationContext
): boolean {
	if (item.expectAbstain) return false

	if (cand.outsideScope === true) return false

	const itemCountry = item.country.toUpperCase()

	if (itemCountry !== "ZZ" && cand.countryCode && cand.countryCode.toUpperCase() !== itemCountry) {
		return false
	}

	const expectedLocality =
		firstExpectedComponent(item.expectedComponents, "locality") ??
		firstExpectedComponent(item.expectedComponents, "dependent_locality")

	const expectedPostcode = firstExpectedComponent(item.expectedComponents, "postcode")
	const expectedRegion = firstExpectedComponent(item.expectedComponents, "region")

	if (item.acceptableRecordIDs.length) {
		if (cand.placeID != null && item.acceptableRecordIDs.includes(cand.placeID)) {
			return true
		}

		// WOF postalcode rows can resolve to their enclosing locality when no postalcode candidate
		// appears in `obs.candidates`; accept that locality when both locality and postcode agree.
		if (
			isWOFPostalcodeCase(item, truth) &&
			!obsCtx.hasPostalcodeCandidate &&
			(cand.placetype === "locality" || cand.placetype === "localadmin") &&
			expectedLocality != null &&
			foldedNameMatches(cand.name, expectedLocality) &&
			expectedPostcode != null &&
			rankerPostcodesAgree(item.country, obsCtx.obsPostcode, expectedPostcode)
		) {
			return true
		}

		return false
	}

	const distM =
		cand.lat != null && cand.lon != null && truth.truthLat != null && truth.truthLon != null
			? haversine(cand.lat, cand.lon, truth.truthLat, truth.truthLon) * 1000
			: null

	const placeRadiusM = Math.max(truth.coordinateToleranceM ?? 0, LOCALITY_CENTROID_TOLERANCE_M)
	const withinPlaceRadius = distM == null || distM <= placeRadiusM

	if (
		cand.placetype === "postalcode" &&
		expectedPostcode &&
		rankerPostcodesAgree(item.country, cand.name, expectedPostcode)
	) {
		return withinPlaceRadius
	}

	if (expectedLocality && foldedNameMatches(cand.name, expectedLocality) && withinPlaceRadius) {
		return true
	}

	// City-state records (such as `gleif-lei` in `SG`, `MC`, `VA`, `SM`, `GI`) omit `locality`.
	// Accept the matching city-state locality candidate when country and postcode agree.
	if (
		!expectedLocality &&
		expectedPostcode != null &&
		rankerPostcodesAgree(item.country, obsCtx.obsPostcode, expectedPostcode) &&
		(cand.placetype === "locality" || cand.placetype === "localadmin") &&
		matchesCityStateLocality(itemCountry, cand.name) &&
		withinPlaceRadius
	) {
		return true
	}

	if (expectedPostcode && rankerPostcodesAgree(item.country, cand.name, expectedPostcode) && withinPlaceRadius) {
		return true
	}

	if (
		!expectedLocality &&
		!expectedPostcode &&
		expectedRegion &&
		foldedNameMatches(cand.name, expectedRegion) &&
		withinPlaceRadius
	) {
		return true
	}

	if (distM != null && truth.coordinateToleranceM != null) {
		return distM <= truth.coordinateToleranceM
	}

	return false
}

/**
 * Observation subset consumed by {@link extractCandidateListExample}.
 */
export type RankerObservationInput = Pick<
	GeocodeResult,
	"lat" | "lon" | "countryCode" | "locality" | "street" | "postcode" | "region" | "hierarchy"
> &
	Partial<Pick<GeocodeResult, "resolution_tier" | "house_number" | "components" | "disputed" | "rooftop">> & {
		readonly candidates: readonly (GeocodeResult["candidates"][number] & { readonly population?: number | null })[]
	}

/**
 * Extracts one {@link CandidateListExample} from a production geocode observation and ground truth.
 *
 * Counts valid alternate names and acceptable record IDs as positives while preserving wrong-scope,
 * singleton-mismatch, same-postcode, and missing-gold lists as explicit `no_match` examples.
 */
export function extractCandidateListExample(
	item: CorrectionEvalCase,
	obs: RankerObservationInput,
	truth: HeadroomCaseTruth,
	retrievedCandidates: readonly LearnedSpanRetrievalCandidate[] = [],
	options: {
		readonly populationByPlaceID?: ReadonlyMap<string, number> | null
		readonly cachedViterbiDecodeState?: CachedViterbiDecodeState | null
	} = {}
): CandidateListExample {
	const querySpan =
		obs.candidates[0]?.value?.trim() ||
		obs.locality?.trim() ||
		obs.street?.trim() ||
		obs.postcode?.trim() ||
		firstExpectedComponent(item.expectedComponents, "locality") ||
		item.input.trim()

	const queryPostcode = obs.postcode?.trim() || null
	const queryRegion = obs.region?.trim() || null

	// Use only query/runtime-observable scope (never leak ground-truth country when runtime didn't supply it).
	const runtimeCountryScope = truth.defaultCountry ?? obs.countryCode ?? null

	const winningHierarchyIDs = new Set(
		obs.hierarchy
			.filter((entry) => entry.in_winner_lineage !== false && entry.placeID != null)
			.map((entry) => entry.placeID!)
	)

	const populationByPlaceID = options.populationByPlaceID ?? null
	const obsDisputed = Boolean(obs.disputed || obs.rooftop?.disputed)
	const byID = new Map<string, number>()
	const matchable: MatchableCandidate[] = []

	const candidates: RankerCandidateInput[] = obs.candidates.map((cand, idx) => {
		const id = cand.placeID ?? `${cand.tag}:${cand.name}:${cand.countryCode ?? ""}:${idx}`

		byID.set(id, idx)

		matchable.push({
			placeID: cand.placeID,
			name: cand.name,
			placetype: cand.placetype,
			countryCode: cand.countryCode,
			lat: cand.lat,
			lon: cand.lon,
			...(cand.outsideScope ? { outsideScope: true } : {}),
		})

		const parentAgreement = computeCandidateParentAgreement({
			placeID: cand.placeID,
			queryRegion,
			countryScope: runtimeCountryScope,
			hierarchy: obs.hierarchy,
			winningHierarchyIDs,
		})

		const postcodeAgreement =
			queryPostcode != null && cand.placetype === "postalcode"
				? rankerPostcodesAgree(runtimeCountryScope ?? "", cand.name, queryPostcode)
				: null

		const rawPop =
			typeof cand.population === "number" && Number.isFinite(cand.population) && cand.population > 0
				? cand.population
				: cand.placeID != null
					? (populationByPlaceID?.get(cand.placeID) ?? null)
					: null

		return {
			id,
			name: cand.name,
			placetype: cand.placetype,
			countryCode: cand.countryCode,
			baseScore: typeof cand.score === "number" && Number.isFinite(cand.score) ? cand.score : null,
			population: rawPop,
			postcode: cand.placetype === "postalcode" ? cand.name : null,
			parentAgreement,
			postcodeAgreement,
			exactMatch: foldedNameMatches(cand.name, cand.value || querySpan),
			fuzzyMatch: !foldedNameMatches(cand.name, cand.value || querySpan) && !cand.matchedAlias,
			matchedAlias: cand.matchedAlias === true,
			outsideScope: cand.outsideScope === true,
			isCoarseAdmin: isCoarseAdminPlacetype(cand.placetype),
			isDisputedCoordinate: obsDisputed && (cand.placetype === "address_point" || cand.placetype === "street"),
		}
	})

	// Merge neural span-retrieval hits with the same semantics as `buildRankerCandidatesFromResult`
	// so train, calibration, dev, and serving share identical candidate features.
	for (const hit of retrievedCandidates) {
		const existingIdx = byID.get(hit.id)

		const hitDisputed =
			hit.isDisputedCoordinate != null
				? hit.isDisputedCoordinate === true
				: obsDisputed && (hit.placetype === "address_point" || hit.placetype === "street")

		if (existingIdx != null) {
			const existing = candidates[existingIdx]!

			candidates[existingIdx] = {
				...existing,
				embedCosine: hit.embedCosine,
				...(hit.postcode != null ? { postcode: hit.postcode } : {}),
				...(hit.population != null ? { population: hit.population } : {}),
				...(hit.lat != null ? { lat: hit.lat } : {}),
				...(hit.lon != null ? { lon: hit.lon } : {}),
				isDisputedCoordinate: existing.isDisputedCoordinate === true || hitDisputed,
			}
		} else {
			byID.set(hit.id, candidates.length)

			matchable.push({
				placeID: hit.id,
				name: hit.name,
				placetype: hit.placetype ?? null,
				countryCode: hit.countryCode ?? null,
				lat: hit.lat ?? null,
				lon: hit.lon ?? null,
			})

			candidates.push({
				id: hit.id,
				name: hit.name,
				placetype: hit.placetype ?? null,
				countryCode: hit.countryCode ?? null,
				baseScore: null,
				population: hit.population ?? null,
				postcode: hit.postcode ?? null,
				lat: hit.lat ?? null,
				lon: hit.lon ?? null,
				embedCosine: hit.embedCosine,
				fuzzyMatch: true,
				isCoarseAdmin: isCoarseAdminPlacetype(hit.placetype),
				isDisputedCoordinate: hitDisputed,
			})
		}
	}

	const candidatesWithSignals =
		options.cachedViterbiDecodeState != null
			? attachConstrainedDecodeSignals(candidates, {
					cachedViterbiDecodeState: options.cachedViterbiDecodeState,
					resultCandidates: obs.candidates,
					retrievedCandidates,
				})
			: candidates

	const query: RankerQueryContext = {
		text: querySpan,
		countryScope: runtimeCountryScope,
		script: item.script,
		postcode: queryPostcode,
		regionQualifier: queryRegion,
		isStreet: Boolean(obs.street && !obs.locality),
		hasUnresolvedPremise: computeHasUnresolvedPremise(obs, candidatesWithSignals),
	}

	const hasPostalcodeCandidate = matchable.some((cand) => cand.placetype === "postalcode")
	const obsCtx: GoldMatchObservationContext = { obsPostcode: queryPostcode, hasPostalcodeCandidate }
	const positiveCandidateIndices: number[] = []

	for (let i = 0; i < matchable.length; i++) {
		if (candidateMatchesGold(matchable[i]!, item, truth, obsCtx)) {
			positiveCandidateIndices.push(i)
		}
	}

	const isMissingGold = positiveCandidateIndices.length === 0

	const deterministicTop1Correct = item.expectAbstain
		? obs.lat == null || obs.lon == null
		: obs.candidates.length > 0 && positiveCandidateIndices.includes(0)

	const anyTopKCorrect = item.expectAbstain ? true : positiveCandidateIndices.length > 0

	return {
		caseID: item.caseID,
		entityGroupID: item.entityGroupID,
		source: item.source,
		country: item.country,
		script: item.script,
		category: item.category,
		expectAbstain: item.expectAbstain,
		...(obs.resolution_tier != null ? { resolutionTier: obs.resolution_tier } : {}),
		query,
		candidates: candidatesWithSignals,
		positiveCandidateIndices,
		isMissingGold,
		deterministicTop1Correct,
		anyTopKCorrect,
	}
}

/**
 * Builds the `(X, y, w)` training matrix across candidate rows and explicit `no_match` rows.
 *
 * Skips `address_point` rows without premise candidates so training matches serving 1:1.
 */
export function buildRankerTrainingMatrix(
	examples: readonly CandidateListExample[],
	options: { readonly featureSchemaVersion?: LearnedRankerFeatureSchemaVersion } = {}
): RankerTrainingMatrix {
	const featureSchemaVersion = options.featureSchemaVersion ?? LEARNED_RANKER_FEATURE_SCHEMA_VERSION
	const X: number[][] = []
	const y: number[] = []
	const rowKind: Array<"pos_cand" | "neg_cand" | "pos_nomatch" | "neg_nomatch"> = []

	let eligibleQueryCount = 0
	let positiveCandidateRows = 0
	let negativeCandidateRows = 0
	let noMatchPositiveRows = 0
	let noMatchNegativeRows = 0

	for (const example of examples) {
		if (!isRankerTrainingExampleEligible(example)) continue

		eligibleQueryCount += 1

		const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(example.query, example.candidates, {
			featureSchemaVersion,
		})

		const posSet = new Set(example.positiveCandidateIndices)

		for (let i = 0; i < candidateFeatures.length; i++) {
			const isPos = posSet.has(i)

			X.push(candidateFeatures[i]!)
			y.push(isPos ? 1 : 0)

			if (isPos) {
				rowKind.push("pos_cand")
				positiveCandidateRows += 1
			} else {
				rowKind.push("neg_cand")
				negativeCandidateRows += 1
			}
		}

		// Every query contributes one explicit `no_match` row labeled 1 when gold is absent or abstention is expected.
		const noMatchIsPositive = example.isMissingGold || example.expectAbstain

		X.push(noMatchFeatures)
		y.push(noMatchIsPositive ? 1 : 0)

		if (noMatchIsPositive) {
			rowKind.push("pos_nomatch")
			noMatchPositiveRows += 1
		} else {
			rowKind.push("neg_nomatch")
			noMatchNegativeRows += 1
		}
	}

	const totalPos = Math.max(1, positiveCandidateRows + noMatchPositiveRows)
	const totalNeg = Math.max(1, negativeCandidateRows + noMatchNegativeRows)
	const posWeight = totalNeg / totalPos

	const w = rowKind.map((kind) => {
		if (kind === "pos_cand") return posWeight

		if (kind === "pos_nomatch") return posWeight * 1.25

		return 1
	})

	return {
		X,
		y,
		w,
		queryCount: eligibleQueryCount,
		positiveCandidateRows,
		negativeCandidateRows,
		noMatchPositiveRows,
		noMatchNegativeRows,
	}
}
