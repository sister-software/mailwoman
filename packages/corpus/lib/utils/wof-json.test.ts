// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { openDuckDB } from "@mailwoman/duckdb"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { expect, test } from "vitest"

import { useScratchDir } from "#tools/test-kit"
import type { AncestorNames, WOFFeature, WOFRecord } from "#utils/wof-json"
import {
	ancestorNamesOf,
	ancestorRecordsOf,
	extractNameVariants,
	isAtOrigin,
	isCurrentFeature,
	normalizeNameKey,
	parseWOFSlotKey,
	readFeatureRecord,
	readRefutedParentIDs,
	recordFromFeature,
	stripAttestation,
	wofNameSlotSQL,
} from "#utils/wof-json"

/**
 * Each record's ancestor names, resolved among the records of `byID` as a
 * store-backed adapter resolves them.
 */
function buildAncestorNameIndex(
	byID: ReadonlyMap<number, WOFRecord>,
	tagOf: (placetype: string) => string | null | undefined
): Map<number, AncestorNames> {
	const lookup = (id: number) => byID.get(id)

	return new Map([...byID].map(([id, record]) => [id, ancestorNamesOf(ancestorRecordsOf(record, lookup, tagOf))]))
}

const scratch = useScratchDir("wof-json")

const postcodeFeature = (latitude: number, longitude: number) => ({
	type: "Feature",
	id: 554_853_827,
	properties: {
		"wof:id": 554_853_827,
		"wof:name": "42002",
		"wof:placetype": "postalcode",
		"wof:country": "ES",
		"wof:parent_id": "101904227",
		"wof:hierarchy": [{ locality_id: 101_904_227, region_id: 85_682_715, country_id: 85_633_129 }],
		"geom:latitude": latitude,
		"geom:longitude": longitude,
	},
})

test("a record at latitude 0, longitude 0 keeps its name and drops its parent and ancestors", async () => {
	const path = scratch.path("554853827.geojson")

	await writeLocalJSONFile(postcodeFeature(0, 0), path)

	await expect(readFeatureRecord(path.toString())).resolves.toMatchObject({
		name: "42002",
		parent_id: null,
		ancestors: [],
	})
})

test("a located record keeps its parent and ancestors", async () => {
	const path = scratch.path("554853827.geojson")

	await writeLocalJSONFile(postcodeFeature(41.76, -2.47), path)

	const record = await readFeatureRecord(path.toString())

	expect(record?.parent_id).toBe(101_904_227)
	expect(record?.ancestors).toContain(85_682_715)
})

test("isAtOrigin is true only when both coordinates are exactly 0", () => {
	expect(isAtOrigin({ "geom:latitude": 0, "geom:longitude": 0 })).toBe(true)
	expect(isAtOrigin({ "geom:latitude": 0, "geom:longitude": 9.2 })).toBe(false)
	expect(isAtOrigin({})).toBe(false)
})

test("recordFromFeature gives a refuted record no parent and no ancestors and keeps its name", async () => {
	const refuted = await readRefutedParentIDs()
	const [id] = refuted

	const feature: WOFFeature = {
		type: "Feature",
		id,
		properties: {
			"wof:name": "Somewhere",
			"wof:placetype": "locality",
			"wof:country": "XY",
			"wof:parent_id": 7,
			"wof:hierarchy": [{ locality_id: id, region_id: 7, country_id: 8 }],
			"geom:latitude": 1,
			"geom:longitude": 1,
		},
	}

	expect(recordFromFeature(feature, refuted)).toMatchObject({ id, name: "Somewhere", parent_id: null, ancestors: [] })
	expect(recordFromFeature(feature, new Set())?.parent_id).toBe(7)
})

test("stripAttestation removes a historical attestation and keeps other brackets", () => {
	expect(stripAttestation("Ellessem  [a.  1240]")).toBe("Ellessem")
	expect(stripAttestation("wirzaburg [a. 742]")).toBe("wirzaburg")
	expect(stripAttestation("Lutterun [~ a. 1000]")).toBe("Lutterun")
	expect(stripAttestation("Stolberg (Rhld.)")).toBe("Stolberg (Rhld.)")
	expect(stripAttestation("[کلاوای] Minnesota")).toBe("[کلاوای] Minnesota")
	expect(stripAttestation("[a. 1240]")).toBe("")
})

