// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { repoRootPath } from "@mailwoman/platform-node/paths"
import { describe, expect, it } from "vitest"

import type { RepoContext } from "#repo-health/check"
import { type FormalTables, formalTablesCheck, validateFormalTables } from "#repo-health/checks/formal/tables"

const SAMPLE: FormalTables = {
	componentTags: ["country", "street"],
	singletonTags: ["street"],
	strictDependents: ["house_number"],
	westernParents: { street: ["locality"] },
	settlementParents: { street: ["locality"], house_number: ["street", "locality"] },
	knownObligations: { MIT: ["attribution"], "CC0-1.0": [] },
	jobStates: ["running", "succeeded", "failed", "cancelled"],
}

describe("formalTablesCheck", () => {
	it("passes on the live repository with zero diagnostics", async () => {
		const context: RepoContext = { repoRoot: repoRootPath(), trackedFiles: [] }
		const diagnostics = await formalTablesCheck.run(context)

		expect(diagnostics).toEqual([])
	})

	it("accepts identical tables independent of set ordering", () => {
		const reordered: FormalTables = {
			...SAMPLE,
			jobStates: ["cancelled", "failed", "succeeded", "running"],
		}

		expect(validateFormalTables(SAMPLE, reordered)).toEqual([])
	})

	it("reports diagnostics when any verified table drifts", () => {
		expect(validateFormalTables({ ...SAMPLE, componentTags: ["country"] }, SAMPLE)).toHaveLength(1)
		expect(validateFormalTables({ ...SAMPLE, singletonTags: [] }, SAMPLE)).toHaveLength(1)
		expect(validateFormalTables({ ...SAMPLE, strictDependents: [] }, SAMPLE)).toHaveLength(1)
		expect(validateFormalTables({ ...SAMPLE, westernParents: {} }, SAMPLE)).toHaveLength(1)
		expect(validateFormalTables({ ...SAMPLE, settlementParents: {} }, SAMPLE)).toHaveLength(1)
		expect(validateFormalTables({ ...SAMPLE, knownObligations: { MIT: [] } }, SAMPLE)).toHaveLength(1)

		expect(
			validateFormalTables(SAMPLE, {
				...SAMPLE,
				knownObligations: { ...SAMPLE.knownObligations, "LicenseRef-New-License": ["attribution"] },
			})
		).toHaveLength(1)

		expect(validateFormalTables({ ...SAMPLE, jobStates: ["running"] }, SAMPLE)).toHaveLength(1)
	})
})
