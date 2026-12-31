// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { R2Bucket } from "@cloudflare/workers-types"
import { OSM_RELEASE, osmAddressLayerManifestKey, osmAddressLayerObjectKey } from "@mailwoman/browser-runtime/resources"
import { CORROBORATION_STATUS } from "@mailwoman/core/geocode"
import { WORK_BUDGET_WORKER_DEFAULT } from "@mailwoman/core/resolver/work-budget"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { AutocompleteRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/autocomplete"
import { LandmarkSource } from "@mailwoman/resolver-wof-wasm/remote/landmark"
import type { StreetRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/street"
import { createExecutionContext } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, describe, expect, test, vi } from "vitest"

import GazetteerWorker from "#index"
import { createWorkerWorkBudget } from "#policy"
import {
	candidateDatabaseKey,
	createGazetteerScope,
	GazetteerServices,
	type GazetteerWorkerEnv,
	LANDMARK_DATABASE_KEY,
	OSM_PLACES_DATABASE_KEY,
	OSM_POI_DATABASE_KEY,
	OSM_STREET_TABLE_KEY,
	polygonsDatabaseKey,
	STREET_INDEX_KEY,
} from "#services"

const bytes = (base64: string) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
const US_VERSION = "2026-12-03"
const LOOKUP_PATH = `addresses/us-wi/${US_VERSION}/lookup.db`
const DETAIL_PATH = `addresses/us-wi/${US_VERSION}/detail.db`
const GB_STREET_MANIFEST_KEY = "mailwoman/streets/gb/2026-11-07b/manifest.json"
const GB_STREET_DB_KEY = "mailwoman/streets/gb/2026-11-07b/streets.db"

function makeSpyBucket(backing: R2Bucket): { bucket: R2Bucket; reads: ReturnType<typeof vi.fn> } {
	const reads = vi.fn()

	const bucket = new Proxy(backing, {
		get(target, prop) {
			if (prop === "get") {
				return (key: string, options?: Parameters<R2Bucket["get"]>[1]) => {
					reads("get", key)

					return target.get(key, options)
				}
			}

			if (prop === "head") {
				return (key: string) => {
					reads("head", key)

					return target.head(key)
				}
			}

			const value = Reflect.get(target, prop)

			return typeof value === "function" ? value.bind(target) : value
		},
	})

	return { bucket, reads }
}

beforeAll(async () => {
	await env.PUBLIC_BUCKET.put(candidateDatabaseKey(), bytes(env.CANDIDATE_FIXTURE_BASE64))
	await env.PUBLIC_BUCKET.put(polygonsDatabaseKey(), bytes(env.POLYGONS_FIXTURE_BASE64))
	await env.PUBLIC_BUCKET.put(LANDMARK_DATABASE_KEY, bytes(env.LANDMARK_FIXTURE_BASE64))
	await env.OSM_PLACES_BUCKET.put(OSM_PLACES_DATABASE_KEY, bytes(env.OSM_PLACES_FIXTURE_BASE64))
	await env.OSM_PLACES_BUCKET.put(OSM_STREET_TABLE_KEY, bytes(env.OSM_STREET_FIXTURE_BASE64))
	await env.OSM_PLACES_BUCKET.put(OSM_POI_DATABASE_KEY, bytes(env.OSM_POI_FIXTURE_BASE64))

	await env.PUBLIC_BUCKET.put(
		STREET_INDEX_KEY,
		stringifyJSON({
			schemaVersion: 1,
			updatedAt: "2026-12-10T00:00:00Z",
			countries: {
				GB: {
					version: "2026-11-07b",
					manifest: "streets/gb/2026-11-07b/manifest.json",
					bbox: { minLat: 49.8, maxLat: 60.9, minLon: -8.6, maxLon: 1.8 },
				},
			},
		})
	)

	await env.PUBLIC_BUCKET.put(
		GB_STREET_MANIFEST_KEY,
		stringifyJSON({
			schemaVersion: 1,
			country: "GB",
			version: "2026-11-07b",
			source: "os-open-roads:gb",
			release: "2026-11-07b",
			license: "OGL-UK-3.0",
			attribution: "Contains OS data © Crown copyright and database right 2026",
			epistemicStatus: "designated",
			capabilities: ["streets", "crossings"],
			regions: [
				{
					region: "gb",
					subdivision: null,
					bbox: { minLat: 49.8, maxLat: 60.9, minLon: -8.6, maxLon: 1.8 },
					file: { path: "streets/gb/2026-11-07b/streets.db" },
				},
			],
		})
	)

	await env.PUBLIC_BUCKET.put(GB_STREET_DB_KEY, bytes(env.STREET_FIXTURE_BASE64))

	await env.PUBLIC_BUCKET.put(
		"mailwoman/addresses/index.json",
		stringifyJSON({
			schemaVersion: 1,
			updatedAt: "2026-12-10T00:00:00Z",
			countries: {
				US: {
					version: US_VERSION,
					manifest: `addresses/us/${US_VERSION}/manifest.json`,
					bbox: { minLat: 42.49, maxLat: 47.08, minLon: -92.89, maxLon: -86.25 },
				},
			},
		})
	)

	await env.PUBLIC_BUCKET.put(
		`mailwoman/addresses/us/${US_VERSION}/manifest.json`,
		stringifyJSON({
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
		})
	)

	await env.PUBLIC_BUCKET.put(`mailwoman/${LOOKUP_PATH}`, bytes(env.ADDRESS_LOOKUP_FIXTURE_BASE64))
	await env.PUBLIC_BUCKET.put(`mailwoman/${DETAIL_PATH}`, bytes(env.ADDRESS_DETAIL_FIXTURE_BASE64))

	await env.OSM_PLACES_BUCKET.put(
		osmAddressLayerManifestKey("DE", OSM_RELEASE),
		stringifyJSON({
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
		})
	)

	await env.OSM_PLACES_BUCKET.put(
		osmAddressLayerObjectKey("de/lookup.db", OSM_RELEASE),
		bytes(env.OSM_DE_ADDRESS_LOOKUP_FIXTURE_BASE64)
	)

	await env.OSM_PLACES_BUCKET.put(
		osmAddressLayerObjectKey("de/detail.db", OSM_RELEASE),
		bytes(env.OSM_DE_ADDRESS_DETAIL_FIXTURE_BASE64)
	)
})

describe("MAILWOMAN_DATA_POLICY enforcement across gazetteer-worker HTTP and RPC paths", () => {
	for (const policy of ["no-share-alike", "strict"] as const) {
		test(`never reads OSM_PLACES_BUCKET or returns OSM sources under MAILWOMAN_DATA_POLICY=${policy}`, async () => {
			const { bucket: spyOSMBucket, reads: osmReads } = makeSpyBucket(env.OSM_PLACES_BUCKET)

			const workerEnv: GazetteerWorkerEnv = {
				PUBLIC_BUCKET: env.PUBLIC_BUCKET,
				OSM_PLACES_BUCKET: spyOSMBucket,
				MAILWOMAN_DATA_POLICY: policy,
			}

			const worker = new GazetteerWorker(createExecutionContext(), workerEnv)

			// 1. Address points RPC: US-WI answers with register_only and DE returns null.
			const usHit = await worker.findAddressPoint({
				country: "US",
				subdivision: "US-WI",
				street: "11th Ave",
				number: "1140",
				postcode: "54304",
				locality: "Green Bay",
				corroborate: true,
				bbox: null,
			})

			expect(usHit?.source).toBe("usgov-nad")
			expect(usHit?.corroboration?.status).toBe(CORROBORATION_STATUS.RegisterOnly)
			expect(usHit?.corroboration?.secondary).toBeNull()

			const deHit = await worker.findAddressPoint({
				country: "DE",
				street: "Friedrichstraße",
				number: "100",
				postcode: "10117",
				locality: "Berlin",
				bbox: null,
			})

			expect(deHit).toBeNull()

			await expect(
				worker.findAddressPoint({
					country: "US",
					subdivision: "US-WI",
					street: "11th Ave",
					number: "1140",
					sourceOrder: "osm-first",
					bbox: null,
				})
			).rejects.toThrow(/MAILWOMAN_DATA_POLICY refuses share-alike/u)

			// 2. Landmarks RPC and HTTP: Wikidata answers, OSM returns [] on RPC and 403 on HTTP.
			const wikidataRPC = await worker.findLandmarks("Central Park", LandmarkSource.Wikidata)

			expect(wikidataRPC.map((hit) => hit.qid)).toEqual(["Q160409"])

			const osmLandmarksRPC = await worker.findLandmarks("Piedmont Park", LandmarkSource.OpenStreetMap)

			expect(osmLandmarksRPC).toEqual([])

			const wikidataHTTP = await worker.fetch(
				new Request("https://places.invalid/v1/landmarks?name=Central%20Park&source=wikidata")
			)

			expect(wikidataHTTP.status).toBe(200)

			const osmLandmarksHTTP = await worker.fetch(
				new Request("https://places.invalid/v1/landmarks?name=Piedmont%20Park&source=openstreetmap")
			)

			expect(osmLandmarksHTTP.status).toBe(403)
			expect(osmLandmarksHTTP.headers.get("X-Data-Attribution")).toBeNull()
			expect(osmLandmarksHTTP.headers.get("Access-Control-Allow-Origin")).toBe("*")

			// 3. Streets and crossings RPC/HTTP: GB answers, LU returns empty, osm-first throws.
			const gbStreetsRPC = await worker.findStreets({ street: "High Street", country: "GB", places: [85_786_019] })

			expect(gbStreetsRPC.source).toBe("os-open-roads:gb")
			expect(gbStreetsRPC.hits).toHaveLength(1)

			const luStreetsRPC = await worker.findStreets({ street: "Grand-Rue", country: "LU", places: [101_811_727] })

			expect(luStreetsRPC.hits).toEqual([])
			expect(luStreetsRPC.source).toBeNull()

			const luCrossingsRPC = await worker.findCrossings({
				first: "Grand-Rue",
				second: "Rue de la Poste",
				country: "LU",
				places: [101_811_727],
			})

			expect(luCrossingsRPC.hits).toEqual([])
			expect(luCrossingsRPC.source).toBeNull()

			await expect(
				worker.findStreets({
					street: "High Street",
					country: "GB",
					places: [85_786_019],
					sourceOrder: "osm-first",
				})
			).rejects.toThrow(/MAILWOMAN_DATA_POLICY refuses share-alike/u)

			const luStreetsHTTP = await worker.fetch(
				new Request("https://places.invalid/v1/streets?street=Grand-Rue&place=101811727&country=LU")
			)

			expect(luStreetsHTTP.status).toBe(200)
			expect(luStreetsHTTP.headers.get("X-Data-Attribution")).toBeNull()
			expect(((await luStreetsHTTP.json()) as StreetRouteResponse<unknown>).hits).toEqual([])

			const osmFirstStreetsHTTP = await worker.fetch(
				new Request(
					"https://places.invalid/v1/streets?street=High%20Street&place=85786019&country=GB&sourceOrder=osm-first"
				)
			)

			expect(osmFirstStreetsHTTP.status).toBe(403)
			expect(osmFirstStreetsHTTP.headers.get("X-Data-Attribution")).toBeNull()

			// 4. POIs RPC and HTTP: refused under share-alike policy.
			await expect(worker.findPOIs({ name: "Hotel Wemperhardt" })).rejects.toThrow(
				/MAILWOMAN_DATA_POLICY refuses share-alike/u
			)

			const poisHTTP = await worker.fetch(new Request("https://places.invalid/v1/pois?name=Hotel%20Wemperhardt"))

			expect(poisHTTP.status).toBe(403)
			expect(poisHTTP.headers.get("X-Data-Attribution")).toBeNull()
			expect(poisHTTP.headers.get("Access-Control-Allow-Origin")).toBe("*")

			// 5. Autocomplete RPC and HTTP: omits OSM POIs and rejects osm-first.
			const autoHTTP = await worker.fetch(
				new Request("https://places.invalid/v1/autocomplete?q=prospect+park&limit=6&near=51.4369,-0.1792&zoom=13")
			)

			expect(autoHTTP.status).toBe(200)
			expect(autoHTTP.headers.get("X-Data-Attribution")).toBeNull()

			const autoBody = (await autoHTTP.json()) as AutocompleteRouteResponse

			expect(autoBody.suggestions.some((item) => item.source === "openstreetmap")).toBe(false)

			const autoOSMFirstHTTP = await worker.fetch(
				new Request("https://places.invalid/v1/autocomplete?q=spring&sourceOrder=osm-first")
			)

			expect(autoOSMFirstHTTP.status).toBe(403)

			// Zero reads touched OSM_PLACES_BUCKET across every HTTP and RPC call above.
			expect(osmReads).not.toHaveBeenCalled()
		})
	}

	test("rejects unrecognized MAILWOMAN_DATA_POLICY tokens with 500 on HTTP and throws on RPC", async () => {
		const worker = new GazetteerWorker(createExecutionContext(), {
			PUBLIC_BUCKET: env.PUBLIC_BUCKET,
			OSM_PLACES_BUCKET: env.OSM_PLACES_BUCKET,
			MAILWOMAN_DATA_POLICY: "copyleft-invalid",
		})

		const httpRes = await worker.fetch(new Request("https://places.invalid/v1/pois?name=Hotel%20Wemperhardt"))

		expect(httpRes.status).toBe(500)
		expect(httpRes.headers.get("Access-Control-Allow-Origin")).toBe("*")
		await expect(httpRes.text()).resolves.toMatch(/unknown data policy "copyleft-invalid"/u)

		await expect(worker.findLandmarks("Central Park", LandmarkSource.Wikidata)).rejects.toThrow(
			/unknown data policy "copyleft-invalid"/u
		)

		await expect(
			worker.findAddressPoint({ country: "US", subdivision: "US-WI", street: "11th Ave", number: "1140", bbox: null })
		).rejects.toThrow(/unknown data policy "copyleft-invalid"/u)
	})

	test("applies WORK_BUDGET_WORKER_DEFAULT in createWorkerWorkBudget and completes normal lookups without truncation", async () => {
		const budget = createWorkerWorkBudget()

		expect(budget.limits).toEqual(WORK_BUDGET_WORKER_DEFAULT)

		const scope = createGazetteerScope(
			{
				PUBLIC_BUCKET: env.PUBLIC_BUCKET,
				OSM_PLACES_BUCKET: env.OSM_PLACES_BUCKET,
			},
			{ budget }
		)

		const lookup = await scope.resolve(GazetteerServices.candidateLookup)
		const hits = await lookup.findPlace({ text: "springfield", placetype: "locality", limit: 5 })

		expect(hits.length).toBeGreaterThan(0)
		expect(budget.snapshot().rangeFetches).toBeGreaterThan(0)
		expect(budget.snapshot().budgetTruncated).toBe(false)
	})
})