test("extractNameVariants drops a variant that is only an attestation", () => {
	const out = extractNameVariants({ "name:deu_x_preferred": ["Grotin [a. 1479]"], "name:lat_x_variant": ["[a. 900]"] })

	expect(out.get("name:deu_x_preferred")).toBe("Grotin")
	expect(out.has("name:lat_x_variant")).toBe(false)
})

// These are the pure object→value / map→map helpers.

test("isCurrentFeature: 1 and -1 are current, 0 is superseded", () => {
	// WOF + Pelias semantics: -1 ("unknown, treat as active") must count as current.
	expect(isCurrentFeature({ "mz:is_current": 1 })).toBe(true)
	expect(isCurrentFeature({ "mz:is_current": -1 })).toBe(true)
	expect(isCurrentFeature({ "mz:is_current": 0 })).toBe(false)
})

test("isCurrentFeature: string-typed flags are coerced before the comparison", () => {
	expect(isCurrentFeature({ "mz:is_current": "1" })).toBe(true)
	expect(isCurrentFeature({ "mz:is_current": "-1" })).toBe(true)
	expect(isCurrentFeature({ "mz:is_current": "0" })).toBe(false)
})

test("isCurrentFeature: a missing flag defaults to current (1)", () => {
	expect(isCurrentFeature({})).toBe(true)
	expect(isCurrentFeature({ "wof:name": "Somewhere" })).toBe(true)
})

test("extractNameVariants: lifts the first non-empty string from each name:* array", () => {
	const out = extractNameVariants({
		"name:eng_x_preferred": ["Saint Petersburg"],
		"name:rus_x_preferred": ["Санкт-Петербург"],
		"wof:name": "St Petersburg", // not a name:* key → ignored
		population: 5_000_000, // unrelated key → ignored
	})

	expect(out.get("name:eng_x_preferred")).toBe("Saint Petersburg")
	expect(out.get("name:rus_x_preferred")).toBe("Санкт-Петербург")
	expect(out.has("wof:name")).toBe(false)
	expect(out.size).toBe(2)
})

test("extractNameVariants: accepts bare-string values and trims whitespace", () => {
	const out = extractNameVariants({
		"name:fra_x_preferred": "  Paris  ",
		"name:deu_x_preferred": ["  München  "],
	})

	expect(out.get("name:fra_x_preferred")).toBe("Paris")
	expect(out.get("name:deu_x_preferred")).toBe("München")
})

test("extractNameVariants: skips empty / whitespace-only / non-string values", () => {
	const out = extractNameVariants({
		"name:eng_x_preferred": [""], // empty string in array
		"name:fra_x_preferred": "   ", // whitespace-only bare string
		"name:rus_x_preferred": [], // empty array
		"name:deu_x_preferred": [null, 42, "Berlin"], // first usable string wins
	})

	expect(out.has("name:eng_x_preferred")).toBe(false)
	expect(out.has("name:fra_x_preferred")).toBe(false)
	expect(out.has("name:rus_x_preferred")).toBe(false)
	expect(out.get("name:deu_x_preferred")).toBe("Berlin")
	expect(out.size).toBe(1)
})

test("extractNameVariants: empty properties → empty map", () => {
	expect(extractNameVariants({}).size).toBe(0)
})

test("normalizeNameKey: both ':' and '_' become '-' for source_id safety", () => {
	expect(normalizeNameKey("name:eng_x_colloquial")).toBe("name-eng-x-colloquial")
	expect(normalizeNameKey("name:fra")).toBe("name-fra")
	expect(normalizeNameKey("plain")).toBe("plain")
})

// These cases cover the ancestor-name resolution over a set of kept records.

function rec(
	id: number,
	parent_id: number | null,
	name = `n${id}`,
	placetype = "locality",
	ancestors: number[] = [],
	country = "US",
	codeCountries: string[] = []
): WOFRecord {
	return { id, parent_id, name, placetype, country, nameVariants: new Map(), ancestors, codeCountries }
}

