// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { resolvePackageDirectory } from "@mailwoman/platform-node/module/resolvers"
import { describe, expect, it } from "vitest"

import { analyzeReferenceDocument, type ReferenceSubsidiary } from "#tools/reference/oracle"

interface ExpectedFixtures {
	fixtures: Record<string, { subsidiaries: ReferenceSubsidiary[] }>
}

const fixtureDirectory = resolvePackageDirectory("@mailwoman/filer")("test-fixtures", "edgar")
const expected = await readLocalJSONFile<ExpectedFixtures>(fixtureDirectory("expected.json"))

describe("Exhibit 21 reference oracle", () => {
	for (const [name, fixture] of Object.entries(expected.fixtures)) {
		it(`${name} independently derives the reviewed subsidiary list`, async () => {
			const result = await analyzeReferenceDocument(fixtureDirectory(name))

			expect(result.subsidiaries).toEqual(fixture.subsidiaries)
		})
	}
})
