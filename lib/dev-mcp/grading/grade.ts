// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This module grades comparisons only when their truth data supports a verdict.
 *
 *   `checkCase` grades individual cases.
 *   `toGauntletResult` projects the result.
 *
 *   This module determines whether a set has truth data.
 *   It interprets a two-arm delta and calculates the smallest effect the current row count could detect.
 *
 *   A set without truth data receives the `ungradeable` grade.
 *   The grade keeps it out of passing cases.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { SeedCase } from "mailwoman/tools/eval-harness/gauntlet/cases/seed-case"
import type { GauntletResult } from "mailwoman/tools/eval-harness/gauntlet/harness"
import type { GauntletCaseTable } from "mailwoman/tools/eval-harness/gauntlet/schema"

/**
 * The z at which a two-sided 95% test rejects.
 * This matches `holdout.ts`'s `Z_CRITICAL_95_TWO_SIDED`.
 */
const Z_CRITICAL_95 = 1.96

/**
 * Written with explicit fields on purpose: `build-regression-db.ts` inserts the
 * same mapping positionally for bulk-load speed, so it cannot be shared as-is,
 * but listing every field means a column added to {@link GauntletCaseTable} is a
 * compile error here rather than a silently-null column at grade time.
 */
export function seedToCaseTable(seed: SeedCase): GauntletCaseTable {
	return {
		id: seed.id,
		input: seed.input,
		source: seed.source,
		address_kind: seed.addressKind,
		country: seed.country,
		status: seed.status,
		expect_components: seed.expectComponents ? stringifyJSON(seed.expectComponents) : null,
		expect_place_id: seed.expectPlaceID ?? null,
		expect_place_name: seed.expectPlaceName ?? null,
		expect_lat: seed.expectLat ?? null,
		expect_lon: seed.expectLon ?? null,
		expect_tolerance_m: seed.expectToleranceM ?? null,
		expect_tier: seed.expectTier ?? null,
		default_country: seed.defaultCountry ?? null,
		added_at: seed.addedAt,
		bug_ref: seed.bugRef ?? null,
		note: seed.note ?? null,
		ablation_expect: seed.ablationExpect ? stringifyJSON(seed.ablationExpect) : null,
		expect_component_renderings: seed.expectComponentRenderings ? stringifyJSON(seed.expectComponentRenderings) : null,
		locale: seed.locale ?? null,
		expect_abstain: seed.expectAbstain ? 1 : null,
	}
}

/**
 * A row with no expectations is ungradeable.
 *
 * Every sum keeps ungradeable rows separate from passing rows.
 */
export function caseCarriesTruth(seed: SeedCase): boolean {
	return Boolean(
		(seed.expectComponents && Object.keys(seed.expectComponents).length > 0) ||
		(seed.expectComponentRenderings && Object.keys(seed.expectComponentRenderings).length > 0) ||
		seed.expectPlaceID ||
		seed.expectPlaceName ||
		seed.expectTier ||
		seed.expectAbstain ||
		(typeof seed.expectLat === "number" && typeof seed.expectLon === "number")
	)
}

export type RowGrade = "improved" | "regressed" | "neutral" | "ungradeable"

function isCaseTable(value: SeedCase | GauntletCaseTable): value is GauntletCaseTable {
	return "expect_components" in value
}

/**
 * `checkCase` returns the list of issues, so fewer is better.
 *
 * Count comparison is deliberate because an arm that trades one wrong component
 * for a different wrong one hasn't improved.
 */
