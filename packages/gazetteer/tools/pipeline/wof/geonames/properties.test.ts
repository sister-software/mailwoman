// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { geonamesPropertyBlock, readGeoNamesRows, stateGeoNamesRows } from "#tools/pipeline/wof/geonames/properties"
import type { WOFRecordFeature } from "#tools/pipeline/wof/record"

/**
 * Two rows in the GeoNames country-file layout: nineteen tab-separated columns.
 *
 * The first leaves its second-level code and its elevation empty.
 */
const ROWS = [
	["933773", "Gaborone", "Gaborone", "", "-24.65451", "25.90859", "P", "PPLC", "BW", "", "09", "", "", "", "208411", "", "1010", "Africa/Gaborone", "2019-09-05"], // prettier-ignore
	["4347778", "Annapolis", "Annapolis", "", "38.97845", "-76.49218", "P", "PPLA", "US", "", "MD", "003", "", "", "39474", "12", "13", "America/New_York", "2024-02-06"], // prettier-ignore
]

function record(id: number, geonamesID: number): WOFRecordFeature {
	return {
		id,
		type: "Feature",
		properties: {
			"mailwoman:sources": [{ property: "wof:name", citation: "its name" }],
			"wof:concordances": { "gn:id": geonamesID },
		},
		bbox: [0, 0, 0, 0],
		geometry: { type: "Point", coordinates: [0, 0] },
	}
}

let scratch: TemporaryDirectory

beforeEach(async () => {
	scratch = await temporaryDirectory("geonames-properties-")

	await writeLocalTextFile(ROWS.map((row) => row.join("\t")).join("\n") + "\n", scratch.path("XX.txt"))
})

afterEach(() => scratch[Symbol.asyncDispose]())

describe("geonamesPropertyBlock", () => {
	test("states a division code as GeoNames writes it and leaves out a column the row leaves empty", async () => {
		const rows = await readGeoNamesRows(scratch.path("XX.txt"), new Set([933_773, 4_347_778]))
		const gaborone = geonamesPropertyBlock(rows.get(933_773)!)
		const annapolis = geonamesPropertyBlock(rows.get(4_347_778)!)

		expect(annapolis["gn:admin2_code"]).toBe("003")
		expect(annapolis["gn:elevation"]).toBe(12)
		expect(gaborone).not.toHaveProperty("gn:admin2_code")
		expect(gaborone).not.toHaveProperty("gn:elevation")

		expect(gaborone).toMatchObject({
			"gn:admin1_code": "09",
			"gn:country_code": "BW",
			"gn:dem": 1010,
			"gn:feature_class": "P",
			"gn:feature_code": "PPLC",
			"gn:geonameid": 933_773,
			"gn:modification_date": "2019-09-05",
			"gn:timezone": "Africa/Gaborone",
		})
	})
})

describe("stateGeoNamesRows", () => {
	test("adds the block and one source entry to a new record, keeping the entries it had", async () => {
		const gaborone = record(9_895_000_001, 933_773)

		await stateGeoNamesRows([gaborone], scratch.path("XX.txt"))

		expect(gaborone.properties["gn:geonameid"]).toBe(933_773)
		expect(gaborone.properties["gn:feature_code"]).toBe("PPLC")

		expect(gaborone.properties["mailwoman:sources"]).toEqual([
			{ property: "wof:name", citation: "its name" },
			expect.objectContaining({ property: "gn:geonameid", url: "https://www.geonames.org/933773" }),
		])
	})

	test("throws when the country file has no row for a record's GeoNames id", async () => {
		await expect(stateGeoNamesRows([record(9_895_000_002, 5)], scratch.path("XX.txt"))).rejects.toThrow(
			"has no GeoNames row 5 for record 9895000002"
		)
	})
})
