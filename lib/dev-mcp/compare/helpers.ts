// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Small, pure helpers shared by the two comparison paths.
 */

import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import type { ExternalAnswer } from "mailwoman/tools/eval-harness/gauntlet/snapshot/protocol"

import type { GradeRequest } from "#dev-mcp/compare"
import type { ConfoundReading } from "#dev-mcp/compare/confound"
import { DISTANCE_THRESHOLDS_KM, hitAt } from "#dev-mcp/grading/geo-grade"
import { assertStratumKey, type ComparedRow, type StratumKey } from "#dev-mcp/result/tool-kit"
import type { RecordedAnswer } from "#dev-mcp/runs/run-store"

/**
 * One row of a cross-engine comparison.
 */
export interface GeoRow extends Omit<ComparedRow, "a" | "b" | "issues_a" | "issues_b"> {
	a: ExternalAnswer
	b: ExternalAnswer
	truth_lat: number | null
	truth_lon: number | null
	truth_tolerance_m: number | null
	truth_type: string | null
	distance_km_a: number | null
	distance_km_b: number | null
}

export function recordAnswers(rows: GeoRow[], side: "a" | "b"): RecordedAnswer[] {
	return rows.map((row) => ({
		id: row.id,
		input: row.input,
		lat: row[side].lat,
		lon: row[side].lon,
		label: row[side].label,
		resultType: row[side].resultType,
		noResultReason: row[side].noResultReason,
		...(row[side].place_ids?.length ? { place_ids: row[side].place_ids } : {}),
	}))
}

/**
 * Maximum separation before truthless arms count as disagreeing, using the protocol's tightest threshold.
 */
export const ARM_SEPARATION_THRESHOLD_KM = DISTANCE_THRESHOLDS_KM[0]!

/**
 * Compare verdicts against truth when truth exists.
 * Compare arm separation when truth is absent.
 */
/**
 * Whether the two arms differ at the coordinate level.
 *
 * With truth: the arms land on opposite sides of a protocol threshold (1 / 5 / 25 km),
 * or, when the row states its own tolerance, on opposite sides of that.
 * The protocol thresholds by themselves graded a rooftop row at kilometer scale: a 100 m-tolerance One
 * 100 m-tolerance row moved from its rooftop coordinate (0 m) to an interpolated point 198 m away.
 *
 * Both answers fell within 1 km, so the protocol reported no difference.
 * An instrument that read the row's tolerance found the regression two hours later.
 *
 * Without truth: exactly one arm answered, or both answered more than the separation threshold apart.
 */
export function armsDiffered(
	a: ExternalAnswer,
	b: ExternalAnswer,
	distanceA: number | null,
	distanceB: number | null,
	hasTruth: boolean,
	toleranceM: number | null = null
): boolean {
	if (hasTruth) {
		if (DISTANCE_THRESHOLDS_KM.some((threshold) => hitAt(distanceA, threshold) !== hitAt(distanceB, threshold))) {
			return true
		}

		if (toleranceM !== null && toleranceM > 0) {
			const toleranceKm = toleranceM / 1000

			return hitAt(distanceA, toleranceKm) !== hitAt(distanceB, toleranceKm)
		}

		return false
	}

	const answeredA = a.lat !== null && a.lon !== null
	const answeredB = b.lat !== null && b.lon !== null

	if (answeredA !== answeredB) return true

	if (!answeredA) return false

	return haversine(a.lat!, a.lon!, b.lat!, b.lon!) > ARM_SEPARATION_THRESHOLD_KM
}

export function resolveGradeMode(request: GradeRequest, hasTruth: boolean, absence: string): "truth" | "diff-only" {
	if (request === "diff-only") return "diff-only"

	if (request === "truth" && !hasTruth) {
		throw new Error(
			`grade: "truth" was requested but ${absence}. Nothing here can be graded — run against {kind:"board"}, or ` +
				'pass grade: "diff-only" to describe the differences without a verdict.'
		)
	}

	return hasTruth ? "truth" : "diff-only"
}

export function withheldVerdict(mode: "truth" | "diff-only", reason: string): Record<string, unknown> {
	return mode === "diff-only" ? { verdict: null, verdict_withheld_reason: reason } : {}
}

export function isolationSentence(confounds: ConfoundReading, exclude: string): string {
	if (confounds.variable_isolation === "clean") return ""

	return `VARIABLE ISOLATION ${confounds.variable_isolation.toUpperCase()}: ${confounds.warnings.filter((warning) => warning !== exclude).join(" ")}`
}

export function assertedStratum(by: string): StratumKey {
	assertStratumKey(by)

	return by
}

/**
 * Whether the two arms answered with different result tiers (`address_point` → `interpolated`, say).
 *
 * A different claim about the answer even under a stable coordinate, because the
 * tier is what `epistemic_status` reads from.
 *
 * Null when either arm didn't answer or doesn't state a tier (external engines and oracles do not),
 * so an absent tier is incomparable, never "same".
 */
export function tierDiffered(a: ExternalAnswer, b: ExternalAnswer): boolean | null {
	if (a.lat === null || b.lat === null) return null

	if (!a.resultType || !b.resultType) return null

	return a.resultType !== b.resultType
}
