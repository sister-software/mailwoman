// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createLayerManifestTable, LayerFreshnessPolicy, writeLayerManifest } from "@mailwoman/core/layers"
import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { LayerTier } from "@mailwoman/license/publication"
import { ObligationRefusal } from "@mailwoman/license/refusals"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	type AddressDetailDatabase,
	type AddressDetailTable,
	type AddressLookupDatabase,
	createAddressDetailTable,
	createAddressPlaceKeyTable,
	createAddressSourceTable,
} from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import type { PolygonDatabase } from "@mailwoman/resolver-wof-sqlite/schema/polygon"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { validateAddressRegister } from "#register/audit"
import { formatRegisterAuditHTML } from "#register/html"

async function writeDetailDB(path: string, rows: readonly AddressDetailTable[]): Promise<void> {
	using db = new DatabaseClient<AddressDetailDatabase>(path)

	await createAddressDetailTable(db)

	if (rows.length) {
		await db
			.insertInto("address")
			.values([...rows])
			.execute()
	}
}

describe("validateAddressRegister", () => {
	it("reports completeness, coordinate validity, stacks, duplicates, junk, ancestry, and license obligations", async () => {
		await using dir = await temporaryDirectory("register-audit-")
		const detailPath = dir.path("detail.db").toString()
		const lookupPath = dir.path("lookup.db").toString()
		const polygonsPath = dir.path("wof-polygons.db").toString()

		const rows: AddressDetailTable[] = [
			// Clean primary record
			{
				address_id: 1,
				source_id: 1,
				source_record_id: "nad-1",
				country: "US",
				number: "100",
				unit: null,
				street_raw: "Main Street",
				postcode: "53703",
				names: stringifyJSON([{ level: "locality", form: "written", value: "Madison" }]),
				admin_code: "55025",
				lat: 43.0731,
				lon: -89.4012,
				placement: "Structure - Rooftop",
				authority: "city.madison.wi.us",
				status: AddressLifecycleStatus.Current,
				superseded_by: null,
			},
			// Duplicate of record 1 from a lower-ranked source within the same postcode
			{
				address_id: 2,
				source_id: 2,
				source_record_id: "osm-2",
				country: "US",
				number: "100",
				unit: null,
				street_raw: "Main St",
				postcode: "53703",
				names: stringifyJSON([{ level: "locality", form: "written", value: "Madison" }]),
				admin_code: null,
				lat: 43.0732,
				lon: -89.4011,
				placement: "Entrance",
				authority: null,
				status: AddressLifecycleStatus.Current,
				superseded_by: null,
			},
			// Within-2km duplicate without postcode
			{
				address_id: 3,
				source_id: 2,
				source_record_id: "osm-3",
				country: "US",
				number: "100",
				unit: null,
				street_raw: "Main Street",
				postcode: null,
				names: stringifyJSON([{ level: "locality", form: "written", value: "Madison" }]),
				admin_code: null,
				lat: 43.07315,
				lon: -89.40115,
				placement: null,
				authority: null,
				status: AddressLifecycleStatus.Retired,
				superseded_by: "nad-1",
			},
			// Null-island coordinate + junk placeholder + header leak + missing source_record_id
			{
				address_id: 4,
				source_id: 1,
				source_record_id: "",
				country: "FR",
				number: "12",
				unit: null,
				street_raw: "_1",
				postcode: "75001",
				names: stringifyJSON([
					{ level: "locality", form: "written", value: "Paris" },
					{ level: "neighborhood", form: "written", value: "lieudit_complement_nom" },
					{ level: "neighborhood", form: "written", value: "ancienne commune : Saint-Denis" },
				]),
				admin_code: null,
				lat: 0,
				lon: 0,
				placement: "parcel",
				authority: null,
				status: null,
				superseded_by: null,
			},
			// Out-of-range coordinate + street/locality duplicate + concatenation artifact
			{
				address_id: 5,
				source_id: 1,
				source_record_id: "bad-5",
				country: "FR",
				number: "",
				unit: null,
				street_raw: "Lyon",
				postcode: "69001",
				names: stringifyJSON([
					{ level: "locality", form: "written", value: "Lyon" },
					{ level: "neighborhood", form: "written", value: "A;;B" },
				]),
				admin_code: null,
				lat: 95.5,
				lon: 4.83,
				placement: "access",
				authority: null,
				status: AddressLifecycleStatus.Historical,
				superseded_by: null,
			},
			// Six distinct addresses stacked at one rounded point (exceeds stack limit 5)
			...Array.from({ length: 6 }, (_, index): AddressDetailTable => ({
				address_id: 10 + index,
				source_id: 1,
				source_record_id: `stack-${index}`,
				country: "US",
				number: String(200 + index),
				unit: null,
				street_raw: "Stacked Ave",
				postcode: "53704",
				names: stringifyJSON([{ level: "locality", form: "written", value: "Madison" }]),
				admin_code: null,
				lat: 43.1,
				lon: -89.35,
				placement: "rooftop",
				authority: null,
				status: AddressLifecycleStatus.Current,
				superseded_by: null,
			})),
		]

		await writeDetailDB(detailPath, rows)

		// Companion lookup.db with layer_manifest, source table, and key_place
		{
			using lookupDB = new DatabaseClient<AddressLookupDatabase>(lookupPath)

			await createLayerManifestTable(lookupDB)

			await writeLayerManifest(lookupDB, {
				name: "address-test-us",
				version: "2026-12-10",
				schemaVersion: 1,
				tier: LayerTier.BuildLocal,
				license: "ODbL-1.0 AND LicenseRef-KR-Juso-Coordinates-Domestic-Only",
				attribution: "Test Attribution",
				source: "test:register",
				sourceVintage: "2026-12",
				sourceSnapshotDate: "2026-12-01",
				buildCmd: "test",
				buildSHA: "abc1234",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				spineKeys: { wofID: "wof_id" },
				createdAt: "2026-12-10T00:00:00.000Z",
				sourceRecords: null,
				countries: ["US", "FR"],
			})

			await createAddressSourceTable(lookupDB)

			await lookupDB
				.insertInto("source")
				.values([
					{ source_id: 1, name: "usgov-nad", license: "CC0-1.0", authority: "USDOT", records: 9 },
					{ source_id: 2, name: "openstreetmap:us", license: "ODbL-1.0", authority: "OSM", records: 2 },
				])
				.execute()

			await createAddressPlaceKeyTable(lookupDB)

			await lookupDB
				.insertInto("key_place")
				.values([
					{ wof_id: 101, street: "main", number: "100", address_id: 1, lat: 43.0731, lon: -89.4012, source_id: 1 },
					{ wof_id: 101, street: "stacked", number: "200", address_id: 10, lat: 45.5, lon: -80, source_id: 1 },
					{ wof_id: 999, street: "main", number: "100", address_id: 2, lat: 43.0732, lon: -89.4011, source_id: 2 },
				])
				.execute()
		}

		// Companion wof-polygons.db covering Madison (wof_id 101)
		{
			using polyDB = new DatabaseClient<PolygonDatabase>(polygonsPath)

			polyDB.exec("CREATE TABLE polygons (id INTEGER PRIMARY KEY, geom TEXT NOT NULL)")

			const madisonSquare = stringifyJSON({
				type: "Polygon",
				coordinates: [
					[
						[-90, 42.5],
						[-88.5, 42.5],
						[-88.5, 43.5],
						[-90, 43.5],
						[-90, 42.5],
					],
				],
			})

			polyDB.prepare("INSERT INTO polygons (id, geom) VALUES (?, ?)").run(101, madisonSquare)
		}

		const report = await validateAddressRegister(detailPath, {
			wofPolygonsDBPath: polygonsPath,
			refuseObligations: [ObligationRefusal.ShareAlike, ObligationRefusal.DataResidency],
			auditedAt: "2026-12-10T12:00:00.000Z",
		})

		expect(report.summary.standard).toBe("ISO 19160-3")
		expect(report.summary.auditedAt).toBe("2026-12-10T12:00:00.000Z")
		expect(report.summary.pass).toBe(false)

		expect(report.completeness.totalRecords).toBe(11)
		expect(report.completeness.missingPostcode).toBe(1)
		expect(report.completeness.missingNumber).toBe(1)
		expect(report.completeness.missingPlacement).toBe(1)
		expect(report.completeness.missingSourceRecordID).toBe(1)
		expect(report.completeness.statusColumnPresent).toBe(true)

		expect(report.completeness.lifecycleStatusBreakdown).toMatchObject({
			current: 8,
			retired: 1,
			historical: 1,
			unspecified: 1,
		})

		expect(report.coordinates.valid).toBe(9)
		expect(report.coordinates.nullIsland).toBe(1)
		expect(report.coordinates.outOfRange).toBe(1)
		expect(report.coordinates.nonFinite).toBe(0)

		expect(report.duplicates.stackedPointsCount).toBe(1)
		expect(report.duplicates.stackedRecordsTotal).toBe(6)
		expect(report.duplicates.duplicatePairsCount).toBeGreaterThanOrEqual(2)

		expect(report.junk.placeholderTokens).toBe(1)
		expect(report.junk.headerLeaks).toBe(1)
		expect(report.junk.ancienneCommunePrefix).toBe(1)
		expect(report.junk.streetLocalityDuplicates).toBe(1)
		expect(report.junk.concatenationArtifacts).toBe(1)

		expect(report.ancestry).not.toBeNull()
		expect(report.ancestry?.checked).toBe(3)
		expect(report.ancestry?.contained).toBe(1)
		expect(report.ancestry?.outside).toBe(1)
		expect(report.ancestry?.missingPolygon).toBe(1)

		expect(report.provenance.manifest?.tier).toBe(LayerTier.BuildLocal)
		expect(report.provenance.manifest?.sourceSnapshotDate).toBe("2026-12-01")

		expect(report.provenance.obligationFindings.map((finding) => finding.refusal).toSorted()).toEqual([
			ObligationRefusal.DataResidency,
			ObligationRefusal.ShareAlike,
		])

		const html = formatRegisterAuditHTML(report)

		expect(html).toContain("<!doctype html>")
		expect(html).toContain("ISO 19160-3 Address Register Quality Report")
		expect(html).toContain("FAIL")
		expect(html).toContain("LicenseRef-KR-Juso-Coordinates-Domestic-Only")
		expect(html).toContain("Point-in-polygon ancestry")
		expect(html).not.toContain("http://")
		expect(html).not.toContain("https://")
	})

	it("audits a clean legacy detail.db lacking status columns with zero errors", async () => {
		await using dir = await temporaryDirectory("register-audit-legacy-")
		const detailPath = dir.path("detail.db").toString()

		{
			using db = new DatabaseClient<AddressDetailDatabase>(detailPath)

			db.exec(`
				CREATE TABLE address (
					address_id INTEGER PRIMARY KEY,
					source_id INTEGER NOT NULL,
					source_record_id TEXT NOT NULL,
					country TEXT NOT NULL,
					number TEXT NOT NULL,
					unit TEXT,
					street_raw TEXT NOT NULL,
					postcode TEXT,
					names TEXT NOT NULL,
					admin_code TEXT,
					lat REAL NOT NULL,
					lon REAL NOT NULL,
					placement TEXT,
					authority TEXT
				)
			`)

			db.prepare(
				`INSERT INTO address (
					address_id, source_id, source_record_id, country, number, unit,
					street_raw, postcode, names, admin_code, lat, lon, placement, authority
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			).run(
				1,
				1,
				"rec-1",
				"GB",
				"10",
				null,
				"Downing Street",
				"SW1A 2AA",
				stringifyJSON([{ level: "locality", form: "written", value: "London" }]),
				null,
				51.5034,
				-0.1276,
				"rooftop",
				"OS"
			)
		}

		const report = await validateAddressRegister(detailPath)

		expect(report.summary.pass).toBe(true)
		expect(report.summary.issueCounts.errors).toBe(0)
		expect(report.summary.issueCounts.warnings).toBe(0)
		expect(report.completeness.statusColumnPresent).toBe(false)
		expect(report.provenance.lookupDBPath).toBeNull()

		const html = formatRegisterAuditHTML(report)

		expect(html).toContain("PASS")
		expect(html).toContain("Zero quality issues recorded.")
	})
})
