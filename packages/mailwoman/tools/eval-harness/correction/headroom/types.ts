// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared types, constants, and confirmation-split guards for the Stage 6A headroom audit.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { basename, type PathBuilderLike } from "path-ts"

import type { CorrectionCategory } from "#tools/eval-harness/correction/schema"

/**
 * Receipt schema version for Stage 6A headroom audit outputs.
 */
export const HEADROOM_AUDIT_SCHEMA_VERSION = 1

/**
 * Default coordinate match tolerance in meters for street-level coordinate-truth queries.
 */
export const DEFAULT_COORDINATE_TOLERANCE_M = 100

/**
 * Distance threshold in meters for fine rooftop-grade evaluation reporting.
 */
export const HUNDRED_M_THRESHOLD_M = 100

/**
 * Distance threshold in meters for neighborhood-grade evaluation reporting.
 */
export const ONE_KM_THRESHOLD_M = 1000

/**
 * Distance threshold in meters for city-district evaluation reporting.
 */
export const FIVE_KM_THRESHOLD_M = 5000

/**
 * Coarse coordinate distance threshold in meters separating wrong geographic scope
 * from in-scope street misses on coordinate-only ground truth.
 */
export const COARSE_SCOPE_DISTANCE_M = 25_000

/**
 * Mutually exclusive first-failure outcome buckets for Stage 6A headroom analysis.
 */
export const HeadroomOutcome = {
	Pass: "pass",
	WrongScope: "wrong_scope",
	MissingRecord: "missing_record",
	MissingTopKCandidate: "missing_top_k_candidate",
	RankingError: "ranking_error",
	Abstention: "abstention",
	IncorrectFieldProjection: "incorrect_field_projection",
} as const

export type HeadroomOutcome = (typeof HeadroomOutcome)[keyof typeof HeadroomOutcome]

/**
 * Ordered list of all Stage 6A first-failure outcome buckets.
 */
export const HEADROOM_OUTCOMES: readonly HeadroomOutcome[] = [
	HeadroomOutcome.Pass,
	HeadroomOutcome.WrongScope,
	HeadroomOutcome.MissingRecord,
	HeadroomOutcome.MissingTopKCandidate,
	HeadroomOutcome.RankingError,
	HeadroomOutcome.Abstention,
	HeadroomOutcome.IncorrectFieldProjection,
] as const

/**
 * Writing-script reading direction (`LTR` or `RTL`).
 */
export const ScriptDirection = {
	LTR: "LTR",
	RTL: "RTL",
} as const

export type ScriptDirection = (typeof ScriptDirection)[keyof typeof ScriptDirection]

/**
 * Ground-truth verification regime available for an evaluation case.
 */
export const GroundTruthKind = {
	WOFRecord: "wof_record",
	Coordinate: "coordinate",
	AddressLayerStreet: "address_layer_street",
	ComponentsScope: "components_scope",
	ExpectAbstain: "expect_abstain",
} as const

export type GroundTruthKind = (typeof GroundTruthKind)[keyof typeof GroundTruthKind]

const RTL_SCRIPTS = new Set<string>(["Arabic", "Hebrew", "Syriac", "Thaana", "Nko", "Adlam"])

/**
 * Classifies a script name from a correction evaluation case as `RTL` or `LTR`.
 */
export function classifyScriptDirection(script: string): ScriptDirection {
	return RTL_SCRIPTS.has(script) ? ScriptDirection.RTL : ScriptDirection.LTR
}

/**
 * Refuses single-use confirmation split files (`confirm.jsonl`) unless explicitly unlocked.
 *
 * Stage 6A reads only `dev.jsonl` so confirmation stays untouched until Checkpoint 3.
 */
export function assertNotConfirmSplitPath(filePath: PathBuilderLike, options: { allowConfirm?: boolean } = {}): void {
	if (options.allowConfirm === true) {
		return
	}

	const pathText = filePath.toString()
	const file = basename(pathText).toLowerCase()

	if (
		file === "confirm.jsonl" ||
		file.startsWith("confirm.") ||
		/(?:^|[/\\])confirm\.jsonl$/u.test(pathText.toLowerCase())
	) {
		throw new Error(
			`Refusing to read single-use confirmation split "${pathText}" without --allow-confirm. ` +
				"Stage 6A headroom audits must run on dev.jsonl only."
		)
	}
}

