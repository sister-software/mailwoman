// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OSM_RELEASE, osmAddressLayerManifestKey, osmAddressLayerObjectKey } from "@mailwoman/browser-runtime/resources"
import { CORROBORATION_STATUS } from "@mailwoman/core/geocode"
import { WORK_BUDGET_WORKER_DEFAULT, WorkBudgetTracker } from "@mailwoman/core/resolver"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { env, exports } from "cloudflare:workers"
import { beforeAll, describe, expect, test } from "vitest"

const bytes = (base64: string) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
const US_VERSION = "2026-12-03"
const LOOKUP_PATH = `addresses/us-wi/${US_VERSION}/lookup.db`
const DETAIL_PATH = `addresses/us-wi/${US_VERSION}/detail.db`

beforeAll(async () => {
	const index = {
		schemaVersion: 1,
		updatedAt: "2026-12-10T00:00:00Z",
		countries: {
			US: {
				version: US_VERSION,
				manifest: `addresses/us/${US_VERSION}/manifest.json`,
				bbox: { minLat: 42.49, maxLat: 47.08, minLon: -92.89, maxLon: -86.25 },
			},
		},
	}

	const manifest = {
		country: "US",
		version: US_VERSION,
		splitRows: 10_000_000,
		regions: [
			{
				region: "us-wi",
				subdivision: "US-WI",
				records: 3,
				lookup: { path: LOOKUP_PATH, bytes: 0, sha256: "test" },
				detail: { path: DETAIL_PATH, bytes: 0, sha256: "test" },
				bbox: { minLat: 42.49, maxLat: 47.08, minLon: -92.89, maxLon: -86.25 },
			},
		],
	}

	await env.PUBLIC_BUCKET.put("mailwoman/addresses/index.json", stringifyJSON(index))
	await env.PUBLIC_BUCKET.put(`mailwoman/addresses/us/${US_VERSION}/manifest.json`, stringifyJSON(manifest))
	await env.PUBLIC_BUCKET.put(`mailwoman/${LOOKUP_PATH}`, bytes(env.ADDRESS_LOOKUP_FIXTURE_BASE64))
	await env.PUBLIC_BUCKET.put(`mailwoman/${DETAIL_PATH}`, bytes(env.ADDRESS_DETAIL_FIXTURE_BASE64))

	const deManifest = {
		country: "DE",
		version: OSM_RELEASE,
		splitRows: 100_000_000,
		regions: [
			{
				region: "de",
				subdivision: null,
				records: 2,
				lookup: { path: "de/lookup.db", bytes: 0, sha256: "test" },
				detail: { path: "de/detail.db", bytes: 0, sha256: "test" },
			},
		],
	}

	await env.OSM_PLACES_BUCKET.put(osmAddressLayerManifestKey("DE", OSM_RELEASE), stringifyJSON(deManifest))

	await env.OSM_PLACES_BUCKET.put(
		osmAddressLayerObjectKey("de/lookup.db", OSM_RELEASE),
		bytes(env.OSM_DE_ADDRESS_LOOKUP_FIXTURE_BASE64)
	)

	await env.OSM_PLACES_BUCKET.put(
		osmAddressLayerObjectKey("de/detail.db", OSM_RELEASE),
		bytes(env.OSM_DE_ADDRESS_DETAIL_FIXTURE_BASE64)
	)

	const usOSMManifest = {
		country: "US",
		version: OSM_RELEASE,
		splitRows: 100_000_000,
		regions: [
			{
				region: "us",
				subdivision: null,
				records: 2,
				lookup: { path: "us/lookup.db", bytes: 0, sha256: "test" },
				detail: { path: "us/detail.db", bytes: 0, sha256: "test" },
			},
		],
	}

	await env.OSM_PLACES_BUCKET.put(osmAddressLayerManifestKey("US", OSM_RELEASE), stringifyJSON(usOSMManifest))

	await env.OSM_PLACES_BUCKET.put(
		osmAddressLayerObjectKey("us/lookup.db", OSM_RELEASE),
		bytes(env.OSM_US_ADDRESS_LOOKUP_FIXTURE_BASE64)
	)

	await env.OSM_PLACES_BUCKET.put(
		osmAddressLayerObjectKey("us/detail.db", OSM_RELEASE),
		bytes(env.OSM_US_ADDRESS_DETAIL_FIXTURE_BASE64)
	)
})

