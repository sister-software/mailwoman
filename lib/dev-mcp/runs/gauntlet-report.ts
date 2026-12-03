// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Extracts the header counts, verdict, pins line and firing count from a gauntlet log.
 *
 *   This module reads the log without regrading it: a field whose line is missing stays `null`,
 *   with `unparsed` recording why rather than substituting a default such as `0`.
 */

interface GauntletLayerReport {
	layer: string
	counted_pass: number
	counted_total: number
	tracked: number
}

/**
 * The lines extracted from one gauntlet run.
 */
export interface GauntletReport {
	/**
	 * `PASS` or `FAIL` as printed, or `null` when the run stopped before a verdict —
	 * a missing verdict is kept apart from `FAIL`.
	 */
	verdict: string | null
	layers: GauntletLayerReport[]
	/**
	 * The `describeResolverPins` line, verbatim.
	 */
	pins: string | null
	/**
	 * Only the postcode-country coherence pass prints a firing count, so this makes
	 * no statement about any other pinned pass.
	 */
	postcode_country_coherence_fired_on: { n: number; of: number } | null
	/**
	 * Verbatim, in log order.
	 */
	counted_failures: string[]
	now_passing: string[]
	/**
	 * The regression layer's coordinate failures whose expected admin component the
	 * candidate table holds only outside the band its tag selects, verbatim.
	 *
	 * `null` means the log has no such section, as in a run that stopped early or a layer that prints none.
	 * An empty list means the section was present and contained no such rows.
	 */
	unreachable_by_data: string[] | null
	/**
	 * The layer's own statement that it couldn't read reachability, verbatim, or `null`
	 * when it read the table or printed no section.
	 */
	unreachable_by_data_unread: string | null
	unparsed: string[]
}

/**
 * These quantifiers cannot overlap.
 *
 * The pins and promote lines use `startsWith`/`indexOf` because a regex for them
 * needs an ambiguous quantifier that backtracks quadratically.
 */
const HEADER = /^=== Gauntlet · (\S+) \((\d+)\/(\d+) counted cases pass(?:, (\d+) tracked)?\)/
const GENERIC_LAYER_HEADER = /^=== Gauntlet · (\S+) \(([^)]+)\)/
const VERDICT = /^\s*verdict:\s*(PASS|FAIL)\b/i
const COMBINED_VERDICT = /^VERDICT:\s*(PASS|FAIL)\b/
const FIRING = /^postcode-country coherence fired on (\d+)\/(\d+) cases/
const UNREACHABLE_HEADER = /^unreachable by data \((\d+)\)/

const PINS_PREFIX = "[gauntlet] "
const COUNTED_FAILURE_MARK = "✗"
const NOW_PASSING_MARK = " now PASSES"
const NOW_PASSING_PREFIX = "+"
const UNREACHABLE_MARK = "◦"
const UNREACHABLE_UNREAD_PREFIX = "unreachable by data: NOT READ"

/**
 * Parses a gauntlet run's output.
 *
 * The report goes to stdout and the pins line to stderr, so this reads both.
 */
