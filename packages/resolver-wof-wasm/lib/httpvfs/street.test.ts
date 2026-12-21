// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Unit tests for the browser street tier:
 *   1. Cross-runtime parity of `AddressKeyPointLookup` over Node `DatabaseClient`
 *      (`localAddressStatementRunner`) and browser `RangeDatabase` (`stubRangeDatabase`)
 *      against one built `lookup.db` / `detail.db` fixture.
 *   2. `HTTPVFSInterpolator` against a range-read stub.
 *   3. `resolveStreet` tier ordering and ancestor-locality retry bounded by extent.
 */

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { LayerFreshnessPolicy, LayerTier } from "@mailwoman/core/layers"
import type { AddressPointLookup } from "@mailwoman/core/resolver"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { AddressPointDatabase } from "@mailwoman/resolver-wof-sqlite/address"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { localAddressStatementRunner } from "@mailwoman/resolver-wof-sqlite/address/keys/local-runner"
import { AddressKeyPointLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/point-lookup"
import { AddressNameForm, type AddressRecord } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKey,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test, vi } from "vitest"

import { HTTPVFSInterpolator, resolveStreet } from "#httpvfs/street"
import { registerOpenDatabases, stubRangeDatabase, trackDatabase } from "#test/range-database-stub"

registerOpenDatabases()

function db(setup: (d: DatabaseClient<AddressPointDatabase>) => void): DatabaseClient<AddressPointDatabase> {
	const d = DatabaseClient.temp<AddressPointDatabase>()

	setup(d)

	return trackDatabase(d)
}

function interpDB(): DatabaseClient<AddressPointDatabase> {
	return db((d) => {
		d.exec(
			"CREATE TABLE street_segment(street_norm TEXT, from_hn INTEGER, to_hn INTEGER, min_hn INTEGER, max_hn INTEGER, parity TEXT, postcode TEXT, geometry TEXT, source TEXT, release TEXT)"
		)

		// A 100→200 even-side segment, a straight ~1km polyline.
		d.prepare("INSERT INTO street_segment VALUES(?,?,?,?,?,?,?,?,?,?)").run(
			"main street",
			100,
			200,
			100,
			200,
			"even",
			"10001",
			stringifyJSON([
				[-73.99, 40.75],
				[-73.98, 40.75],
			]),
			"tiger:edges",
			"TIGER2023"
		)
	})
}

function fixtureRecord(
	number: string,
	streetRaw: string,
	postcode: string | null,
	locality: string | null,
	lat: number,
	lon: number,
	overrides: Partial<
		Pick<AddressRecord, "source" | "placement" | "authority" | "unit" | "externalIDs" | "certified" | "sourceRecordID">
	> = {}
): AddressRecord {
	const streetKey = normalizeStreetForKey(streetRaw)

	return {
		source: overrides.source ?? "usgov-nad",
		sourceRecordID:
			overrides.sourceRecordID ??
			`${overrides.source ?? "nad"}-${streetRaw}-${number}-${lat}-${overrides.unit ?? "base"}`,
		country: "US",
		subdivision: "US-WI",
		number,
		unit: overrides.unit ?? null,
		streetRaw,
		streetKey,
		routeKey: canonicalizeRouteKey(streetKey),
		postcode,
		names: locality
			? [{ level: "locality", form: AddressNameForm.Written, value: locality, key: normalizeLocalityForKey(locality) }]
			: [],
		adminCode: null,
		lat,
		lon,
		placement: overrides.placement ?? null,
		authority: overrides.authority ?? null,
		...(overrides.externalIDs ? { externalIDs: overrides.externalIDs } : {}),
		...(overrides.certified != null ? { certified: overrides.certified } : {}),
	}
}

async function* stream(records: AddressRecord[]) {
	yield* records
}