/**
 * Live WOF record metadata read from `candidate.db` for one `wof:<id>` reference.
 */
export interface LiveWOFRecordInfo {
	wofID: number
	present: boolean
	country: string | null
	placetype: string | null
	name: string | null
	lat: number | null
	lon: number | null
}

/**
 * Enriched ground-truth metadata attached to one evaluation case before classification.
 */
export interface HeadroomCaseTruth {
	wofRecord: LiveWOFRecordInfo | null
	truthLat: number | null
	truthLon: number | null
	truthGeohash10: string | null
	coordinateToleranceM: number | null
	expectTier: string | null
	expectPlaceName: string | null
	defaultCountry: string | null
	locale?: string | null
	allowedAddressLayerInstalled: boolean
	nearbyAddressRecordFound: boolean | null
	expectedScopeInCandidateDB: boolean | null
}

/**
 * Serializable subset of {@linkcode GeocodeResult} used for deterministic classification.
 */
export interface HeadroomGeocodeObservation {
	lat: number | null
	lon: number | null
	countryCode: string | null
	resolution_tier: GeocodeResult["resolution_tier"]
	epistemic_status: GeocodeResult["epistemic_status"]
	coordinate_source: GeocodeResult["coordinate_source"]
	hierarchy: Array<{
		tag: string
		value: string
		name: string
		placeID: string | null
		in_winner_lineage: boolean | null
	}>
	candidates: Array<{
		name: string
		tag: string
		placetype: string
		lat: number
		lon: number
		countryCode: string | null
		placeID: string | null
		outsideScope?: true
	}>
	positions: Array<{
		lat: number
		lon: number
		source: string
		chosen: boolean
	}> | null
	unfollowed_components: Array<{
		tag: string
		value: string
		reason: string
	}> | null
	components: Record<string, string | undefined>
	street: string | null
	house_number: string | null
	postcode: string | null
	locality: string | null
	region: string | null
	standardized: {
		action: string
		basis: string
		formatted: string
		single_line: string
		components: Record<string, string | undefined>
		corrections: Array<{
			field: string
			from: string | null
			to: string | null
			kind?: string
			reason?: string
			source: string
			license: string
			obligations: string[]
		}>
		record_source: {
			source: string
			license: string | null
			obligations: string[]
		} | null
	} | null
	latencyMs: number
}

/**
 * Compact permissive-policy comparison observation captured beside the zero-ODbL run.
 */
export interface PermissiveComparisonObservation {
	lat: number | null
	lon: number | null
	countryCode: string | null
	resolution_tier: string
	coordinateSource: string | null
	topPlaceID: string | null
	distanceM: number | null
	outcome: HeadroomOutcome
}

/**
 * Per-case Stage 6A headroom classification and diagnostic facts.
 */
export interface HeadroomCaseClassification {
	caseID: string
	source: string
	input: string
	country: string
	script: string
	direction: ScriptDirection
	category: CorrectionCategory
	groundTruthKind: GroundTruthKind
	outcome: HeadroomOutcome
	reason: string
	top1Hit: boolean
	topKHit: boolean
	distanceM: number | null
	within100m: boolean | null
	within1km: boolean | null
	resolutionTier: string
	resolvedCountry: string | null
	coordinateSource: string | null
	standardizedAction: string | null
	standardizedBasis: string | null
	cleanSemanticFix: boolean
	addressPointMissingRecordBasis: boolean
	projectionIssueCode: string | null
	nearbyAddressRecordFound: boolean | null
	expectedScopeInCandidateDB: boolean | null
	acceptableRecordIDs: string[]
	observedTopPlaceID: string | null
	observedCandidateIDs: string[]
	observedFormatted: string | null
	latencyMs: number
	permissive?: PermissiveComparisonObservation | null
}

/**
 * Recall@1, Recall@K, and `Recall@K - Recall@1` headroom evaluated on one denominator.
 */
export interface RecallHeadroomMetrics {
	denominator: number
	top1Hits: number
	topKHits: number
	headroomCount: number
	recallAt1: number | null
	recallAtK: number | null
	headroom: number | null
}

