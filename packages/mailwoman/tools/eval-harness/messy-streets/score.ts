// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Scores geocoder answers on the SIGSPATIAL 2026 MESSY STREETS Gold Tier benchmark.
 *
 *   Computes Candidate Return Rate (CRR) and exact base-32 geohash accuracy at precisions 1,
 *   4, and 6 across the ten 100-observation runs per resolution.
 *   Aggregates each metric as `mean ± 2 SEM` (with `ddof = 1` sample standard deviation)
 *   to match `error_bars.py` in `EdGaere/MessyStreets`.
 *
 *   Also computes haversine distance diagnostics and miss breakdowns over deduplicated inputs.
 */

import { countInto, formatPercent, mean, median, mostCommon, percentile } from "@mailwoman/core/math/stats"
import { renderMarkdownTable } from "@mailwoman/core/strings/markdown-table"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { toGeohash } from "@mailwoman/spatial/coordinate/formats"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import {
	MESSY_STREETS_RESOLUTIONS,
	MESSY_STREETS_RUNS,
	type MessyStreetsGoldRow,
	type MessyStreetsResolution,
	type MessyStreetsTable4Entry,
} from "#tools/eval-harness/messy-streets/dataset"

const FINEST_RESOLUTION: MessyStreetsResolution = 6
const METERS_PER_KM = 1000
const THRESHOLD_100M_KM = 0.1
const THRESHOLD_1KM = 1
const THRESHOLD_5KM = 5
const THRESHOLD_25KM = 25
const DEFAULT_MISS_SAMPLE_LIMIT = 20

/**
 * One deduplicated geocoder answer keyed by its verbatim benchmark input string.
 */
export interface MessyStreetsAnswerRow {
	input: string
	lat: number | null
	lon: number | null
	resolutionTier: string | null
	coordinateSource: string | null
	countryCode: string | null
	epistemicStatus: string | null
	uncertaintyM: number | null
	latencyMs: number | null
	baseOnly?: boolean
}

/**
 * Aggregate mean and dispersion across the ten 100-observation runs, in percentage points.
 */
export interface MessyStreetsRunMetric {
	meanPct: number
	/**
	 * Twice the standard error of the mean (`2 * sd / sqrt(n)`), matching Table 4 of the paper.
	 */
	twoSEMPct: number
	/**
	 * Unbiased sample standard deviation (`ddof = 1`) across the ten runs, in percentage points.
	 */
	sdPct: number
	perRunPct: number[]
}

/**
 * Concrete GH6 miss record for diagnostic inspection.
 */
export interface MessyStreetsMissExample {
	input: string
	country: string | null
	expectedGH6: string
	observedGH6: string | null
	category: "abstain" | "wrong_gh1" | "wrong_gh4" | "wrong_gh6"
	distanceM: number | null
	resolutionTier: string | null
	coordinateSource: string | null
	truthLat: number | null
	truthLon: number | null
	observedLat: number | null
	observedLon: number | null
}

/**
 * Distinct-input distance and tier diagnostics over the deduplicated benchmark queries.
 */
export interface MessyStreetsDiagnostics {
	distinctInputs: number
	withTruthCoords: number
	answered: number
	abstained: number
	within100m: number
	within1km: number
	within5km: number
	within25km: number
	medianErrorM: number | null
	p90ErrorM: number | null
	p95ErrorM: number | null
	latencyP50Ms: number | null
	latencyP95Ms: number | null
	missCategories: {
		abstain: number
		wrongGH1: number
		wrongGH4: number
		wrongGH6: number
	}
	tierCounts: Record<string, number>
	sourceCounts: Record<string, number>
	gh6MissExamples: MessyStreetsMissExample[]
}

/**
 * Complete benchmark score for one geocoder arm.
 */
export interface MessyStreetsArmScore {
	arm: string
	rowsScored: number
	crr: MessyStreetsRunMetric
	gh1: MessyStreetsRunMetric
	gh4: MessyStreetsRunMetric
	gh6: MessyStreetsRunMetric
	diagnostics: MessyStreetsDiagnostics
}

