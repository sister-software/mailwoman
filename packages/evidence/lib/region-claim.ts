// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Set-valued spatial and multi-place claims with explicit coverage denominators.
 *
 * A single naked percentage cannot separate a poorly covered region from a strongly excluded one.
 * {@link buildRegionClaim} enforces that `coverageFraction` (`evaluatedArea / scopeArea`) is always
 * emitted beside `plausibleFraction` (`remainingArea / evaluatedArea`), and refuses any layer-absence
 * exclusion whose coverage basis fails {@link supportsExclusion}.
 */

import * as z from "zod"

import { type CoverageBasis, CoverageBasisSchema, supportsExclusion } from "#coverage"

/**
 * Units in which a {@link RegionClaim} measures its domain and evaluated subsets.
 */
export const RegionClaimUnit = {
	KM2: "km2",
	Places: "places",
} as const

/**
 * {@link RegionClaimUnit} as a schema.
 */
export const RegionClaimUnitSchema = z.enum(RegionClaimUnit)

export type RegionClaimUnit = z.infer<typeof RegionClaimUnitSchema>

/**
 * The four distinct geometric roles kept separate across search execution and spatial inference.
 */
export const RegionGeometryRole = {
	SearchScope: "search_scope",
	ConstraintDomain: "constraint_domain",
	EvaluatedDomain: "evaluated_domain",
	PlausibleRegion: "plausible_region",
} as const

/**
 * {@link RegionGeometryRole} as a schema.
 */
export const RegionGeometryRoleSchema = z.enum(RegionGeometryRole)

export type RegionGeometryRole = z.infer<typeof RegionGeometryRoleSchema>

/**
 * The three negative outcome shapes kept distinct instead of collapsing to an empty array.
 */
export const NegativeOutcomeKind = {
	Refusal: "refusal",
	SearchedMiss: "searched_miss",
	InferentialMiss: "inferential_miss",
} as const

/**
 * {@link NegativeOutcomeKind} as a schema.
 */
export const NegativeOutcomeKindSchema = z.enum(NegativeOutcomeKind)

export type NegativeOutcomeKind = z.infer<typeof NegativeOutcomeKindSchema>

/**
 * Whether an exclusion rests on surveyed layer absence or a physical or structural constraint.
 */
export const RegionExclusionKind = {
	LayerAbsence: "layer_absence",
	PhysicalConstraint: "physical_constraint",
} as const

/**
 * {@link RegionExclusionKind} as a schema.
 */
export const RegionExclusionKindSchema = z.enum(RegionExclusionKind)

export type RegionExclusionKind = z.infer<typeof RegionExclusionKindSchema>

/**
 * One defended exclusion inside a {@link RegionClaim}.
 */
export const RegionExclusionSchema = z.object({
	region: z.string().min(1),
	kind: RegionExclusionKindSchema,
	reason: z.string().min(1),
	source: z.string().min(1),
	basis: CoverageBasisSchema.nullable(),
	area: z.number().nonnegative(),
})

export type RegionExclusion = z.infer<typeof RegionExclusionSchema>

/**
 * A set-valued geographic or multi-place claim with explicit denominator accounting.
 */
export const RegionClaimSchema = z
	.object({
		unit: RegionClaimUnitSchema,
		domain: z.string().min(1),
		domainBasis: z.string().min(1),
		evaluated: z.string().min(1),
		evaluatedBasis: CoverageBasisSchema,
		excluded: z.array(RegionExclusionSchema).readonly(),
		remaining: z.string().min(1),
		scopeArea: z.number().positive(),
		evaluatedArea: z.number().nonnegative(),
		excludedArea: z.number().nonnegative(),
		remainingArea: z.number().nonnegative(),
		coverageFraction: z.number().min(0).max(1),
		plausibleFraction: z.number().min(0).max(1).nullable(),
	})
	.meta({
		id: "RegionClaim",
		description: "A set-valued spatial or multi-place claim with explicit coverage and plausibility denominators.",
	})

export type RegionClaim = z.infer<typeof RegionClaimSchema>

/**
 * Input required to construct a validated {@link RegionClaim}.
 */