/**
 * Aggregate failure counts, multi-denominator rates, and recall headroom for one subset.
 */
export interface HeadroomSubsetSummary {
	totalQueries: number
	eligibleQueries: number
	routedQueries: number
	counts: Record<HeadroomOutcome, number>
	ratesOverTotal: Record<HeadroomOutcome, number | null>
	ratesOverEligible: Record<HeadroomOutcome, number | null>
	ratesOverRouted: Record<HeadroomOutcome, number | null>
	recall: {
		overTotal: RecallHeadroomMetrics
		overEligible: RecallHeadroomMetrics
		overRouted: RecallHeadroomMetrics
	}
	retrievalHeadroomOverEligible: number | null
	retrievalHeadroomOverRouted: number | null
	cleanSemanticFixCount: number
	addressPointMissingRecordBasisCount: number
}

/**
 * Concrete failing case preserved verbatim in the audit receipt for human inspection.
 */
export interface HeadroomFailureExample {
	caseID: string
	source: string
	input: string
	country: string
	script: string
	direction: ScriptDirection
	category: CorrectionCategory
	groundTruthKind: GroundTruthKind
	outcome: HeadroomOutcome
	reason: string
	acceptableRecordIDs: string[]
	observedTopPlaceID: string | null
	observedCandidateIDs: string[]
	resolutionTier: string
	resolvedCountry: string | null
	distanceM: number | null
	standardizedAction: string | null
	standardizedBasis: string | null
	observedFormatted: string | null
	nearbyAddressRecordFound: boolean | null
}

/**
 * Detailed distance and address-layer reachability metrics for `messy-streets` dev rows.
 */
export interface MessyStreetsHeadroomDetail {
	totalRows: number
	withTruthCoords: number
	answered: number
	abstained: number
	within100m: number
	within1km: number
	within5km: number
	within25km: number
	within100mRate: number | null
	within1kmRate: number | null
	medianErrorM: number | null
	p90ErrorM: number | null
	p95ErrorM: number | null
	inInstalledAddressLayerCountries: number
	nearbyRecordVerifiedPresent: number
	nearbyRecordVerifiedAbsent: number
	outcomeCounts: Record<HeadroomOutcome, number>
}

/**
 * Comparison between zero-ODbL (`no-share-alike`) and permissive OSM policies.
 */
export interface PolicyComparisonSummary {
	comparedQueries: number
	identicalOutcomeCount: number
	permissiveImprovedToPassCount: number
	permissiveRegressedFromPassCount: number
	permissiveHigherTierCount: number
	permissiveUsedOSMCount: number
	permissiveImprovedByCountry: Record<string, number>
	permissiveImprovedExamples: Array<{
		caseID: string
		input: string
		country: string
		noShareAlikeOutcome: HeadroomOutcome
		noShareAlikeTier: string
		permissiveOutcome: HeadroomOutcome
		permissiveTier: string
		permissiveSource: string | null
	}>
}

/**
 * Inventory of ground-truth availability across the evaluated split.
 */
export interface GroundTruthInventory {
	totalRows: number
	byGroundTruthKind: Record<GroundTruthKind, number>
	wofRecordSearchableLive: number
	wofRecordAbsentLive: number
	coordinateTruthTotal: number
	coordinateTruthWithInstalledAddressLayer: number
	coordinateTruthNearbyRecordPresent: number
	coordinateTruthNearbyRecordAbsent: number
	addressLayerStreetTotal: number
	addressLayerStreetHitAddressPoint: number
	addressLayerStreetMissedWithRecordPresent: number
	addressLayerStreetMissedWithRecordAbsent: number
}

/**
 * Complete Stage 6A headroom audit summary.
 */
