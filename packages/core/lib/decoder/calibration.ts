// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Opt-in confidence calibration for decoded spans.
 *
 *   The decoder emits a per-span `confidence` that's the mean of the span's
 *   per-token softmax probabilities (`build-tree.ts`).
 *   Softmax probabilities are not calibrated.
 *
 *   A CE-trained model is systematically over-confident or under-confident in bands.
 *   An isotonic-regression calibrator is fitted on a held-out OpenAddresses + corpus set
 *   (`packages/mailwoman/tools/eval-harness/calibration/isotonic.ts`) and the result ships
 *   as a lookup table (`data/eval/calibration/isotonic-<locale>-<version>.json`).
 *
 *   This module turns that table into a pure `(rawConfidence) => calibratedConfidence` function.
 *   It is deliberately decoupled from the table source: pass the parsed JSON object
 *   so this stays browser-safe (no `node:fs`).
 *
 *   The demo imports the JSON directly and Node scripts call `JSON.parse` on it.
 *
 *   The default decode path is unchanged (byte-stable `conf=` output).
 *   A caller that wants calibrated confidences builds a `Calibrator` here and passes
 *   it via `ParseOpts.calibrate` (neural) or `BuildTreeOpts.calibrate` (decoder),
 *   which `build-tree.ts` applies in `flush()`.
 */

/**
 * One row of the lookup table: a confidence bin and the calibrated value at its center.
 */
export interface CalibrationBin {
	lo: number
	hi: number
	center: number
	calibrated: number
}

/**
 * The full calibration artifact emitted by `fit-isotonic-calibration.py`.
 */
export interface CalibrationTable {
	model: string
	model_version: string
	method: string
	bins: number
	table: CalibrationBin[]
	[key: string]: unknown
}

/**
 * Maps a raw span confidence in [0, 1] to its calibrated probability of correctness.
 */
export type Calibrator = (rawConfidence: number) => number

/**
 * Options for {@link createCalibrator}.
 */
export interface CreateCalibratorOptions {
	/**
	 * Model version expected by the caller.
	 *
	 * When supplied with a full {@link CalibrationTable}, `createCalibrator` throws if
	 * `table.model_version` doesn't match this version after normalizing an optional leading `v`.
	 */
	expectedModelVersion?: string
}

function normalizeCalibrationVersion(version: string): string {
	return version.trim().replace(/^v/i, "")
}

/**
 * Build a calibrator from an isotonic lookup table.
 *
 * The mapping is piecewise-linear between bin centers and clamped to the table's range outside it
 * (the table is monotone non-decreasing by construction, so the interpolation is monotone too).
 * Accepts either the full `CalibrationTable` or a bare `CalibrationBin[]`.
 */
export function createCalibrator(
	table: CalibrationTable | CalibrationBin[],
	options?: CreateCalibratorOptions
): Calibrator {
	const expectedVersion = options?.expectedModelVersion?.trim()

	if (expectedVersion && !Array.isArray(table)) {
		const actualRaw = typeof table.model_version === "string" ? table.model_version : ""
		const actualVersion = normalizeCalibrationVersion(actualRaw)
		const normalizedExpected = normalizeCalibrationVersion(expectedVersion)

		if (!actualVersion || actualVersion !== normalizedExpected) {
			throw new Error(
				`createCalibrator: calibration table model_version "${actualRaw}" does not match expected model version "${expectedVersion}"`
			)
		}
	}

	const bins = Array.isArray(table) ? table : table.table

	if (!bins || !bins.length) {
		throw new Error("createCalibrator: empty calibration table")
	}

	// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly-built array. toSorted would double-allocate on a hot path
	const sorted = [...bins].sort((a, b) => a.center - b.center)
	const centers = sorted.map((b) => b.center)
	const cals = sorted.map((b) => clampConfidence(b.calibrated))
	const n = centers.length

	return (raw: number): number => {
		const x = clampConfidence(raw)

		if (x <= centers[0]!) return cals[0]!

		if (x >= centers[n - 1]!) return cals[n - 1]!
		let lo = 0
		let hi = n - 1

		while (hi - lo > 1) {
			const mid = (lo + hi) >> 1

			if (centers[mid]! <= x) {
				lo = mid
			} else {
				hi = mid
			}
		}

		const x0 = centers[lo]!
		const x1 = centers[hi]!
		const y0 = cals[lo]!
		const y1 = cals[hi]!
		const t = x1 === x0 ? 0 : (x - x0) / (x1 - x0)

		return y0 + t * (y1 - y0)
	}
}

/**
 * Clamp a confidence into `[0, 1]`, mapping NaN to 0.
 *
 * Distinct from `clampFraction` (`@mailwoman/spatial`), which lets NaN through on purpose:
 * a confidence that cannot be computed is no confidence, while an interpolation fraction that
 * cannot be computed must stay detectable rather than silently snapping to a segment's start.
 */
export function clampConfidence(v: number): number {
	if (Number.isNaN(v)) return 0

	if (v < 0) return 0

	if (v > 1) return 1

	return v
}
