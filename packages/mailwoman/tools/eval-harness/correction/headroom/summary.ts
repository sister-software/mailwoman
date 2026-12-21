// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Aggregation and reporting helpers for Stage 6A headroom audit classifications.
 *
 * Computes failure counts, rates over `total`, `eligible`, and `routed` denominators,
 * `Recall@1` versus `Recall@K` headroom, and stratified failure examples.
 */

import { isOpenStreetMapSource } from "@mailwoman/core/geocode"
import { median, percentile } from "@mailwoman/core/math/stats"

import {
	COARSE_SCOPE_DISTANCE_M,
	FIVE_KM_THRESHOLD_M,
	GroundTruthKind,
	HEADROOM_OUTCOMES,
	type HeadroomAuditSummary,
	type HeadroomCaseClassification,
	type HeadroomFailureExample,
	HeadroomOutcome,
	type HeadroomSubsetSummary,
	HUNDRED_M_THRESHOLD_M,
	type MessyStreetsHeadroomDetail,
	ONE_KM_THRESHOLD_M,
	type PolicyComparisonSummary,
	type RecallHeadroomMetrics,
	ScriptDirection,
} from "#tools/eval-harness/correction/headroom/types"
import { CorrectionCategory } from "#tools/eval-harness/correction/schema"

const DEFAULT_FAILURE_EXAMPLE_LIMIT = 15
const MAX_POLICY_IMPROVED_EXAMPLES = 15

const TIER_RANK: Record<string, number> = {
	address_point: 5,
	interpolated: 4,
	intersection: 3,
	street: 2,
	postcode: 1,
	venue: 1,
	admin: 0,
}

function ratioOrNull(numerator: number, denominator: number): number | null {
	return denominator > 0 ? numerator / denominator : null
}

function buildRecallMetrics(top1Hits: number, topKHits: number, denominator: number): RecallHeadroomMetrics {
	const clampedTopK = Math.min(topKHits, denominator)
	const clampedTop1 = Math.min(top1Hits, clampedTopK)
	const headroomCount = clampedTopK - clampedTop1

	return {
		denominator,
		top1Hits: clampedTop1,
		topKHits: clampedTopK,
		headroomCount,
		recallAt1: ratioOrNull(clampedTop1, denominator),
		recallAtK: ratioOrNull(clampedTopK, denominator),
		headroom: ratioOrNull(headroomCount, denominator),
	}
}

/**
 * Aggregates per-case classifications into one {@linkcode HeadroomSubsetSummary}.
 *
 * Computes `total`, `eligible`, and `routed` denominators and shared recall denominators.
 */
export function summarizeHeadroomSubset(rows: readonly HeadroomCaseClassification[]): HeadroomSubsetSummary {
	const counts: Record<HeadroomOutcome, number> = {
		pass: 0,
		wrong_scope: 0,
		missing_record: 0,
		missing_top_k_candidate: 0,
		ranking_error: 0,
		abstention: 0,
		incorrect_field_projection: 0,
	}

	let top1Hits = 0
	let topKHits = 0
	let cleanSemanticFixCount = 0
	let addressPointMissingRecordBasisCount = 0

	for (const row of rows) {
		counts[row.outcome] += 1

		if (row.top1Hit) {
			top1Hits += 1
		}

		if (row.topKHit) {
			topKHits += 1
		}

		if (row.cleanSemanticFix) {
			cleanSemanticFixCount += 1
		}

		if (row.addressPointMissingRecordBasis) {
			addressPointMissingRecordBasisCount += 1
		}
	}

	const totalQueries = rows.length
	const eligibleQueries = totalQueries - counts.missing_record
	const routedQueries = eligibleQueries - counts.wrong_scope

	const ratesOverTotal = {} as Record<HeadroomOutcome, number | null>
	const ratesOverEligible = {} as Record<HeadroomOutcome, number | null>
	const ratesOverRouted = {} as Record<HeadroomOutcome, number | null>

	for (const outcome of HEADROOM_OUTCOMES) {
		ratesOverTotal[outcome] = ratioOrNull(counts[outcome], totalQueries)

		ratesOverEligible[outcome] =
			outcome === HeadroomOutcome.MissingRecord ? null : ratioOrNull(counts[outcome], eligibleQueries)

		ratesOverRouted[outcome] =
			outcome === HeadroomOutcome.MissingRecord || outcome === HeadroomOutcome.WrongScope
				? null
				: ratioOrNull(counts[outcome], routedQueries)
	}

	return {
		totalQueries,
		eligibleQueries,
		routedQueries,
		counts,
		ratesOverTotal,
		ratesOverEligible,
		ratesOverRouted,
		recall: {
			overTotal: buildRecallMetrics(top1Hits, topKHits, totalQueries),
			overEligible: buildRecallMetrics(top1Hits, topKHits, eligibleQueries),
			overRouted: buildRecallMetrics(top1Hits, topKHits, routedQueries),
		},
		retrievalHeadroomOverEligible: ratioOrNull(counts.missing_top_k_candidate, eligibleQueries),
		retrievalHeadroomOverRouted: ratioOrNull(counts.missing_top_k_candidate, routedQueries),
		cleanSemanticFixCount,
		addressPointMissingRecordBasisCount,
	}
}