test("an ancestor in another country names no level of the record's chain", () => {
	// WOF files Monaco's La Condamine under France's Alpes-Maritimes, and the row's country is Monaco.
	const byID = new Map<number, WOFRecord>([
		[1, rec(1, null, "France", "country", [], "FR")],
		[2, rec(2, 1, "Alpes-Maritimes", "region", [1], "FR")],
		[3, rec(3, null, "Monaco", "country", [], "MC")],
		[4, rec(4, 2, "La Condamine", "locality", [2, 3], "MC")],
	])

	expect(buildAncestorNameIndex(byID, tagOf).get(4)).toEqual({ country: "Monaco" })
})

test("an ancestor in another country whose own code leads with the record's country stays in its chain", () => {
	// France's region Guadeloupe has `iso:id` `GP`, and each of its communes has `wof:country` `GP`.
	const byID = new Map<number, WOFRecord>([
		[1, rec(1, null, "France", "country", [], "FR")],
		[2, rec(2, 1, "Guadeloupe", "region", [1], "FR", ["GP"])],
		[3, rec(3, 2, "Gourbeyre", "locality", [2, 1], "GP")],
	])

	expect(buildAncestorNameIndex(byID, tagOf).get(3)).toEqual({ region: "Guadeloupe" })
})

test("recordFromFeature reads the other countries its ISO and HASC codes name", () => {
	const feature = (concordances: Record<string, string>): WOFFeature => ({
		type: "Feature",
		id: 85_671_209,
		properties: {
			"wof:name": "Guadeloupe",
			"wof:placetype": "region",
			"wof:country": "FR",
			"wof:concordances": concordances,
		},
	})

	expect(
		recordFromFeature(feature({ "hasc:id": "GP", "iso:code": "FR-971", "iso:id": "GP", "gn:id": "3579143" }), new Set())
			?.codeCountries
	).toEqual(["GP"])

	expect(recordFromFeature(feature({ "hasc:id": "FR.PR.AM", "iso:code": "FR-06" }), new Set())?.codeCountries).toEqual(
		[]
	)
})

test("buildAncestorNameIndex reads wof:hierarchy ancestors for a record whose parent is -4", () => {
	// Brooklyn sits under New York City, and New York City's parent_id is -4.
	// The hierarchy lists the region and country the parent chain cannot reach.
	const byID = new Map<number, WOFRecord>([
		[85_633_793, rec(85_633_793, null, "United States", "country")],
		[85_688_543, rec(85_688_543, 85_633_793, "New York", "region")],
		[85_977_539, rec(85_977_539, -4, "New York", "locality", [85_688_543, 85_633_793])],
		[421_205_765, rec(421_205_765, 85_977_539, "Brooklyn", "borough", [85_977_539, 85_688_543, 85_633_793])],
	])

	expect(buildAncestorNameIndex(byID, tagOf).get(421_205_765)).toEqual({
		locality: "New York",
		region: "New York",
		country: "United States",
	})

	expect(buildAncestorNameIndex(byID, tagOf).get(85_977_539)).toEqual({ region: "New York", country: "United States" })
})

/**
 * The placetype-to-tag map the adapters pass, reduced to the three tags the index resolves.
 */
const tagOf = (placetype: string): string | null => (placetype === "postalcode" ? "postcode" : placetype)

test("buildAncestorNameIndex: resolves the nearest ancestor's name per tag, excluding the record itself", () => {
	// 3 (postcode) → 2 (locality) → 1 (region, root).
	const byID = new Map<number, WOFRecord>([
		[1, rec(1, null, "Oregon", "region")],
		[2, rec(2, 1, "Portland", "locality")],
		[3, rec(3, 2, "97214", "postalcode")],
	])

	const index = buildAncestorNameIndex(byID, tagOf)

	expect(index.get(3)).toEqual({ locality: "Portland", region: "Oregon" })
	expect(index.get(2)).toEqual({ region: "Oregon" })
	// The root's own region name isn't its own ancestor.
	expect(index.get(1)).toEqual({})
})

test("buildAncestorNameIndex: the nearest ancestor carrying a tag wins over a farther one", () => {
	// Two localities on one chain: 3 → 2 (Beaverton) → 1 (Portland).
	const byID = new Map<number, WOFRecord>([
		[1, rec(1, null, "Portland", "locality")],
		[2, rec(2, 1, "Beaverton", "locality")],
		[3, rec(3, 2, "97005", "postalcode")],
	])

	expect(buildAncestorNameIndex(byID, tagOf).get(3)).toEqual({ locality: "Beaverton" })
})

