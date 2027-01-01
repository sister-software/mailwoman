// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import { extractSAFDDirectory } from "#tools/dev-tools/codex/extract-s42-safd.run"
import { parseSAFDText } from "#tools/dev-tools/codex/s42-safd"

const SYNTHETIC_BEFORE_LOCALITY_SAFD = `
STANDARDIZED ADDRESS FORMAT DESCRIPTION (SAFD)
EXAMPLELAND

METADATA
S42 version                 8
PATDL version               2.7.3
Tested by                   Synthetic Processor 1.0
SAMPLE SIZE                 12
APPROVAL DATE               2021-8
LAST REVIEWED DATE          2021-8
LANGUAGES                   fr
SCRIPTS                     Latn

MAPPING OF S42 ELEMENTS
S42 Element Name            Ucode          National Name
town                        U40.16.00.00   Commune
postcode                    U40.13.00.00   Code postal

STRUCTURE OF ADDRESS LINES
fr , Latn
addressee name              given name & surname
thoroughfare                prem id & ', ' & thoro
postcode and town           postcode & town
external country            country name

ADDRESS EXAMPLES:EXA
1
1 Jane Doe                  given name     Jane
2 10, Rue Principale        surname        Doe
3 10000 Ville               postcode       10000
`

const UPU_NO_MAPPINGS_MARKER = `${"No Map"}ppings`

const SYNTHETIC_MISSING_DATES_AND_NO_MAPPINGS_SAFD = `
STANDARDIZED ADDRESS FORMAT DESCRIPTION (SAFD)
SAMPLELAND

METADATA
S42 version                 8
PATDL version               2.7.3
SAMPLE SIZE                 0
APPROVAL DATE               -
LAST REVIEWED DATE          -
LANGUAGES                   en
SCRIPTS                     Latn

MAPPING OF S42 ELEMENTS
S42 Element Name            Ucode          National Name
${UPU_NO_MAPPINGS_MARKER}

STRUCTURE OF ADDRESS LINES
en , Latn
STREET-ADDRESS-             prem id & prim thoro name &
LINE                        succ prim thoro type
TOWN-LINE                   town
POSTCODE-LINE               post code
COUNTRY-LINE                country name

ADDRESS EXAMPLES:SMP
1
1 5 Oak Road                town           Sampletown
`

describe("parseSAFDText", () => {
	it("extracts metadata, mappings, line tokens, elements, and before-locality postcode placement", () => {
		const parsed = parseSAFDText(SYNTHETIC_BEFORE_LOCALITY_SAFD, {
			iso2: "EX",
			iso3: "exa",
			filename: "exaEn.pdf",
			sha256: "a".repeat(64),
		})

		expect(parsed.iso2).toBe("EX")
		expect(parsed.iso3).toBe("exa")

		expect(parsed.metadata).toEqual({
			s42Version: "8",
			patdlVersion: "2.7.3",
			approvedAt: "2021-8",
			reviewedAt: "2021-8",
			sampleSize: 12,
			languages: "fr",
			scripts: "Latn",
			testedBy: "Synthetic Processor 1.0",
		})

		expect(parsed.postcode).toBe("before-locality")
		expect(parsed.noMappings).toBe(false)

		expect(parsed.mappings).toEqual([
			{ s42Name: "town", ucode: "U40.16.00.00", national: "Commune" },
			{ s42Name: "postcode", ucode: "U40.13.00.00", national: "Code postal" },
		])

		expect(parsed.subtemplates).toHaveLength(1)
		expect(parsed.subtemplates[0]!.language).toBe("fr")
		expect(parsed.subtemplates[0]!.script).toBe("Latn")

		expect(parsed.subtemplates[0]!.lines[1]).toEqual({
			lineName: "thoroughfare",
			expression: "prem id & ', ' & thoro",
			tokens: [
				{ kind: "element", name: "prem id" },
				{ kind: "literal", value: ", " },
				{ kind: "element", name: "thoro" },
			],
		})

		expect(parsed.elements).toEqual(["country name", "given name", "postcode", "prem id", "surname", "thoro", "town"])
	})

	it("handles missing dates, empty mappings marker, wrapped lines, and spaced post code after locality", () => {
		const parsed = parseSAFDText(SYNTHETIC_MISSING_DATES_AND_NO_MAPPINGS_SAFD, {
			iso2: "SM",
			iso3: "smp",
			filename: "smpEn.pdf",
			sha256: "b".repeat(64),
		})

		expect(parsed.metadata.approvedAt).toBeNull()
		expect(parsed.metadata.reviewedAt).toBeNull()
		expect(parsed.metadata.sampleSize).toBe(0)
		expect(parsed.noMappings).toBe(true)
		expect(parsed.mappings).toEqual([])
		expect(parsed.postcode).toBe("after-locality")
		expect(parsed.subtemplates[0]!.lines[0]!.lineName).toBe("STREET-ADDRESS-LINE")
		expect(parsed.subtemplates[0]!.lines[0]!.expression).toBe("prem id & prim thoro name & succ prim thoro type")
	})

	it("reports absent postcode when no postcode element appears in Section 3", () => {
		const withoutPostcode = SYNTHETIC_BEFORE_LOCALITY_SAFD.replace(
			"postcode and town           postcode & town",
			"town line                   town"
		)

		const parsed = parseSAFDText(withoutPostcode, {
			iso2: "EX",
			iso3: "exa",
			filename: "exaEn.pdf",
			sha256: "c".repeat(64),
		})

		expect(parsed.postcode).toBe("absent")
	})

	it("throws when a required SAFD section header is absent", () => {
		expect(() =>
			parseSAFDText("METADATA\nS42 version 8\n", {
				iso2: null,
				iso3: "bad",
				filename: "badEn.pdf",
				sha256: "0".repeat(64),
			})
		).toThrow(/missing a required section header/u)
	})
})

describe("extractSAFDDirectory", () => {
	it("reads pre-extracted text files deterministically and resolves ISO-3 filenames to ISO-2", async () => {
		await using scratch = await temporaryDirectory("s42-safd-test-")

		await writeLocalTextFile(SYNTHETIC_BEFORE_LOCALITY_SAFD, scratch.path("fraEn.txt"))
		await writeLocalTextFile(SYNTHETIC_MISSING_DATES_AND_NO_MAPPINGS_SAFD, scratch.path("ausEn.txt"))

		const records = await extractSAFDDirectory({ dir: scratch.path(), fromText: true })

		expect(records.map((entry) => entry.iso2)).toEqual(["AU", "FR"])
		expect(records[0]!.sha256).toMatch(/^[0-9a-f]{64}$/u)
		expect(records[1]!.postcode).toBe("before-locality")
	})
})
