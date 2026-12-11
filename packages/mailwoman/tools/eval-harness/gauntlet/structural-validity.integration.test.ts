// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Every board row must decode to a structurally coherent tree or appear in the
 *   allowlist with a reason. because the check reads the tree against its own interface,
 *   it needs no truth and cannot be satisfied by pinning a new expectation.
 */

import { validateTree } from "@mailwoman/core/decoder"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { parseJSONStrict } from "@mailwoman/core/values/json"
import { resolveWeights } from "@mailwoman/neural/weights"
import { Globerator } from "spliterator/node/fs"
import { describe, expect, it } from "vitest"

import { parseForGeocode } from "#geocode"
import { resolveDirectPointQuery } from "#geocode/result/point-query"
import { CASES_DIR } from "#tools/eval-harness/gauntlet/cases/load"

async function weightsPresent(): Promise<boolean> {
	try {
		return await pathExists((await resolveWeights({ locale: "en-us" })).modelPath)
	} catch {
		return false
	}
}

/**
 * An entry requires a written defect first, because a row added here silently
 * converts a defect into a permanent exemption.
 */
const KNOWN_INVALID: Record<string, string> = {
	// Decodes to an invalid tree under the 10.7.0 model (v7.10.0 seed 42), accepted in #2682.
	"gb-vob-2-veneti": "`2 Veneti`: the venue name splits into a house number `2` and a locality `Veneti`.",
	// Decodes to an invalid tree under the 12.1.0 model (v9.2.0-bytestem-global-v092-s42).
	"cr-thin-system-06":
		"`100 S DE LIGA DE LA CANA LA URUCA, EDIFICIO ALQUIMIA, SAN JOSE, Costa Rica`: `100` reads as a house_number and `S DE LIGA DE LA CANA LA URUCA` as dependent_locality with no street.",
	// The rows below decode to an invalid tree under the 12.2.0 model (v9.3.0-bytestem-global-v093-s42).
	"jp-interesting-rinrin-en":
		"`Rinrin, 3 Chome-57 Tenmanmachi, Takayama, Gifu 506-0025, Japan`: `Takayama` reads as a dependent_locality and `Gifu` as a region with no locality.",
	"venue-toponym-shinjuku-pigalle":
		"`Shinjuku Pigalle, Paris`: `Shinjuku Pigalle` reads as a dependent_locality and `Paris` as a region with no locality.",
	// The rows below decode to an invalid tree under the 12.6.0 model (v9.4.0-bytestem-global-v094-s42).
	"ae-thin-system-13":
		"`PLOT NO. 26/M, INDUSTRIAL AREA NO. 13, SHARJAH, United Arab Emirates`: `26/M` reads as a house_number with no street.",
	"am-thin-system-13":
		"`NORASHEN DISTRICT, BUILDING 12, APT 63, AJAPNYAK, YEREVAN, Armenia`: `BUILDING 12, APT 63` reads as a unit with no street, house number, or venue.",
	"bf-thin-system-06":
		"`SECTERUR 51, ARRONDISSEMENT 11VILLE DE OUAGADOUGO, OUAGADOUGOU, Burkina Faso`: `SECTERUR 51` reads as a dependent_locality, `ARRONDISSEMENT 11VILLE DE OUAGADOUGO` as subregion, and `OUAGADOUGOU` as region with no locality.",
	"de-f3-altona-hamburg":
		"`Altona, Hamburg`: `Altona` reads as a dependent_locality and `Hamburg` as a region with no locality.",
	"gh-ws-digital-address-ga-183-8164-accra":
		"`GA-183-8164, Accra, Ghana`: `GA-183-8164` reads as a house_number with no street.",
	"in-contrast-sector-street":
		"`12 Sector Road, Gurugram, Haryana 122001, India`: `Gurugram` reads as a dependent_locality and `Haryana` as a region with no locality.",
	"jp-cs-shibuya-tokyo":
		"`Shibuya, Tokyo`: `Shibuya` reads as a dependent_locality and `Tokyo` as a region with no locality.",
	"mn-kaddress-legacy-khoroolol":
		"`10-р хороолол, 8-р хороо, Баянгол дүүрэг, Улаанбаатар 13345, Монгол Улс`: `8-р хороо` and `Баянгол дүүрэг` read as dependent_locality and `Улаанбаатар` as a region with no locality.",
	"mw-thin-system-02":
		"`SUITE B21, GOLDEN PEACOCK SHOPPING COMPLEX, LILONGWE, Malawi`: `LILONGWE` reads as a dependent_locality with no locality.",
	"qa-thin-system-10":
		"`UNIT 117, JBK COMPOUND, SALWA, DOHA, Qatar`: `UNIT 117` reads as a unit with no street, house number, or venue (`JBK COMPOUND` reads as dependent_locality and `DOHA` as locality).",
	"sg-register-building-led-098659-11":
		"`11 Saint John'S Island, Singapore 098659` (building-led): `11` reads as a house_number with no street (`Singapore` reads as locality and the leading facility name as venue).",
}

interface Row {
	id: string
	input: string
}

async function boardRows(): Promise<Row[]> {
	const rows: Row[] = []

	for await (const entry of Globerator.from("*", { cwd: CASES_DIR, absolute: false, onlyFiles: false })) {
		let files: string[]

		try {
			// A country directory contains more than `regression.jsonl`, so reading
			// only the first name undercounts the board.
			files = await Globerator.files("jsonl", { cwd: CASES_DIR(entry), absolute: false, recursive: false }).toArray()
		} catch {
			continue
		}

		for (const name of files) {
			// oxlint-disable-next-line mailwoman/prefer-spliterator -- committed board files, read whole and bounded
			for (const line of (await readLocalTextFile(CASES_DIR(entry, name))).split("\n")) {
				if (!line.trim()) continue

				const row = parseJSONStrict(line) as Partial<Row>

				if (row.id && row.input) {
					rows.push({ id: row.id, input: row.input })
				}
			}
		}
	}

	return rows
}

describe.skipIf(!(await weightsPresent()))("board structural validity", () => {
	it("flags exactly the rows on the known-invalid list, and no others", { timeout: 300_000 }, async () => {
		const { NeuralAddressClassifier } = await import("@mailwoman/neural")
		const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-us" })
		const rows = await boardRows()

		// A sweep that silently read no rows would pass every assertion below.
		expect(rows.length).toBeGreaterThan(500)

		const invalid: string[] = []

		for (const row of rows) {
			// Standalone coordinates and spatial grid codes short-circuit before `parseForGeocode`.
			if (resolveDirectPointQuery(row.input)) continue

			// The tree AS the resolver sees IT — after the postcode and stranded-affix repairs.
			const tree = await parseForGeocode(row.input, { classifier })

			if (!validateTree(tree).valid) {
				invalid.push(row.id)
			}
		}

		const unexpected = [...new Set(invalid)].filter((id) => !(id in KNOWN_INVALID)).toSorted()

		const fixed = Object.keys(KNOWN_INVALID)
			.filter((id) => !invalid.includes(id))
			.toSorted()

		expect(
			unexpected,
			`Board row(s) now decoding to a structurally invalid tree: ${unexpected.join(", ")}. Either the parse ` +
				"regressed, or the containment interface is narrower than a capability we ship (which is what the " +
				"sub-venue edge in 8c54b4b48 turned out to be — check that before adding an allowlist entry)."
		).toEqual([])

		expect(
			fixed,
			`KNOWN_INVALID row(s) that now decode cleanly: ${fixed.join(", ")}. Drop the entry — a stale exemption ` +
				"hides the next regression on that row."
		).toEqual([])
	})
})
