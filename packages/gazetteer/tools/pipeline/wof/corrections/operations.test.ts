// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import { extractWOFFeature } from "#tools/pipeline/admin/wof/feature"
import { correctionEntrySchema, type CorrectionEntry } from "#tools/pipeline/wof/corrections/ledger"
import {
	applyCorrection,
	CorrectionRefusal,
	INGESTED_NAME_KINDS,
	wofPopulationRank,
	type CorrectionOutcome,
} from "#tools/pipeline/wof/corrections/operations"
import type { WOFRecordFeature } from "#tools/pipeline/wof/record"

const LAST_MODIFIED = 1_800_000_000

/**
 * A locality with a label point, a population with its source and date, and names in two kinds.
 */
function springfield(): WOFRecordFeature {
	return {
		id: 101,
		type: "Feature",
		properties: {
			"geom:latitude": 40.1,
			"geom:longitude": -89.6,
			"lbl:latitude": 40.11,
			"lbl:longitude": -89.61,
			"mz:is_current": 1,
			"name:eng_x_preferred": ["Springfield"],
			"name:eng_x_variant": ["Springfield City", "Sprngfld"],
			"src:population": "uscensus",
			"src:population_date": "2020",
			"wof:belongsto": [5, 7],
			"wof:concordances": { "gn:id": 4_250_542 },
			"wof:country": "US",
			"wof:hierarchy": [{ country_id: 5, county_id: 7, locality_id: 101 }],
			"wof:id": 101,
			"wof:lastmodified": 1_500_000_000,
			"wof:name": "Springfield",
			"wof:parent_id": 7,
			"wof:placetype": "locality",
			"wof:population": 114_000,
			"wof:population_rank": 9,
			"wof:superseded_by": [],
		},
		bbox: [-89.6, 40.1, -89.6, 40.1],
		geometry: { type: "Point", coordinates: [-89.6, 40.1] },
	}
}

/**
 * A county in two regions, as a record with two hierarchy branches.
 */
function county(): WOFRecordFeature {
	return {
		id: 9,
		type: "Feature",
		properties: {
			"wof:hierarchy": [
				{ country_id: 5, region_id: 6 },
				{ country_id: 5, region_id: 8, county_id: 9 },
			],
			"wof:id": 9,
			"wof:name": "Sangamon",
			"wof:placetype": "county",
		},
		bbox: [0, 0, 0, 0],
		geometry: { type: "Point", coordinates: [0, 0] },
	}
}

