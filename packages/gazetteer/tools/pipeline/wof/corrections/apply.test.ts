// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { applyCorrectionLedgers, diffWOFRecordProperties } from "#tools/pipeline/wof/corrections/apply"
import { wofRecordPath, type WOFRecordFeature } from "#tools/pipeline/wof/record"

const LAST_MODIFIED = 1_800_000_000

/**
 * A locality in the exporter's layout.
 *
 * `ne:ADM0CAP` is a float no list declares, so a record parsed and printed again would lose its `.0`.
 */
const SPRINGFIELD = [
	"{",
	'  "id": 101,',
	'  "type": "Feature",',
	'  "properties": {',
	'    "geom:latitude":40.1,',
	'    "geom:longitude":-89.6,',
	'    "name:eng_x_preferred":[',
	'        "Springfield"',
	"    ],",
	'    "name:eng_x_variant":[',
	'        "Springfield City",',
	'        "Sprngfld"',
	"    ],",
	'    "ne:ADM0CAP":0.0,',
	'    "wof:concordances":{},',
	'    "wof:hierarchy":[',
	"        {",
	'            "county_id":7,',
	'            "locality_id":101',
	"        }",
	"    ],",
	'    "wof:id":101,',
	'    "wof:lastmodified":1500000000,',
	'    "wof:name":"Springfield",',
	'    "wof:parent_id":7,',
	'    "wof:placetype":"locality"',
	"},",
	'  "bbox": [',
	"    -89.6,",
	"    40.1,",
	"    -89.6,",
	"    40.1",
	"],",
	'  "geometry": {"coordinates":[-89.6,40.1],"type":"Point"}',
	"}",
].join("\n")

const SANGAMON = [
	"{",
	'  "id": 9,',
	'  "type": "Feature",',
	'  "properties": {',
	'    "wof:hierarchy":[',
	"        {",
	'            "country_id":5,',
	'            "county_id":9',
	"        }",
	"    ],",
	'    "wof:id":9,',
	'    "wof:name":"Sangamon",',
	'    "wof:placetype":"county"',
	"},",
	'  "bbox": [',
	"    0.0,",
	"    0.0,",
	"    0.0,",
	"    0.0",
	"],",
	'  "geometry": {"coordinates":[0,0],"type":"Point"}',
	"}",
].join("\n")

function line(op: string, value: unknown, overrides: Record<string, unknown> = {}): string {
	return stringifyJSON({
		wof_id: 101,
		country: "US",
		record_name: "Springfield",
		placetype: "locality",
		queries: ["springfield il"],
		region_slug: "us-midwest",
		op,
		value,
		source: { kind: "geonames", id: "4250542", quote: "Springfield" },
		status: "ready",
		checked: "confirmed",
		check_note: null,
		...overrides,
	})
}

let scratch: TemporaryDirectory

beforeEach(async () => {
	scratch = await temporaryDirectory("wof-corrections-")

	const clone = scratch.path("repos", "whosonfirst-data-admin-us")

	await writeLocalTextFile(SPRINGFIELD, wofRecordPath(clone, 101))
	await writeLocalTextFile(SANGAMON, wofRecordPath(clone, 9))
	await writeLocalTextFile('{"id": 55}', wofRecordPath(clone, 55))
	await makeDirectories(scratch.path("repos", "whosonfirst-data-admin-ca"))
})

afterEach(() => scratch[Symbol.asyncDispose]())

async function run(lines: readonly string[], options: { dryRun?: boolean; country?: string } = {}) {
	const ledger = scratch.path("ledger.checked.jsonl")

	await writeLocalTextFile(lines.join("\n") + "\n", ledger)

	return applyCorrectionLedgers({
		ledgers: [ledger],
		reposRoot: scratch.path("repos"),
		lastModified: LAST_MODIFIED,
		...options,
	})
}

function springfieldPath(): string {
	return wofRecordPath(scratch.path("repos", "whosonfirst-data-admin-us"), 101).toString()
}

