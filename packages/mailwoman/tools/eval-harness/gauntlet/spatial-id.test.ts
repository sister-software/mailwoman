// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { resolveDirectPointQuery } from "#geocode/result/point-query"
import { CASES_DIR, loadRegressionCases } from "#tools/eval-harness/gauntlet/cases/load"
import { checkCase } from "#tools/eval-harness/gauntlet/check-case"
import { toGauntletResult } from "#tools/eval-harness/gauntlet/harness"

describe("Spatial ID gauntlet cases", () => {
	it("loads and passes every committed Spatial ID gauntlet row through direct point decoding", async () => {
		const rows = (await loadRegressionCases(CASES_DIR)).filter((row) => row.id.startsWith("jp-spatial-id-"))

		expect(rows).toHaveLength(4)

		for (const row of rows) {
			const got = resolveDirectPointQuery(row.input)

			expect(got, row.id).not.toBeNull()
			expect(got?.resolution_tier, row.id).toBe("spatial_id")
			expect(got?.altitude_m, row.id).toEqual(expect.any(Number))
			expect(got?.altitude_bounds_m, row.id).toHaveLength(2)

			const issues = checkCase(
				{
					id: row.id,
					input: row.input,
					source: row.source,
					address_kind: row.addressKind,
					country: row.country,
					status: row.status,
					expect_components: null,
					expect_component_renderings: null,
					expect_place_id: null,
					expect_place_name: null,
					expect_lat: row.expectLat ?? null,
					expect_lon: row.expectLon ?? null,
					expect_tolerance_m: row.expectToleranceM ?? null,
					expect_tier: row.expectTier ?? null,
					default_country: null,
					added_at: row.addedAt,
					bug_ref: row.bugRef ?? null,
					note: row.note ?? null,
					ablation_expect: null,
					locale: null,
					expect_abstain: null,
				},
				toGauntletResult(got!)
			)

			expect(issues, `${row.id}: ${issues.join("; ")}`).toEqual([])
		}
	})

	it("keeps negative-collision slash strings out of Spatial ID direct decoding", () => {
		for (const input of [
			"12/05/2026",
			"2026/05/12/01",
			"10/0/12/2026",
			"20/00/12/2026",
			"Plot 10/2/3/4 Main St",
			"3/4",
			"1-2-3 Marunouchi, Chiyoda-ku, Tokyo",
			"Václavské náměstí 846/1, 110 00 Praha 1",
		]) {
			expect(resolveDirectPointQuery(input), input).toBeNull()
		}
	})
})
