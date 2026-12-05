// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The `mwdev_compare` tool definition provides the agent-facing description and input schema.
 *   Its handler calls the comparison in the package root.
 */

import { z } from "zod"

import { ARM_SPEC_SCHEMA } from "#dev-mcp/arms"
import { OracleMeter } from "#dev-mcp/arms/oracle-arm"
import { runCompare } from "#dev-mcp/compare"
import type { DevTool, DevToolDeps } from "#dev-mcp/result/tool-kit"
import { INPUT_SET_SCHEMA, WITHOUT_PROGRESS } from "#dev-mcp/result/tool-kit"

export const compareTool = async ({ registry, oracleMeter }: DevToolDeps): Promise<DevTool> => {
	// One meter per tool-table lifetime enforces the daemon-wide Google spend cap across calls.
	const sharedMeter = oracleMeter ?? (await OracleMeter.create())

	return {
		name: "mwdev_compare",
		description:
			"Run one input set through two arms and diff them. Board model grading should use execution_path " +
			'"board-routed", which selects each row\'s production country overlay and refuses candidate artifacts outside ' +
			"the supplied weights cache. An arm is a mailwoman configuration, an ALREADY-RUNNING " +
			"external geocoder (Pelias / Photon / Nominatim — this server never starts one), a reference geocoder " +
			"(Census free, Google billed and opt-in only), a stored past run replayed by run_id, or an offline recorded " +
			'external snapshot directory ({kind:"snapshot", path}) under $MAILWOMAN_DATA_ROOT. Reports what CHANGED ' +
			"separately from what IMPROVED, checks that only the declared pin moved, and states the smallest effect this " +
			"many rows could have detected. A cross-engine comparison is graded on the pre-registered distance protocol " +
			"(top-1, 1/5/25km, a no-result a miss at every threshold), grades every row that states its own tolerance at " +
			"that tolerance too, flags a result-tier change beside the coordinate diff, and claims parity only against the pre-registered " +
			"±5pp equivalence bound. An oracle arm is NEVER graded — a reference geocoder is not truth here.",
		inputSchema: z.object({
			inputs: INPUT_SET_SCHEMA.optional(),
			arm_a: ARM_SPEC_SCHEMA.optional().describe("Baseline. Omit for the production mailwoman defaults."),
			arm_b: ARM_SPEC_SCHEMA.describe("The arm under test."),
			variable: z
				.array(z.string())
				.min(1)
				.describe(
					'Which keys you intend to differ, in EngineConfig\'s vocabulary (e.g. ["gazetteer_prior"]), or ' +
						'["engine"] across geocoders. Checked against what actually differs; a mismatch warns and marks the ' +
						"result ambiguous."
				),
			grade: z
				.enum(["auto", "truth", "diff-only"])
				.default("auto")
				.describe(
					'"auto" grades where the set carries truth. "truth" REFUSES where it does not, rather than quietly ' +
						"describing differences instead."
				),
			grade_threshold_km: z
				.number()
				.positive()
				.optional()
				.describe("Cross-engine only: which distance threshold rows are graded at. Defaults to 25km."),
			execution_path: z
				.enum(["single-config", "board-routed"])
				.default("single-config")
				.describe(
					'Use "board-routed" for board or country-tagged model grading so every row receives its production ' +
						"country overlay. Candidate caches must contain every routed overlay and their shared base weights."
				),
			stratify_by: z.enum(["country", "address_kind", "status", "truth_tolerance_m", "truth_type", "level"]).optional(),
		}),
		handler: async (args, { progress } = WITHOUT_PROGRESS) =>
			runCompare(registry, args, { progress, oracleMeter: sharedMeter }),
	}
}
