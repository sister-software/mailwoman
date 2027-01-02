// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The Code-Point Open CSV reader.
 *
 *   The tests pin quoted fields at both the resident-line compatibility helper and the streaming
 *   reader, because a newline crossing a chunk boundary is where line-first parsing fails.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePath } from "path-ts"
import { expect, test } from "vitest"

import {
	createCodePointParseStats,
	normalizeCodePointSpacing,
	extractCodePointArea,
	readCodePointCSV,
} from "#gb/codepoint"

test("readCodePointCSV keeps a quoted multiline field in one logical record and accounts for every skip", async () => {
	await using scratch = await temporaryDirectory("mailwoman-codepoint-parse-")

	const csvPath = resolvePath(scratch.path, "rows.csv")
	// Exceeds the adaptive bulk threshold so the quoted field and its newline cross filesystem read boundaries.
	const multilineHealthAuthority = `"health,${"x".repeat(140_000)}\r\nauthority"`

	await writeLocalTextFile(
		[
			`"SW10 0AA",10,526506,176966,"E92000001",${multilineHealthAuthority},"","","",""`,
			'"AB1 1AA",90,0,0,"S92000003","","","","",""',
			'"B1 1AA",10,1,2,"E92000001","","","",""',
			'"EC1A 1BB",10,1,2,"E92000001","","","","","","extra"',
		].join("\r\n") + "\r\n",
		csvPath
	)

	const stats = createCodePointParseStats()
	const rows = await Array.fromAsync(readCodePointCSV(csvPath, stats))

	expect(rows).toHaveLength(1)
	expect(rows[0]).toMatchObject({ postcode: "SW10 0AA", quality: 10, countryCode: "E92000001", country: "ENG" })

	expect(stats).toEqual({
		read: 4,
		yielded: 1,
		skippedNoCoordinate: 1,
		skippedMalformed: 2,
		yieldedByArea: { SW: 1 },
	})
})

test("normalizeCodePointSpacing collapses the fixed-width padded form", () => {
	// Code-Point is specified as a 7-character field with the outward code left-justified,
	// so a short postcode is padded to `B1 1AA`.
	// Unchanged, that's a different string from `B1 1AA` and would land as a second, duplicate place.
	expect(normalizeCodePointSpacing('"B1  1AA"'.replaceAll('"', ""))).toBe("B1 1AA")
	expect(normalizeCodePointSpacing("sw1a 1aa")).toBe("SW1A 1AA")
	expect(normalizeCodePointSpacing("  EC1A 1BB  ")).toBe("EC1A 1BB")
})

test("extractCodePointArea takes the leading letters, which is what the manifest counts by", () => {
	expect(extractCodePointArea("SW1A 1AA")).toBe("SW")
	expect(extractCodePointArea("B33 8TH")).toBe("B")
	expect(extractCodePointArea("EC1A 1BB")).toBe("EC")
	expect(extractCodePointArea("ZE1 0AA")).toBe("ZE")
})
