// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { describe, expect, test } from "vitest"

import { buildAddressTree } from "#decoder/build-tree"
import { createCalibrator, type CalibrationTable } from "#decoder/calibration"
import type { DecoderToken } from "#decoder/types"
import { findByTag, tok } from "#test/decoder-fixtures"

// A tiny monotone table: low confidence maps down, high maps up.
const TABLE: CalibrationTable = {
	model: "test",
	model_version: "0",
	method: "test",
	bins: 4,
	table: [
		{ lo: 0, hi: 0.25, center: 0.125, calibrated: 0.1 },
		{ lo: 0.25, hi: 0.5, center: 0.375, calibrated: 0.2 },
		{ lo: 0.5, hi: 0.75, center: 0.625, calibrated: 0.6 },
		{ lo: 0.75, hi: 1, center: 0.875, calibrated: 0.95 },
	],
}

describe("createCalibrator", () => {
	test("clamps below the first center and above the last", () => {
		const cal = createCalibrator(TABLE)
		expect(cal(0)).toBeCloseTo(0.1, 6) // <= first center → first calibrated
		expect(cal(0.05)).toBeCloseTo(0.1, 6)
		expect(cal(1)).toBeCloseTo(0.95, 6) // >= last center → last calibrated
		expect(cal(0.99)).toBeCloseTo(0.95, 6)
	})

	test("linearly interpolates between bin centers", () => {
		const cal = createCalibrator(TABLE)
		// Midway between centers 0.625 and 0.875 → midway between 0.6 and 0.95.
		expect(cal(0.75)).toBeCloseTo(0.775, 6)
		// At a center it returns that center's calibrated value exactly.
		expect(cal(0.375)).toBeCloseTo(0.2, 6)
	})

	test("is monotone non-decreasing", () => {
		const cal = createCalibrator(TABLE)
		let prev = -Infinity

		for (let x = 0; x <= 1.0001; x += 0.02) {
			const y = cal(x)
			expect(y).toBeGreaterThanOrEqual(prev - 1e-9)
			prev = y
		}
	})

	test("accepts a bare bin array and handles out-of-range/NaN input", () => {
		const cal = createCalibrator(TABLE.table)
		expect(cal(-5)).toBeCloseTo(0.1, 6)
		expect(cal(5)).toBeCloseTo(0.95, 6)
		expect(cal(Number.NaN)).toBeCloseTo(0.1, 6) // NaN clamps to 0 → first center
	})

	test("throws on an empty table", () => {
		expect(() => createCalibrator([])).toThrow(/empty/)
	})

	test("validates model_version when expectedModelVersion is supplied", () => {
		const v5Table: CalibrationTable = { ...TABLE, model_version: "5.3.0" }

		expect(() => createCalibrator(v5Table, { expectedModelVersion: "13.1.0" })).toThrow(
			/model_version "5\.3\.0" does not match expected model version "13\.1\.0"/
		)

		expect(() => createCalibrator(v5Table, { expectedModelVersion: "14.0.0" })).toThrow(/does not match/)

		// A leading `v` is normalized so `v5.3.0` matches `5.3.0`.
		const calExact = createCalibrator(v5Table, { expectedModelVersion: "5.3.0" })
		const calPrefixed = createCalibrator(v5Table, { expectedModelVersion: "v5.3.0" })
		expect(calExact(0.75)).toBeCloseTo(0.775, 6)
		expect(calPrefixed(0.75)).toBeCloseTo(0.775, 6)

		// Omitting expectedModelVersion preserves backward compatibility.
		expect(createCalibrator(v5Table)(0.75)).toBeCloseTo(0.775, 6)
	})
})

describe("buildAddressTree calibrate hook", () => {
	const RAW = "Springfield"
	const tokens = (): DecoderToken[] => [tok("Springfield", 0, 11, "B-locality", 0.6)]

	test("default (no calibrator) preserves the raw mean confidence — byte-stable", () => {
		const tree = buildAddressTree(RAW, tokens())
		expect(findByTag(tree.roots, "locality")!.confidence).toBeCloseTo(0.6, 6)
	})

	test("a calibrator rewrites the stamped confidence", () => {
		const cal = createCalibrator(TABLE)
		const tree = buildAddressTree(RAW, tokens(), { calibrate: cal })
		// raw 0.6 sits between centers 0.375 (→0.2) and 0.625 (→0.6): t=(0.6-0.375)/0.25=0.9 → 0.2+0.9*0.4=0.56
		expect(findByTag(tree.roots, "locality")!.confidence).toBeCloseTo(0.56, 6)
	})
})

describe("shipped isotonic table sanity", () => {
	test("isotonic-en-us-v4.0.0.json is monotone and orders low<high confidence", async () => {
		const path = repoRootPath("data", "eval", "calibration", "isotonic-en-us-v4.0.0.json")
		let table: CalibrationTable

		try {
			table = await readLocalJSONFile<CalibrationTable>(path)
		} catch {
			return // table not present in this checkout (e.g. shallow) — skip rather than fail
		}

		const cal = createCalibrator(table)
		expect(cal(0.5)).toBeLessThan(cal(0.99))
		let prev = -Infinity

		for (let x = 0; x <= 1.0001; x += 0.05) {
			const y = cal(x)
			expect(y).toBeGreaterThanOrEqual(prev - 1e-9)
			prev = y
		}
	})
})
