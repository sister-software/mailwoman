// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Conformance-safe physical and morphology compatibility scoring for the general resolver.
 *
 * The compatibility pass operates strictly inside conformance classes from earlier passes
 * (exact match, posterior mass, context admission, outcome group, containment, and placetype).
 * Soft physical signals never exclude a candidate and never override hard filters or hints.
 */

import { isPlacetypeFallback } from "@mailwoman/codex/labels/placetype-map"
import type { AddressTree } from "@mailwoman/core/decoder"
import type { ResolvedPlace, ResolveOpts, Resolver } from "@mailwoman/core/resolver"
import { outcomeSatisfies } from "@mailwoman/core/resolver/outcome"

import { outcomeOrderOf } from "#outcome/fetch"
import { conformanceKey, type OutcomeOrder, placeSatisfies } from "#outcome/ordering"
import type { OutcomeSpan } from "#outcome/walk"
import type { NodeTraceRecorder, ResolutionState, WOFResolverOptions } from "#resolve/passes"

/**
 * Default weight applied to compatibility scores in log10-population units.
 */
export const DEFAULT_COMPATIBILITY_WEIGHT = 1

/**
 * Continuous within-country physical and morphology quantiles in `[0, 1]`.
 *
 * Every axis captures built-environment morphology rather than semantic reading classes,
 * keeping this representation strictly orthogonal to the 6-class `outcome_head`.
 */
export interface PhysicalMorphologyVector {
	readonly settlementDensity: number
	readonly builtUpRatio: number
	readonly verticalCommercial: number
	readonly lowRiseResidential: number
	readonly industrialLogistics: number
	readonly ruralAgricultural: number
	readonly uninhabitedTerrain: number
}

/**
 * Query-side physical environment profile estimated from query shape,
 * with calibrated confidence in `[0, 1]`.
 *
 * @public
 */
export interface EnvironmentProfile extends PhysicalMorphologyVector {
	readonly confidence: number
}

/**
 * Candidate-side physical profile sourced from GHSL, WOF, or TESSERA linear probes.
 *
 * Any omitted axis is treated as unmeasured rather than zero.
 *
 * @public
 */
export interface CandidatePhysicalProfile extends Partial<PhysicalMorphologyVector> {
	readonly confidence?: number | null
	readonly source?: string | null
}

/**
 * Resolves a candidate's physical profile by callback or by candidate place id map.
 */
export type CandidateProfileLookup =
	| ((candidate: ResolvedPlace) => CandidatePhysicalProfile | null | undefined)
	| ReadonlyMap<string | number, CandidatePhysicalProfile>

/**
 * Optional compatibility inputs accepted alongside `ResolveOpts`.
 */
export interface CompatibilityResolveOpts {
	/**
	 * Continuous physical/morphology profile inferred from the query shape.
	 */
	environmentProfile?: EnvironmentProfile | null
	/**
	 * Lookup returning an optional physical profile for a retrieved candidate.
	 */
	candidateProfile?: CandidateProfileLookup | null
	/**
	 * Weight scaling compatibility scores in log10-population units.
	 *
	 * @defaultValue {@link DEFAULT_COMPATIBILITY_WEIGHT}
	 */
	compatibilityWeight?: number
}

/**
 * Resolved walk-level compatibility inputs held during one `resolveTree` call.
 */
export interface CompatibilityWalkState {
	readonly environmentProfile: EnvironmentProfile
	readonly candidateProfile: CandidateProfileLookup
	readonly weight?: number
}

/**
 * Resolver options extended with an optional default candidate physical-profile lookup.
 */
export type WOFResolverCompatibilityOptions = WOFResolverOptions & {
	candidateProfile?: CandidateProfileLookup | null
}

/**
 * Resolver `resolveTree` options extended with optional compatibility inputs.
 */
export type WOFCompatibilityResolveOpts = ResolveOpts & CompatibilityResolveOpts

/**
 * Resolver interface whose `resolveTree` accepts optional compatibility inputs.
 */
export interface WOFCompatibilityResolver extends Resolver {
	resolveTree(tree: AddressTree, opts?: WOFCompatibilityResolveOpts): Promise<AddressTree>
}

/**
 * Resolver walk state extended with optional compatibility inputs.
 */