function entry(op: string, value: unknown, overrides: Record<string, unknown> = {}): CorrectionEntry {
	return correctionEntrySchema.parse({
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

function apply(op: string, value: unknown, overrides: Record<string, unknown> = {}, parent = county()) {
	return applyCorrection(springfield(), entry(op, value, overrides), { lastModified: LAST_MODIFIED, parent })
}

function applied(outcome: CorrectionOutcome): Extract<CorrectionOutcome, { applied: true }> {
	if (!outcome.applied) throw new Error(`refused: ${outcome.refusal}: ${outcome.reason}`)

	return outcome
}

function refusal(outcome: CorrectionOutcome): CorrectionRefusal {
	if (outcome.applied) throw new Error(`applied: ${outcome.description}`)

	return outcome.refusal
}

describe("applyCorrection", () => {
	it("stamps a changed record with the run's time and the entry's source, and leaves the input alone", () => {
		const before = springfield()

		const { feature } = applied(
			applyCorrection(before, entry("add_name", { name: "Spfld", language: "eng", kind: "variant" }), {
				lastModified: LAST_MODIFIED,
			})
		)

		expect(feature.properties["wof:lastmodified"]).toBe(LAST_MODIFIED)

		expect(feature.properties["mailwoman:sources"]).toEqual([
			{
				property: "name:eng_x_variant",
				citation: 'GeoNames row 4250542: "Springfield"',
				url: "https://www.geonames.org/4250542",
			},
		])

		expect(before).toEqual(springfield())
	})

	it("cites a Wikidata item by its page and a gazetteer row without one", () => {
		const value = { name: "Spfld", language: "eng", kind: "variant" }
		const wikidata = applied(apply("add_name", value, { source: { kind: "wikidata_concordance", id: "Q28515" } }))

		const row = applied(
			apply("add_name", value, {
				source: { kind: "gazetteer_row", id: "names (id=101, name='Spfld')", quote: "Spfld" },
			})
		)

		expect(wikidata.feature.properties["mailwoman:sources"]).toEqual([
			{
				property: "name:eng_x_variant",
				citation: "Wikidata item Q28515",
				url: "https://www.wikidata.org/wiki/Q28515",
			},
		])

		expect(row.feature.properties["mailwoman:sources"]).toEqual([
			{ property: "name:eng_x_variant", citation: "Mailwoman gazetteer row names (id=101, name='Spfld'): \"Spfld\"" },
		])
	})

	it("appends its citation to the sources the record already states", () => {
		const record = springfield()
		const held = { property: "wof:name", citation: 'GeoNames populated place 4250542: name "Springfield"' }

		record.properties["mailwoman:sources"] = [held]

		const { feature } = applied(
			applyCorrection(record, entry("set_population", { population: 5 }), { lastModified: LAST_MODIFIED })
		)

		expect(feature.properties["mailwoman:sources"]).toEqual([
			held,
			{
				property: "wof:population",
				citation: 'GeoNames row 4250542: "Springfield"',
				url: "https://www.geonames.org/4250542",
			},
		])
	})

	it.each([
		["a row id in the Overture range", "admin-global-priority.db place_population id=8174715696545", "177908"],
		["a row written as a tuple", "concordances (8664347572789, wd:id, Q3114), joined on overture_wof_match", "Q3114"],
		["a second row that is Overture's", "spr id=101914257; spr id=8481091518809", "Auckland -36.8957933757508"],
		["an Overture row id in the quote", "admin-global-priority.db spr", "8481091518809 Auckland locality NZ"],
		["a row whose names.source is overture", "names (id=101, 'Spfld', language en, source overture)", "Spfld"],
		["a row whose source is written as a field", "names id=101 source='overture'", "Spfld"],
	])("refuses a value from %s", (_title, id, quote) => {
		for (const [op, value] of [
			["add_name", { name: "Spfld", language: "eng", kind: "variant" }],
			["set_population", { population: 5 }],
			["set_point", { latitude: 1, longitude: 2 }],
			["add_concordance", { other_source: "wd:id", other_id: "Q3114" }],
		] as const) {
			const outcome = apply(op, value, { source: { kind: "gazetteer_row", id, quote } })

			expect(refusal(outcome)).toBe(CorrectionRefusal.OvertureSource)
		}
	})

	it.each([
		["no row id", "landmarks.db landmark_name (name_key='spfld', qid='Q28515')", "Spfld"],
		["a concordance and no row id", "the row with gn:id=4250542", "40.123456789012345,-89.6"],
	])("refuses a gazetteer row cited with %s as unverifiable", (_title, id, quote) => {
		const outcome = apply("set_population", { population: 5 }, { source: { kind: "gazetteer_row", id, quote } })

		expect(refusal(outcome)).toBe(CorrectionRefusal.SourceRowUnverifiable)
	})

	it("applies a value from a gazetteer row outside the Overture range, GeoNames rows included", () => {
		for (const id of ["place_population id=101", "spr id=9000004250542", "names (1209320735, 'Spfld', 'eng')"]) {
			const outcome = apply("set_population", { population: 5 }, { source: { kind: "gazetteer_row", id } })

			expect(outcome.applied).toBe(true)
		}
	})

	it("adds an Overture id as a concordance from an Overture row", () => {
		const source = { kind: "gazetteer_row", id: "admin-global-priority.db spr id=8481091518809" }

		const { feature } = applied(
			apply("add_concordance", { other_source: "overture:id", other_id: "08b2a1-gers" }, { source })
		)

		expect(feature.properties["wof:concordances"]).toMatchObject({ "overture:id": "08b2a1-gers" })
	})

	it("reads no Overture row from a GeoNames or Wikidata source", () => {
		const source = { kind: "geonames", id: "4250542", quote: "the twin of row 8481091518809" }

		expect(apply("set_population", { population: 5 }, { source }).applied).toBe(true)
	})

	it.each([
		["a status other than ready", { status: "needs_source" }, CorrectionRefusal.NotReady],
		["a status of not_data", { status: "not_data" }, CorrectionRefusal.NotReady],
		["a rejected check", { checked: "rejected" }, CorrectionRefusal.NotConfirmed],
		["no check", { checked: null }, CorrectionRefusal.NotConfirmed],
		["a needs_source source", { source: { kind: "needs_source", id: null } }, CorrectionRefusal.NeedsSource],
		["a source with no id", { source: { kind: "geonames", id: " " } }, CorrectionRefusal.NeedsSource],
		["no record id", { wof_id: null }, CorrectionRefusal.NoRecordID],
		["another record's name", { record_name: "Shelbyville" }, CorrectionRefusal.RecordNameMismatch],
		["no record name", { record_name: null }, CorrectionRefusal.RecordNameMismatch],
		["no op", { op: null }, CorrectionRefusal.InvalidEntry],
		["a value that lacks a field", { value: { name: "Spfld" } }, CorrectionRefusal.InvalidEntry],
		["no value", { value: null }, CorrectionRefusal.InvalidEntry],
	])("refuses an entry with %s", (_title, overrides, expected) => {
		expect(refusal(apply("add_name", { name: "Spfld", language: "eng", kind: "variant" }, overrides))).toBe(expected)
	})

	it("refuses a finding by its status before its missing op and value", () => {
		const outcome = apply("add_name", null, { op: null, status: "not_data", checked: "rejected" })

		expect(refusal(outcome)).toBe(CorrectionRefusal.NotReady)
	})

	it("names a spelling the record holds when the entry's differs by case", () => {
		const outcome = apply("remove_name", { name: "sprngfld", language: "eng", kind: "variant" })

		expect(outcome).toMatchObject({
			refusal: CorrectionRefusal.NameAbsent,
			reason: expect.stringContaining('"Sprngfld"'),
		})
	})

	it("matches record_name to wof:name under the name key", () => {
		const outcome = apply(
			"add_name",
			{ name: "Spfld", language: "eng", kind: "variant" },
			{ record_name: "SPRINGFIELD " }
		)

		expect(outcome.applied).toBe(true)
	})

	it.each(["merge_duplicate", "add_place", "add_poi", "set_country", "set_placetype"])(
		"refuses %s as unsupported",
		(op) => {
			expect(refusal(apply(op, {}))).toBe(CorrectionRefusal.UnsupportedOp)
		}
	)

	it("refuses a record another record has replaced", () => {
		const superseded = springfield()

		superseded.properties["wof:superseded_by"] = [202]

		const outcome = applyCorrection(superseded, entry("set_population", { population: 5 }), {
			lastModified: LAST_MODIFIED,
		})

		expect(refusal(outcome)).toBe(CorrectionRefusal.RecordSuperseded)
	})
})

describe("add_name", () => {
	it("appends the name to its language and kind, and creates the property when the record has none", () => {
		const variant = applied(apply("add_name", { name: "Spfld", language: "eng", kind: "variant" }))
		const colloquial = applied(apply("add_name", { name: "Flower City", language: "eng", kind: "colloquial" }))

		expect(variant.feature.properties["name:eng_x_variant"]).toEqual(["Springfield City", "Sprngfld", "Spfld"])
		expect(colloquial.feature.properties["name:eng_x_colloquial"]).toEqual(["Flower City"])
	})

	it("writes each ingested kind as a name the admin ingest reads", () => {
		for (const kind of INGESTED_NAME_KINDS) {
			const { feature, notes } = applied(apply("add_name", { name: "Spfld", language: "und", kind }))
			const extracted = extractWOFFeature(stringifyJSON(feature), new Set(["locality"]))

			expect(extracted?.names).toContainEqual(expect.objectContaining({ name: "Spfld", privateuse: kind }))
			expect(notes).toEqual([])
		}
	})

	it("notes a kind the admin ingest leaves out", () => {
		const { feature, notes } = applied(apply("add_name", { name: "Calhoun", language: "eng", kind: "historical" }))
		const extracted = extractWOFFeature(stringifyJSON(feature), new Set(["locality"]))

		expect(extracted?.names.map((name) => name.name)).not.toContain("Calhoun")
		expect(notes).toHaveLength(1)
	})

	it("refuses a name the property already holds", () => {
		const outcome = apply("add_name", { name: "Sprngfld", language: "eng", kind: "variant" })

		expect(refusal(outcome)).toBe(CorrectionRefusal.AlreadyPresent)
	})

	it("refuses a name the language holds under another kind", () => {
		const outcome = apply("add_name", { name: "Sprngfld", language: "eng", kind: "colloquial" })

		expect(refusal(outcome)).toBe(CorrectionRefusal.ConflictingValue)
	})

	it.each([
		["a two-letter language", { name: "Spfld", language: "en", kind: "variant" }],
		["a kind outside the name kinds", { name: "Spfld", language: "eng", kind: "nickname" }],
	])("refuses %s", (_title, value) => {
		expect(refusal(apply("add_name", value))).toBe(CorrectionRefusal.InvalidValue)
	})
})

describe("retype_name", () => {
	it("moves the name between kinds and keeps the other names", () => {
		const { feature } = applied(
			apply("retype_name", { name: "Sprngfld", language: "eng", from_kind: "variant", to_kind: "colloquial" })
		)

		expect(feature.properties["name:eng_x_variant"]).toEqual(["Springfield City"])
		expect(feature.properties["name:eng_x_colloquial"]).toEqual(["Sprngfld"])
	})

	it("drops the property its last name leaves", () => {
		const { feature } = applied(
			apply("retype_name", { name: "Springfield", language: "eng", from_kind: "preferred", to_kind: "variant" })
		)

		expect("name:eng_x_preferred" in feature.properties).toBe(false)
		expect(feature.properties["name:eng_x_variant"]).toEqual(["Springfield City", "Sprngfld", "Springfield"])
	})

	it.each([
		[
			"a name its from_kind doesn't hold",
			{ name: "Spfld", from_kind: "variant", to_kind: "colloquial" },
			"name_absent",
		],
		[
			"a name its to_kind already holds",
			{ name: "Sprngfld", from_kind: "preferred", to_kind: "variant" },
			"already_present",
		],
		["one kind given twice", { name: "Sprngfld", from_kind: "variant", to_kind: "variant" }, "invalid_value"],
		[
			"a from_kind outside the name kinds",
			{ name: "Sprngfld", from_kind: "alias", to_kind: "variant" },
			"invalid_value",
		],
		["a to_kind outside the name kinds", { name: "Sprngfld", from_kind: "variant", to_kind: "alias" }, "invalid_value"],
	])("refuses %s", (_title, value, expected) => {
		expect(refusal(apply("retype_name", { language: "eng", ...value }))).toBe(expected)
	})
})

describe("remove_name", () => {
	it("removes the name, and the property with its last name", () => {
		const one = applied(apply("remove_name", { name: "Sprngfld", language: "eng", kind: "variant" }))
		const last = applied(apply("remove_name", { name: "Springfield", language: "eng", kind: "preferred" }))

		expect(one.feature.properties["name:eng_x_variant"]).toEqual(["Springfield City"])
		expect(one.notes).toEqual([])
		expect("name:eng_x_preferred" in last.feature.properties).toBe(false)
		expect(last.notes).toHaveLength(1)
	})

	it("refuses a name the property doesn't hold", () => {
		const outcome = apply("remove_name", { name: "Spfld", language: "eng", kind: "variant" })

		expect(refusal(outcome)).toBe(CorrectionRefusal.NameAbsent)
	})

	it("refuses a kind outside the name kinds", () => {
		const outcome = apply("remove_name", { name: "Sprngfld", language: "eng", kind: "alias" })

		expect(refusal(outcome)).toBe(CorrectionRefusal.InvalidValue)
	})
})

describe("set_population", () => {
	it("sets the population, its rank, its source and the source's own property, and drops the old date", () => {
		const { feature } = applied(apply("set_population", { population: 250_000 }))

		expect(feature.properties).toMatchObject({
			"wof:population": 250_000,
			"wof:population_rank": 10,
			"src:population": "geonames",
			"gn:population": 250_000,
		})

		expect("src:population_date" in feature.properties).toBe(false)
		expect(extractWOFFeature(stringifyJSON(feature), new Set(["locality"]))?.population).toBe(250_000)
	})

	it("refuses the population the record already states", () => {
		expect(refusal(apply("set_population", { population: 114_000 }))).toBe(CorrectionRefusal.AlreadyPresent)
	})
})

describe("wofPopulationRank", () => {
	it.each([
		[0, 0],
		[1, 1],
		[199, 1],
		[200, 2],
		[1999, 3],
		[2000, 4],
		[808_988, 11],
		[1_000_000, 12],
		[12_053_709, 14],
		[1_400_000_000, 18],
	])("ranks %i as %i", (population, rank) => {
		expect(wofPopulationRank(population)).toBe(rank)
	})
})

describe("set_point", () => {
	it("moves the label point at six decimal places and states its source", () => {
		const { feature, notes } = applied(apply("set_point", { latitude: 39.80172349, longitude: -89.6437 }))

		expect(feature.properties).toMatchObject({
			"lbl:latitude": 39.801723,
			"lbl:longitude": -89.6437,
			"src:lbl_centroid": "geonames",
			"geom:latitude": 40.1,
		})

		expect(extractWOFFeature(stringifyJSON(feature), new Set(["locality"]))?.point).toEqual({
			latitude: 39.801723,
			longitude: -89.6437,
		})

		expect(notes).toHaveLength(1)
	})

	it("refuses the label point the record already states", () => {
		expect(refusal(apply("set_point", { latitude: 40.11, longitude: -89.61 }))).toBe(CorrectionRefusal.AlreadyPresent)
	})

	it("refuses the geometry point of a record with no label point", () => {
		const record = springfield()

		delete record.properties["lbl:latitude"]
		delete record.properties["lbl:longitude"]

		const outcome = applyCorrection(record, entry("set_point", { latitude: 40.1, longitude: -89.6 }), {
			lastModified: LAST_MODIFIED,
		})

		expect(refusal(outcome)).toBe(CorrectionRefusal.AlreadyPresent)
	})
})

describe("add_concordance", () => {
	it("adds a Wikidata id as a string and keeps the ids the record holds", () => {
		const { feature } = applied(apply("add_concordance", { other_source: "wikidata", other_id: "Q28515" }))

		expect(feature.properties["wof:concordances"]).toEqual({ "gn:id": 4_250_542, "wd:id": "Q28515" })
	})

	it("adds a GeoNames id as a number", () => {
		const record = springfield()

		record.properties["wof:concordances"] = {}

		const { feature } = applied(
			applyCorrection(record, entry("add_concordance", { other_source: "gn:id", other_id: "4250542" }), {
				lastModified: LAST_MODIFIED,
			})
		)

		expect(feature.properties["wof:concordances"]).toEqual({ "gn:id": 4_250_542 })
	})

	it.each([
		["the id the record holds", { other_source: "geonames", other_id: 4_250_542 }, "already_present"],
		["another id than the record holds", { other_source: "geonames", other_id: 99 }, "conflicting_value"],
		["a publication with no concordance key", { other_source: "the census", other_id: "17" }, "invalid_value"],
		["a GeoNames id that isn't a number", { other_source: "geonames", other_id: "Q5" }, "invalid_value"],
		["a Wikidata id that isn't an item", { other_source: "wikidata", other_id: "28515" }, "invalid_value"],
	])("refuses %s", (_title, value, expected) => {
		expect(refusal(apply("add_concordance", value))).toBe(expected)
	})
})

describe("replace_concordance", () => {
	it("replaces a matching GeoNames id and preserves other concordances", () => {
		const record = springfield()

		record.properties["wof:concordances"] = { "gn:id": 4_250_542, "wd:id": "Q28515" }

		const { feature } = applied(
			applyCorrection(
				record,
				entry("replace_concordance", { other_source: "gn:id", expected_other_id: 4_250_542, other_id: 9_999_999 }),
				{ lastModified: LAST_MODIFIED }
			)
		)

		expect(feature.properties["wof:concordances"]).toEqual({ "gn:id": 9_999_999, "wd:id": "Q28515" })
	})

	it("replaces a -1 sentinel GeoNames id with a positive id", () => {
		const record = springfield()

		record.properties["wof:concordances"] = { "gn:id": -1 }

		const { feature } = applied(
			applyCorrection(
				record,
				entry("replace_concordance", { other_source: "gn:id", expected_other_id: -1, other_id: 2_210_247 }),
				{ lastModified: LAST_MODIFIED }
			)
		)

		expect(feature.properties["wof:concordances"]).toEqual({ "gn:id": 2_210_247 })
	})

	it.each([
		[
			"an id the record already holds",
			{ other_source: "gn:id", expected_other_id: 99, other_id: 4_250_542 },
			"already_present",
		],
		[
			"an expected id that disagrees with the record",
			{ other_source: "gn:id", expected_other_id: 99, other_id: 9_999_999 },
			"conflicting_value",
		],
		[
			"a key the record doesn't hold yet",
			{ other_source: "wd:id", expected_other_id: "Q1", other_id: "Q28515" },
			"conflicting_value",
		],
		[
			"a publication with no concordance key",
			{ other_source: "the census", expected_other_id: "1", other_id: "17" },
			"invalid_value",
		],
		[
			"a GeoNames replacement that isn't a number",
			{ other_source: "gn:id", expected_other_id: 4_250_542, other_id: "Q5" },
			"invalid_value",
		],
	])("refuses %s", (_title, value, expected) => {
		expect(refusal(apply("replace_concordance", value))).toBe(expected)
	})
})

describe("set_parent", () => {
	it("rebuilds the hierarchy and belongsto from each branch of the parent's hierarchy", () => {
		const { feature } = applied(apply("set_parent", { parent_wof_id: 9, parent_name: "Sangamon" }))

		expect(feature.properties["wof:parent_id"]).toBe(9)

		expect(feature.properties["wof:hierarchy"]).toEqual([
			{ country_id: 5, region_id: 6, county_id: 9, locality_id: 101 },
			{ country_id: 5, region_id: 8, county_id: 9, locality_id: 101 },
		])

		expect(feature.properties["wof:belongsto"]).toEqual([5, 6, 8, 9])
		expect(extractWOFFeature(stringifyJSON(feature), new Set(["locality"]))?.parent_id).toBe(9)
	})

	it("builds one branch under a parent that states no hierarchy", () => {
		const parent = county()

		delete parent.properties["wof:hierarchy"]

		const { feature } = applied(apply("set_parent", { parent_wof_id: 9, parent_name: null }, {}, parent))

		expect(feature.properties["wof:hierarchy"]).toEqual([{ county_id: 9, locality_id: 101 }])
		expect(feature.properties["wof:belongsto"]).toEqual([9])
	})

	it("refuses a parent the clone doesn't hold", () => {
		const outcome = applyCorrection(springfield(), entry("set_parent", { parent_wof_id: 9, parent_name: "Sangamon" }), {
			lastModified: LAST_MODIFIED,
			parent: null,
		})

		expect(refusal(outcome)).toBe(CorrectionRefusal.ParentMissing)
	})

	it("refuses a parent whose record has another name", () => {
		const outcome = apply("set_parent", { parent_wof_id: 9, parent_name: "Menard" })

		expect(refusal(outcome)).toBe(CorrectionRefusal.ParentNameMismatch)
	})

	it("refuses the parent the record already has", () => {
		const outcome = apply("set_parent", { parent_wof_id: 7, parent_name: "Sangamon" })

		expect(refusal(outcome)).toBe(CorrectionRefusal.AlreadyPresent)
	})

	it("refuses the record as its own parent, and a parent below the record", () => {
		const below = county()

		below.properties["wof:hierarchy"] = [{ country_id: 5, locality_id: 101, county_id: 9 }]

		expect(refusal(apply("set_parent", { parent_wof_id: 101, parent_name: null }))).toBe(CorrectionRefusal.InvalidValue)

		expect(refusal(apply("set_parent", { parent_wof_id: 9, parent_name: "Sangamon" }, {}, below))).toBe(
			CorrectionRefusal.InvalidValue
		)
	})

	it("refuses a parent that states no placetype", () => {
		const untyped = county()

		delete untyped.properties["wof:placetype"]

		expect(refusal(apply("set_parent", { parent_wof_id: 9, parent_name: "Sangamon" }, {}, untyped))).toBe(
			CorrectionRefusal.InvalidValue
		)
	})

	it("refuses reparenting a borough under London locality to Camden county and names the dropped locality_id", () => {
		const londonBorough: WOFRecordFeature = {
			id: 1_729_792_637,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, locality_id: 101_750_367, borough_id: 1_729_792_637 }],
				"wof:id": 1_729_792_637,
				"wof:name": "Camden",
				"wof:parent_id": 101_750_367,
				"wof:placetype": "borough",
				"wof:superseded_by": [],
			},
			bbox: [-0.14, 51.54, -0.14, 51.54],
			geometry: { type: "Point", coordinates: [-0.14, 51.54] },
		}

		const camdenCounty: WOFRecordFeature = {
			id: 1_880_771_863,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, region_id: 85_683_749, county_id: 1_880_771_863 }],
				"wof:id": 1_880_771_863,
				"wof:name": "Camden",
				"wof:placetype": "county",
			},
			bbox: [-0.14, 51.54, -0.14, 51.54],
			geometry: { type: "Point", coordinates: [-0.14, 51.54] },
		}

		const outcome = applyCorrection(
			londonBorough,
			entry(
				"set_parent",
				{ parent_wof_id: 1_880_771_863, parent_name: "Camden" },
				{ wof_id: 1_729_792_637, country: "GB", record_name: "Camden", placetype: "borough" }
			),
			{ lastModified: LAST_MODIFIED, parent: camdenCounty }
		)

		expect(outcome).toMatchObject({
			applied: false,
			refusal: CorrectionRefusal.ParentDropsLocality,
			reason: expect.stringContaining("101750367"),
		})
	})

	it("refuses reparenting a neighbourhood under Camden borough inside London to Camden county", () => {
		const bloomsbury: WOFRecordFeature = {
			id: 85_907_105,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [
					{
						country_id: 85_633_159,
						locality_id: 101_750_367,
						borough_id: 1_729_792_637,
						neighbourhood_id: 85_907_105,
					},
				],
				"wof:id": 85_907_105,
				"wof:name": "Bloomsbury",
				"wof:parent_id": 1_729_792_637,
				"wof:placetype": "neighbourhood",
				"wof:superseded_by": [],
			},
			bbox: [-0.12, 51.52, -0.12, 51.52],
			geometry: { type: "Point", coordinates: [-0.12, 51.52] },
		}

		const camdenCounty: WOFRecordFeature = {
			id: 1_880_771_863,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, region_id: 85_683_749, county_id: 1_880_771_863 }],
				"wof:id": 1_880_771_863,
				"wof:name": "Camden",
				"wof:placetype": "county",
			},
			bbox: [-0.14, 51.54, -0.14, 51.54],
			geometry: { type: "Point", coordinates: [-0.14, 51.54] },
		}

		const outcome = applyCorrection(
			bloomsbury,
			entry(
				"set_parent",
				{ parent_wof_id: 1_880_771_863, parent_name: "Camden" },
				{ wof_id: 85_907_105, country: "GB", record_name: "Bloomsbury", placetype: "neighbourhood" }
			),
			{ lastModified: LAST_MODIFIED, parent: camdenCounty }
		)

		expect(outcome).toMatchObject({
			applied: false,
			refusal: CorrectionRefusal.ParentDropsLocality,
			reason: expect.stringContaining("101750367"),
		})
	})

	it.each(["macrohood", "microhood"] as const)(
		"refuses reparenting a %s inside a locality to a county or coarser record",
		(subPlacetype) => {
			const record: WOFRecordFeature = {
				id: 500,
				type: "Feature",
				properties: {
					"wof:country": "GB",
					"wof:hierarchy": [{ country_id: 85_633_159, locality_id: 101_750_367, [`${subPlacetype}_id`]: 500 }],
					"wof:id": 500,
					"wof:name": "Central",
					"wof:parent_id": 101_750_367,
					"wof:placetype": subPlacetype,
					"wof:superseded_by": [],
				},
				bbox: [0, 0, 0, 0],
				geometry: { type: "Point", coordinates: [0, 0] },
			}

			const region: WOFRecordFeature = {
				id: 85_683_749,
				type: "Feature",
				properties: {
					"wof:country": "GB",
					"wof:hierarchy": [{ country_id: 85_633_159, region_id: 85_683_749 }],
					"wof:id": 85_683_749,
					"wof:name": "Greater London",
					"wof:placetype": "region",
				},
				bbox: [0, 0, 0, 0],
				geometry: { type: "Point", coordinates: [0, 0] },
			}

			const outcome = applyCorrection(
				record,
				entry(
					"set_parent",
					{ parent_wof_id: 85_683_749, parent_name: "Greater London" },
					{ wof_id: 500, country: "GB", record_name: "Central", placetype: subPlacetype }
				),
				{ lastModified: LAST_MODIFIED, parent: region }
			)

			expect(refusal(outcome)).toBe(CorrectionRefusal.ParentDropsLocality)
		}
	)

	it("refuses reparenting a borough whose wof:hierarchy is empty when its currentParent is a locality", () => {
		const londonBorough: WOFRecordFeature = {
			id: 1_729_792_637,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [],
				"wof:id": 1_729_792_637,
				"wof:name": "Camden",
				"wof:parent_id": 101_750_367,
				"wof:placetype": "borough",
				"wof:superseded_by": [],
			},
			bbox: [-0.14, 51.54, -0.14, 51.54],
			geometry: { type: "Point", coordinates: [-0.14, 51.54] },
		}

		const london: WOFRecordFeature = {
			id: 101_750_367,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, locality_id: 101_750_367 }],
				"wof:id": 101_750_367,
				"wof:name": "London",
				"wof:placetype": "locality",
			},
			bbox: [-0.12, 51.5, -0.12, 51.5],
			geometry: { type: "Point", coordinates: [-0.12, 51.5] },
		}

		const camdenCounty: WOFRecordFeature = {
			id: 1_880_771_863,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, county_id: 1_880_771_863 }],
				"wof:id": 1_880_771_863,
				"wof:name": "Camden",
				"wof:placetype": "county",
			},
			bbox: [-0.14, 51.54, -0.14, 51.54],
			geometry: { type: "Point", coordinates: [-0.14, 51.54] },
		}

		const outcome = applyCorrection(
			londonBorough,
			entry(
				"set_parent",
				{ parent_wof_id: 1_880_771_863, parent_name: "Camden" },
				{ wof_id: 1_729_792_637, country: "GB", record_name: "Camden", placetype: "borough" }
			),
			{ lastModified: LAST_MODIFIED, parent: camdenCounty, currentParent: london }
		)

		expect(outcome).toMatchObject({
			applied: false,
			refusal: CorrectionRefusal.ParentDropsLocality,
			reason: expect.stringContaining("101750367"),
		})
	})

	it("refuses reparenting a sub-locality to a borough or localadmin whose resulting hierarchy has no locality_id", () => {
		const bloomsbury: WOFRecordFeature = {
			id: 85_907_105,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, locality_id: 101_750_367, neighbourhood_id: 85_907_105 }],
				"wof:id": 85_907_105,
				"wof:name": "Bloomsbury",
				"wof:parent_id": 101_750_367,
				"wof:placetype": "neighbourhood",
				"wof:superseded_by": [],
			},
			bbox: [-0.12, 51.52, -0.12, 51.52],
			geometry: { type: "Point", coordinates: [-0.12, 51.52] },
		}

		const detachedBorough: WOFRecordFeature = {
			id: 1_729_792_637,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, county_id: 1_880_771_863, borough_id: 1_729_792_637 }],
				"wof:id": 1_729_792_637,
				"wof:name": "Camden",
				"wof:placetype": "borough",
			},
			bbox: [-0.14, 51.54, -0.14, 51.54],
			geometry: { type: "Point", coordinates: [-0.14, 51.54] },
		}

		const outcome = applyCorrection(
			bloomsbury,
			entry(
				"set_parent",
				{ parent_wof_id: 1_729_792_637, parent_name: "Camden" },
				{ wof_id: 85_907_105, country: "GB", record_name: "Bloomsbury", placetype: "neighbourhood" }
			),
			{ lastModified: LAST_MODIFIED, parent: detachedBorough }
		)

		expect(outcome).toMatchObject({
			applied: false,
			refusal: CorrectionRefusal.ParentDropsLocality,
			reason: expect.stringContaining("no locality_id"),
		})
	})

	it("allows detaching a sub-locality when allow_drop_locality is true and records a note", () => {
		const londonBorough: WOFRecordFeature = {
			id: 1_729_792_637,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, locality_id: 101_750_367, borough_id: 1_729_792_637 }],
				"wof:id": 1_729_792_637,
				"wof:name": "Camden",
				"wof:parent_id": 101_750_367,
				"wof:placetype": "borough",
				"wof:superseded_by": [],
			},
			bbox: [-0.14, 51.54, -0.14, 51.54],
			geometry: { type: "Point", coordinates: [-0.14, 51.54] },
		}

		const camdenCounty: WOFRecordFeature = {
			id: 1_880_771_863,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, county_id: 1_880_771_863 }],
				"wof:id": 1_880_771_863,
				"wof:name": "Camden",
				"wof:placetype": "county",
			},
			bbox: [-0.14, 51.54, -0.14, 51.54],
			geometry: { type: "Point", coordinates: [-0.14, 51.54] },
		}

		const { feature, notes } = applied(
			applyCorrection(
				londonBorough,
				entry(
					"set_parent",
					{ parent_wof_id: 1_880_771_863, parent_name: "Camden", allow_drop_locality: true },
					{ wof_id: 1_729_792_637, country: "GB", record_name: "Camden", placetype: "borough" }
				),
				{ lastModified: LAST_MODIFIED, parent: camdenCounty }
			)
		)

		expect(feature.properties["wof:parent_id"]).toBe(1_880_771_863)
		expect(notes).toContain("Dropped locality_id 101750367 because allow_drop_locality is true.")
	})

	it("allows reparenting a neighbourhood to a macrohood or borough that retains locality_id", () => {
		const bloomsbury: WOFRecordFeature = {
			id: 85_907_105,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, locality_id: 101_750_367, neighbourhood_id: 85_907_105 }],
				"wof:id": 85_907_105,
				"wof:name": "Bloomsbury",
				"wof:parent_id": 101_750_367,
				"wof:placetype": "neighbourhood",
				"wof:superseded_by": [],
			},
			bbox: [-0.12, 51.52, -0.12, 51.52],
			geometry: { type: "Point", coordinates: [-0.12, 51.52] },
		}

		const camdenBorough: WOFRecordFeature = {
			id: 1_729_792_637,
			type: "Feature",
			properties: {
				"wof:country": "GB",
				"wof:hierarchy": [{ country_id: 85_633_159, locality_id: 101_750_367, borough_id: 1_729_792_637 }],
				"wof:id": 1_729_792_637,
				"wof:name": "Camden",
				"wof:placetype": "borough",
			},
			bbox: [-0.14, 51.54, -0.14, 51.54],
			geometry: { type: "Point", coordinates: [-0.14, 51.54] },
		}

		const { feature } = applied(
			applyCorrection(
				bloomsbury,
				entry(
					"set_parent",
					{ parent_wof_id: 1_729_792_637, parent_name: "Camden" },
					{ wof_id: 85_907_105, country: "GB", record_name: "Bloomsbury", placetype: "neighbourhood" }
				),
				{ lastModified: LAST_MODIFIED, parent: camdenBorough }
			)
		)

		expect(feature.properties["wof:parent_id"]).toBe(1_729_792_637)

		expect(feature.properties["wof:hierarchy"]).toEqual([
			{ country_id: 85_633_159, locality_id: 101_750_367, borough_id: 1_729_792_637, neighbourhood_id: 85_907_105 },
		])
	})

	it("allows reparenting a locality to a localadmin or county", () => {
		const zurichLocality: WOFRecordFeature = {
			id: 101_831_797,
			type: "Feature",
			properties: {
				"wof:country": "CH",
				"wof:hierarchy": [{ country_id: 85_633_051, region_id: 85_682_221, locality_id: 101_831_797 }],
				"wof:id": 101_831_797,
				"wof:name": "Oerlikon",
				"wof:parent_id": 85_682_221,
				"wof:placetype": "locality",
				"wof:superseded_by": [],
			},
			bbox: [8.54, 47.41, 8.54, 47.41],
			geometry: { type: "Point", coordinates: [8.54, 47.41] },
		}

		const zurichLocaladmin: WOFRecordFeature = {
			id: 404_538_105,
			type: "Feature",
			properties: {
				"wof:country": "CH",
				"wof:hierarchy": [
					{ country_id: 85_633_051, region_id: 85_682_221, county_id: 102_062_861, localadmin_id: 404_538_105 },
				],
				"wof:id": 404_538_105,
				"wof:name": "Zürich",
				"wof:placetype": "localadmin",
			},
			bbox: [8.54, 47.37, 8.54, 47.37],
			geometry: { type: "Point", coordinates: [8.54, 47.37] },
		}

		const { feature } = applied(
			applyCorrection(
				zurichLocality,
				entry(
					"set_parent",
					{ parent_wof_id: 404_538_105, parent_name: "Zürich" },
					{ wof_id: 101_831_797, country: "CH", record_name: "Oerlikon", placetype: "locality" }
				),
				{ lastModified: LAST_MODIFIED, parent: zurichLocaladmin }
			)
		)

		expect(feature.properties["wof:parent_id"]).toBe(404_538_105)

		expect(feature.properties["wof:hierarchy"]).toEqual([
			{
				country_id: 85_633_051,
				region_id: 85_682_221,
				county_id: 102_062_861,
				localadmin_id: 404_538_105,
				locality_id: 101_831_797,
			},
		])
	})

	it("allows reparenting a neighbourhood that has no existing locality_id to a county", () => {
		const ruralNeighbourhood: WOFRecordFeature = {
			id: 600,
			type: "Feature",
			properties: {
				"wof:country": "US",
				"wof:hierarchy": [{ country_id: 5, county_id: 7, neighbourhood_id: 600 }],
				"wof:id": 600,
				"wof:name": "Oak Ridge",
				"wof:parent_id": 7,
				"wof:placetype": "neighbourhood",
				"wof:superseded_by": [],
			},
			bbox: [0, 0, 0, 0],
			geometry: { type: "Point", coordinates: [0, 0] },
		}

		const { feature } = applied(
			applyCorrection(
				ruralNeighbourhood,
				entry(
					"set_parent",
					{ parent_wof_id: 9, parent_name: "Sangamon" },
					{ wof_id: 600, country: "US", record_name: "Oak Ridge", placetype: "neighbourhood" }
				),
				{ lastModified: LAST_MODIFIED, parent: county() }
			)
		)

		expect(feature.properties["wof:parent_id"]).toBe(9)
	})
})
