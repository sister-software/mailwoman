// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { LayerManifestState, probeLayerManifest } from "@mailwoman/core/layers"
import { openAddressLayerLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/open"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { isSealed } from "@mailwoman/sqlite/sealed/db"
import { describe, expect, it } from "vitest"

import {
	buildMatrikkelenAddressLayer,
	createMatrikkelenReadCounts,
	MATRIKKELEN_ADDRESS_SOURCE,
	matrikkelenCSVRowToAddressRecord,
	readMatrikkelenAddressRecords,
} from "#no/address-records/matrikkelen"

const HEADER = [
	"lokalid",
	"kommunenummer",
	"kommunenavn",
	"adressetype",
	"adressenavn",
	"nummer",
	"bokstav",
	"EPSG-kode",
	"Nord",
	"Øst",
	"postnummer",
	"poststed",
	"tettstednavn",
	"adresseId",
	"uuidAdresse",
].join(";")

const SAMPLE_CSV = [
	`\uFEFF${HEADER}`,
	"11089940;1119;HÅ;matrikkeladresse;;;;4258;58.538031;5.905859;4375;HELLVIK;;11089940;3cb5d982",
	"285717926;0301;OSLO;vegadresse;Karl Johans gate;22;;4258;59.913213;10.740325;0026;OSLO;Oslo;285717926;c19cfe57",
	"256945866;4601;BERGEN;vegadresse;Bryggen;7;B;4258;60.396248;5.325302;5003;BERGEN;Bergen;256945866;091e70ed",
	"26596865;3105;SARPSBORG;vegadresse;Karl Johans gate;10;;4258;59.284373;11.111065;1706;SARPSBORG;Fredrikstad/Sarpsborg;26596865;6ec22b94",
	"99900001;2100;SVALBARD;vegadresse;Vei 222;1;;4258;78.223200;15.626700;9170;LONGYEARBYEN;Longyearbyen;99900001;svalbard-1",
	"99900002;0301;OSLO;vegadresse;Projected Vei;1;;25833;6642000;597000;0026;OSLO;Oslo;99900002;utm-1",
].join("\n")

describe("matrikkelenCSVRowToAddressRecord", () => {
	it("projects vegadresse rows, skips cadastral and wrong-projection rows, and preserves leading-zero postcodes", () => {
		const counts = createMatrikkelenReadCounts()

		const oslo = matrikkelenCSVRowToAddressRecord(
			{
				kommunenummer: "0301",
				kommunenavn: "OSLO",
				adressetype: "vegadresse",
				adressenavn: "Karl Johans gate",
				nummer: "22",
				bokstav: "",
				"EPSG-kode": "4258",
				Nord: "59.913213",
				Øst: "10.740325",
				postnummer: "0026",
				poststed: "OSLO",
				tettstednavn: "Oslo",
				adresseId: "285717926",
			},
			{ country: "NO", counts }
		)

		expect(oslo).not.toBeNull()
		expect(oslo?.source).toBe(MATRIKKELEN_ADDRESS_SOURCE)
		expect(oslo?.country).toBe("NO")
		expect(oslo?.postcode).toBe("0026")
		expect(oslo?.number).toBe("22")
		expect(oslo?.streetRaw).toBe("Karl Johans gate")
		expect(oslo?.adminCode).toBe("0301")
		expect(oslo?.lat).toBeCloseTo(59.913213, 6)
		expect(oslo?.lon).toBeCloseTo(10.740325, 6)

		const cadastral = matrikkelenCSVRowToAddressRecord(
			{
				kommunenummer: "1119",
				adressetype: "matrikkeladresse",
				"EPSG-kode": "4258",
				Nord: "58.538031",
				Øst: "5.905859",
			},
			{ country: "NO", counts }
		)

		expect(cadastral).toBeNull()

		const projected = matrikkelenCSVRowToAddressRecord(
			{
				kommunenummer: "0301",
				adressetype: "vegadresse",
				adressenavn: "Karl Johans gate",
				nummer: "1",
				"EPSG-kode": "25833",
				Nord: "6642000",
				Øst: "597000",
			},
			{ country: "NO", counts }
		)

		expect(projected).toBeNull()
		expect(counts.emitted).toBe(1)
		expect(counts.cadastral).toBe(1)
		expect(counts.wrongProjection).toBe(1)
	})
})

describe("buildMatrikkelenAddressLayer", () => {
	it("builds sealed CC-BY-4.0 lookup.db + detail.db + manifest.json and answers AddressKeyPointLookup queries", async () => {
		await using scratch = await temporaryDirectory("matrikkelen-layer-")
		const csvPath = scratch.path("matrikkelenAdresse.csv")
		const dbRoot = scratch.path("db")

		await writeLocalTextFile(SAMPLE_CSV, csvPath)

		const streamed: string[] = []

		for await (const rec of readMatrikkelenAddressRecords(csvPath, { country: "NO" })) {
			streamed.push(`${rec.streetRaw} ${rec.number} ${rec.postcode}`)
		}

		expect(streamed).toEqual(["Karl Johans gate 22 0026", "Bryggen 7b 5003", "Karl Johans gate 10 1706"])

		const built = await buildMatrikkelenAddressLayer({
			csvPath,
			root: dbRoot,
			version: "2026-12-11",
			sourceVintage: "2026-12-05",
			buildSHA: "test-sha",
			updateIndex: true,
		})

		expect(built.summary.records).toBe(3)
		expect(built.readCounts.cadastral).toBe(1)
		expect(built.readCounts.wrongCountry).toBe(1)
		expect(built.readCounts.wrongProjection).toBe(1)

		expect(built.bbox).toEqual({
			minLat: 59.284373,
			maxLat: 60.396248,
			minLon: 5.325302,
			maxLon: 11.111065,
		})

		expect(await isSealed(built.lookupPath)).toBe(true)
		expect(await isSealed(built.detailPath)).toBe(true)

		using db = new DatabaseClient<unknown>(built.lookupPath, { readOnly: true })
		const probed = await probeLayerManifest(db)

		expect(probed.state).toBe(LayerManifestState.Present)

		if (probed.state === LayerManifestState.Present) {
			expect(probed.manifest.license).toBe("CC-BY-4.0")
			expect(probed.manifest.tier).toBe("shipped")
			expect(probed.manifest.attribution).toContain("Kartverket")
		}

		const index = await readLocalJSONFile<{ countries: Record<string, { version: string; manifest: string }> }>(
			built.indexPath!
		)

		expect(index.countries["NO"]).toMatchObject({
			version: "2026-12-11",
			manifest: "addresses/no/2026-12-11/manifest.json",
		})

		using lookup = openAddressLayerLookup(built.lookupPath, "NO")

		const osloHit = await lookup.find({
			street: "Karl Johans gate",
			number: "22",
			postcode: "0026",
			locality: "Oslo",
			bbox: null,
		})

		expect(osloHit).not.toBeNull()
		expect(osloHit?.lat).toBeCloseTo(59.913213, 5)
		expect(osloHit?.lon).toBeCloseTo(10.740325, 5)

		const bergenHit = await lookup.find({
			street: "Bryggen",
			number: "7B",
			postcode: "5003",
			locality: "Bergen",
			bbox: null,
		})

		expect(bergenHit).not.toBeNull()
		expect(bergenHit?.lat).toBeCloseTo(60.396248, 5)
		expect(bergenHit?.lon).toBeCloseTo(5.325302, 5)
	})
})
