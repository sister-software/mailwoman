// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The exclusion check. An {@link Exclusion} is the only evidence kind that can act on an absence, so it is the only
 * one with no public constructor: {@link requireExclusionBasis} is the sole way to make one, and it refuses
 * more requests than it admits.
 *
 * Fold parity is a precondition. A key that "exists nowhere" may exist under a surface the probe didn't
 * check. The probe must identify the fold it used. The layer must identify the fold its builder wrote.
 * A mismatch causes refusal rather than exclusion.
 */

import * as z from "zod"

/**
 * What a `completeness` value rests on.
 *
 * Only {@link CoverageBasis.Designated} and {@link CoverageBasis.Surveyed} can support
 * an exclusion. {@link CoverageBasis.SourcePresent} records that the source looked.
 * It doesn't establish that the source found everything.
 */
export const CoverageBasis = {
	/**
	 * An authority declares the set complete for this cell, so a miss inside it is evidence of absence.
	 */
	Designated: "designated",
	/**
	 * We measured completeness ourselves against an independent reference,
	 * so a miss is evidence of absence in proportion to the value.
	 */
	Surveyed: "surveyed",
	/**
	 * The source returned rows in this cell.
	 *
	 * That makes no statement about what it missed, so a miss here is unknown and never absence.
	 */
	SourcePresent: "source_present",
} as const

/**
 * {@link CoverageBasis} as a schema.
 */
export const CoverageBasisSchema = z.enum(CoverageBasis).meta({ id: "CoverageBasis" })

export type CoverageBasis = z.infer<typeof CoverageBasisSchema>

/**
 * Whether a coverage reading can support an exclusion.
 *
 * Absence is supportable only from a designated or surveyed basis.
 * Presence is supportable from any basis.
 *
 * Callers building negative evidence must check this rather than `completeness` by itself.
 * Otherwise, an exclusion would fire identically for a surveyed empty cell and for one we never surveyed.
 */
export function supportsExclusion(cell: { basis?: CoverageBasis | null }): boolean {
	return cell.basis === CoverageBasis.Designated || cell.basis === CoverageBasis.Surveyed
}

/**
 * What an exclusion rests on, preserved in the derivation so a reader can audit the refusal.
 */
export const CoverageScopeSchema = z.object({
	layer: z.string(),
	h3Cell: z.number(),
	basis: CoverageBasisSchema,
	/**
	 * The fold both the layer's builder and this probe used.
	 * Their agreement is what licensed the exclusion.
	 */
	fold: z.string().meta({ description: "The fold both the layer's builder and the probe used." }),
})

export type CoverageScope = z.infer<typeof CoverageScopeSchema>

/**
 * Proof that a candidate is impossible, built only through {@link requireExclusionBasis}.
 */
export const ExclusionSchema = z.object({
	kind: z.literal("exclusion"),
	source: z.string(),
	vintage: z.string(),
	scope: CoverageScopeSchema,
})

export type Exclusion = z.infer<typeof ExclusionSchema>

export interface RequireExclusionInput {
	layer: string
	source: string
	vintage: string
	h3Cell: number
	/**
	 * The layer's coverage row for this cell; `undefined` means the cell is absent from
	 * `layer_coverage`, which is unknown and never a zero-completeness record.
	 */
	cell: { basis?: CoverageBasis | null } | null | undefined
	/**
	 * Identity of the fold this probe folded its key with, derived with {@link foldIdentity} rather than
	 * a hand-written label, because three packages export a `foldName` that computes different answers.
	 */
	probeFold: string
	/**
	 * Identity of the fold the layer's builder wrote its keys with, derived the same way.
	 */
	layerFold: string
	country?: string | null
	/**
	 * ISO-2 upper-case countries this probe can answer for.
	 * Omit for an unscoped probe.
	 */
	countries?: ReadonlySet<string> | null
}

/**
 * The only constructor for an {@link Exclusion}; returns `null` — never throws — on every refusal,
 * because a refusal is the ordinary case and a caller must fail open to whatever ranking it already had.
 */
export function requireExclusionBasis(input: RequireExclusionInput): Exclusion | null {
	if (!input.cell) return null

	if (!supportsExclusion(input.cell)) return null

	if (input.probeFold !== input.layerFold) return null

	if (input.countries && (!input.country || !input.countries.has(input.country.toUpperCase()))) return null

	const basis = input.cell.basis

	if (!basis) return null

	return {
		kind: "exclusion",
		source: input.source,
		vintage: input.vintage,
		scope: { layer: input.layer, h3Cell: input.h3Cell, basis, fold: input.probeFold },
	}
}

/**
 * Inputs a fold identity is computed over, each exercising an axis folds can differ on word-internal
 * diacritics, hyphens, periods, apostrophes, case, whitespace collapsing and non-Latin scripts.
 *
 * Each new input changes every identity.
 * The order must be preserved because identity is order-dependent.
 */
export const FOLD_PROBE_CORPUS: readonly string[] = [
	"Besançon",
	"Le Pré-Saint-Gervais",
	"Ångström",
	"São Paulo - SP",
	"Tel Aviv-Yafo",
	"Co. Westmeath",
	"L'Haÿ-les-Roses",
	"  MIXED   Case  ",
	"ХУД - 15 хороо",
	"Đường Trần Hưng Đạo",
]

/**
 * The separator between probe outputs in a fold identity: a control character no fold emits,
 * so two outputs cannot run together and read as one.
 */
const IDENTITY_SEPARATOR = "\u0001"

/**
 * Identify a fold by its behavior over {@link FOLD_PROBE_CORPUS}: two folds that
 * compute the same answers share an identity.
 *
 * That shared identity is the property the exclusion check needs.
 * The string is deliberately readable rather than a cryptographic hash
 * so a reviewer can see which probe moved.
 */
export function foldIdentity(fold: (s: string) => string): string {
	return FOLD_PROBE_CORPUS.map((probe) => fold(probe)).join(IDENTITY_SEPARATOR)
}