export type CompatibilityResolutionState = ResolutionState & {
	compatibility?: CompatibilityWalkState | null
}

/**
 * Inputs for {@link rerankByCompatibility}.
 */
export interface CompatibilityRerankOptions {
	environmentProfile?: EnvironmentProfile | null
	candidateProfile?: CandidateProfileLookup | null
	/**
	 * Weight scaling compatibility scores in log10-population units.
	 *
	 * @defaultValue {@link DEFAULT_COMPATIBILITY_WEIGHT}
	 */
	weight?: number
	/**
	 * Postcode country posterior from the resolver walk, when active.
	 */
	posterior?: Readonly<Record<string, number>> | null
	/**
	 * Outcome ordering from the resolver walk, when active on the span.
	 */
	outcomeOrder?: OutcomeOrder | null
	/**
	 * Requested WOF placetype for the lookup, used to separate non-fallback candidates from macro fallbacks.
	 */
	requestedPlacetype?: string | null
	/**
	 * Whether `containedByQualifier` defines a conformance boundary.
	 *
	 * @defaultValue `true`
	 */
	respectContainment?: boolean
}

const INTENSITY_AXES = ["settlementDensity", "builtUpRatio"] as const

const MORPHOLOGY_AXES = [
	"verticalCommercial",
	"lowRiseResidential",
	"industrialLogistics",
	"ruralAgricultural",
	"uninhabitedTerrain",
] as const

const MORPHOLOGY_DAMPING = 0.05
const ENVIRONMENT_PRED_DIM = 8

function boundNumber(min: number, max: number, value: number): number {
	if (value < min) return min

	if (value > max) return max

	return value
}

function clamp01(value: number): number {
	return boundNumber(0, 1, value)
}

/**
 * Converts an 8-channel `environment_head` prediction vector (`[settlement_density_q, built_up_q,
 * urban_core_p, suburban_p, rural_p, uninhabited_p, local_addr_density_q, log_pop_q]`) into an
 * {@link EnvironmentProfile} for {@link rerankByCompatibility}.
 *
 * Returns `null` when `preds` is absent, shorter than 8 channels, or contains any non-finite value.
 *
 * @public
 */
export function environmentProfileFromPreds(
	preds: readonly number[] | null | undefined,
	confidence = 1
): EnvironmentProfile | null {
	if (!preds || preds.length < ENVIRONMENT_PRED_DIM || !Number.isFinite(confidence)) return null

	for (let i = 0; i < ENVIRONMENT_PRED_DIM; i++) {
		if (!Number.isFinite(preds[i])) return null
	}

	return {
		settlementDensity: clamp01(preds[0]!),
		builtUpRatio: clamp01(preds[1]!),
		verticalCommercial: clamp01(preds[2]!),
		lowRiseResidential: clamp01(preds[3]!),
		industrialLogistics: 0,
		ruralAgricultural: clamp01(preds[4]!),
		uninhabitedTerrain: clamp01(preds[5]!),
		confidence: clamp01(confidence),
	}
}

function lookupCandidateProfile(
	lookup: CandidateProfileLookup,
	candidate: ResolvedPlace
): CandidatePhysicalProfile | null | undefined {
	return typeof lookup === "function" ? lookup(candidate) : lookup.get(candidate.id)
}

function outcomeGroupOf(candidate: Pick<ResolvedPlace, "outcomes">, order: OutcomeOrder): number {
	if (order.hint != null) return placeSatisfies(candidate, order.hint) ? 0 : 1

	const readings = order.headOrder ?? []

	const ranks = (candidate.outcomes ?? [])
		.map((membership) => readings.findIndex((reading) => outcomeSatisfies(reading, membership.outcome)))
		.filter((rank) => rank >= 0)

	return ranks.length ? Math.min(...ranks) : readings.length
}

function rawPriorScore(candidate: Pick<ResolvedPlace, "prominence" | "score">): number {
	if (typeof candidate.prominence === "number" && Number.isFinite(candidate.prominence)) {
		return candidate.prominence
	}

	return Number.isFinite(candidate.score) ? candidate.score : 0
}

/**
 * Builds walk-level compatibility state from per-call options and a default lookup,
 * returning `null` when either profile input is absent.
 */
