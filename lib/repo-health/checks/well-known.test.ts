// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createHash, sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import { expect, test } from "vitest"

import { wellKnownCheck } from "#repo-health/checks/well-known"
import { collectRepoContext } from "#repo-health/index"
import { type FixtureFiles, plantFixtureRepository } from "#repo-health/test/fixture-repository"

const MS_PER_DAY = 86_400_000

const SAMPLE_CSAF_JSON = prettyJSON(
	{
		document: {
			category: "csaf_informational_advisory",
			csaf_version: "2.0",
			tracking: {
				id: "MAILWOMAN-2026-0001",
				initial_release_date: "2026-12-31T00:00:00Z",
				current_release_date: "2026-12-31T00:00:00Z",
			},
		},
	},
	true,
	2
)

const SAMPLE_CSAF_SHA256 = sha256Hex(SAMPLE_CSAF_JSON)
const SAMPLE_CSAF_SHA512 = createHash("sha512").update(SAMPLE_CSAF_JSON).digest("hex")

function isoDaysFromNow(days: number): string {
	return new Date(Date.now() + days * MS_PER_DAY).toISOString()
}

function validWellKnownFixture(expires: string = isoDaysFromNow(180)): FixtureFiles {
	return {
		".well-known/funding-manifest-urls": "https://mailwoman.post/funding.json\n",
		"docs/static/.well-known/funding-manifest-urls": "https://mailwoman.post/funding.json\n",
		"docs/static/.well-known/security.txt": [
			"Contact: mailto:security@mailwoman.post",
			"Contact: mailto:hello@sister.software",
			"Encryption: https://mailwoman.post/.well-known/security.asc",
			`Expires: ${expires}`,
			"Preferred-Languages: en",
			"Canonical: https://mailwoman.post/.well-known/security.txt",
			"Policy: https://github.com/sister-software/mailwoman/blob/main/SECURITY.md",
			"CSAF: https://mailwoman.post/.well-known/csaf/provider-metadata.json",
			"",
		].join("\n"),
		"docs/static/.well-known/security.asc":
			"-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nTEST\n-----END PGP PUBLIC KEY BLOCK-----\n",
		"docs/static/.well-known/openpgpkey/policy": "",
		"docs/static/.well-known/openpgpkey/hu/t5s8ztdbon8yzntexy6oz5y48etqsnbb": "binary-openpgp-key",
		"docs/static/.well-known/gpc.json": { gpc: true, lastUpdate: "2026-12-29" },
		"packages/earth/public/.well-known/gpc.json": { gpc: true, lastUpdate: "2026-12-29" },
		"docs/static/.well-known/tdmrep.json": [{ location: "/", "tdm-reservation": 1 }],
		"docs/static/.well-known/api-catalog": {
			linkset: [{ anchor: "https://api.mailwoman.post/" }],
		},
		"docs/static/.well-known/csaf/provider-metadata.json": {
			canonical_url: "https://mailwoman.post/.well-known/csaf/provider-metadata.json",
			distributions: [{ directory_url: "https://mailwoman.post/csaf/" }],
			last_updated: "2026-12-31T00:00:00Z",
			list_on_CSAF_aggregators: false,
			metadata_version: "2.0",
			mirror_on_CSAF_aggregators: true,
			public_openpgp_keys: [
				{
					fingerprint: "21128BD7B912497513E2EA097D320DD7A9D5AED9",
					url: "https://mailwoman.post/.well-known/security.asc",
				},
			],
			role: "csaf_trusted_provider",
		},
		"docs/static/csaf/index.txt": "2026/mailwoman-2026-0001.json\n",
		"docs/static/csaf/changes.csv": '"2026/mailwoman-2026-0001.json","2026-12-31T00:00:00Z"\n',
		"docs/static/csaf/2026/index.html": '<a href="mailwoman-2026-0001.json">mailwoman-2026-0001.json</a>\n',
		"docs/static/csaf/2026/mailwoman-2026-0001.json": SAMPLE_CSAF_JSON,
		"docs/static/csaf/2026/mailwoman-2026-0001.json.sha256": `${SAMPLE_CSAF_SHA256}  mailwoman-2026-0001.json\n`,
		"docs/static/csaf/2026/mailwoman-2026-0001.json.sha512": `${SAMPLE_CSAF_SHA512}  mailwoman-2026-0001.json\n`,
		"docs/static/csaf/2026/mailwoman-2026-0001.json.asc":
			"-----BEGIN PGP SIGNATURE-----\n\nTEST\n-----END PGP SIGNATURE-----\n",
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

test("well-known: accepts a PGP-clearsigned security.txt", async () => {
	const signed = [
		"-----BEGIN PGP SIGNED MESSAGE-----",
		"Hash: SHA256",
		"",
		"Contact: mailto:security@mailwoman.post",
		"Encryption: https://mailwoman.post/.well-known/security.asc",
		`Expires: ${isoDaysFromNow(180)}`,
		"Preferred-Languages: en",
		"Canonical: https://mailwoman.post/.well-known/security.txt",
		"Policy: https://github.com/sister-software/mailwoman/blob/main/SECURITY.md",
		"CSAF: https://mailwoman.post/.well-known/csaf/provider-metadata.json",
		"-----BEGIN PGP SIGNATURE-----",
		"",
		"iHUEARYKAB0WIQQhEovXuRJJdRPi6gl9Mg3XqdWu2QUCazXmCQAKCRB9Mg3XqdWu",
		"-----END PGP SIGNATURE-----",
		"",
	].join("\n")

	await using context = await plantFixtureRepository({
		...validWellKnownFixture(),
		"docs/static/.well-known/security.txt": signed,
	})

	await expect(wellKnownCheck.run(context)).resolves.toEqual([])
})

test("well-known: flags a non-empty WKD policy file", async () => {
	await using context = await plantFixtureRepository({
		...validWellKnownFixture(),
		"docs/static/.well-known/openpgpkey/policy": "non-empty\n",
	})

	const diagnostics = await wellKnownCheck.run(context)

	expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual(["docs/static/.well-known/openpgpkey/policy"])
})

test("well-known: flags a CSAF advisory with a mismatched SHA-256 checksum", async () => {
	await using context = await plantFixtureRepository({
		...validWellKnownFixture(),
		"docs/static/csaf/2026/mailwoman-2026-0001.json.sha256": "0000  mailwoman-2026-0001.json\n",
	})

	const diagnostics = await wellKnownCheck.run(context)

	expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual([
		"docs/static/csaf/2026/mailwoman-2026-0001.json.sha256",
	])
})

test("well-known: flags a CSAF advisory that leaks a private host", async () => {
	const leaky = prettyJSON(
		{
			document: {
				category: "csaf_informational_advisory",
				csaf_version: "2.0",
				notes: [{ category: "summary", text: "See https://license.mailwoman.post/internal" }],
				tracking: {
					id: "MAILWOMAN-2026-0001",
					initial_release_date: "2026-12-31T00:00:00Z",
					current_release_date: "2026-12-31T00:00:00Z",
				},
			},
		},
		true,
		2
	)

	await using context = await plantFixtureRepository({
		...validWellKnownFixture(),
		"docs/static/csaf/2026/mailwoman-2026-0001.json": leaky,
		"docs/static/csaf/2026/mailwoman-2026-0001.json.sha256": `${sha256Hex(leaky)}  mailwoman-2026-0001.json\n`,
		"docs/static/csaf/2026/mailwoman-2026-0001.json.sha512": `${createHash("sha512").update(leaky).digest("hex")}  mailwoman-2026-0001.json\n`,
	})

	const diagnostics = await wellKnownCheck.run(context)

	expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual(["docs/static/csaf/2026/mailwoman-2026-0001.json"])
})
