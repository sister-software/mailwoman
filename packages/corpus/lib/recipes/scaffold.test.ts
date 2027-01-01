// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests value handling in {@link readCSVRecords}, including line-break collapse.
 *
 *   Quote-aware parsing can return line breaks that the previous hand-rolled splitter couldn't.
 *   The fixtures use real rows from `us/ia/statewide.csv`.
 *   That file contains 12 such cases.
 *
 *   Fixtures arrive one byte per chunk, so a value's opening and closing quote never land in the same read.
 *   That's the shape a real source has — the recipes read members of multi-gigabyte archives —
 *   and the case where a scanner that loses quote state across a chunk boundary splits a record in two.
 */

import { createCollectorLogger } from "@mailwoman/logger"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { describe, expect, it } from "vitest"

import { alignAndWrite, type CSVRecord, readCSVRecords, readTuples, readZippedCSVRecords } from "#recipes/scaffold"
import { SurfaceOrigin } from "#types"

describe("alignAndWrite", () => {
	const provenance = { register: null, surface: SurfaceOrigin.Invented, baseSourceID: null }

	it("writes a labeled row with its spans", () => {
		const lines: string[] = []

		const ok = alignAndWrite(
			(line) => lines.push(line),
			{
				raw: "Sunrise Bakery, Athens",
				components: { venue: "Sunrise Bakery", locality: "Athens" },
				country: "US",
				source: "s",
				source_id: "s-1",
			},
			"test",
			provenance
		)

		expect(ok).toBe(true)
		expect(parseJSONStrict<{ span_tags: string[] }>(lines[0]!).span_tags).toEqual(["venue", "locality"])
	})

	it("writes no line for a row whose component is absent from the text", () => {
		const lines: string[] = []

		const ok = alignAndWrite(
			(line) => lines.push(line),
			{
				raw: "Sunrise Bakery",
				components: { venue: "Sunrise Bakery", locality: "Athens" },
				country: "US",
				source: "s",
				source_id: "s-2",
			},
			"test",
			provenance
		)

		expect(ok).toBe(false)
		expect(lines).toEqual([])
	})
})

async function* byteAtATime(csv: string): AsyncGenerator<Uint8Array> {
	for (const byte of new TextEncoder().encode(csv)) {
		yield Uint8Array.of(byte)
	}
}

const read = (csv: string): Promise<CSVRecord[]> => readCSVRecords(byteAtATime(csv)).toArray()

describe("readCSVRecords", () => {
	const HEADER = "LON,LAT,NUMBER,STREET,UNIT,CITY,POSTCODE\n"

	it("collapses a line break inside a quoted value, keeping the record whole", async () => {
		// us/ia/statewide.csv:5953 — the unit designator is written across two physical lines.
		const [row] = await read(`${HEADER}-94.8,42.0,120,NORTH MAIN STREET,"#2\n#2",CARROLL,51401\n`)

		expect(row).toBeDefined()
		expect(row!.unit).toBe("#2 #2")
		// The point of collapsing rather than dropping: the rest of the address is intact and usable.
		expect(row!.city).toBe("CARROLL")
		expect(row!.postcode).toBe("51401")
	})

	it("collapses CRLF inside a quoted value too", async () => {
		const [row] = await read(`${HEADER}-91.5,41.6,1000,W BENTON ST,"314E\r\n314A",IOWA CITY,52246\n`)

		expect(row!.unit).toBe("314E 314A")
	})

	it("leaves runs of spaces and tabs exactly as the source wrote them", async () => {
		// The collapse is scoped to \r\n on purpose.
		// Spaces and tabs can appear inside fields.
		// Every recipe output built so far contains them.
		// A `\s+` pattern would rewrite values on rows without line breaks.
		const [row] = await read(`${HEADER}-94.8,42.0,120,NORTH   MAIN\tSTREET,,CARROLL,51401\n`)

		expect(row!.street).toBe("NORTH   MAIN\tSTREET")
	})

	it("trims surrounding whitespace, as it always has", async () => {
		const [row] = await read(`${HEADER}-94.8,42.0,120,  MAIN ST  ,,CARROLL,51401\n`)

		expect(row!.street).toBe("MAIN ST")
	})

	it("keeps a quoted column delimiter inside its value", async () => {
		const [row] = await read(`${HEADER}-94.8,42.0,120,"MAIN ST, W",,CARROLL,51401\n`)

		expect(row!.street).toBe("MAIN ST, W")
		expect(row!.city).toBe("CARROLL")
	})

	it("lower-cases header names so a recipe can name columns in one case", async () => {
		const [row] = await read(`${HEADER}-94.8,42.0,120,MAIN ST,,CARROLL,51401\n`)

		expect(row!.street).toBe("MAIN ST")
		expect(row!.STREET).toBeUndefined()
	})

	it("reads a column the record stops short of as empty, and an undeclared one as undefined", async () => {
		const [row] = await read(`${HEADER}-94.8,42.0,120,MAIN ST\n`)

		expect(row!.city).toBe("")
		expect(row!.county).toBeUndefined()
	})

	it("composes take, closing the source without reading the rest", async () => {
		const rows = `${HEADER}${Array.from({ length: 500 }, (_, i) => `-94.8,42.0,${i},MAIN ST,,CARROLL,51401`).join("\n")}\n`
		const held = await readCSVRecords(byteAtATime(rows)).take(3).toArray()

		expect(held).toHaveLength(3)
		expect(held.map((row) => row.number)).toEqual(["0", "1", "2"])
	})
})

describe("readTuples", () => {
	it("returns a chainable sequence and skips blank or malformed JSONL records", async () => {
		await using scratch = await temporaryDirectory("mailwoman-recipe-tuples-")
		const path = scratch.path("tuples.jsonl")

		await writeLocalTextFile('{"locality":"Paris"}\n\nnot-json\n{"postcode":"75001"}\n', path)

		const tuples = readTuples(path)

		await expect(tuples.take(2).toArray()).resolves.toEqual([{ locality: "Paris" }, { postcode: "75001" }])
	})
})

describe("readZippedCSVRecords", () => {
	it("warns through the injected logger and yields no rows when the archive is absent", async () => {
		await using scratch = await temporaryDirectory("mailwoman-recipe-zip-")
		const missing = scratch.path("missing.zip")
		const { logger, entries } = createCollectorLogger()

		await expect(readZippedCSVRecords(missing, "us/ia/statewide.csv", logger).toArray()).resolves.toEqual([])

		const warnings = entries.filter((entry) => entry.level === "warn").map((entry) => String(entry.args[0]))

		expect(warnings).toEqual([`${missing} is not cached — skipping us/ia/statewide.csv`])
	})
})