export function buildCompatibilityWalkState(
	opts: CompatibilityResolveOpts,
	defaultCandidateProfile: CandidateProfileLookup | null
): CompatibilityWalkState | null {
	const candidateProfile = opts.candidateProfile ?? defaultCandidateProfile

	if (!opts.environmentProfile || !candidateProfile) return null

	return {
		environmentProfile: opts.environmentProfile,
		candidateProfile,
		...(opts.compatibilityWeight != null ? { weight: opts.compatibilityWeight } : {}),
	}
}

/**
 * Scores symmetric physical compatibility between a query environment profile and a candidate profile.
 *
 * Returns a bounded score in `[-1, 1]`, boosting rural-shaped queries on rural candidates
 * and dense vertical queries on dense urban candidates.
 * Returns `0` when either profile is absent, when no axis is measured on both sides,
 * or when confidence is non-positive.
 *
 * @public
 */
export function scoreEnvironmentCompatibility(
	queryProfile: EnvironmentProfile | null | undefined,
	candidateProfile: CandidatePhysicalProfile | null | undefined
): number {
	if (!queryProfile || !candidateProfile) return 0

	if (!Number.isFinite(queryProfile.confidence)) return 0

	const queryConfidence = clamp01(queryProfile.confidence)

	if (queryConfidence <= 0) return 0

	const rawCandidateConfidence = candidateProfile.confidence

	if (rawCandidateConfidence != null && !Number.isFinite(rawCandidateConfidence)) return 0

	const candidateConfidence = rawCandidateConfidence != null ? clamp01(rawCandidateConfidence) : 1

	if (candidateConfidence <= 0) return 0

	let intensitySum = 0
	let intensityCount = 0

	for (const axis of INTENSITY_AXES) {
		const queryValue = queryProfile[axis]
		const candidateValue = candidateProfile[axis]

		if (typeof queryValue !== "number" || !Number.isFinite(queryValue)) continue

		if (typeof candidateValue !== "number" || !Number.isFinite(candidateValue)) continue

		intensitySum += (2 * clamp01(queryValue) - 1) * (2 * clamp01(candidateValue) - 1)

		intensityCount++
	}

	const morphPairs: Array<readonly [number, number]> = []

	for (const axis of MORPHOLOGY_AXES) {
		const queryValue = queryProfile[axis]
		const candidateValue = candidateProfile[axis]

		if (typeof queryValue !== "number" || !Number.isFinite(queryValue)) continue

		if (typeof candidateValue !== "number" || !Number.isFinite(candidateValue)) continue

		morphPairs.push([clamp01(queryValue), clamp01(candidateValue)])
	}

	let morphScore = 0
	const hasMorph = morphPairs.length > 0

	if (morphPairs.length === 1) {
		const [queryValue, candidateValue] = morphPairs[0]!

		morphScore = (2 * queryValue - 1) * (2 * candidateValue - 1)
	} else if (morphPairs.length >= 2) {
		let sumQ = 0
		let sumC = 0

		for (const [q, c] of morphPairs) {
			sumQ += q
			sumC += c
		}

		const meanQ = sumQ / morphPairs.length
		const meanC = sumC / morphPairs.length

		let dot = 0
		let normQ2 = 0
		let normC2 = 0

		for (const [q, c] of morphPairs) {
			const dq = q - meanQ
			const dc = c - meanC

			dot += dq * dc
			normQ2 += dq * dq
			normC2 += dc * dc
		}

		const norm = Math.sqrt(normQ2 * normC2)

		morphScore = norm > 0 ? dot / (norm + MORPHOLOGY_DAMPING) : 0
	}

	if (intensityCount === 0 && !hasMorph) return 0

	const combined =
		intensityCount > 0 && hasMorph
			? 0.5 * (intensitySum / intensityCount) + 0.5 * morphScore
			: intensityCount > 0
				? intensitySum / intensityCount
				: morphScore

	return boundNumber(-1, 1, combined * queryConfidence * candidateConfidence)
}

/**
 * Computes the conformance-class key a candidate belongs to for compatibility reranking.
 *
 * Candidates may swap order only when they share exact match, posterior mass,
 * context admission, outcome group, qualifier containment, and non-fallback placetype.
 *
 * @public
 */
