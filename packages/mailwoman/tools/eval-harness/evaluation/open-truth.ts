// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This module scores the 297-row open-truth three-arm benchmark and computes its paired
 *   bootstrap (`docs/records/evals/competitive-parity/2026-08-18-open-truth-three-arm.md`).
 *
 *   Thresholds are 1 / 5 / 25 km, and a missing coordinate counts as a miss at every threshold.
 */

import { mulberry32 } from "@mailwoman/core/math/random"
import { renderMarkdownTable } from "@mailwoman/core/strings/markdown-table"

/**
 * Distance hit thresholds in kilometers from §4 of the pre-registered three-arm protocol.
 */
export const OPEN_TRUTH_THRESHOLDS_KM = [1, 5, 25] as const

/**
 * Deterministic mulberry32 seed used for the published 2026-08-18 paired bootstrap.
 */
export const OPEN_TRUTH_BOOTSTRAP_SEED = 20_260_807

/**
 * Bootstrap resample count used to compute percentile 95% confidence intervals.
 */
export const OPEN_TRUTH_BOOTSTRAP_RESAMPLES = 1000

const SEED_STRIDE = 7919
const CI_LOWER_QUANTILE = 0.025
const CI_UPPER_QUANTILE = 0.975

/**
 * Arm names and result-row distance keys scored by the open-truth three-arm protocol.
 */
export const OPEN_TRUTH_ARMS = [
	{ name: "mailwoman", key: "mailwoman_km" },
	{ name: "pelias", key: "pelias_km" },
	{ name: "photon", key: "photon_km" },
] as const

export interface OpenTruthPanelRow {
	id: string
	locale: string
	country: string
	input: string
	truth_lat: number
	truth_lon: number
	truth_type: string
	tolerance_m?: number | null
	source?: string
}

export interface OpenTruthResultRow {
	id: string
	locale: string
	country: string
	truth_type: string
	input: string
	mailwoman_km: number | null
	pelias_km: number | null
	photon_km: number | null
	mailwoman_lat?: number | null
	mailwoman_lon?: number | null
	mailwoman_tier?: string | null
	mailwoman_parse?: Record<string, string[]>
}

export interface ArmThresholdSummary {
	arm: string
	n: number
	within1km: number
	within5km: number
	within25km: number
	noResult: number
}

export interface PairedBootstrapRow {
	group: string
	n: number
	thresholdKm: number
	mailwomanPct: number
	peliasPct: number
	diffPP: number
	ciLowPP: number
	ciHighPP: number
}

export interface OpenTruthScoreReport {
	lanes: Record<string, ArmThresholdSummary[]>
	pooled: ArmThresholdSummary[]
	bootstrap: PairedBootstrapRow[]
	noResultRows: Array<{ id: string; country: string; arms: string[]; input: string }>
}

function isHit(distanceKm: number | null | undefined, thresholdKm: number): boolean {
	return typeof distanceKm === "number" && distanceKm <= thresholdKm
}

function summarizeGroup(rows: readonly OpenTruthResultRow[]): ArmThresholdSummary[] {
	return OPEN_TRUTH_ARMS.map(({ name, key }) => {
		const distances = rows.map((row) => row[key])

		return {
			arm: name,
			n: rows.length,
			within1km: distances.filter((d) => isHit(d, 1)).length,
			within5km: distances.filter((d) => isHit(d, 5)).length,
			within25km: distances.filter((d) => isHit(d, 25)).length,
			noResult: distances.filter((d) => typeof d !== "number").length,
		}
	})
}

/**
 * Computes per-lane, pooled, and paired-bootstrap (Mailwoman minus Pelias) summaries
 * matching the pre-registered open-truth three-arm protocol.
 */
