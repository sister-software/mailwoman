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
	"gb-vob-2-veneti": "`2 Veneti`: the venue name splits into a house number `2` and a street `Veneti`.",
	// Decodes to an invalid tree under the 11.4.0 model (v8.13.0 seed 42), accepted in #3521.
	"ae-thin-system-15":
		"`SHOP S07, BUILDING V04, INTERNATIONAL CITY, DUBAI, United Arab Emirates`: `SHOP S07` and `BUILDING V04` read as units with no street or house number.",
	// The rows below decode to an invalid tree under the 12.0.0 model (v9.0.0-bytestem-v090-s42), accepted in #3582.
	"cn-contrast-six-digit-postcode-cn-native":
		"`上海市黄浦区人民路100号 200001`: run directly on the Latin en-us classifier without script routing, `黄浦区人民路100号` reads as a dependent_locality with no locality.",
	"es-f3-triana-sevilla":
		"`Triana, Sevilla`: `Triana` reads as a dependent_locality and `Sevilla` as a region with no locality.",
	"fr-f3-montmartre-paris":
		"`Montmartre, Paris`: `Montmartre` reads as a dependent_locality and `Paris` as a region with no locality.",
	"in-contrast-sector-street":
		"`12 Sector Road, Gurugram, Haryana 122001, India`: `Gurugram` reads as a dependent_locality with no locality.",
	"it-f3-brera-milano":
		"`Brera, Milano`: `Brera` reads as a dependent_locality and `Milano` as a region with no locality.",
	"jp-inner-shi-kamiichi-native":
		"`富山県中新川郡上市町大岩148-7`: run directly on the Latin en-us classifier without script routing, `148-7` reads as a house_number with no street or locality_unit.",
	"mn-ws-gandantegchinlen-dual-script":
		"`Gandantegchinlen Monastery / Гандантэгчинлэн хийд, Улаанбаатар, Монгол / BGD - 16 khoroo, Ulaanbaatar 16040, Mongolia`: `khoroo` reads as a dependent_locality and `Ulaanbaatar` as a region with no locality.",
	"us-f3-brooklyn-new-york":
		"`Brooklyn, New York`: `Brooklyn` reads as a dependent_locality and `New York` as a region with no locality.",
	"us-f3-brooklyn-new-york-lower":
		"`brooklyn, new york`: `Brooklyn` reads as a dependent_locality and `New York` as a region with no locality.",
	"venue-toponym-shinjuku-pigalle":
		"`Shinjuku Pigalle, Paris`: `Shinjuku Pigalle` reads as a dependent_locality and `Paris` as a region with no locality.",
	"vn-op-april-30th-park-en":
		"`April 30th Park, 6 Lê Duẩn, Sài Gòn, Hồ Chí Minh, Vietnam`: `Lê Duẩn` and `Sài Gòn` read as dependent_locality and `Hồ Chí Minh` as a region with no locality.",
	"vn-op-city-international-hospital":
		"`Bệnh viện Quốc tế City, 3 Đường Số 17A, An Lạc, Hồ Chí Minh 700000, Vietnam`: `An Lạc` reads as a dependent_locality and `Hồ Chí Minh` as a region with no locality.",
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
