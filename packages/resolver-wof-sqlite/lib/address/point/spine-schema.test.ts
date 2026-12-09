// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { readLayerCoverage, writeLayerManifest } from "@mailwoman/core/layers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { AddressPointSqliteLookup } from "@mailwoman/resolver-wof-sqlite"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import {
	createExternalIDSpineAddressPointTables,
	createSpineAddressPointIndexes,
	createSpineAddressPointTables,
	ADDRESS_POINT_H3_RESOLUTION,
	type ExternalIDSpineAddressPointDatabase,
	type SpineAddressPointDatabase,
} from "#address/point/spine-schema"

describe("address-point spine schema", () => {
	it("adds an indexed H3 spine and honest empty coverage to the shared rooftop table", async () => {
		using db = DatabaseClient.temp<SpineAddressPointDatabase>()

		await createSpineAddressPointTables(db)

		const street = "Dollis Park"
		const streetNorm = normalizeStreetForKeyLocale(street, streetLocaleForCountry("GB"))

		await db
			.insertInto("address_point")
			.values({
				street_norm: streetNorm,
				street_key: canonicalizeRouteKey(streetNorm),
				number: "2",
				unit: null,
				postcode: "N3 1HF",
				locality_norm: normalizeLocalityForKey("London"),
				street_raw: street,
				lat: 51.599,
				lon: -0.194,
				source: "openstreetmap:gb",
				release: "fixture",
				h3_cell: 123_456,
			})
			.execute()

		await createSpineAddressPointIndexes(db)

		await writeLayerManifest(db, {
			name: "osm-address-points-gb-test",
			version: "fixture",
			schemaVersion: 1,
			tier: "build-local",
			license: "ODbL-1.0",
			attribution: "© OpenStreetMap contributors",
			source: "openstreetmap:gb",
			sourceVintage: "fixture",
			buildCmd: "fixture",
			buildSHA: "test",
			freshnessPolicy: "sealed",
			spineKeys: { h3: { column: "h3_cell", resolution: ADDRESS_POINT_H3_RESOLUTION } },
			createdAt: "2026-08-09T00:00:00.000Z",
			sourceRecords: null,
		})

		await expect(readLayerCoverage(db, 123_456)).resolves.toBeNull()

		const columns = db.prepare("PRAGMA table_info(address_point)").all() as Array<{ name: string; notnull: number }>
		expect(columns.find((column) => column.name === "h3_cell")?.notnull).toBe(1)
		const indexes = db.prepare("PRAGMA index_list(address_point)").all() as Array<{ name: string }>
		expect(indexes.some((index) => index.name === "idx_ap_h3")).toBe(true)
	})

	it("remains readable through the unchanged shared address-point lookup", async () => {
		await using dirDirectory = await temporaryDirectory("mailwoman-osm-address-schema-")
		const dir = dirDirectory.path
		const path = dir("address-points-fr.db")

		try {
			using db = new DatabaseClient<SpineAddressPointDatabase>(path)
			await createSpineAddressPointTables(db)
			const street = "Rue de Rivoli"
			const streetNorm = normalizeStreetForKeyLocale(street, streetLocaleForCountry("FR"))

			await db
				.insertInto("address_point")
				.values({
					street_norm: streetNorm,
					street_key: canonicalizeRouteKey(streetNorm),
					number: "2",
					unit: null,
					postcode: "75001",
					locality_norm: normalizeLocalityForKey("Paris"),
					street_raw: street,
					lat: 48.8566,
					lon: 2.3522,
					source: "openstreetmap:fr",
					release: "fixture",
					h3_cell: 123_456,
				})
				.execute()

			using lookup = new AddressPointSqliteLookup(path, { streetLocale: streetLocaleForCountry("FR") })

			const legacyHit = lookup.find({ street, number: "2", postcode: "75001", bbox: null })

			expect(legacyHit).toMatchObject({
				lat: 48.8566,
				lon: 2.3522,
				source: "openstreetmap:fr",
			})

			expect(legacyHit?.sourceRecordID).toBeUndefined()
			expect(legacyHit?.externalIDs).toBeUndefined()
		} finally {
		}
	})

	it("stores and returns source_record_id and external_ids with unit preference on external-id spine tables", async () => {
		await using dirDirectory = await temporaryDirectory("mailwoman-ext-id-address-schema-")
		const path = dirDirectory.path("address-points-gb.db")

		using db = new DatabaseClient<ExternalIDSpineAddressPointDatabase>(path)

		await createExternalIDSpineAddressPointTables(db)

		const street = "Fictional Way"
		const streetNorm = normalizeStreetForKeyLocale(street, streetLocaleForCountry("GB"))
		const routeKey = canonicalizeRouteKey(streetNorm)
		const localityNorm = normalizeLocalityForKey("Testminster")

		await db
			.insertInto("address_point")
			.values([
				{
					street_norm: streetNorm,
					street_key: routeKey,
					number: "42",
					unit: "Flat 1",
					postcode: "SW1A 9ZZ",
					locality_norm: localityNorm,
					street_raw: street,
					lat: 51.50111,
					lon: -0.14111,
					source: "os-addressbase:gb",
					release: "2026-12-09",
					admin_code: "E09000999",
					certified: null,
					h3_cell: 123_456,
					source_record_id: "100099900001",
					external_ids: stringifyJSON({ uprn: "100099900001", usrn: "99000421" }),
				},
				{
					street_norm: streetNorm,
					street_key: routeKey,
					number: "42",
					unit: "Flat 2",
					postcode: "SW1A 9ZZ",
					locality_norm: localityNorm,
					street_raw: street,
					lat: 51.50122,
					lon: -0.14122,
					source: "os-addressbase:gb",
					release: "2026-12-09",
					admin_code: "E09000999",
					certified: null,
					h3_cell: 123_457,
					source_record_id: "100099900002",
					external_ids: stringifyJSON({ uprn: "100099900002", usrn: "99000421", toid: "osgb1000009990002" }),
				},
			])
			.execute()

		using lookup = new AddressPointSqliteLookup(path, { streetLocale: streetLocaleForCountry("GB") })

		expect(lookup.find({ street, number: "42", unit: "Flat 2", postcode: "SW1A 9ZZ", bbox: null })).toMatchObject({
			lat: 51.50122,
			lon: -0.14122,
			sourceRecordID: "100099900002",
			externalIDs: { uprn: "100099900002", usrn: "99000421", toid: "osgb1000009990002" },
		})

		expect(lookup.find({ street, number: "42", postcode: "SW1A 9ZZ", bbox: null })).toMatchObject({
			lat: 51.50111,
			lon: -0.14111,
			sourceRecordID: "100099900001",
		})
	})
})