describe("GazetteerWorker.findAddressPoint over R2Database", () => {
	test("performs zero detail.db R2 requests on default single-hit lookups and populates record parity when includeRecord is true", async () => {
		const expected = parseJSONStrict<unknown[]>(env.ADDRESS_EXPECTED_JSON)

		const statsBefore = await exports.default.readAddressPointDetailStats()

		expect(statsBefore).toEqual({ openedDatabases: 0, requests: 0, bytes: 0 })

		const defaultSingle = await exports.default.findAddressPoint({
			country: "US",
			subdivision: "US-WI",
			street: "Blanchard Street",
			number: "6840",
			locality: "Wauwatosa",
			near: { lat: 43.05, lon: -88 },
			bbox: null,
		})

		expect(defaultSingle?.lat).toBeCloseTo(43.0508, 4)
		expect(defaultSingle?.record).toBeUndefined()

		// Zero detail.db opens, zero R2 range requests, zero bytes read on default single-hit lookup.
		const statsAfterDefault = await exports.default.readAddressPointDetailStats()

		expect(statsAfterDefault).toEqual({ openedDatabases: 0, requests: 0, bytes: 0 })

		// With includeRecord: true, opens detail.db and returns the exact canonical record matching Node.
		const withRecord = await exports.default.findAddressPoint({
			country: "US",
			subdivision: "US-WI",
			street: "Blanchard Street",
			number: "6840",
			locality: "Wauwatosa",
			near: { lat: 43.05, lon: -88 },
			bbox: null,
			includeRecord: true,
		})

		expect(withRecord).toEqual(expected[5])

		expect(withRecord?.record).toMatchObject({
			streetRaw: "Blanchard St",
			number: "6840",
			locality: "Wauwatosa",
			source: "usgov-nad",
			sourceTextDisagreement: false,
		})

		const statsAfterRecord = await exports.default.readAddressPointDetailStats()

		expect(statsAfterRecord.openedDatabases).toBeGreaterThanOrEqual(1)
		expect(statsAfterRecord.requests).toBeGreaterThanOrEqual(1)
		expect(statsAfterRecord.bytes).toBeGreaterThan(0)
	})

	test("answers identically to Node DatabaseClient on the same address-layer fixture", async () => {
		const expected = parseJSONStrict<unknown[]>(env.ADDRESS_EXPECTED_JSON)

		const queries = [
			{
				country: "US",
				subdivision: "US-WI",
				street: "11th Avenue",
				number: "1140",
				postcode: "54304",
				locality: "Green Bay",
				near: { lat: 44.504, lon: -88.046 },
				bbox: null,
			},
			{
				country: "US",
				subdivision: "US-WI",
				street: "11th Ave",
				number: "1140A",
				postcode: "54304",
				bbox: null,
			},
			{
				country: "US",
				subdivision: null,
				street: "Blanchard Street",
				number: "6840",
				locality: "Wauwatosa",
				// Selects us-wi from manifest bbox when no subdivision is given.
				near: { lat: 43.05, lon: -88 },
				bbox: null,
			},
			{
				country: "US",
				subdivision: "US-WI",
				street: "Tower Avenue",
				number: "700",
				unit: "Apt 205",
				postcode: "54304",
				bbox: null,
			},
			{
				country: "US",
				subdivision: "US-WI",
				street: "Tower Avenue",
				number: "700",
				unit: "Apt 999",
				postcode: "54304",
				bbox: null,
			},
		]

		for (let i = 0; i < queries.length; i++) {
			const actual = await exports.default.findAddressPoint(queries[i]!)

			expect(actual).toEqual(expected[i])
		}

		const exactUnit = await exports.default.findAddressPoint(queries[3]!)

		expect(exactUnit).toMatchObject({
			sourceRecordID: "UPRN-205",
			externalIDs: { uprn: "UPRN-205", usrn: "USRN-700", toid: "TOID-205" },
			unitMatched: true,
			certified: true,
		})

		const missingUnit = await exports.default.findAddressPoint(queries[4]!)

		expect(missingUnit).toMatchObject({
			sourceRecordID: "UPRN-BASE",
			externalIDs: { uprn: "UPRN-BASE", usrn: "USRN-700", toid: "TOID-BASE" },
			unitMatched: false,
			certified: true,
		})

		// Returns null for an uncovered region or country with no manifest.
		await expect(
			exports.default.findAddressPoint({
				country: "US",
				subdivision: "US-TX",
				street: "Congress Ave",
				number: "100",
				bbox: null,
			})
		).resolves.toBeNull()

		await expect(
			exports.default.findAddressPoint({
				country: "ZZ",
				street: "Main St",
				number: "1",
				bbox: null,
			})
		).resolves.toBeNull()
	})

	test("falls through to OSM_PLACES_BUCKET for countries lacking permissive layers via postcode and key_place", async () => {
		const byPostcode = await exports.default.findAddressPoint({
			country: "DE",
			street: "Friedrichstraße",
			number: "100",
			postcode: "10117",
			locality: "Berlin",
			bbox: null,
		})

		expect(byPostcode).toMatchObject({
			lat: 52.5208,
			lon: 13.3883,
			source: "openstreetmap:de",
			release: OSM_RELEASE,
		})

		expect(byPostcode?.corroboration).toBeUndefined()

		// A point without addr:postcode or addr:city answers through key_place using resolved WOF placeIDs.
		const byPlaceID = await exports.default.findAddressPoint({
			country: "DE",
			street: "Pariser Platz",
			number: "1",
			placeIDs: [101_748_779],
			bbox: null,
		})

		expect(byPlaceID).toMatchObject({
			lat: 52.5163,
			lon: 13.3777,
			source: "openstreetmap:de",
			release: OSM_RELEASE,
		})
	})

	test("honors sourceOrder and corroboration across PUBLIC_BUCKET and OSM_PLACES_BUCKET", async () => {
		const corroborated = await exports.default.findAddressPoint({
			country: "US",
			subdivision: "US-WI",
			street: "11th Ave",
			number: "1140",
			postcode: "54304",
			locality: "Green Bay",
			corroborate: true,
			bbox: null,
		})

		expect(corroborated).toMatchObject({
			source: "usgov-nad",
			lat: 44.5042,
			lon: -88.0468,
			corroboration: {
				status: CORROBORATION_STATUS.Corroborated,
				primary: { source: { source: "usgov-nad" }, epistemic_status: "designated" },
				secondary: { source: { source: "openstreetmap:us", release: OSM_RELEASE }, epistemic_status: "observed" },
			},
		})

		const disputedOSMFirst = await exports.default.findAddressPoint({
			country: "US",
			subdivision: "US-WI",
			street: "Blanchard St",
			number: "6840",
			locality: "Wauwatosa",
			sourceOrder: "osm-first",
			bbox: null,
		})

		expect(disputedOSMFirst).toMatchObject({
			source: "usgov-nad",
			lat: 43.0508,
			lon: -88.001,
			corroboration: {
				status: CORROBORATION_STATUS.Disputed,
				primary: { source: { source: "usgov-nad" } },
				secondary: { source: { source: "openstreetmap:us", release: OSM_RELEASE } },
			},
		})

		const strictOSM = await exports.default.findAddressPoint({
			country: "US",
			subdivision: "US-WI",
			street: "Blanchard St",
			number: "6840",
			locality: "Wauwatosa",
			sourceOrder: "osm-first-strict",
			bbox: null,
		})

		expect(strictOSM).toMatchObject({
			source: "openstreetmap:us",
			release: OSM_RELEASE,
			lat: 43.0538,
			lon: -88.001,
			corroboration: {
				status: CORROBORATION_STATUS.Disputed,
				primary: { source: { source: "openstreetmap:us", release: OSM_RELEASE } },
				secondary: { source: { source: "usgov-nad" } },
			},
		})

		const observedOnly = await exports.default.findAddressPoint({
			country: "DE",
			street: "Friedrichstraße",
			number: "100",
			postcode: "10117",
			sourceOrder: "osm-first",
			bbox: null,
		})

		expect(observedOnly).toMatchObject({
			source: "openstreetmap:de",
			release: OSM_RELEASE,
			corroboration: {
				status: CORROBORATION_STATUS.ObservedOnly,
				secondary: null,
			},
		})
	})

	test("charges one fallback pass on public-to-OSM fallback without inner lookup double-charging", async () => {
		const { R2AddressPointReader } = await import("#address-points")
		const budget = new WorkBudgetTracker(WORK_BUDGET_WORKER_DEFAULT)

		const reader = new R2AddressPointReader(env.PUBLIC_BUCKET, {
			osmBucket: env.OSM_PLACES_BUCKET,
			databaseOptions: { budget },
		})

		// Public register misses Friedrichstrasse 100 in DE.
		// OSM fallback recovers it in one pass.
		const hit = await reader.find({
			country: "DE",
			street: "Friedrichstraße",
			number: "100",
			postcode: "10117",
			bbox: null,
			budget,
		})

		expect(hit).toMatchObject({
			source: "openstreetmap:de",
			release: OSM_RELEASE,
		})

		expect(budget.snapshot().fallbackPasses).toBe(1)
		expect(budget.snapshot().budgetTruncated).toBe(false)
		expect(budget.snapshot().firstDeniedOperation).toBeNull()

		// When a caller already owns the fallback pass, public-to-OSM fallback doesn't charge another pass.
		const sharedBudget = new WorkBudgetTracker({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 32,
			maxFallbackPasses: 1,
		})

		expect(sharedBudget.allowFallbackPass()).toBe(true)

		const sharedHit = await reader.find({
			country: "DE",
			street: "Friedrichstraße",
			number: "100",
			postcode: "10117",
			bbox: null,
			budget: sharedBudget,
			fallbackPassOwned: true,
		})

		expect(sharedHit).toMatchObject({ source: "openstreetmap:de" })
		expect(sharedBudget.snapshot().fallbackPasses).toBe(1)
		expect(sharedBudget.snapshot().budgetTruncated).toBe(false)
	})
})