function groupByKey<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
	const groups = new Map<string, T[]>()

	for (const row of rows) {
		const key = keyOf(row)
		const list = groups.get(key)

		if (list) {
			list.push(row)
		} else {
			groups.set(key, [row])
		}
	}

	return groups
}

function summarizeGroupedSubsets(
	rows: readonly HeadroomCaseClassification[],
	keyOf: (row: HeadroomCaseClassification) => string
): Record<string, HeadroomSubsetSummary> {
	const grouped = groupByKey(rows, keyOf)
	const entries = [...grouped.entries()].toSorted((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
	const out: Record<string, HeadroomSubsetSummary> = {}

	for (const [key, subsetRows] of entries) {
		out[key] = summarizeHeadroomSubset(subsetRows)
	}

	return out
}

function toFailureExample(row: HeadroomCaseClassification): HeadroomFailureExample {
	return {
		caseID: row.caseID,
		source: row.source,
		input: row.input,
		country: row.country,
		script: row.script,
		direction: row.direction,
		category: row.category,
		groundTruthKind: row.groundTruthKind,
		outcome: row.outcome,
		reason: row.reason,
		acceptableRecordIDs: row.acceptableRecordIDs,
		observedTopPlaceID: row.observedTopPlaceID,
		observedCandidateIDs: row.observedCandidateIDs,
		resolutionTier: row.resolutionTier,
		resolvedCountry: row.resolvedCountry,
		distanceM: row.distanceM,
		standardizedAction: row.standardizedAction,
		standardizedBasis: row.standardizedBasis,
		observedFormatted: row.observedFormatted,
		nearbyAddressRecordFound: row.nearbyAddressRecordFound,
	}
}

function pickDiverseFailureExamples(
	rows: readonly HeadroomCaseClassification[],
	limit: number
): HeadroomFailureExample[] {
	const picked: HeadroomCaseClassification[] = []
	const seenKeys = new Set<string>()

	const priority = [...rows].toSorted((a, b) => {
		const aScore = (a.direction === ScriptDirection.RTL ? 3 : 0) + (a.category !== CorrectionCategory.Clean ? 2 : 0)
		const bScore = (b.direction === ScriptDirection.RTL ? 3 : 0) + (b.category !== CorrectionCategory.Clean ? 2 : 0)

		return bScore - aScore || a.caseID.localeCompare(b.caseID)
	})

	for (const row of priority) {
		if (picked.length >= limit) {
			break
		}

		const bucketKey = `${row.source}:${row.country}:${row.script}:${row.category}`

		if (!seenKeys.has(bucketKey)) {
			seenKeys.add(bucketKey)
			picked.push(row)
		}
	}

	for (const row of priority) {
		if (picked.length >= limit) {
			break
		}

		if (!picked.includes(row)) {
			picked.push(row)
		}
	}

	return picked.map(toFailureExample)
}

function summarizeMessyStreets(rows: readonly HeadroomCaseClassification[]): MessyStreetsHeadroomDetail {
	const subset = rows.filter((row) => row.source === "messy-streets")
	const distances: number[] = []
	let answered = 0
	let abstained = 0
	let within100m = 0
	let within1km = 0
	let within5km = 0
	let within25km = 0
	let inInstalledAddressLayerCountries = 0
	let nearbyRecordVerifiedPresent = 0
	let nearbyRecordVerifiedAbsent = 0

	const outcomeCounts: Record<HeadroomOutcome, number> = {
		pass: 0,
		wrong_scope: 0,
		missing_record: 0,
		missing_top_k_candidate: 0,
		ranking_error: 0,
		abstention: 0,
		incorrect_field_projection: 0,
	}

	for (const row of subset) {
		outcomeCounts[row.outcome] += 1

		if (row.nearbyAddressRecordFound !== null) {
			inInstalledAddressLayerCountries += 1

			if (row.nearbyAddressRecordFound) {
				nearbyRecordVerifiedPresent += 1
			} else {
				nearbyRecordVerifiedAbsent += 1
			}
		}

		if (row.distanceM != null) {
			answered += 1
			distances.push(row.distanceM)

			if (row.distanceM <= HUNDRED_M_THRESHOLD_M) {
				within100m += 1
			}

			if (row.distanceM <= ONE_KM_THRESHOLD_M) {
				within1km += 1
			}

			if (row.distanceM <= FIVE_KM_THRESHOLD_M) {
				within5km += 1
			}

			if (row.distanceM <= COARSE_SCOPE_DISTANCE_M) {
				within25km += 1
			}
		} else {
			abstained += 1
		}
	}

	const withTruthCoords = subset.filter((row) => row.groundTruthKind === GroundTruthKind.Coordinate).length

	return {
		totalRows: subset.length,
		withTruthCoords,
		answered,
		abstained,
		within100m,
		within1km,
		within5km,
		within25km,
		within100mRate: ratioOrNull(within100m, withTruthCoords),
		within1kmRate: ratioOrNull(within1km, withTruthCoords),
		medianErrorM: distances.length ? (median(distances) ?? null) : null,
		p90ErrorM: distances.length ? (percentile(distances, 90) ?? null) : null,
		p95ErrorM: distances.length ? (percentile(distances, 95) ?? null) : null,
		inInstalledAddressLayerCountries,
		nearbyRecordVerifiedPresent,
		nearbyRecordVerifiedAbsent,
		outcomeCounts,
	}
}

function summarizePolicyComparison(rows: readonly HeadroomCaseClassification[]): PolicyComparisonSummary | null {
	const compared = rows.filter((row) => row.permissive != null)

	if (!compared.length) {
		return null
	}

	let identicalOutcomeCount = 0
	let permissiveImprovedToPassCount = 0
	let permissiveRegressedFromPassCount = 0
	let permissiveHigherTierCount = 0
	let permissiveUsedOSMCount = 0
	const permissiveImprovedByCountry: Record<string, number> = {}
	const permissiveImprovedExamples: PolicyComparisonSummary["permissiveImprovedExamples"] = []

	for (const row of compared) {
		const perm = row.permissive!

		if (perm.outcome === row.outcome) {
			identicalOutcomeCount += 1
		}

		if (isOpenStreetMapSource(perm.coordinateSource)) {
			permissiveUsedOSMCount += 1
		}

		if ((TIER_RANK[perm.resolution_tier] ?? 0) > (TIER_RANK[row.resolutionTier] ?? 0)) {
			permissiveHigherTierCount += 1
		}

		if (row.outcome !== HeadroomOutcome.Pass && perm.outcome === HeadroomOutcome.Pass) {
			permissiveImprovedToPassCount += 1
			permissiveImprovedByCountry[row.country] = (permissiveImprovedByCountry[row.country] ?? 0) + 1

			if (permissiveImprovedExamples.length < MAX_POLICY_IMPROVED_EXAMPLES) {
				permissiveImprovedExamples.push({
					caseID: row.caseID,
					input: row.input,
					country: row.country,
					noShareAlikeOutcome: row.outcome,
					noShareAlikeTier: row.resolutionTier,
					permissiveOutcome: perm.outcome,
					permissiveTier: perm.resolution_tier,
					permissiveSource: perm.coordinateSource,
				})
			}
		} else if (row.outcome === HeadroomOutcome.Pass && perm.outcome !== HeadroomOutcome.Pass) {
			permissiveRegressedFromPassCount += 1
		}
	}

	return {
		comparedQueries: compared.length,
		identicalOutcomeCount,
		permissiveImprovedToPassCount,
		permissiveRegressedFromPassCount,
		permissiveHigherTierCount,
		permissiveUsedOSMCount,
		permissiveImprovedByCountry,
		permissiveImprovedExamples,
	}
}

/**
 * Aggregates per-case Stage 6A classifications into full breakdown tables and samples.
 */
export function summarizeHeadroomAudit(
	rows: readonly HeadroomCaseClassification[],
	options: { exampleLimitPerBucket?: number } = {}
): HeadroomAuditSummary {
	const exampleLimit = options.exampleLimitPerBucket ?? DEFAULT_FAILURE_EXAMPLE_LIMIT

	const byGroundTruthKindCount: Record<GroundTruthKind, number> = {
		wof_record: 0,
		coordinate: 0,
		address_layer_street: 0,
		components_scope: 0,
		expect_abstain: 0,
	}

	let wofRecordSearchableLive = 0
	let wofRecordAbsentLive = 0
	let coordinateTruthWithInstalledAddressLayer = 0
	let coordinateTruthNearbyRecordPresent = 0
	let coordinateTruthNearbyRecordAbsent = 0
	let addressLayerStreetHitAddressPoint = 0
	let addressLayerStreetMissedWithRecordPresent = 0
	let addressLayerStreetMissedWithRecordAbsent = 0
	const projectionIssueCounts: Record<string, number> = {}
	const latencies: number[] = []

	for (const row of rows) {
		byGroundTruthKindCount[row.groundTruthKind] += 1
		latencies.push(row.latencyMs)

		if (row.projectionIssueCode != null) {
			projectionIssueCounts[row.projectionIssueCode] = (projectionIssueCounts[row.projectionIssueCode] ?? 0) + 1
		}

		if (row.groundTruthKind === GroundTruthKind.WOFRecord) {
			if (row.outcome === HeadroomOutcome.MissingRecord) {
				wofRecordAbsentLive += 1
			} else {
				wofRecordSearchableLive += 1
			}
		} else if (row.groundTruthKind === GroundTruthKind.Coordinate) {
			if (row.nearbyAddressRecordFound !== null) {
				coordinateTruthWithInstalledAddressLayer += 1

				if (row.nearbyAddressRecordFound) {
					coordinateTruthNearbyRecordPresent += 1
				} else {
					coordinateTruthNearbyRecordAbsent += 1
				}
			}
		} else if (row.groundTruthKind === GroundTruthKind.AddressLayerStreet) {
			if (row.resolutionTier === "address_point") {
				addressLayerStreetHitAddressPoint += 1
			} else if (row.nearbyAddressRecordFound === true) {
				addressLayerStreetMissedWithRecordPresent += 1
			} else if (row.nearbyAddressRecordFound === false) {
				addressLayerStreetMissedWithRecordAbsent += 1
			}
		}
	}

	const cleanRows = rows.filter((row) => row.category === CorrectionCategory.Clean)

	const messyAndErrorRows = rows.filter(
		(row) =>
			row.category === CorrectionCategory.MixedError ||
			row.category === CorrectionCategory.Colloquial ||
			row.category === CorrectionCategory.Transliterated
	)

	const ambiguousRows = rows.filter((row) => row.category === CorrectionCategory.Ambiguous)

	const failureExamples = {
		wrong_scope: pickDiverseFailureExamples(
			rows.filter((row) => row.outcome === HeadroomOutcome.WrongScope),
			exampleLimit
		),
		missing_record: pickDiverseFailureExamples(
			rows.filter((row) => row.outcome === HeadroomOutcome.MissingRecord),
			exampleLimit
		),
		missing_top_k_candidate: pickDiverseFailureExamples(
			rows.filter((row) => row.outcome === HeadroomOutcome.MissingTopKCandidate),
			exampleLimit
		),
		ranking_error: pickDiverseFailureExamples(
			rows.filter((row) => row.outcome === HeadroomOutcome.RankingError),
			exampleLimit
		),
		abstention: pickDiverseFailureExamples(
			rows.filter((row) => row.outcome === HeadroomOutcome.Abstention),
			exampleLimit
		),
		incorrect_field_projection: pickDiverseFailureExamples(
			rows.filter((row) => row.outcome === HeadroomOutcome.IncorrectFieldProjection),
			exampleLimit
		),
	}

	const meanLatency = latencies.length ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length : null

	return {
		overall: summarizeHeadroomSubset(rows),
		groundTruthInventory: {
			totalRows: rows.length,
			byGroundTruthKind: byGroundTruthKindCount,
			wofRecordSearchableLive,
			wofRecordAbsentLive,
			coordinateTruthTotal: byGroundTruthKindCount.coordinate,
			coordinateTruthWithInstalledAddressLayer,
			coordinateTruthNearbyRecordPresent,
			coordinateTruthNearbyRecordAbsent,
			addressLayerStreetTotal: byGroundTruthKindCount.address_layer_street,
			addressLayerStreetHitAddressPoint,
			addressLayerStreetMissedWithRecordPresent,
			addressLayerStreetMissedWithRecordAbsent,
		},
		byGroundTruthKind: summarizeGroupedSubsets(rows, (row) => row.groundTruthKind),
		byCategory: summarizeGroupedSubsets(rows, (row) => row.category),
		cleanVsMessy: {
			clean: summarizeHeadroomSubset(cleanRows),
			messyAndError: summarizeHeadroomSubset(messyAndErrorRows),
			ambiguous: summarizeHeadroomSubset(ambiguousRows),
		},
		byScriptDirection: {
			LTR: summarizeHeadroomSubset(rows.filter((row) => row.direction === ScriptDirection.LTR)),
			RTL: summarizeHeadroomSubset(rows.filter((row) => row.direction === ScriptDirection.RTL)),
		},
		byScript: summarizeGroupedSubsets(rows, (row) => row.script),
		byCountry: summarizeGroupedSubsets(rows, (row) => row.country),
		bySource: summarizeGroupedSubsets(rows, (row) => row.source),
		projectionIssueCounts,
		messyStreets: summarizeMessyStreets(rows),
		policyComparison: summarizePolicyComparison(rows),
		latencyMs: {
			p50: latencies.length ? (median(latencies) ?? null) : null,
			p95: latencies.length ? (percentile(latencies, 95) ?? null) : null,
			mean: meanLatency,
		},
		failureExamples,
	}
}
