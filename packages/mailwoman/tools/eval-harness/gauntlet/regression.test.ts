// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { buildRegressionDB } from "#tools/eval-harness/gauntlet/build/regression-db"
import { loadRegressionCases } from "#tools/eval-harness/gauntlet/cases/load"
import type { GauntletDeps } from "#tools/eval-harness/gauntlet/harness"
import { runRegressionLayer } from "#tools/eval-harness/gauntlet/regression"
import { runAblationOptions, runLayerOptions } from "#tools/eval-harness/gauntlet/run"

const PASSING_CASE = stringifyJSON({
	id: "us-temp-db-case",
	input: "30 Rockefeller Plaza, New York, NY 10112",
	source: "manual",
	addressKind: "us_venue",
	country: "US",
	status: "pass",
	expectLat: 40.7587,
	expectLon: -73.9787,
	expectToleranceM: 500,
	addedAt: "2026-12-05",
})

function stubDepsAt(lat: number, lon: number, seen: string[]): GauntletDeps {
	return {
		geocode: async (input): Promise<GeocodeResult> => {
			seen.push(input)

			return {
				input,
				components: {},
				dropped_components: null,
				unfollowed_components: null,
				lat,
				lon,
				resolution_tier: "address_point",
				epistemic_status: "designated",
				derivation: null,
				entity: null,
				rooftop: null,
				coordinate_source: null,
				uncertainty_m: null,
				locality: "New York",
				region: "NY",
				postcode: "10112",
				house_number: "30",
				street: "Rockefeller Plaza",
				venue: null,
				dependent_locality: null,
				unit: null,
				countryCode: "US",
				hierarchy: [],
				candidates: [],
				postcode_country_scope: null,
				capital_promotion: null,
				variant_alias_exemption: "not_applied",
				intent_markers: [],
				admin_coherence: null,
				authoritative: null,
			}
		},
		geocodeTraced: async () => {
			throw new Error("not used")
		},
		diagnoseParse: async () => {
			throw new Error("not used")
		},
		gradedBaseOnly: () => false,
		[Symbol.asyncDispose]: async () => undefined,
	}
}

describe("runRegressionLayer databasePath", () => {
	it("opens a regression database at a temporary path built by buildRegressionDB", async () => {
		await using dir = await temporaryDirectory("gauntlet-regression-db-path-")
		const casesDir = dir.path("cases")
		const dbPath = dir.path("custom-regression.db")

		await writeLocalTextFile(`${PASSING_CASE}\n`, casesDir("us", "fixture.jsonl"))
		await buildRegressionDB({ casesDir, output: dbPath })
		const liveRows = await loadRegressionCases(casesDir)

		const seen: string[] = []

		const result = await runRegressionLayer({
			databasePath: dbPath,
			liveRows,
			deps: stubDepsAt(40.7587, -73.9787, seen),
		})

		expect(result.pass).toBe(true)
		expect(seen).toEqual(["30 Rockefeller Plaza, New York, NY 10112"])
	})

	it("still enforces corpus-stamp freshness against an explicit databasePath", async () => {
		await using dir = await temporaryDirectory("gauntlet-regression-db-stale-")
		const casesDir = dir.path("cases")
		const dbPath = dir.path("custom-regression.db")

		await writeLocalTextFile(`${PASSING_CASE}\n`, casesDir("us", "fixture.jsonl"))
		await buildRegressionDB({ casesDir, output: dbPath })

		await expect(
			runRegressionLayer({
				databasePath: dbPath,
				liveRows: [],
				deps: stubDepsAt(40.7587, -73.9787, []),
			})
		).rejects.toThrow(/DIFFERENT corpus/)
	})

	it("forwards database from GauntletRunOptions to both regression and ablation layer options", () => {
		expect(runLayerOptions({ database: "/tmp/custom.db" }).databasePath).toBe("/tmp/custom.db")
		expect(runAblationOptions({ database: "/tmp/custom.db" }).databasePath).toBe("/tmp/custom.db")
	})
})
