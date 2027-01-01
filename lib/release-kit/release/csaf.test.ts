// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { parseJSONStrict, prettyJSON } from "@mailwoman/sdk/values/json"
import { expect, test } from "vitest"

import {
	assertNoPrivateCSAFReferences,
	buildInformationalAdvisory,
	buildProviderMetadata,
	cleanCSAFFileName,
	CSAF_DIRECTORY_URL,
	CSAF_PROVIDER_METADATA_URL,
	CSAF_SECURITY_KEY_FINGERPRINT,
	generateCSAF,
	sha512Hex,
} from "#release-kit/release/csaf"

test("cleanCSAFFileName normalizes tracking IDs per CSAF 2.0 section 5.1", () => {
	expect(cleanCSAFFileName("MAILWOMAN-2026-0001")).toBe("mailwoman-2026-0001.json")
	expect(cleanCSAFFileName("MAILWOMAN:2026/0002")).toBe("mailwoman_2026_0002.json")
})

test("buildInformationalAdvisory produces a schema-conformant Profile 2 document", () => {
	const advisory = buildInformationalAdvisory({
		version: "14.0.1",
		advisoryID: "MAILWOMAN-2026-0001",
		releaseDate: "2026-12-31T00:00:00Z",
	})

	expect(advisory.document.category).toBe("csaf_informational_advisory")
	expect(advisory.document.csaf_version).toBe("2.0")
	expect(advisory.document.distribution.tlp.label).toBe("WHITE")
	expect(advisory.document.tracking.id).toBe("MAILWOMAN-2026-0001")
	expect(advisory.document.tracking.status).toBe("final")
	expect(advisory.document.notes.length).toBeGreaterThanOrEqual(2)
	expect(advisory.document.references.some((ref) => ref.category === "self")).toBe(true)
	expect("vulnerabilities" in advisory).toBe(false)

	const purls = advisory.product_tree.branches[0]?.branches[0]?.branches.map(
		(branch) => branch.product.product_identification_helper.purl
	)

	expect(purls).toEqual([
		"pkg:npm/mailwoman@14.0.1",
		"pkg:oci/mailwoman@14.0.1?repository_url=ghcr.io/sister-software/mailwoman",
	])
})

test("buildProviderMetadata populates required CSAF 2.0 provider fields", () => {
	const metadata = buildProviderMetadata({ lastUpdated: "2026-12-31T00:00:00Z" })

	expect(metadata.metadata_version).toBe("2.0")
	expect(metadata.canonical_url).toBe(CSAF_PROVIDER_METADATA_URL)
	expect(metadata.distributions).toEqual([{ directory_url: CSAF_DIRECTORY_URL }])
	expect(metadata.public_openpgp_keys[0]?.fingerprint).toBe(CSAF_SECURITY_KEY_FINGERPRINT)
	expect(metadata.list_on_CSAF_aggregators).toBe(true)
	expect(metadata.mirror_on_CSAF_aggregators).toBe(true)
	expect(metadata.role).toBe("csaf_trusted_provider")
})

test("assertNoPrivateCSAFReferences rejects private hosts and companion repos", () => {
	expect(() => assertNoPrivateCSAFReferences("https://license.mailwoman.post/key", "test")).toThrow(
		/license\.mailwoman\.post/u
	)

	expect(() => assertNoPrivateCSAFReferences("mailwoman/cloud", "test")).toThrow(/mailwoman\/cloud/u)
})

test("generateCSAF writes matching checksums, sorted changes.csv, directory listings, and provider metadata", async () => {
	await using tmp = await temporaryDirectory("mw-csaf-")

	await writeLocalTextFile(
		prettyJSON({ name: "mailwoman", version: "14.0.1" }),
		tmp.path("packages", "mailwoman", "package.json")
	)

	await generateCSAF({
		repoRoot: tmp.path.toString(),
		version: "14.0.1",
		advisoryID: "MAILWOMAN-2026-0001",
		releaseDate: "2026-12-30T00:00:00Z",
		log: () => {},
	})

	await generateCSAF({
		repoRoot: tmp.path.toString(),
		version: "14.0.1",
		advisoryID: "MAILWOMAN-2026-0002",
		releaseDate: "2026-12-31T12:00:00Z",
		log: () => {},
	})

	const firstRaw = await readLocalTextFile(tmp.path("docs", "static", "csaf", "2026", "mailwoman-2026-0001.json"))

	const firstSha256 = await readLocalTextFile(
		tmp.path("docs", "static", "csaf", "2026", "mailwoman-2026-0001.json.sha256")
	)

	const firstSha512 = await readLocalTextFile(
		tmp.path("docs", "static", "csaf", "2026", "mailwoman-2026-0001.json.sha512")
	)

	expect(firstSha256).toBe(`${sha256Hex(firstRaw)}  mailwoman-2026-0001.json\n`)
	expect(firstSha512).toBe(`${sha512Hex(firstRaw)}  mailwoman-2026-0001.json\n`)

	const indexTxt = await readLocalTextFile(tmp.path("docs", "static", "csaf", "index.txt"))

	expect(indexTxt).toBe("2026/mailwoman-2026-0001.json\n2026/mailwoman-2026-0002.json\n")

	const changesCsv = await readLocalTextFile(tmp.path("docs", "static", "csaf", "changes.csv"))

	expect(changesCsv).toBe(
		'"2026/mailwoman-2026-0002.json","2026-12-31T12:00:00Z"\n' +
			'"2026/mailwoman-2026-0001.json","2026-12-30T00:00:00Z"\n'
	)

	const yearHtml = await readLocalTextFile(tmp.path("docs", "static", "csaf", "2026", "index.html"))

	expect(yearHtml).toContain('href="mailwoman-2026-0001.json"')
	expect(yearHtml).toContain('href="mailwoman-2026-0002.json"')

	const pmdRaw = await readLocalTextFile(tmp.path("docs", "static", ".well-known", "csaf", "provider-metadata.json"))
	const pmd = parseJSONStrict<{ last_updated: string }>(pmdRaw)

	expect(pmd.last_updated).toBe("2026-12-31T12:00:00Z")
})