test("buildAncestorNameIndex: stops at the first missing link (partial repo set)", () => {
	// 5's parent 99 is absent from byID, so the walk ends before resolving any tag.
	const byID = new Map<number, WOFRecord>([[5, rec(5, 99)]])

	expect(buildAncestorNameIndex(byID, tagOf).get(5)).toEqual({})
})

test("buildAncestorNameIndex: parent_id of null / 0 / negative terminates the walk", () => {
	const byID = new Map<number, WOFRecord>([
		[10, rec(10, null)],
		[11, rec(11, 0)],
		[12, rec(12, -4)], // WOF "only-self" sentinel (e.g. NYC parent_id = -4)
	])

	const index = buildAncestorNameIndex(byID, tagOf)

	expect(index.get(10)).toEqual({})
	expect(index.get(11)).toEqual({})
	expect(index.get(12)).toEqual({})
})

test("buildAncestorNameIndex: a cycle is broken rather than looping forever", () => {
	// Corrupt fixture: 1 → 2 → 1.
	// The guard halts on re-visit.
	const byID = new Map<number, WOFRecord>([
		[1, rec(1, 2, "Oregon", "region")],
		[2, rec(2, 1, "Portland", "locality")],
	])

	const index = buildAncestorNameIndex(byID, tagOf)

	// From 1: read 2, then 2's parent is 1 and the guard stops the walk.
	expect(index.get(1)).toEqual({ locality: "Portland" })
	expect(index.get(2)).toEqual({ region: "Oregon" })
})

test("buildAncestorNameIndex: a county names the subregion, and a placetype outside the tags contributes no name", () => {
	// 4 → 3 (campus maps to no tag) → 2 (county maps to `subregion`) → 1 (region).
	const byID = new Map<number, WOFRecord>([
		[1, rec(1, null, "Oregon", "region")],
		[2, rec(2, 1, "Multnomah County", "county")],
		[3, rec(3, 2, "Reed College", "campus")],
		[4, rec(4, 3, "Portland", "locality")],
	])

	const countyAndCampusTag = (placetype: string) =>
		placetype === "county" ? "subregion" : placetype === "campus" ? null : placetype

	expect(buildAncestorNameIndex(byID, countyAndCampusTag).get(4)).toEqual({
		subregion: "Multnomah County",
		region: "Oregon",
	})
})

test("wofNameSlotSQL reads the slot kind and language back out of a WOF source_id", async () => {
	using db = await openDuckDB()
	const slot = wofNameSlotSQL("id")

	const ids = [
		"wof-admin-1276372421-name-rus-x-preferred-with-region-country+case-lower",
		"wof-admin-1327470253-name-und-x-variant-2-with-region+drop-commas",
		"wof-admin-1729836481-default-with-locality-region-form+drop-commas",
		`wof-admin-85887851-${normalizeNameKey("name:zho_hant_x_colloquial")}-self`,
	]

	const values = ids.map((id) => `('${id}')`).join(", ")

	const result = await db.runAndReadAll(
		`SELECT ${slot.kind} AS kind, ${slot.language} AS language FROM (VALUES ${values}) t(id)`
	)

	expect(result.getRowObjects()).toEqual([
		{ kind: "preferred", language: "rus" },
		{ kind: "variant", language: "und" },
		{ kind: "default", language: "default" },
		{ kind: "colloquial", language: "zho" },
	])
})

test("parseWOFSlotKey reads a slot key the way wofNameSlotSQL reads it from a source_id", async () => {
	using db = await openDuckDB()
	const slot = wofNameSlotSQL("id")

	const keys = [
		"default",
		"name-rus-x-preferred",
		"name-und-x-variant-2",
		normalizeNameKey("name:zho_hant_x_colloquial"),
		"name-eng",
	]

	const values = keys.map((key) => `('wof-admin-85887851-${key}-self')`).join(", ")

	const result = await db.runAndReadAll(
		`SELECT ${slot.kind} AS kind, ${slot.language} AS language FROM (VALUES ${values}) t(id)`
	)

	expect(keys.map(parseWOFSlotKey)).toEqual(result.getRowObjects())
})