export interface RegionClaimInput {
	unit: RegionClaimUnit
	domain: string
	domainBasis: string
	evaluated: string
	evaluatedBasis: CoverageBasis
	excluded: readonly RegionExclusion[]
	remaining: string
	scopeArea: number
	evaluatedArea: number
	/**
	 * Total excluded measure inside the evaluated domain.
	 *
	 * Supply this explicitly when geometric exclusions overlap so the union area is used.
	 * When omitted, the builder sums each exclusion's `area`.
	 */
	excludedArea?: number
}

const AREA_TOLERANCE = 1e-9

/**
 * Builds and freezes a {@link RegionClaim} after checking denominator bounds and bases.
 *
 * Throws if `scopeArea` is non-positive, or if `evaluatedArea` exceeds `scopeArea`.
 * Also throws if `excludedArea` exceeds `evaluatedArea` or a basis fails exclusion rules.
 */
export function buildRegionClaim(input: RegionClaimInput): RegionClaim {
	if (!Number.isFinite(input.scopeArea) || input.scopeArea <= 0) {
		throw new RangeError(`region claim scopeArea must be a positive finite number, got ${input.scopeArea}`)
	}

	if (!Number.isFinite(input.evaluatedArea) || input.evaluatedArea < 0) {
		throw new RangeError(`region claim evaluatedArea must be non-negative and finite, got ${input.evaluatedArea}`)
	}

	if (input.evaluatedArea > input.scopeArea + AREA_TOLERANCE) {
		throw new RangeError(`region claim evaluatedArea (${input.evaluatedArea}) exceeds scopeArea (${input.scopeArea})`)
	}

	const evaluatedArea = Math.min(input.evaluatedArea, input.scopeArea)

	let sumExcluded = 0

	for (const entry of input.excluded) {
		if (!Number.isFinite(entry.area) || entry.area < 0) {
			throw new RangeError(`region exclusion "${entry.region}" area must be non-negative and finite, got ${entry.area}`)
		}

		if (entry.kind === RegionExclusionKind.LayerAbsence && !supportsExclusion({ basis: entry.basis })) {
			throw new Error(
				`layer_absence exclusion "${entry.region}" requires designated or surveyed basis, got ${String(entry.basis)}`
			)
		}

		sumExcluded += entry.area
	}

	const rawExcludedArea = input.excludedArea ?? sumExcluded

	if (!Number.isFinite(rawExcludedArea) || rawExcludedArea < 0) {
		throw new RangeError(`region claim excludedArea must be non-negative and finite, got ${rawExcludedArea}`)
	}

	if (rawExcludedArea > evaluatedArea + AREA_TOLERANCE) {
		throw new RangeError(`region claim excludedArea (${rawExcludedArea}) exceeds evaluatedArea (${evaluatedArea})`)
	}

	const excludedArea = Math.min(rawExcludedArea, evaluatedArea)
	const remainingArea = Math.max(0, evaluatedArea - excludedArea)
	const coverageFraction = evaluatedArea / input.scopeArea
	const plausibleFraction = evaluatedArea > 0 ? remainingArea / evaluatedArea : null

	return Object.freeze({
		unit: input.unit,
		domain: input.domain,
		domainBasis: input.domainBasis,
		evaluated: input.evaluated,
		evaluatedBasis: input.evaluatedBasis,
		excluded: Object.freeze(input.excluded.map((entry) => Object.freeze({ ...entry }))),
		remaining: input.remaining,
		scopeArea: input.scopeArea,
		evaluatedArea,
		excludedArea,
		remainingArea,
		coverageFraction,
		plausibleFraction,
	})
}

/**
 * Classifies a negative search outcome into refusal, searched miss, or inferential miss.
 */
export function classifyNegativeOutcome(input: {
	hasSearchScope: boolean
	claim?: RegionClaim | null
}): NegativeOutcomeKind {
	if (!input.hasSearchScope) {
		return NegativeOutcomeKind.Refusal
	}

	if (input.claim && input.claim.excluded.length) {
		return NegativeOutcomeKind.InferentialMiss
	}

	return NegativeOutcomeKind.SearchedMiss
}