/**
 * Operational and artifact provenance attached to a published evaluation report.
 */
export interface MessyStreetsProvenance {
	ranAt: string
	gitHead: string
	mailwomanVersion: string
	modelFile: string
	modelCard: string
	gazetteer: string
	upstreamRepo: string
	upstreamCommit: string
	goldSHA256: string
	workers: number
	armTiming: Record<string, { wallMs: number; qps: number }>
}

/**
 * Complete MESSY STREETS benchmark report across one or more Mailwoman arms.
 */
export interface MessyStreetsReport {
	provenance: MessyStreetsProvenance
	arms: MessyStreetsArmScore[]
	table4Reference: MessyStreetsTable4Entry[]
}

/**
 * Computes mean, sample standard deviation (`ddof = 1`), and `2 * SEM` across per-run percentages.
 */
export function summarizeRunPercentages(perRunPct: readonly number[]): MessyStreetsRunMetric {
	if (!perRunPct.length) {
		throw new Error("summarizeRunPercentages requires at least one run")
	}

	const avg = mean(perRunPct) ?? 0

	if (perRunPct.length < 2) {
		return {
			meanPct: avg,
			twoSEMPct: 0,
			sdPct: 0,
			perRunPct: [...perRunPct],
		}
	}

	const variance = perRunPct.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (perRunPct.length - 1)
	const sdPct = Math.sqrt(variance)
	const twoSEMPct = (2 * sdPct) / Math.sqrt(perRunPct.length)

	return {
		meanPct: avg,
		twoSEMPct,
		sdPct,
		perRunPct: [...perRunPct],
	}
}

function hasCoordinate(answer: MessyStreetsAnswerRow): answer is MessyStreetsAnswerRow & { lat: number; lon: number } {
	return (
		typeof answer.lat === "number" &&
		typeof answer.lon === "number" &&
		Number.isFinite(answer.lat) &&
		Number.isFinite(answer.lon)
	)
}

function geohashHit(answer: MessyStreetsAnswerRow, resolution: MessyStreetsResolution, target: string): boolean {
	if (!hasCoordinate(answer)) return false

	return toGeohash(answer.lat, answer.lon, resolution) === target
}

function counterToSortedRecord(counter: ReadonlyMap<string, number>): Record<string, number> {
	const record: Record<string, number> = {}

	for (const [key, count] of mostCommon(counter)) {
		record[key] = count
	}

	return record
}

/**
 * Scores one arm's deduplicated answers against all 3,000 MESSY STREETS Gold Tier rows.
 *
 * Throws if any benchmark input lacks a recorded answer so partial runs never masquerade as abstentions.
 */
