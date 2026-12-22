// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Production candidate-list feature extraction and labeling for ranker training and calibration.
 *
 * Counts valid alternate names and acceptable WOF or component matches as positives.
 * Labels wrong-scope, singleton-mismatch, same-postcode, and missing-gold lists as `no_match`.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import {
	extractRankerFeatureMatrix,
	type RankerCandidateInput,
	type RankerQueryContext,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import type { LearnedSpanRetrievalCandidate } from "#geocode/correction/learned-routing"
import type { HeadroomCaseTruth } from "#tools/eval-harness/correction/headroom/types"
import type { CorrectionCategory, CorrectionEvalCase, ExpectedComponents } from "#tools/eval-harness/correction/schema"

const LOCALITY_CENTROID_TOLERANCE_M = 25_000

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

interface MatchableCandidate {
	readonly placeID: string | null
	readonly name: string
	readonly placetype: string | null
	readonly countryCode: string | null
	readonly lat: number | null
	readonly lon: number | null
	readonly outsideScope?: boolean
}

function candidateMatchesGold(cand: MatchableCandidate, item: CorrectionEvalCase, truth: HeadroomCaseTruth): boolean {
	if (item.expectAbstain) return false

	if (cand.outsideScope === true) return false

	const itemCountry = item.country.toUpperCase()

	if (itemCountry !== "ZZ" && cand.countryCode && cand.countryCode.toUpperCase() !== itemCountry) {
		return false
	}

	if (item.acceptableRecordIDs.length) {
		return cand.placeID != null && item.acceptableRecordIDs.includes(cand.placeID)
	}

	const distM =
		cand.lat != null && cand.lon != null && truth.truthLat != null && truth.truthLon != null
			? haversine(cand.lat, cand.lon, truth.truthLat, truth.truthLon) * 1000
			: null

	const placeRadiusM = Math.max(truth.coordinateToleranceM ?? 0, LOCALITY_CENTROID_TOLERANCE_M)
	const withinPlaceRadius = distM == null || distM <= placeRadiusM

	const expectedLocality =
		firstExpectedComponent(item.expectedComponents, "locality") ??
		firstExpectedComponent(item.expectedComponents, "dependent_locality")

	const expectedPostcode = firstExpectedComponent(item.expectedComponents, "postcode")
	const expectedRegion = firstExpectedComponent(item.expectedComponents, "region")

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
 * Extracts one {@link CandidateListExample} from a production geocode observation and ground truth.
 *
 * Counts valid alternate names and acceptable record IDs as positives while preserving wrong-scope,
 * singleton-mismatch, same-postcode, and missing-gold lists as explicit `no_match` examples.
 */
export function extractCandidateListExample(
	item: CorrectionEvalCase,
	obs: Pick<
		GeocodeResult,
		"lat" | "lon" | "countryCode" | "locality" | "street" | "postcode" | "region" | "hierarchy" | "candidates"
	>,
	truth: HeadroomCaseTruth,
	retrievedCandidates: readonly LearnedSpanRetrievalCandidate[] = []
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

	const query: RankerQueryContext = {
		text: querySpan,
		countryScope: runtimeCountryScope,
		script: item.script,
		postcode: queryPostcode,
		regionQualifier: queryRegion,
		isStreet: Boolean(obs.street && !obs.locality),
	}

	const winningHierarchyIDs = new Set(
		obs.hierarchy
			.filter((entry) => entry.in_winner_lineage !== false && entry.placeID != null)
			.map((entry) => entry.placeID!)
	)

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

		const inWinnerHierarchy = cand.placeID != null && winningHierarchyIDs.has(cand.placeID)

		const parentAgreement =
			queryRegion != null
				? obs.hierarchy.some(
						(entry) =>
							entry.tag === "region" && entry.in_winner_lineage !== false && foldedNameMatches(entry.name, queryRegion)
					) && inWinnerHierarchy
					? true
					: null
				: null

		const postcodeAgreement =
			queryPostcode != null && cand.placetype === "postalcode"
				? rankerPostcodesAgree(runtimeCountryScope ?? "", cand.name, queryPostcode)
				: null

		return {
			id,
			name: cand.name,
			placetype: cand.placetype,
			countryCode: cand.countryCode,
			baseScore: typeof cand.score === "number" && Number.isFinite(cand.score) ? cand.score : null,
			population: null,
			postcode: cand.placetype === "postalcode" ? cand.name : queryPostcode,
			parentAgreement,
			postcodeAgreement,
			exactMatch: foldedNameMatches(cand.name, cand.value || querySpan),
			fuzzyMatch: !foldedNameMatches(cand.name, cand.value || querySpan) && !cand.matchedAlias,
			matchedAlias: cand.matchedAlias === true,
			outsideScope: cand.outsideScope === true,
		}
	})

	// Merge neural span-retrieval hits with the same semantics as `buildRankerCandidatesFromResult`
	// so train, calibration, dev, and serving share identical candidate features.
	for (const hit of retrievedCandidates) {
		const existingIdx = byID.get(hit.id)

		if (existingIdx != null) {
			const existing = candidates[existingIdx]!

			candidates[existingIdx] = {
				...existing,
				embedCosine: hit.embedCosine,
				...(hit.postcode != null ? { postcode: hit.postcode } : {}),
				...(hit.population != null ? { population: hit.population } : {}),
				...(hit.lat != null ? { lat: hit.lat } : {}),
				...(hit.lon != null ? { lon: hit.lon } : {}),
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
			})
		}
	}

	const positiveCandidateIndices: number[] = []

	for (let i = 0; i < matchable.length; i++) {
		if (candidateMatchesGold(matchable[i]!, item, truth)) {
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
		query,
		candidates,
		positiveCandidateIndices,
		isMissingGold,
		deterministicTop1Correct,
		anyTopKCorrect,
	}
}

/**
 * Builds the `(X, y, w)` training matrix across candidate rows and explicit `no_match` rows.
 */
export function buildRankerTrainingMatrix(examples: readonly CandidateListExample[]): RankerTrainingMatrix {
	const X: number[][] = []
	const y: number[] = []
	const rowKind: Array<"pos_cand" | "neg_cand" | "pos_nomatch" | "neg_nomatch"> = []

	let positiveCandidateRows = 0
	let negativeCandidateRows = 0
	let noMatchPositiveRows = 0
	let noMatchNegativeRows = 0

	for (const example of examples) {
		const { candidateFeatures, noMatchFeatures } = extractRankerFeatureMatrix(example.query, example.candidates)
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
		queryCount: examples.length,
		positiveCandidateRows,
		negativeCandidateRows,
		noMatchPositiveRows,
		noMatchNegativeRows,
	}
}