export function parseGauntletReport(stdout: string, stderr: string): GauntletReport {
	const report: GauntletReport = {
		verdict: null,
		layers: [],
		pins: null,
		postcode_country_coherence_fired_on: null,
		counted_failures: [],
		now_passing: [],
		unreachable_by_data: null,
		unreachable_by_data_unread: null,
		unparsed: [],
	}

	let combinedVerdict: string | null = null
	let sawAnyLayerHeader = false

	// The job registry buffers the log and caps it at 8 MB.
	// oxlint-disable-next-line mailwoman/prefer-spliterator -- bounded, already buffered
	for (const line of `${stderr}\n${stdout}`.split("\n")) {
		const header = HEADER.exec(line)

		if (header) {
			sawAnyLayerHeader = true

			report.layers.push({
				layer: header[1]!,
				counted_pass: Number(header[2]),
				counted_total: Number(header[3]),
				tracked: header[4] ? Number(header[4]) : 0,
			})

			continue
		}

		if (GENERIC_LAYER_HEADER.test(line)) {
			sawAnyLayerHeader = true
		}

		const combined = COMBINED_VERDICT.exec(line)

		if (combined) {
			combinedVerdict = combined[1]!.toUpperCase()

			continue
		}

		const verdict = VERDICT.exec(line)

		if (verdict) {
			const parsed = verdict[1]!.toUpperCase()

			// A `FAIL` from an earlier layer in a multi-layer run must never be overwritten by a later `PASS`.
			if (report.verdict !== "FAIL") {
				report.verdict = parsed
			}

			continue
		}

		const firing = FIRING.exec(line)

		if (firing) {
			report.postcode_country_coherence_fired_on = { n: Number(firing[1]), of: Number(firing[2]) }

			continue
		}

		if (UNREACHABLE_HEADER.test(line)) {
			report.unreachable_by_data ??= []

			continue
		}

		if (line.startsWith(UNREACHABLE_UNREAD_PREFIX)) {
			report.unreachable_by_data_unread = line.trim()

			continue
		}

		const trimmed = line.trim()

		if (trimmed.startsWith(COUNTED_FAILURE_MARK)) {
			report.counted_failures.push(trimmed.slice(COUNTED_FAILURE_MARK.length).trim())

			continue
		}

		if (trimmed.startsWith(UNREACHABLE_MARK)) {
			;(report.unreachable_by_data ??= []).push(trimmed.slice(UNREACHABLE_MARK.length).trim())

			continue
		}

		if (trimmed.startsWith(NOW_PASSING_PREFIX)) {
			const marker = trimmed.indexOf(NOW_PASSING_MARK)

			if (marker > 0) {
				report.now_passing.push(trimmed.slice(NOW_PASSING_PREFIX.length, marker).trim())

				continue
			}
		}

		if (!report.pins && line.startsWith(PINS_PREFIX)) {
			const rest = line.slice(PINS_PREFIX.length).trim()

			if (rest.toLowerCase().includes("pins") || rest.includes("=")) {
				report.pins = rest
			}
		}
	}

	if (combinedVerdict) {
		report.verdict = combinedVerdict
	}

	if (!report.verdict) {
		report.unparsed.push(
			"No `verdict:` line found. The run did not reach a verdict — read the log rather than treating this as a FAIL."
		)
	}

	if (!report.layers.length && !sawAnyLayerHeader) {
		report.unparsed.push(
			"No `=== Gauntlet · <layer> (n/m counted cases pass) ===` header found, so the pass counts and their denominator " +
				"are unknown. Do not read the absence of failures as a clean run."
		)
	}

	if (!report.pins) {
		report.unparsed.push("No pins line found, so the configuration this run graded is not recorded here.")
	}

	if (!report.postcode_country_coherence_fired_on) {
		report.unparsed.push(
			"No postcode-country coherence firing line found — that pass either did not run or spoke on no rows, and this " +
				"log cannot tell them apart. NOTE: no other pin prints a firing count, so a run pinning a different pin " +
				"carries no evidence here that it participated at all."
		)
	}

	if (!report.unreachable_by_data && !report.unreachable_by_data_unread) {
		report.unparsed.push(
			"No `unreachable by data` section found, so whether a coordinate failure sits on an admin component the " +
				"candidate table holds only outside its band is unknown here. The regression layer prints that section on every run."
		)
	}

	return report
}

/**
 * The line starts with the pass fraction because a reader compares that fraction against a baseline.
 */
export function summarizeGauntletReport(report: GauntletReport): string {
	if (!report.layers.length) {
		return `No counted header was found in this run's output, so there is no pass count to report. Verdict line: ${report.verdict ?? "absent"}. Read the log.`
	}

	const layers = report.layers
		.map((layer) => `${layer.layer} ${layer.counted_pass}/${layer.counted_total} counted`)
		.join("; ")

	const failures = report.counted_failures.length
		? ` ${report.counted_failures.length} counted failure${report.counted_failures.length === 1 ? "" : "s"}.`
		: ""

	const promotions = report.now_passing.length
		? ` ${report.now_passing.length} tracked row${report.now_passing.length === 1 ? "" : "s"} now pass and could be promoted.`
		: ""

	const fired = report.postcode_country_coherence_fired_on
		? ` Postcode-country coherence fired on ${report.postcode_country_coherence_fired_on.n}/${report.postcode_country_coherence_fired_on.of} rows` +
			" (that pass is the only one printing a firing count — it is not a reading on whatever pin you pinned)."
		: ""

	const unreachable = report.unreachable_by_data_unread
		? ` Reachability was not read (${report.unreachable_by_data_unread}).`
		: report.unreachable_by_data
			? ` ${report.unreachable_by_data.length} coordinate failure${report.unreachable_by_data.length === 1 ? "" : "s"} sit on an admin component the candidate table holds only outside its band (a data condition, listed in the log).`
			: ""

	return `${layers}. Verdict ${report.verdict ?? "ABSENT"}.${failures}${promotions}${unreachable}${fired}`
}