export function scoreMessyStreetsArm(
	arm: string,
	goldRows: readonly MessyStreetsGoldRow[],
	answersByInput: ReadonlyMap<string, MessyStreetsAnswerRow>,
	options: { missSampleLimit?: number } = {}
): MessyStreetsArmScore {
	const missSampleLimit = options.missSampleLimit ?? DEFAULT_MISS_SAMPLE_LIMIT

	const rowsByResRun = new Map<string, MessyStreetsGoldRow[]>()

	for (const row of goldRows) {
		if (!answersByInput.has(row.input)) {
			throw new Error(`Arm "${arm}" is missing an answer for benchmark input: ${stringifyJSON(row.input)}`)
		}

		const key = `${row.resolution}:${row.run}`
		const bucket = rowsByResRun.get(key)

		if (bucket) {
			bucket.push(row)
		} else {
			rowsByResRun.set(key, [row])
		}
	}

	const crrRuns: number[] = []
	const ghRuns: Record<MessyStreetsResolution, number[]> = { 1: [], 4: [], 6: [] }

	for (const resolution of MESSY_STREETS_RESOLUTIONS) {
		for (const run of MESSY_STREETS_RUNS) {
			const sliceRows = rowsByResRun.get(`${resolution}:${run}`) ?? []

			if (!sliceRows.length) continue

			let found = 0
			let hits = 0

			for (const row of sliceRows) {
				const answer = answersByInput.get(row.input)!

				if (hasCoordinate(answer)) {
					found += 1

					if (geohashHit(answer, resolution, row.target)) {
						hits += 1
					}
				}
			}

			// Upstream `table.hjson` defines the Found (CRR) column from the geohash1 benchmark files.
			if (resolution === 1) {
				crrRuns.push((100 * found) / sliceRows.length)
			}

			ghRuns[resolution].push((100 * hits) / sliceRows.length)
		}
	}

	// Build distinct-input diagnostics from the finest resolution (GH6) rows.
	const distinctByInput = new Map<string, MessyStreetsGoldRow>()

	for (const row of goldRows) {
		if (row.resolution === FINEST_RESOLUTION && !distinctByInput.has(row.input)) {
			distinctByInput.set(row.input, row)
		}
	}

	for (const row of goldRows) {
		if (!distinctByInput.has(row.input)) {
			distinctByInput.set(row.input, row)
		}
	}

	let withTruthCoords = 0
	let answered = 0
	let abstained = 0
	let within100m = 0
	let within1km = 0
	let within5km = 0
	let within25km = 0
	const distancesM: number[] = []
	const latenciesMs: number[] = []
	const tierCounter = new Map<string, number>()
	const sourceCounter = new Map<string, number>()
	const missCategories = { abstain: 0, wrongGH1: 0, wrongGH4: 0, wrongGH6: 0 }
	const allMisses: MessyStreetsMissExample[] = []

	for (const row of distinctByInput.values()) {
		const answer = answersByInput.get(row.input)!

		if (typeof answer.latencyMs === "number" && Number.isFinite(answer.latencyMs)) {
			latenciesMs.push(answer.latencyMs)
		}

		const hasTruth = typeof row.truthLat === "number" && typeof row.truthLon === "number"

		if (hasTruth) {
			withTruthCoords += 1
		}

		const tier = answer.resolutionTier ?? (hasCoordinate(answer) ? "unknown" : "abstain")
		const source = answer.coordinateSource ?? (hasCoordinate(answer) ? "unknown" : "none")

		countInto(tierCounter, tier)
		countInto(sourceCounter, source)

		if (!hasCoordinate(answer)) {
			abstained += 1
			missCategories.abstain += 1

			if (row.resolution === FINEST_RESOLUTION) {
				allMisses.push({
					input: row.input,
					country: row.country,
					expectedGH6: row.target,
					observedGH6: null,
					category: "abstain",
					distanceM: null,
					resolutionTier: answer.resolutionTier,
					coordinateSource: answer.coordinateSource,
					truthLat: row.truthLat,
					truthLon: row.truthLon,
					observedLat: null,
					observedLon: null,
				})
			}

			continue
		}

		answered += 1

		let distanceM: number | null = null

		if (hasTruth) {
			const distanceKm = haversine(row.truthLat!, row.truthLon!, answer.lat, answer.lon)

			distanceM = distanceKm * METERS_PER_KM
			distancesM.push(distanceM)

			if (distanceKm <= THRESHOLD_100M_KM) {
				within100m += 1
			}

			if (distanceKm <= THRESHOLD_1KM) {
				within1km += 1
			}

			if (distanceKm <= THRESHOLD_5KM) {
				within5km += 1
			}

			if (distanceKm <= THRESHOLD_25KM) {
				within25km += 1
			}
		}

		if (row.resolution === FINEST_RESOLUTION) {
			const observedGH6 = toGeohash(answer.lat, answer.lon, FINEST_RESOLUTION)

			if (observedGH6 !== row.target) {
				let category: MessyStreetsMissExample["category"]

				if (observedGH6[0] !== row.target[0]) {
					missCategories.wrongGH1 += 1
					category = "wrong_gh1"
				} else if (observedGH6.slice(0, 4) !== row.target.slice(0, 4)) {
					missCategories.wrongGH4 += 1
					category = "wrong_gh4"
				} else {
					missCategories.wrongGH6 += 1
					category = "wrong_gh6"
				}

				allMisses.push({
					input: row.input,
					country: row.country,
					expectedGH6: row.target,
					observedGH6,
					category,
					distanceM,
					resolutionTier: answer.resolutionTier,
					coordinateSource: answer.coordinateSource,
					truthLat: row.truthLat,
					truthLon: row.truthLon,
					observedLat: answer.lat,
					observedLon: answer.lon,
				})
			}
		}
	}

	const gh6MissExamples = allMisses
		.toSorted((left, right) => {
			const leftScore = left.distanceM ?? Number.POSITIVE_INFINITY
			const rightScore = right.distanceM ?? Number.POSITIVE_INFINITY

			return rightScore - leftScore || left.input.localeCompare(right.input)
		})
		.slice(0, missSampleLimit)

	return {
		arm,
		rowsScored: goldRows.length,
		crr: summarizeRunPercentages(crrRuns),
		gh1: summarizeRunPercentages(ghRuns[1]),
		gh4: summarizeRunPercentages(ghRuns[4]),
		gh6: summarizeRunPercentages(ghRuns[6]),
		diagnostics: {
			distinctInputs: distinctByInput.size,
			withTruthCoords,
			answered,
			abstained,
			within100m,
			within1km,
			within5km,
			within25km,
			medianErrorM: median(distancesM),
			p90ErrorM: percentile(distancesM, 90),
			p95ErrorM: percentile(distancesM, 95),
			latencyP50Ms: median(latenciesMs),
			latencyP95Ms: percentile(latenciesMs, 95),
			missCategories,
			tierCounts: counterToSortedRecord(tierCounter),
			sourceCounts: counterToSortedRecord(sourceCounter),
			gh6MissExamples,
		},
	}
}