describe("AddressKeyPointLookup Node vs browser RangeDatabase parity", () => {
	test("answers identically across DatabaseClient and RangeDatabase on the same address fixture", async () => {
		await using dir = await temporaryDirectory("address-key-parity-")

		await buildAddressLayer({
			records: stream([
				fixtureRecord("1140", "11th Ave", "54304", "Green Bay", 44.5042, -88.0468, {
					source: "usgov-nad",
					placement: "Structure - Rooftop",
					authority: "co.brown.wi.us",
				}),
				fixtureRecord("1140", "11th Ave", "54304", "Green Bay", 44.5049, -88.0471, {
					source: "overture:OpenAddresses/WI",
					placement: "Parcel",
				}),
				fixtureRecord("n 3971", "Sunny Slope Ave", "53011", "Cascade", 43.658, -88.005),
				fixtureRecord("6840", "Blanchard St", null, "Wauwatosa", 43.0508, -88.001),
				fixtureRecord("10", "Main St", null, null, 43.45, -88),
			]),
			sources: new Map([
				["usgov-nad", { license: "public-domain", authority: "co.brown.wi.us" }],
				["overture:OpenAddresses/WI", { license: "CC-BY-4.0", authority: null }],
			]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-11-21",
				tier: LayerTier.Shipped,
				license: "LicenseRef-US-Mixed",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-11-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using nodeLookupDB = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		using nodeDetailDB = new DatabaseClient<unknown>(dir.path("detail.db"), { readOnly: true })
		using browserLookupDB = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		using browserDetailDB = new DatabaseClient<unknown>(dir.path("detail.db"), { readOnly: true })

		const nodeReader = new AddressKeyPointLookup(localAddressStatementRunner(nodeLookupDB), {
			country: "US",
			detail: localAddressStatementRunner(nodeDetailDB),
		})

		const browserReader = new AddressKeyPointLookup(stubRangeDatabase(browserLookupDB), {
			country: "US",
			detail: async () => stubRangeDatabase(browserDetailDB),
		})

		const queries: Array<Parameters<AddressPointLookup["find"]>[0]> = [
			// Multi-source ranking with placement and distance to resolved place.
			{
				street: "11th Avenue",
				number: "1140",
				postcode: "54304",
				locality: "Green Bay",
				near: { lat: 44.504, lon: -88.046 },
				bbox: null,
			},
			// Suffixed house-number fallback (`1140A` -> `1140`).
			{ street: "11th Ave", number: "1140A", postcode: "54304", bbox: null },
			// Grid house-number spacing fallback (`N3971` -> `n 3971`).
			{ street: "Sunny Slope Avenue", number: "N3971", postcode: "53011", bbox: null },
			// Postcode-less locality match.
			{ street: "Blanchard Street", number: "6840", locality: "Wauwatosa", bbox: null },
			// Unscoped region key constrained by locality bbox.
			{
				street: "Main Street",
				number: "10",
				bbox: { minLat: 43.3, maxLat: 43.6, minLon: -88.2, maxLon: -87.8 },
			},
			// Miss.
			{ street: "Main Street", number: "99999", postcode: "54304", bbox: null },
		]

		for (const query of queries) {
			const nodeAnswer = await nodeReader.find(query)
			const browserAnswer = await browserReader.find(query)

			expect(browserAnswer).toEqual(nodeAnswer)
		}

		// Verify the multi-source answer ranked usgov-nad first and exposed both candidates.
		const multi = await browserReader.find(queries[0]!)

		expect(multi?.source).toBe("usgov-nad")
		expect(multi?.candidates).toHaveLength(2)
		expect(multi?.candidates?.[0]?.chosen).toBe(true)
		expect(multi?.candidates?.[1]?.chosen).toBe(false)
		expect(multi?.sourceDisagreementM).toBeGreaterThan(50)

		// Street centroid parity.
		const centroidQuery = { street: "11th Ave", postcode: "54304" }

		expect(await browserReader.findStreetCentroid(centroidQuery)).toEqual(
			await nodeReader.findStreetCentroid(centroidQuery)
		)
	})

	test("maintains Node vs browser RangeDatabase parity on 220-unit MDU lookups, external_ids, and certified flags", async () => {
		await using dir = await temporaryDirectory("address-key-mdu-parity-")

		const mduRecords: AddressRecord[] = []

		for (let i = 1; i <= 220; i++) {
			mduRecords.push(
				fixtureRecord("700", "Tower Ave", "54304", "Green Bay", 44.51 + i * 0.00001, -88.05, {
					source: "os-addressbase:us",
					sourceRecordID: `UPRN-${i}`,
					unit: `Apt ${i}`,
					placement: "Structure - Rooftop",
					externalIDs: { uprn: `UPRN-${i}`, usrn: "USRN-700", toid: `TOID-${i}` },
					certified: 1,
				})
			)
		}

		mduRecords.push(
			fixtureRecord("700", "Tower Ave", "54304", "Green Bay", 44.51, -88.05, {
				source: "os-addressbase:us",
				sourceRecordID: "UPRN-BASE",
				unit: null,
				placement: "Structure - Rooftop",
				externalIDs: { uprn: "UPRN-BASE", usrn: "USRN-700", toid: "TOID-BASE" },
				certified: 1,
			})
		)

		await buildAddressLayer({
			records: stream(mduRecords),
			sources: new Map([["os-addressbase:us", { license: "CC0-1.0", authority: "Test Register" }]]),
			manifest: {
				name: "addresses-us-wi",
				version: "2026-12-21",
				tier: LayerTier.Private,
				license: "CC0-1.0",
				attribution: null,
				source: "os-addressbase:us",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using nodeLookupDB = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		using nodeDetailDB = new DatabaseClient<unknown>(dir.path("detail.db"), { readOnly: true })
		using browserLookupDB = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		using browserDetailDB = new DatabaseClient<unknown>(dir.path("detail.db"), { readOnly: true })

		const nodeReader = new AddressKeyPointLookup(localAddressStatementRunner(nodeLookupDB), {
			country: "US",
			detail: localAddressStatementRunner(nodeDetailDB),
		})

		const browserReader = new AddressKeyPointLookup(stubRangeDatabase(browserLookupDB), {
			country: "US",
			detail: async () => stubRangeDatabase(browserDetailDB),
		})

		const unit205Query = {
			street: "Tower Avenue",
			number: "700",
			unit: "Apt 205",
			postcode: "54304",
			bbox: null,
		}

		const node205 = await nodeReader.find(unit205Query)
		const browser205 = await browserReader.find(unit205Query)

		expect(browser205).toEqual(node205)

		expect(browser205).toMatchObject({
			sourceRecordID: "UPRN-205",
			externalIDs: { uprn: "UPRN-205", usrn: "USRN-700", toid: "TOID-205" },
			unitMatched: true,
			certified: true,
		})

		const missingUnitQuery = {
			street: "Tower Avenue",
			number: "700",
			unit: "Apt 999",
			postcode: "54304",
			bbox: null,
		}

		const nodeMissing = await nodeReader.find(missingUnitQuery)
		const browserMissing = await browserReader.find(missingUnitQuery)

		expect(browserMissing).toEqual(nodeMissing)

		expect(browserMissing).toMatchObject({
			sourceRecordID: "UPRN-BASE",
			externalIDs: { uprn: "UPRN-BASE", usrn: "USRN-700", toid: "TOID-BASE" },
			unitMatched: false,
			certified: true,
		})

		// resolveStreet forwards unit, externalIDs, sourceRecordID, unitMatched, and certified over RangeDatabase.
		const streetRes = await resolveStreet(
			{ street: "Tower Avenue", houseNumber: "700", unit: "Apt 205", postcode: "54304" },
			browserReader,
			null
		)

		expect(streetRes).toMatchObject({
			tier: "address_point",
			sourceRecordID: "UPRN-205",
			externalIDs: { uprn: "UPRN-205", usrn: "USRN-700", toid: "TOID-205" },
			unitMatched: true,
			certified: true,
		})
	})

	test("keeps zero detail.db opens on default single-hit resolveStreet and matches Node record parity when includeRecord is true", async () => {
		await using dir = await temporaryDirectory("address-key-record-parity-")

		await buildAddressLayer({
			records: stream([
				fixtureRecord("15860", "Northeast ONE MICROSOFT Way", "98052", "Redmond", 47.640115, -122.128886, {
					source: "usgov-nad",
					sourceRecordID: "NAD-1197343",
					placement: "Structure - Rooftop",
					authority: "co.king.wa.us",
				}),
			]),
			sources: new Map([["usgov-nad", { license: "LicenseRef-USGov-Public-Domain", authority: "co.king.wa.us" }]]),
			manifest: {
				name: "addresses-us-wa",
				version: "2026-12-21",
				tier: LayerTier.Shipped,
				license: "LicenseRef-USGov-Public-Domain",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		using nodeLookupDB = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		using nodeDetailDB = new DatabaseClient<unknown>(dir.path("detail.db"), { readOnly: true })
		using browserLookupDB = new DatabaseClient<unknown>(dir.path("lookup.db"), { readOnly: true })
		using browserDetailDB = new DatabaseClient<unknown>(dir.path("detail.db"), { readOnly: true })

		const browserDetailOpenSpy = vi.fn(async () => stubRangeDatabase(browserDetailDB))

		const nodeReader = new AddressKeyPointLookup(localAddressStatementRunner(nodeLookupDB), {
			country: "US",
			detail: localAddressStatementRunner(nodeDetailDB),
		})

		const browserReader = new AddressKeyPointLookup(stubRangeDatabase(browserLookupDB), {
			country: "US",
			detail: browserDetailOpenSpy,
		})

		// Default resolveStreet leaves includeRecord unset -> zero detail.db opens.
		const defaultRes = await resolveStreet(
			{ street: "NE ONE MICROSOFT WAY", houseNumber: "15860", locality: "Redmond" },
			browserReader,
			null
		)

		expect(defaultRes?.tier).toBe("address_point")
		expect(defaultRes?.record).toBeUndefined()
		expect(browserDetailOpenSpy).toHaveBeenCalledTimes(0)

		// With includeRecord: true, browser RangeDatabase matches Node DatabaseClient record byte-for-byte.
		const nodeHit = await nodeReader.find({
			street: "NE ONE MICROWSOFT",
			number: "15860",
			locality: "Redmond",
			bbox: null,
			includeRecord: true,
		})

		const browserRes = await resolveStreet(
			{ street: "NE ONE MICROWSOFT", houseNumber: "15860", locality: "Redmond", includeRecord: true },
			browserReader,
			null
		)

		expect(browserDetailOpenSpy).toHaveBeenCalledTimes(1)
		expect(browserRes?.record).toEqual(nodeHit?.record)
		expect(browserRes?.streetMatch).toBe("fuzzy-edit1")
	})
})

describe("HTTPVFSInterpolator", () => {
	test("interpolates a house number within a segment range", async () => {
		const lk = new HTTPVFSInterpolator(stubRangeDatabase(interpDB()))
		const hit = await lk.find({ street: "Main St", number: "150", postcode: "10001" }) // even, mid-range

		expect(hit?.interpolated).toBe(true)
		expect(hit?.method).toBe("range_interpolation")
		expect(hit?.parityMatched).toBe(true)
		expect(hit?.source).toBe("tiger:edges")
		expect(hit?.release).toBe("TIGER2023")
		// 150 is the midpoint of 100..200 → ~halfway along the polyline (lon ~ -73.985)
		expect(hit!.lon).toBeGreaterThan(-73.99)
		expect(hit!.lon).toBeLessThan(-73.98)
		expect(hit!.uncertaintyM).toBeGreaterThan(0)
	})

	test("reads source and release from layer_manifest when present", async () => {
		const withManifest = db((d) => {
			d.exec(
				"CREATE TABLE street_segment(street_norm TEXT, from_hn INTEGER, to_hn INTEGER, min_hn INTEGER, max_hn INTEGER, parity TEXT, postcode TEXT, geometry TEXT, source TEXT, release TEXT)"
			)

			d.exec("CREATE TABLE layer_manifest(source TEXT, version TEXT)")
			d.prepare("INSERT INTO layer_manifest VALUES(?, ?)").run("statcan:nrn", "2026-11")

			d.prepare("INSERT INTO street_segment VALUES(?,?,?,?,?,?,?,?,?,?)").run(
				"queen street",
				10,
				50,
				10,
				50,
				"even",
				"M5V",
				stringifyJSON([
					[-79.39, 43.65],
					[-79.38, 43.65],
				]),
				"",
				""
			)
		})

		const lk = new HTTPVFSInterpolator(stubRangeDatabase(withManifest))
		const hit = await lk.find({ street: "Queen St", number: "30", postcode: "M5V" })

		expect(hit).toMatchObject({
			interpolated: true,
			method: "range_interpolation",
			source: "statcan:nrn",
			release: "2026-11",
		})
	})

	test("rejects non-numeric house numbers and tableless extracts", async () => {
		const lk = new HTTPVFSInterpolator(stubRangeDatabase(interpDB()))

		await expect(lk.find({ street: "Main St", number: "12B", postcode: "10001" })).resolves.toBeNull()

		const empty = new HTTPVFSInterpolator(stubRangeDatabase(db((d) => d.exec("CREATE TABLE _x(a)"))))

		await expect(empty.find({ street: "Main St", number: "150", postcode: "10001" })).resolves.toBeNull()
	})
})

describe("resolveStreet", () => {
	const situsHit: Pick<AddressPointLookup, "find"> = {
		find: async () => ({
			lat: 1,
			lon: 2,
			source: "usgov-nad",
			release: "2026-11-21",
			localityNorm: null,
			postcode: "10001",
			sourceDisagreementM: null,
		}),
	}

	const situsMiss: Pick<AddressPointLookup, "find"> = { find: async () => null }
	const interpHit = { find: async () => ({ lat: 3, lon: 4, uncertaintyM: 100, source: "tiger:edges" }) }
	const interpMiss = { find: async () => null }

	test("situs wins with a 10 m floor", async () => {
		const r = await resolveStreet(
			{ street: "Main St", houseNumber: "100", postcode: "10001", locality: "NYC" },
			situsHit,
			interpHit
		)

		expect(r).toEqual({
			lat: 1,
			lon: 2,
			tier: "address_point",
			uncertaintyM: 10,
			source: "usgov-nad",
			sourceDisagreementM: null,
		})
	})

	test("retries ancestor localities bounded by the resolved locality extent when the stated locality misses", async () => {
		const situs: Pick<AddressPointLookup, "find"> = {
			find: async (q) =>
				q.locality === "New York"
					? {
							lat: 40.71,
							lon: -73.95,
							source: "usgov-nad",
							release: "2026-11-21",
							localityNorm: null,
							postcode: null,
						}
					: null,
		}

		const inside = await resolveStreet(
			{
				street: "Bedford Ave",
				houseNumber: "100",
				locality: "Brooklyn",
				ancestorLocalities: ["New York"],
				extent: { minLat: 40.57, maxLat: 40.74, minLon: -74.05, maxLon: -73.83 },
			},
			situs,
			interpMiss
		)

		expect(inside).toMatchObject({ lat: 40.71, lon: -73.95, tier: "address_point" })

		const outside = await resolveStreet(
			{
				street: "Bedford Ave",
				houseNumber: "100",
				locality: "Brooklyn",
				ancestorLocalities: ["New York"],
				extent: { minLat: 41, maxLat: 41.2, minLon: -74, maxLon: -73.8 },
			},
			situs,
			interpMiss
		)

		expect(outside).toBeNull()
	})

	test("falls back to interp with the calibrated radius", async () => {
		const r = await resolveStreet(
			{ street: "Main St", houseNumber: "150", postcode: "10001", locality: "NYC" },
			situsMiss,
			interpHit,
			1.5
		)

		expect(r).toEqual({ lat: 3, lon: 4, tier: "interpolated", uncertaintyM: 150, source: "tiger:edges" })
	})

	test("returns null when both tiers miss, or when there's no street/number", async () => {
		await expect(
			resolveStreet(
				{ street: "Main St", houseNumber: "150", postcode: "10001", locality: "NYC" },
				situsMiss,
				interpMiss
			)
		).resolves.toBeNull()

		await expect(
			resolveStreet({ street: null, houseNumber: "150", postcode: "10001", locality: "NYC" }, situsHit, interpHit)
		).resolves.toBeNull()

		await expect(
			resolveStreet({ street: "Main St", houseNumber: "", postcode: "10001", locality: "NYC" }, situsHit, interpHit)
		).resolves.toBeNull()
	})
})
