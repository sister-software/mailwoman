// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { CorrectionOp, parseCorrectionValue, parseLedgerLine } from "#tools/pipeline/wof/corrections/ledger"

const ENTRY = {
	wof_id: 101,
	country: "US",
	record_name: "Springfield",
	placetype: "locality",
	queries: ["springfield il"],
	region_slug: "us-midwest",
	op: "set_population",
	value: { population: 114_000 },
	source: { kind: "geonames", id: "4250542", quote: "114000" },
	status: "ready",
	checked: "confirmed",
	check_note: "The GeoNames row states it.",
}

function parse(overrides: Record<string, unknown>) {
	return parseLedgerLine(stringifyJSON({ ...ENTRY, ...overrides }))
}

describe("parseLedgerLine", () => {
	it("reads an entry with the value its op requires", () => {
		const parsed = parse({})

		expect(parsed.entry).toMatchObject({ op: CorrectionOp.SetPopulation, value: { population: 114_000 } })
	})

	it("reads an entry of every op", () => {
		const values: Record<CorrectionOp, unknown> = {
			add_name: { name: "Spfld", language: "eng", kind: "variant" },
			retype_name: { name: "Spfld", language: "eng", from_kind: "variant", to_kind: "colloquial" },
			remove_name: { name: "Spfld", language: "eng", kind: "variant" },
			set_population: { population: 1 },
			set_point: { latitude: 39.8, longitude: -89.6 },
			set_parent: { parent_wof_id: 9, parent_name: "Sangamon" },
			set_country: { country: "CA" },
			set_placetype: { placetype: "localadmin" },
			add_concordance: { other_source: "wikidata", other_id: "Q28515" },
			replace_concordance: { other_source: "gn:id", expected_other_id: -1, other_id: 4_250_542 },
			merge_duplicate: { keep_wof_id: 101, supersede_wof_id: 102 },
			add_place: { name: "Spfld", latitude: 1, longitude: 2, placetype: "locality", parent_wof_id: 9, names: [] },
			add_poi: { name: "Spfld", latitude: 1, longitude: 2, category: "museum", parent_wof_id: 9, names: [] },
		}

		for (const [op, value] of Object.entries(values)) {
			expect(parse({ op, value }).entry?.op).toBe(op)
		}
	})

	it("reads a new place's null record id", () => {
		expect(parse({ op: "add_place", value: {}, wof_id: null }).entry?.wof_id).toBeNull()
	})

	it("reads a finding that states no op, value or check, so its status is what refuses it", () => {
		const finding = { op: null, value: null, status: "not_data", record_name: null, checked: undefined }

		expect(parse(finding).entry?.status).toBe("not_data")
	})

	it.each([
		["an op outside the ledger's ops", { op: "rename" }, "op"],
		["a status outside the ledger's statuses", { status: "done" }, "status"],
		["a check outside the ledger's checks", { checked: "yes" }, "checked"],
		["a source kind outside the ledger's kinds", { source: { kind: "wikipedia", id: "x" } }, "source.kind"],
		["a record id that isn't a number", { wof_id: "101" }, "wof_id"],
		["a country that isn't a two-letter code", { country: "USA" }, "country"],
		["queries that aren't a list", { queries: "springfield il" }, "queries"],
	])("refuses %s and names the field", (_title, overrides, field) => {
		const parsed = parse(overrides)

		expect(parsed.entry).toBeNull()
		expect(parsed).toMatchObject({ reason: expect.stringContaining(field) })
	})

	it("keeps a refused line's op, record id and country for the report", () => {
		expect(parse({ status: "done" })).toMatchObject({ op: "set_population", wofID: 101, country: "US" })
	})

	it("reads the value an op requires, and names each field that fails", () => {
		const entry = parse({}).entry!
		const read = (value: unknown) => parseCorrectionValue({ ...entry, op: "set_population", value })

		expect(read({ population: 5 }).entry?.value).toEqual({ population: 5 })

		expect(read({ population: "5" })).toMatchObject({
			entry: null,
			reason: expect.stringContaining("value.population"),
		})

		expect(read(null)).toMatchObject({ entry: null, reason: expect.stringContaining("value") })

		expect(parseCorrectionValue({ ...entry, op: "set_point", value: { latitude: 91, longitude: 0 } })).toMatchObject({
			reason: expect.stringContaining("value.latitude"),
		})

		expect(
			parseCorrectionValue({
				...entry,
				op: "set_parent",
				value: { parent_wof_id: 9, parent_name: "Sangamon", allow_drop_locality: true },
			}).entry?.value
		).toEqual({ parent_wof_id: 9, parent_name: "Sangamon", allow_drop_locality: true })

		expect(
			parseCorrectionValue({
				...entry,
				op: "set_parent",
				value: { parent_wof_id: 9, allow_drop_locality: "yes" },
			})
		).toMatchObject({ entry: null, reason: expect.stringContaining("value.allow_drop_locality") })
	})

	it.each(["", "not json", "[1]", "7"])("refuses the line %j as no JSON object", (line) => {
		expect(parseLedgerLine(line)).toMatchObject({ entry: null, reason: "the line isn't a JSON object" })
	})
})