function formatMeanTwoSEM(metric: { meanPct: number; twoSEMPct: number }): string {
	return `${metric.meanPct.toFixed(1)} ± ${metric.twoSEMPct.toFixed(1)}`
}

function formatDistanceMeters(meters: number | null): string {
	if (meters == null) return "—"

	if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`

	return `${Math.round(meters)} m`
}

/**
 * Renders a Markdown evaluation report combining Mailwoman arms with the published Table 4 baselines.
 */
export function renderMessyStreetsMarkdown(report: MessyStreetsReport): string {
	const lines: string[] = [
		"# SIGSPATIAL 2026 MESSY STREETS Gold Tier evaluation",
		"",
		`Ran at: \`${report.provenance.ranAt}\`  `,
		`Mailwoman: \`${report.provenance.mailwomanVersion}\` (\`${report.provenance.gitHead.slice(0, 12)}\`), model \`${report.provenance.modelCard}\` (\`${report.provenance.modelFile}\`), gazetteer \`${report.provenance.gazetteer}\`  `,
		`Upstream benchmark: \`${report.provenance.upstreamRepo}@${report.provenance.upstreamCommit.slice(0, 12)}\` (\`gold.jsonl\` SHA-256 \`${report.provenance.goldSHA256}\`), workers: \`${report.provenance.workers}\``,
		"",
		'All values below report **mean ± 2 SEM** across the 10 runs of 100 observations per resolution (3,000 scored observations, 959 distinct verbatim Web Data Commons inputs), matching `error_bars.py` in `EdGaere/MessyStreets`. Mailwoman ran bare, hintless top-1 forward geocodes (`countryScope: "none"`). Baseline geocoder rows come directly from `artifact/data/expected/table4.json` in the upstream release (June 2026 measurements); rows marked `(ext)` were evaluated in the upstream artifact and trimmed from the four-page camera-ready Table 4.',
		"",
		"## Table 4 comparison (mean ± 2 SEM, %)",
		"",
	]

	interface CombinedRow {
		label: string
		isMailwoman: boolean
		crr: { meanPct: number; twoSEMPct: number }
		gh1: { meanPct: number; twoSEMPct: number }
		gh4: { meanPct: number; twoSEMPct: number }
		gh6: { meanPct: number; twoSEMPct: number }
	}

	const combined: CombinedRow[] = [
		...report.arms.map((arm) => ({
			label: `**${arm.arm}**`,
			isMailwoman: true,
			crr: arm.crr,
			gh1: arm.gh1,
			gh4: arm.gh4,
			gh6: arm.gh6,
		})),
		...report.table4Reference.map((entry) => ({
			label: entry.withheldFromPaper ? `${entry.engine} (ext)` : entry.engine,
			isMailwoman: false,
			crr: { meanPct: entry.crr.mean, twoSEMPct: entry.crr.twoSEM },
			gh1: { meanPct: entry.gh1.mean, twoSEMPct: entry.gh1.twoSEM },
			gh4: { meanPct: entry.gh4.mean, twoSEMPct: entry.gh4.twoSEM },
			gh6: { meanPct: entry.gh6.mean, twoSEMPct: entry.gh6.twoSEM },
		})),
	].toSorted(
		(left, right) =>
			right.crr.meanPct - left.crr.meanPct ||
			right.gh1.meanPct - left.gh1.meanPct ||
			right.gh4.meanPct - left.gh4.meanPct ||
			right.gh6.meanPct - left.gh6.meanPct
	)

	lines.push(
		...renderMarkdownTable(
			["Engine", "CRR (%)", "GH1 ±2500 km (%)", "GH4 ±20 km (%)", "GH6 ±0.6 km (%)"],
			combined.map((row) => [
				row.label,
				formatMeanTwoSEM(row.crr),
				formatMeanTwoSEM(row.gh1),
				formatMeanTwoSEM(row.gh4),
				formatMeanTwoSEM(row.gh6),
			])
		),
		"",
		"## Mailwoman distinct-input distance and latency diagnostics",
		"",
		...renderMarkdownTable(
			[
				"Arm",
				"Distinct",
				"Answered",
				"Abstained",
				"<= 100 m",
				"<= 1 km",
				"<= 5 km",
				"<= 25 km",
				"Median err",
				"p90 err",
				"Wall / QPS",
			],
			report.arms.map((arm) => {
				const d = arm.diagnostics
				const timing = report.provenance.armTiming[arm.arm]
				const wallStr = timing ? `${(timing.wallMs / 1000).toFixed(1)} s (${timing.qps.toFixed(1)} qps)` : "—"

				return [
					arm.arm,
					String(d.distinctInputs),
					String(d.answered),
					String(d.abstained),
					formatPercent(d.within100m, d.withTruthCoords),
					formatPercent(d.within1km, d.withTruthCoords),
					formatPercent(d.within5km, d.withTruthCoords),
					formatPercent(d.within25km, d.withTruthCoords),
					formatDistanceMeters(d.medianErrorM),
					formatDistanceMeters(d.p90ErrorM),
					wallStr,
				]
			})
		),
		"",
		"## GH6 miss breakdown (distinct inputs)",
		"",
		...renderMarkdownTable(
			["Arm", "Abstain", "Wrong GH1", "Wrong GH4", "Wrong GH6 (right GH4)", "Top resolution tiers"],
			report.arms.map((arm) => {
				const d = arm.diagnostics
				const m = d.missCategories

				const topTiers = Object.entries(d.tierCounts)
					.slice(0, 5)
					.map(([tier, count]) => `${tier}: ${count}`)
					.join(", ")

				return [arm.arm, String(m.abstain), String(m.wrongGH1), String(m.wrongGH4), String(m.wrongGH6), topTiers]
			})
		)
	)

	for (const arm of report.arms) {
		if (!arm.diagnostics.gh6MissExamples.length) continue

		lines.push(
			"",
			`### Largest GH6 misses: \`${arm.arm}\` (showing ${arm.diagnostics.gh6MissExamples.length})`,
			"",
			...renderMarkdownTable(
				["Input", "Category", "Expected GH6", "Observed GH6", "Distance", "Tier", "Source"],
				arm.diagnostics.gh6MissExamples.map((miss) => [
					miss.input.replaceAll(/\r?\n+/gu, " ").replaceAll("|", "\\|"),
					miss.category,
					miss.expectedGH6,
					miss.observedGH6 ?? "—",
					formatDistanceMeters(miss.distanceM),
					miss.resolutionTier ?? "—",
					miss.coordinateSource ?? "—",
				])
			)
		)
	}

	lines.push("")

	return lines.join("\n")
}