export function gradeRow(
	seed: SeedCase | GauntletCaseTable | null,
	a: GauntletResult,
	b: GauntletResult,
	check: (c: GauntletCaseTable, r: GauntletResult) => string[]
): { grade: RowGrade; issuesA: string[]; issuesB: string[] } {
	if (!seed) return { grade: "ungradeable", issuesA: [], issuesB: [] }

	let table: GauntletCaseTable

	if (isCaseTable(seed)) {
		table = seed
	} else {
		if (!caseCarriesTruth(seed)) return { grade: "ungradeable", issuesA: [], issuesB: [] }

		table = seedToCaseTable(seed)
	}

	const issuesA = check(table, a)
	const issuesB = check(table, b)

	if (issuesB.length < issuesA.length) return { grade: "improved", issuesA, issuesB }

	if (issuesB.length > issuesA.length) return { grade: "regressed", issuesA, issuesB }

	return { grade: "neutral", issuesA, issuesB }
}

/**
 * Discordant pair counts for a paired binary comparison over identical inputs.
 */
export interface PairedDiscordance {
	/**
	 * Rows where arm A succeeded and arm B failed.
	 */
	aOnly: number
	/**
	 * Rows where arm B succeeded and arm A failed.
	 */
	bOnly: number
}

export interface SignificanceReading {
	test: "mcnemar exact" | "two-proportion z"
	/**
	 * Successes are rows the arm graded clean, so the proportions are directly comparable.
	 */
	successes_a: number
	successes_b: number
	n: number
	discordant_a_only?: number
	discordant_b_only?: number
	z: number | null
	p: number | null
	verdict: "a_better" | "b_better" | "indistinguishable" | "untestable"
	/**
	 * Always reported, especially under an `indistinguishable` verdict, because
	 * without it that verdict cannot be told from "no effect".
	 */
	mde_pp_at_this_n: number | null
	sentence: string
}

const MAX_EXACT_MCNEMAR_PAIRS = 1000
const SIGNIFICANCE_ALPHA = 0.05

/**
 * Normal CDF via the Abramowitz–Stegun 7.1.26 erf approximation.
 *
 * Its maximum absolute error is 1.5e-7, four orders of magnitude below the precision of decisions made here.
 */
