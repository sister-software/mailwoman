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
	// Decodes to an invalid tree under the 12.2.0 model (v9.3.0-bytestem-global-v093-s42).
	"venue-toponym-shinjuku-pigalle":
		"`Shinjuku Pigalle, Paris`: `Shinjuku Pigalle` reads as a dependent_locality and `Paris` as a region with no locality.",
	// Decodes to an invalid tree under the 12.6.0 model (v9.4.0-bytestem-global-v094-s42).
	"gh-ws-digital-address-ga-183-8164-accra":
		"`GA-183-8164, Accra, Ghana`: `GA-183-8164` reads as a house_number with no street.",
	// The rows below decode to an invalid tree under the 13.1.0 model (v9.5.0-bytestem-global-v095-s42).
	"co-ws-ak-7-72-41-chapinero-bogota":
		"`Ak 7 #72-41, Chapinero, Bogotá, Colombia`: `Chapinero` reads as a dependent_locality and `Bogotá` as a region with no locality.",
	"mn-kaddress-hybrid-pluscode":
		"`WW99+93, 6-r khoroo, Sukhbaatar District, Ulaanbaatar 14200, Mongolia`: `6-r khoroo` and `Sukhbaatar District` read as dependent_locality and `Ulaanbaatar` as a region with no locality.",
	"mw-thin-system-03": "`PLOT 28/91, LILONGWE, Malawi`: `28/91` reads as a house_number with no street.",
	"vn-op-american-center-diamond-plaza":
		"`The American Center, Diamond Plaza, 34 Lê Duẩn, Sài Gòn, Hồ Chí Minh 700000, Vietnam`: `Sài Gòn` reads as a dependent_locality and `Hồ Chí Minh` as a region with no locality.",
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