export function compatibilityConformanceKey(
	candidate: ResolvedPlace,
	opts: Pick<CompatibilityRerankOptions, "posterior" | "outcomeOrder" | "requestedPlacetype" | "respectContainment">
): string {
	const base = conformanceKey(candidate, opts.posterior)

	const outcomeGroup =
		opts.outcomeOrder && (opts.outcomeOrder.hint != null || opts.outcomeOrder.headOrder?.length)
			? String(outcomeGroupOf(candidate, opts.outcomeOrder))
			: "-"

	const contained = opts.respectContainment !== false && candidate.containedByQualifier === true ? "1" : "0"

	const nonFallback =
		opts.requestedPlacetype != null
			? isPlacetypeFallback(opts.requestedPlacetype, candidate.placetype)
				? "0"
				: "1"
			: candidate.resolutionQuality === "fallback"
				? "0"
				: "1"

	return `${base}|${outcomeGroup}|${contained}|${nonFallback}`
}

/**
 * Reranks candidates by physical compatibility strictly inside each conformance class.
 *
 * Each conformance class refills the exact array slots its members held before reranking,
 * so soft physical signals never cross exact-match, posterior-mass, context-admission,
 * outcome-group, containment, or placetype-fallback boundaries.
 * Singletons and absent profiles return unchanged, and no candidate is ever excluded.
 *
 * @public
 */
export function rerankByCompatibility(
	candidates: readonly ResolvedPlace[],
	opts: CompatibilityRerankOptions
): ResolvedPlace[] {
	if (candidates.length <= 1 || !opts.environmentProfile || !opts.candidateProfile) {
		return [...candidates]
	}

	const weight = opts.weight ?? DEFAULT_COMPATIBILITY_WEIGHT

	if (!Number.isFinite(weight) || weight <= 0) {
		return [...candidates]
	}

	const classes = new Map<string, number[]>()

	candidates.forEach((candidate, index) => {
		const key = compatibilityConformanceKey(candidate, opts)
		const slots = classes.get(key)

		if (slots) {
			slots.push(index)
		} else {
			classes.set(key, [index])
		}
	})

	const out: ResolvedPlace[] = [...candidates]

	for (const slots of classes.values()) {
		if (slots.length <= 1) continue

		const scored: Array<{ candidate: ResolvedPlace; index: number; prior: number; compat: number }> = []
		let anyNonZero = false
		let runningPrior = Number.POSITIVE_INFINITY

		for (let i = 0; i < slots.length; i++) {
			const candidate = candidates[slots[i]!]!
			const profile = lookupCandidateProfile(opts.candidateProfile, candidate)
			const compat = scoreEnvironmentCompatibility(opts.environmentProfile, profile)

			if (compat !== 0) {
				anyNonZero = true
			}

			const raw = rawPriorScore(candidate)
			const prior = i === 0 ? raw : Math.min(runningPrior, raw)

			runningPrior = prior
			scored.push({ candidate, index: i, prior, compat })
		}

		if (!anyNonZero) continue

		const reordered = scored.toSorted(
			(left, right) =>
				right.prior + weight * right.compat - (left.prior + weight * left.compat) || left.index - right.index
		)

		slots.forEach((slot, i) => {
			out[slot] = reordered[i]!.candidate
		})
	}

	return out
}

/**
 * Runs the compatibility pass inside the resolver lookup when both profile inputs are present
 * and at least two candidates compete, recording the `compatibility` trace stage.
 */
export function applyCompatibilityPass(
	ranked: ResolvedPlace[],
	state: CompatibilityResolutionState,
	outcomeSpan: OutcomeSpan | null,
	requestedPlacetype: string,
	respectContainment: boolean,
	rec: NodeTraceRecorder
): ResolvedPlace[] {
	const compatibility = state.compatibility

	if (!compatibility || ranked.length <= 1) return ranked

	const reranked = rerankByCompatibility(ranked, {
		environmentProfile: compatibility.environmentProfile,
		candidateProfile: compatibility.candidateProfile,
		...(compatibility.weight != null ? { weight: compatibility.weight } : {}),
		posterior: state.anchorPosterior,
		outcomeOrder: outcomeSpan ? outcomeOrderOf(outcomeSpan.request) : null,
		requestedPlacetype,
		respectContainment,
	})

	rec.stage("compatibility", reranked)

	return reranked
}
