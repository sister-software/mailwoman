// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "vitest"

import { wellKnownCheck } from "#repo-health/checks/well-known"
import { collectRepoContext } from "#repo-health/index"
import { type FixtureFiles, plantFixtureRepository } from "#repo-health/test/fixture-repository"

const MS_PER_DAY = 86_400_000

function isoDaysFromNow(days: number): string {
	return new Date(Date.now() + days * MS_PER_DAY).toISOString()
}

function validWellKnownFixture(expires: string = isoDaysFromNow(180)): FixtureFiles {
	return {
		".well-known/funding-manifest-urls": "https://mailwoman.post/funding.json\n",
		"docs/static/.well-known/funding-manifest-urls": "https://mailwoman.post/funding.json\n",
		"docs/static/.well-known/security.txt": [
			"Contact: mailto:hello@sister.software",
			`Expires: ${expires}`,
			"Preferred-Languages: en",
			"Canonical: https://mailwoman.post/.well-known/security.txt",
			"Policy: https://github.com/sister-software/mailwoman/blob/main/SECURITY.md",
			"",
		].join("\n"),
		"docs/static/.well-known/gpc.json": { gpc: true, lastUpdate: "2026-12-29" },
		"packages/earth/public/.well-known/gpc.json": { gpc: true, lastUpdate: "2026-12-29" },
		"docs/static/.well-known/tdmrep.json": [{ location: "/", "tdm-reservation": 1 }],
		"docs/static/.well-known/api-catalog": {
			linkset: [{ anchor: "https://api.mailwoman.post/" }],
		},
	}
}

test("well-known: the current tree passes all compliance file checks", async () => {
	const context = await collectRepoContext()

	await expect(wellKnownCheck.run(context)).resolves.toEqual([])
})

test("well-known: accepts a valid fixture with unexpired security.txt", async () => {
	await using context = await plantFixtureRepository(validWellKnownFixture())

	await expect(wellKnownCheck.run(context)).resolves.toEqual([])
})

test("well-known: flags a security.txt expiring within 30 days", async () => {
	await using context = await plantFixtureRepository(validWellKnownFixture(isoDaysFromNow(10)))

	const diagnostics = await wellKnownCheck.run(context)

	expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual(["docs/static/.well-known/security.txt"])
})

test("well-known: flags an api-catalog that exposes a private host", async () => {
	await using context = await plantFixtureRepository({
		...validWellKnownFixture(),
		"docs/static/.well-known/api-catalog": {
			linkset: [{ anchor: "https://license.mailwoman.post/" }],
		},
	})

	const diagnostics = await wellKnownCheck.run(context)

	expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual(["docs/static/.well-known/api-catalog"])
})

test("well-known: flags mismatched funding-manifest-urls", async () => {
	await using context = await plantFixtureRepository({
		...validWellKnownFixture(),
		"docs/static/.well-known/funding-manifest-urls": "https://example.invalid/funding.json\n",
	})

	const diagnostics = await wellKnownCheck.run(context)

	expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual(["docs/static/.well-known/funding-manifest-urls"])
})
