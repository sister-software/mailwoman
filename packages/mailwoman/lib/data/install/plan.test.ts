// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { ObligationRefusal, parseObligationRefusals } from "@mailwoman/license/refusals"
import { describe, expect, it } from "vitest"

import { planInstallation } from "#data/install/plan"
import { BUNDLES, type DataBundle } from "#data/published/bundles"

describe("planInstallation obligation refusals", () => {
	it("refuses a bundle carrying data-residency when --refuse data-residency is set", async () => {
		await using scratch = await temporaryDirectory("mw-plan-refusal-")

		const krFixtureBundle: DataBundle = {
			...BUNDLES["poi"]!,
			name: "kr-coords",
			rights: {
				...BUNDLES["poi"]!.rights,
				expression: "LicenseRef-KR-Juso-Coordinates-Domestic-Only",
			},
		}

		const registry = { "kr-coords": krFixtureBundle }

		const refused = await planInstallation({
			bundles: ["kr-coords"],
			dataRoot: scratch.path,
			refuse: parseObligationRefusals(["data-residency"]),
			registry,
		})

		expect(refused.bundles[0]!.refusals).toEqual([
			{
				subject: "recorded expression LicenseRef-KR-Juso-Coordinates-Domestic-Only",
				finding: {
					refusal: ObligationRefusal.DataResidency,
					identifier: "LicenseRef-KR-Juso-Coordinates-Domestic-Only",
					reason: "LicenseRef-KR-Juso-Coordinates-Domestic-Only carries data-residency",
				},
			},
		])

		const admitted = await planInstallation({
			bundles: ["kr-coords"],
			dataRoot: scratch.path,
			refuse: parseObligationRefusals(["share-alike", "unresolved"]),
			registry,
		})

		expect(admitted.bundles[0]!.refusals).toEqual([])
	})
})