export function normalCDF(z: number): number {
	const sign = z < 0 ? -1 : 1
	const x = Math.abs(z) / Math.SQRT2
	const t = 1 / (1 + 0.3275911 * x)

	const y =
		1 -
		((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)

	return 0.5 * (1 + sign * y)
}

function exactMcNemarTwoSidedP(aOnly: number, bOnly: number): number {
	const discordant = aOnly + bOnly

	if (discordant === 0) return 1

	if (discordant > MAX_EXACT_MCNEMAR_PAIRS) {
		const z = (Math.abs(bOnly - aOnly) - 1) / Math.sqrt(discordant)

		return 2 * (1 - normalCDF(Math.max(0, z)))
	}

	const k = Math.min(aOnly, bOnly)
	let term = 2 ** -discordant
	let tail = term

	for (let i = 0; i < k; i++) {
		term = (term * (discordant - i)) / (i + 1)
		tail += term
	}

	return Math.min(1, 2 * tail)
}

/**
 * The MDE is the effect this n would detect with 80% power at α = 0.05.
 *
 * When paired discordance counts (`aOnly`, `bOnly`) are provided, this runs an exact
 * two-sided McNemar test over the discordant pairs instead of an unpaired z-test.
 */
export function significance(
	successesA: number,
	successesB: number,
	n: number,
	paired?: PairedDiscordance
): SignificanceReading {
	const testName: SignificanceReading["test"] = paired ? "mcnemar exact" : "two-proportion z"

	if (n === 0) {
		return {
			test: testName,
			successes_a: 0,
			successes_b: 0,
			n: 0,
			...(paired ? { discordant_a_only: 0, discordant_b_only: 0 } : {}),
			z: null,
			p: null,
			verdict: "untestable",
			mde_pp_at_this_n: null,
			sentence: "No rows were gradeable in both arms, so no test was run. This is not a tie.",
		}
	}

	const pA = successesA / n
	const pB = successesB / n
	const deltaPP = (pB - pA) * 100

	if (paired) {
		const discordant = paired.aOnly + paired.bOnly
		// Paired MDE uses the observed discordant rate when positive, or the worst-case rate (0.5) when zero.
		const discordanceRate = discordant > 0 ? discordant / n : 0.5
		const mde = 2.8 * Math.sqrt(discordanceRate / n) * 100

		if (discordant === 0) {
			return {
				test: "mcnemar exact",
				successes_a: successesA,
				successes_b: successesB,
				n,
				discordant_a_only: 0,
				discordant_b_only: 0,
				z: null,
				p: null,
				verdict: "indistinguishable",
				mde_pp_at_this_n: mde,
				sentence: `Both arms graded identically on all ${n} rows (0 discordant pairs). At this n the smallest detectable difference is ${mde.toFixed(1)}pp.`,
			}
		}

		const z = (paired.bOnly - paired.aOnly) / Math.sqrt(discordant)
		const p = exactMcNemarTwoSidedP(paired.aOnly, paired.bOnly)
		const significant = p < SIGNIFICANCE_ALPHA
		const verdict = significant ? (paired.bOnly > paired.aOnly ? "b_better" : "a_better") : "indistinguishable"

		return {
			test: "mcnemar exact",
			successes_a: successesA,
			successes_b: successesB,
			n,
			discordant_a_only: paired.aOnly,
			discordant_b_only: paired.bOnly,
			z,
			p,
			verdict,
			mde_pp_at_this_n: mde,
			sentence: significant
				? `${deltaPP >= 0 ? "B" : "A"} is better by ${Math.abs(deltaPP).toFixed(1)}pp (McNemar exact p = ${p.toFixed(4)}, ${paired.bOnly} B-only vs ${paired.aOnly} A-only, n = ${n}).`
				: `Indistinguishable at n = ${n}: ${paired.bOnly} B-only vs ${paired.aOnly} A-only (${Math.abs(deltaPP).toFixed(1)}pp, McNemar exact p = ${p.toFixed(4)}). This run could not have detected an effect smaller than ${mde.toFixed(1)}pp, so it does not show the arms are equivalent.`,
		}
	}

	const pooled = (successesA + successesB) / (2 * n)
	const standardError = Math.sqrt(2 * pooled * (1 - pooled) * (1 / n))

	// 1.96 (α=0.05, two-sided) + 0.84 (80% power) is the standard MDE multiplier.
	const mde = 2.8 * Math.sqrt((2 * 0.25) / n) * 100

	if (standardError === 0) {
		return {
			test: "two-proportion z",
			successes_a: successesA,
			successes_b: successesB,
			n,
			z: null,
			p: null,
			verdict: "indistinguishable",
			mde_pp_at_this_n: mde,
			sentence: `Both arms graded identically on all ${n} rows, so the test has no variance to work with. At this n the smallest detectable difference is ${mde.toFixed(1)}pp.`,
		}
	}

	const z = (pB - pA) / standardError
	const p = 2 * (1 - normalCDF(Math.abs(z)))
	const significant = Math.abs(z) >= Z_CRITICAL_95
	const verdict = significant ? (z > 0 ? "b_better" : "a_better") : "indistinguishable"

	return {
		test: "two-proportion z",
		successes_a: successesA,
		successes_b: successesB,
		n,
		z,
		p,
		verdict,
		mde_pp_at_this_n: mde,
		sentence: significant
			? `${deltaPP >= 0 ? "B" : "A"} is better by ${Math.abs(deltaPP).toFixed(1)}pp (z = ${z.toFixed(2)}, p = ${p.toFixed(4)}, n = ${n}).`
			: `Indistinguishable at n = ${n}: the ${Math.abs(deltaPP).toFixed(1)}pp gap sits inside noise (z = ${z.toFixed(2)}, p = ${p.toFixed(4)}). This run could not have detected an effect smaller than ${mde.toFixed(1)}pp, so it does not show the arms are equivalent.`,
	}
}
