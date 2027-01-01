// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Tests the board-input register that recipes consult and the rows it must contain.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, it } from "vitest"

import { normalizeGauntletSurface, readGauntletInputs } from "#tools/gauntlet-inputs"

describe("normalizeGauntletSurface", () => {
	it("folds the spacing a postcode differs by between board and corpus", () => {
		// A check that missed this pair would report a clean build over the leak it exists to catch.
		expect(normalizeGauntletSurface("100 00")).toBe(normalizeGauntletSurface("10000"))
		expect(normalizeGauntletSurface("SW1A 1AA")).toBe("SW1A1AA")
		expect(normalizeGauntletSurface("  1012 lg ")).toBe("1012LG")
	})
})

describe("readGauntletInputs", () => {
	it("reads country boards and non-country subdirectories while folding postcode whitespace", async () => {
		await using scratch = await temporaryDirectory("gauntlet-inputs-")

		await writeLocalTextFile(
			`${stringifyJSON({ input: "100 00" })}\n${stringifyJSON({ input: "110 00" })}\n`,
			scratch.path("cz", "bare-postcode.jsonl")
		)

		await writeLocalTextFile(
			`${stringifyJSON({ input: "SW1A 1AA" })}\n${stringifyJSON({ input: "N7 0BT" })}\n`,
			scratch.path("gb", "bare-postcode.jsonl")
		)

		await writeLocalTextFile(
			`${stringifyJSON({ input: "Praha 100 00, Czechia" })}\n`,
			scratch.path("generalization", "parked.jsonl")
		)

		const inputs = await readGauntletInputs(scratch.path)

		expect(inputs.has("10000")).toBe(true)
		expect(inputs.has("11000")).toBe(true)
		expect(inputs.has("SW1A1AA")).toBe(true)
		expect(inputs.has("N70BT")).toBe(true)
		expect(inputs.has(normalizeGauntletSurface("Praha 100 00, Czechia"))).toBe(true)
	})

	it("loads the repository's public conformance suite", async () => {
		const inputs = await readGauntletInputs()

		expect(inputs.size).toBeGreaterThan(0)
	})

	it("answers an empty set for a directory holding no boards", async () => {
		// Absence is a real answer, because `readGauntletInputs` skips what it cannot parse.
		const empty = await readGauntletInputs("packages/corpus/tools")

		expect(empty.size).toBe(0)
	})
})