export function scoreOpenTruth(rows: readonly OpenTruthResultRow[]): OpenTruthScoreReport {
	const laneNames = [...new Set(rows.map((row) => row.locale))].toSorted()
	const lanes: Record<string, ArmThresholdSummary[]> = {}

	for (const lane of laneNames) {
		lanes[lane] = summarizeGroup(rows.filter((row) => row.locale === lane))
	}

	const pooled = summarizeGroup(rows)
	const bootstrap: PairedBootstrapRow[] = []
	let seedCounter = 0

	const groups: Array<readonly [string, readonly OpenTruthResultRow[]]> = [
		["pooled", rows],
		...laneNames.map((lane) => [lane, rows.filter((row) => row.locale === lane)] as const),
	]

	for (const [label, group] of groups) {
		for (const thresholdKm of OPEN_TRUTH_THRESHOLDS_KM) {
			const mw = group.map((row) => isHit(row.mailwoman_km, thresholdKm))
			const pe = group.map((row) => isHit(row.pelias_km, thresholdKm))
			const n = group.length
			const rand = mulberry32(OPEN_TRUTH_BOOTSTRAP_SEED + seedCounter++ * SEED_STRIDE)
			const diffs = new Float64Array(OPEN_TRUTH_BOOTSTRAP_RESAMPLES)

			for (let b = 0; b < OPEN_TRUTH_BOOTSTRAP_RESAMPLES; b++) {
				let mwHit = 0
				let peHit = 0

				for (let i = 0; i < n; i++) {
					const idx = Math.floor(rand() * n)

					if (mw[idx]) {
						mwHit++
					}

					if (pe[idx]) {
						peHit++
					}
				}

				diffs[b] = mwHit / n - peHit / n
			}

			const sorted = diffs.toSorted()
			const mailwomanPct = (100 * mw.filter((hit) => hit).length) / n
			const peliasPct = (100 * pe.filter((hit) => hit).length) / n
			const ciLowPP = 100 * sorted[Math.floor(OPEN_TRUTH_BOOTSTRAP_RESAMPLES * CI_LOWER_QUANTILE)]!
			const ciHighPP = 100 * sorted[Math.floor(OPEN_TRUTH_BOOTSTRAP_RESAMPLES * CI_UPPER_QUANTILE)]!

			bootstrap.push({
				group: label,
				n,
				thresholdKm,
				mailwomanPct,
				peliasPct,
				diffPP: mailwomanPct - peliasPct,
				ciLowPP,
				ciHighPP,
			})
		}
	}

	const noResultRows: OpenTruthScoreReport["noResultRows"] = []

	for (const row of rows) {
		const arms = OPEN_TRUTH_ARMS.filter(({ key }) => typeof row[key] !== "number").map(({ name }) => name)

		if (arms.length) {
			noResultRows.push({ id: row.id, country: row.country, arms, input: row.input })
		}
	}

	return { lanes, pooled, bootstrap, noResultRows }
}

function formatRate(hits: number, n: number): string {
	return `${hits}/${n} (${((100 * hits) / n).toFixed(1)}%)`
}

/**
 * Renders an {@link OpenTruthScoreReport} into markdown tables matching the published record.
 */
export function renderOpenTruthMarkdown(report: OpenTruthScoreReport): string {
	const laneRows: string[][] = []

	for (const [lane, summaries] of Object.entries(report.lanes)) {
		for (const summary of summaries) {
			laneRows.push([
				lane,
				String(summary.n),
				summary.arm,
				formatRate(summary.within1km, summary.n),
				formatRate(summary.within5km, summary.n),
				formatRate(summary.within25km, summary.n),
				String(summary.noResult),
			])
		}
	}

	const pooledRows = report.pooled.map((summary) => [
		summary.arm,
		String(summary.n),
		formatRate(summary.within1km, summary.n),
		formatRate(summary.within5km, summary.n),
		formatRate(summary.within25km, summary.n),
		String(summary.noResult),
	])

	const bootstrapRows = report.bootstrap.map((row) => [
		row.group,
		String(row.n),
		`${row.thresholdKm} km`,
		`${row.mailwomanPct.toFixed(1)}%`,
		`${row.peliasPct.toFixed(1)}%`,
		`${row.diffPP.toFixed(1)} pp`,
		`[${row.ciLowPP.toFixed(1)}, ${row.ciHighPP.toFixed(1)}]`,
	])

	const sections = [
		"## Per-lane, three arms (n, @1 km, @5 km, @25 km, no result)",
		"",
		...renderMarkdownTable(["lane", "n", "arm", "@1 km", "@5 km", "@25 km", "no result"], laneRows),
		"",
		"## Pooled over all published rows",
		"",
		...renderMarkdownTable(["arm", "n", "@1 km", "@5 km", "@25 km", "no result"], pooledRows),
		"",
		`## Paired bootstrap, Mailwoman − Pelias (seed ${OPEN_TRUTH_BOOTSTRAP_SEED}, ${OPEN_TRUTH_BOOTSTRAP_RESAMPLES} resamples)`,
		"",
		...renderMarkdownTable(["group", "n", "threshold", "mw", "pelias", "diff", "95% CI"], bootstrapRows),
		"",
		"## Rows where an arm returned no result (miss at every threshold)",
		"",
		...report.noResultRows.map((row) => `- ${row.id} (${row.country}): ${row.arms.join(", ")} | ${row.input}`),
	]

	return `${sections.join("\n")}\n`
}