describe("applyCorrectionLedgers", () => {
	it("writes nothing under dryRun and reports each entry's diff", async () => {
		const result = await run([line("add_name", { name: "Spfld", language: "eng", kind: "variant" })], { dryRun: true })

		expect(await readLocalTextFile(springfieldPath())).toBe(SPRINGFIELD)
		expect(result).toMatchObject({ read: 1, applied: 1, refused: 0, changedRecords: [springfieldPath()] })

		expect(result.entries[0]).toMatchObject({
			line: 1,
			op: "add_name",
			repository: "whosonfirst-data-admin-us",
			path: springfieldPath(),
			applied: true,
			description: 'added "Spfld" to name:eng_x_variant',
		})

		expect(result.entries[0]!.diff).toEqual([
			"@@ mailwoman:sources @@",
			'+    "mailwoman:sources":[',
			"+        {",
			'+            "citation":"GeoNames row 4250542: \\"Springfield\\"",',
			'+            "property":"name:eng_x_variant",',
			'+            "url":"https://www.geonames.org/4250542"',
			"+        }",
			"+    ]",
			"@@ name:eng_x_variant @@",
			'     "name:eng_x_variant":[',
			'         "Springfield City",',
			'-        "Sprngfld"',
			'+        "Sprngfld",',
			'+        "Spfld"',
			"     ]",
			"@@ wof:lastmodified @@",
			'-    "wof:lastmodified":1500000000',
			'+    "wof:lastmodified":1800000000',
		])
	})

	it("writes a changed record and keeps every byte of the properties no entry touched", async () => {
		await run([line("set_population", { population: 114_000 })])

		const written = await readLocalTextFile(springfieldPath())

		expect(written).toContain('    "ne:ADM0CAP":0.0,\n')
		expect(written).toContain('    "wof:population":114000,\n    "wof:population_rank":9\n},')

		expect(diffWOFRecordProperties(SPRINGFIELD, written).filter((diffLine) => diffLine.startsWith("@@"))).toEqual([
			"@@ gn:population @@",
			"@@ mailwoman:sources @@",
			"@@ src:population @@",
			"@@ wof:lastmodified @@",
			"@@ wof:population @@",
			"@@ wof:population_rank @@",
		])
	})

	it("writes the same bytes on a second run from the same records", async () => {
		const lines = [
			line("retype_name", { name: "Springfield", language: "eng", from_kind: "preferred", to_kind: "variant" }),
			line("set_point", { latitude: 39.8, longitude: -89.65 }),
			line("add_concordance", { other_source: "wikidata", other_id: "Q28515" }),
		]

		await run(lines)

		const first = await readLocalTextFile(springfieldPath())

		await writeLocalTextFile(SPRINGFIELD, springfieldPath())
		await run(lines)

		expect(await readLocalTextFile(springfieldPath())).toBe(first)
		expect(first).not.toContain("name:eng_x_preferred")
		expect(first).toContain('    "lbl:latitude":39.8,\n    "lbl:longitude":-89.65,\n')
	})

	it("applies a record's entries in ledger order, each to the record the one before left", async () => {
		const add = line("add_name", { name: "Spfld", language: "eng", kind: "variant" })
		const result = await run([add, add, line("remove_name", { name: "Spfld", language: "eng", kind: "variant" })])

		expect(result.entries.map((entry) => entry.refusal)).toEqual([null, "already_present", null])

		const written = parseJSONStrict<WOFRecordFeature>(await readLocalTextFile(springfieldPath()))

		expect(written.properties["name:eng_x_variant"]).toEqual(["Springfield City", "Sprngfld"])
		expect(written.properties["mailwoman:sources"]).toHaveLength(2)
	})

	it("reads a new parent from the clone and rebuilds the hierarchy from it", async () => {
		const result = await run([line("set_parent", { parent_wof_id: 9, parent_name: "Sangamon" })])
		const written = parseJSONStrict<WOFRecordFeature>(await readLocalTextFile(springfieldPath()))

		expect(result.applied).toBe(1)
		expect(written.properties["wof:hierarchy"]).toEqual([{ country_id: 5, county_id: 9, locality_id: 101 }])
		expect(written.properties["wof:belongsto"]).toEqual([5, 9])
	})

	it("refuses each entry it can't apply, with the reason, and counts it", async () => {
		const name = { name: "Spfld", language: "eng", kind: "variant" }

		const result = await run([
			"not json",
			"",
			line("add_name", name, { country: "FR" }),
			line("add_name", name, { country: "CA" }),
			line("add_name", name, { wof_id: 55 }),
			line("add_name", name, { wof_id: 77 }),
			line("set_parent", { parent_wof_id: 77, parent_name: "Menard" }),
			line("add_name", name, { checked: "rejected", wof_id: 77 }),
			line("add_place", { name: "Spfld" }, { wof_id: null }),
			line("set_population", { population: "many" }),
		])

		expect(result.entries.map((entry) => [entry.line, entry.refusal])).toEqual([
			[1, "invalid_entry"],
			[3, "repository_missing"],
			[4, "record_missing"],
			[5, "record_unreadable"],
			[6, "record_missing"],
			[7, "parent_missing"],
			[8, "not_confirmed"],
			[9, "unsupported_op"],
			[10, "invalid_entry"],
		])

		expect(result).toMatchObject({ read: 9, applied: 0, refused: 9, changedRecords: [] })
		expect(result.byRefusal).toMatchObject({ invalid_entry: 2, record_missing: 2, unsupported_op: 1 })
		expect(result.byOp["add_name"]).toEqual({ applied: 0, refused: 5 })
		expect(result.byRepository["whosonfirst-data-admin-us"]).toEqual({ applied: 0, refused: 6 })
		expect(result.entries.every((entry) => !!entry.reason)).toBe(true)
		expect(await readLocalTextFile(springfieldPath())).toBe(SPRINGFIELD)
	})

	it("counts an Overture-sourced entry and an unverifiable row under their own reasons", async () => {
		const population = { population: 114_000 }

		const result = await run(
			[
				line("set_population", population, {
					source: { kind: "gazetteer_row", id: "place_population id=8174715696545" },
				}),
				line("set_population", population, { source: { kind: "gazetteer_row", id: "landmarks.db landmark_name" } }),
				line("set_population", population, { source: { kind: "gazetteer_row", id: "place_population id=101" } }),
			],
			{ dryRun: true }
		)

		expect(result.entries.map((entry) => entry.refusal)).toEqual(["overture_source", "source_row_unverifiable", null])
		expect(result.byRefusal).toEqual({ overture_source: 1, source_row_unverifiable: 1 })
		expect(result.entries[0]!.reason).toContain("row 8174715696545")
	})

	it("keeps one country's entries and counts the others", async () => {
		const name = { name: "Spfld", language: "eng", kind: "variant" }
		const result = await run([line("add_name", name), line("add_name", name, { country: "CA" })], { country: "us" })

		expect(result).toMatchObject({ read: 1, outsideCountry: 1, applied: 1 })
	})

	it("loads currentParent from the clone and refuses set_parent that drops a borough's locality", async () => {
		const clone = scratch.path("repos", "whosonfirst-data-admin-gb")

		const london = [
			"{",
			'  "id": 101750367,',
			'  "type": "Feature",',
			'  "properties": {',
			'    "wof:hierarchy":[{"country_id":85633159,"locality_id":101750367}],',
			'    "wof:id":101750367,',
			'    "wof:name":"London",',
			'    "wof:placetype":"locality"',
			"},",
			'  "bbox": [-0.12, 51.5, -0.12, 51.5],',
			'  "geometry": {"coordinates":[-0.12,51.5],"type":"Point"}',
			"}",
		].join("\n")

		const camdenBorough = [
			"{",
			'  "id": 1729792637,',
			'  "type": "Feature",',
			'  "properties": {',
			'    "wof:hierarchy":[],',
			'    "wof:id":1729792637,',
			'    "wof:name":"Camden",',
			'    "wof:parent_id":101750367,',
			'    "wof:placetype":"borough"',
			"},",
			'  "bbox": [-0.14, 51.54, -0.14, 51.54],',
			'  "geometry": {"coordinates":[-0.14,51.54],"type":"Point"}',
			"}",
		].join("\n")

		const camdenCounty = [
			"{",
			'  "id": 1880771863,',
			'  "type": "Feature",',
			'  "properties": {',
			'    "wof:hierarchy":[{"country_id":85633159,"county_id":1880771863}],',
			'    "wof:id":1880771863,',
			'    "wof:name":"Camden",',
			'    "wof:placetype":"county"',
			"},",
			'  "bbox": [-0.14, 51.54, -0.14, 51.54],',
			'  "geometry": {"coordinates":[-0.14,51.54],"type":"Point"}',
			"}",
		].join("\n")

		await writeLocalTextFile(london, wofRecordPath(clone, 101_750_367))
		await writeLocalTextFile(camdenBorough, wofRecordPath(clone, 1_729_792_637))
		await writeLocalTextFile(camdenCounty, wofRecordPath(clone, 1_880_771_863))

		const result = await run([
			line(
				"set_parent",
				{ parent_wof_id: 1_880_771_863, parent_name: "Camden" },
				{ wof_id: 1_729_792_637, country: "GB", record_name: "Camden", placetype: "borough" }
			),
		])

		expect(result).toMatchObject({
			applied: 0,
			refused: 1,
			byRefusal: { parent_drops_locality: 1 },
		})

		expect(result.entries[0]?.reason).toContain("101750367")
	})
})
