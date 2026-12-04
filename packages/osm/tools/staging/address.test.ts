// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { readLayerCoverage, readLayerManifest } from "@mailwoman/core/layers"
import { AddressPointSqliteLookup } from "@mailwoman/resolver-wof-sqlite"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import { describe, expect, it } from "vitest"

import { writeStagingAddressPointsDatabase, type StagingAddressPointDatabase } from "#tools/staging/address"
import type { StagingAddressRow, StagingRoadRow } from "#tools/staging/types"

async function* streamOf<T>(items: readonly T[]): AsyncGenerator<T> {
	yield* items
}

const PROVENANCE = {
	filename: "luxembourg-latest.osm.pbf",
	sourceURL: "https://download.geofabrik.de/europe/luxembourg-latest.osm.pbf",
	sourceSHA256: "b".repeat(64),
	snapshotDate: "2026-12-03",
}

describe("writeStagingAddressPointsDatabase", () => {
	it("recovers streetless buildings from road staging, preserves addr:interpolation and wof_ids, and writes manifest + coverage", async () => {
		await using dir = await temporaryDirectory("staging-addr-")
		const output = dir.path("address-points-lu-lu.db")

		const roads: StagingRoadRow[] = [
			{
				elementType: "way",
				elementID: 100,
				country: "LU",
				name: "Rue de la Gare",
				highway: "residential",
				refTag: null,
				startLat: 49.6,
				startLon: 6.13,
				midLat: 49.6005,
				midLon: 6.13,
				endLat: 49.601,
				endLon: 6.13,
				lengthM: 111,
				nodeIDs: ["1", "2"],
				addrPostcode: null,
				addrCity: null,
				tagsJSON: "{}",
				wofIDs: [101_751_765],
				wofBasis: "boundary",
				concordedWOFID: null,
				concordanceBasis: null,
			},
		]

		const addresses: StagingAddressRow[] = [
			{
				elementType: "node",
				elementID: 1,
				geometryKind: "point",
				country: "LU",
				lat: 49.6002,
				lon: 6.1301,
				housenumber: "10",
				housename: null,
				street: "Avenue de la Liberté",
				place: null,
				unit: null,
				flats: null,
				postcode: "1930",
				city: "Luxembourg",
				suburb: null,
				subdistrict: null,
				district: null,
				province: null,
				state: null,
				countryTag: null,
				interpolation: null,
				name: null,
				isBuilding: false,
				tagsJSON: "{}",
				wofIDs: [101_751_765],
				wofBasis: "boundary",
				concordedWOFID: null,
				concordanceBasis: null,
			},
			{
				elementType: "way",
				elementID: 2,
				geometryKind: "polygon",
				country: "LU",
				lat: 49.6005,
				lon: 6.13005,
				housenumber: "14",
				housename: null,
				street: null,
				place: null,
				unit: null,
				flats: null,
				postcode: "1610",
				city: "Luxembourg",
				suburb: null,
				subdistrict: null,
				district: null,
				province: null,
				state: null,
				countryTag: null,
				interpolation: null,
				name: null,
				isBuilding: true,
				tagsJSON: "{}",
				wofIDs: [101_751_765, 85_685_827],
				wofBasis: "boundary",
				concordedWOFID: null,
				concordanceBasis: null,
			},
			{
				elementType: "way",
				elementID: 3,
				geometryKind: "line",
				country: "LU",
				lat: 49.6007,
				lon: 6.1301,
				housenumber: null,
				housename: null,
				street: "Rue de la Gare",
				place: null,
				unit: null,
				flats: null,
				postcode: "1610",
				city: "Luxembourg",
				suburb: null,
				subdistrict: null,
				district: null,
				province: null,
				state: null,
				countryTag: null,
				interpolation: "even",
				name: null,
				isBuilding: false,
				tagsJSON: "{}",
				wofIDs: [101_751_765],
				wofBasis: "boundary",
				concordedWOFID: null,
				concordanceBasis: null,
			},
		]

		const counts = await writeStagingAddressPointsDatabase({
			country: "lu",
			addresses: streamOf(addresses),
			roads: streamOf(roads),
			recover: true,
			recoverRadiusKm: 0.03,
			release: "2026-12-03",
			createdAt: "2026-12-04T07:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node build-from-staging.run.ts",
			provenance: PROVENANCE,
			output,
		})

		expect(counts).toMatchObject({
			country: "LU",
			total: 3,
			written: 2,
			recovered: 1,
			interpolations: 1,
			noStreet: 0,
			wofLinks: 3,
		})

		expect(counts.coverageCells).toBeGreaterThan(0)
		expect(counts.bytes).toBeGreaterThan(0)

		using lookup = new AddressPointSqliteLookup(output, {
			streetLocale: streetLocaleForCountry("lu"),
			localityLevel: "finest",
		})

		const direct = lookup.find({ street: "Avenue de la Liberté", number: "10", postcode: "1930", bbox: null })

		expect(direct).toMatchObject({ source: "openstreetmap:lu", lat: 49.6002, lon: 6.1301 })

		const recovered = lookup.find({ street: "Rue de la Gare", number: "14", postcode: "1610", bbox: null })

		expect(recovered).toMatchObject({ source: "openstreetmap:lu#recovered", lat: 49.6005, lon: 6.13005 })

		using db = new DatabaseClient<StagingAddressPointDatabase>(output, { readOnly: true })

		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			name: "osm-address-points-lu-lu",
			tier: "build-local",
			license: "ODbL-1.0",
			source: "openstreetmap:lu",
			sourceFilename: PROVENANCE.filename,
			sourceSHA256: PROVENANCE.sourceSHA256,
		})

		const cell = shortCellToInt(cellToParent(latLngToCell(49.6002, 6.1301, 9), 6))
		const cov = await readLayerCoverage(db, cell)

		expect(cov).toMatchObject({ h3Cell: cell, basis: "source_present", observedRows: 3 })

		const interpRows = db.prepare("SELECT interpolation, street_raw FROM address_interpolation").all()

		expect(interpRows).toEqual([{ interpolation: "even", street_raw: "Rue de la Gare" }])
	})
})