export interface HeadroomAuditSummary {
	overall: HeadroomSubsetSummary
	groundTruthInventory: GroundTruthInventory
	byGroundTruthKind: Record<string, HeadroomSubsetSummary>
	byCategory: Record<string, HeadroomSubsetSummary>
	cleanVsMessy: {
		clean: HeadroomSubsetSummary
		messyAndError: HeadroomSubsetSummary
		ambiguous: HeadroomSubsetSummary
	}
	byScriptDirection: Record<ScriptDirection, HeadroomSubsetSummary>
	byScript: Record<string, HeadroomSubsetSummary>
	byCountry: Record<string, HeadroomSubsetSummary>
	bySource: Record<string, HeadroomSubsetSummary>
	projectionIssueCounts: Record<string, number>
	messyStreets: MessyStreetsHeadroomDetail
	policyComparison: PolicyComparisonSummary | null
	latencyMs: {
		p50: number | null
		p95: number | null
		mean: number | null
	}
	failureExamples: Record<Exclude<HeadroomOutcome, "pass">, HeadroomFailureExample[]>
}

/**
 * Live database and split provenance recorded in the Stage 6A audit receipt.
 */
export interface HeadroomAuditProvenance {
	schemaVersion: typeof HEADROOM_AUDIT_SCHEMA_VERSION
	issue: string
	stage: string
	ranAt: string
	commit: string
	inputPath: string
	inputSHA256: string
	splitManifestPath: string | null
	splitManifestSHA256: string | null
	datasetID: string | null
	datasetVersion: string | null
	candidateDB: {
		path: string
		resolvedPath: string | null
		version: string | null
		keyFolds: string[]
	}
	addressLayers: {
		indexPath: string
		updatedAt: string | null
		countries: Record<string, { version: string | null; manifest: string | null }>
	}
	policy: {
		primary: "no-share-alike"
		excludeOSMSources: true
		allowOSMStandardization: false
		mlCorrectionEnabled: false
		comparePermissive: boolean
		coordinateToleranceM: number
	}
	workers: number
	wallSeconds: number
	queriesPerSecond: number
}

/**
 * Complete JSON receipt written to `/mnt/mw/audits/stage6a-headroom-*.json`.
 */
export interface HeadroomAuditReceipt {
	provenance: HeadroomAuditProvenance
	summary: HeadroomAuditSummary
}

/**
 * Extracts a compact {@linkcode HeadroomGeocodeObservation} from a {@linkcode GeocodeResult}.
 */
export function observeGeocodeResult(result: GeocodeResult, latencyMs: number): HeadroomGeocodeObservation {
	return {
		lat: result.lat,
		lon: result.lon,
		countryCode: result.countryCode,
		resolution_tier: result.resolution_tier,
		epistemic_status: result.epistemic_status,
		coordinate_source: result.coordinate_source,
		hierarchy: result.hierarchy.map((entry) => ({
			tag: entry.tag,
			value: entry.value,
			name: entry.name,
			placeID: entry.placeID,
			in_winner_lineage: entry.in_winner_lineage,
		})),
		candidates: result.candidates.map((cand) => ({
			name: cand.name,
			tag: cand.tag,
			placetype: cand.placetype,
			lat: cand.lat,
			lon: cand.lon,
			countryCode: cand.countryCode,
			placeID: cand.placeID,
			...(cand.outsideScope ? { outsideScope: true as const } : {}),
		})),
		positions:
			result.positions?.map((pos) => ({
				lat: pos.lat,
				lon: pos.lon,
				source: pos.source,
				chosen: pos.chosen,
			})) ?? null,
		unfollowed_components:
			result.unfollowed_components?.map((entry) => ({
				tag: entry.tag,
				value: entry.value,
				reason: entry.reason,
			})) ?? null,
		components: { ...result.components },
		street: result.street,
		house_number: result.house_number,
		postcode: result.postcode,
		locality: result.locality,
		region: result.region,
		standardized: result.standardized
			? {
					action: result.standardized.action,
					basis: result.standardized.basis,
					formatted: result.standardized.formatted,
					single_line: result.standardized.single_line,
					components: { ...result.standardized.components },
					corrections: result.standardized.corrections.map((entry) => ({
						field: entry.field,
						from: entry.from,
						to: entry.to,
						...(entry.kind != null ? { kind: entry.kind } : {}),
						...(entry.reason != null ? { reason: entry.reason } : {}),
						source: entry.source,
						license: entry.license,
						obligations: [...entry.obligations],
					})),
					record_source: result.standardized.record_source
						? {
								source: result.standardized.record_source.source,
								license: result.standardized.record_source.license,
								obligations: [...result.standardized.record_source.obligations],
							}
						: null,
				}
			: null,
		latencyMs,
	}
}
