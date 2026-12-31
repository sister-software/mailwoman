// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OSM_RELEASE } from "@mailwoman/browser-runtime/resources"
import { OPENSTREETMAP_CREDIT } from "@mailwoman/core/geocode"
import { OVERTURE_POSTAL_ID_BASE } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { AutocompleteRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/autocomplete"
import type { PlaceGeometryRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/geometry"
import type { POIRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/poi"
import type { StreetRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/street"
import { createExecutionContext } from "cloudflare:test"
import { env, exports } from "cloudflare:workers"
import { beforeAll, describe, expect, test, vi } from "vitest"

import GazetteerWorker from "#index"
import {
	candidateDatabaseKey,
	type GazetteerRequestLimiter,
	type GazetteerWorkerEnv,
	LANDMARK_DATABASE_KEY,
	OSM_PLACES_DATABASE_KEY,
	OSM_POI_DATABASE_KEY,
	OSM_STREET_TABLE_KEY,
	polygonsDatabaseKey,
	STREET_INDEX_KEY,
} from "#services"

const bytes = (base64: string) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))

const GB_STREET_MANIFEST_KEY = "mailwoman/streets/gb/2026-11-07b/manifest.json"
const GB_STREET_DB_KEY = "mailwoman/streets/gb/2026-11-07b/streets.db"

beforeAll(async () => {
	await env.PUBLIC_BUCKET.put(candidateDatabaseKey(), bytes(env.CANDIDATE_FIXTURE_BASE64))
	await env.PUBLIC_BUCKET.put(polygonsDatabaseKey(), bytes(env.POLYGONS_FIXTURE_BASE64))
	await env.PUBLIC_BUCKET.put(LANDMARK_DATABASE_KEY, bytes(env.LANDMARK_FIXTURE_BASE64))
	await env.OSM_PLACES_BUCKET.put(OSM_PLACES_DATABASE_KEY, bytes(env.OSM_PLACES_FIXTURE_BASE64))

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
	await env.OSM_PLACES_BUCKET.put(OSM_STREET_TABLE_KEY, bytes(env.OSM_STREET_FIXTURE_BASE64))
	await env.OSM_PLACES_BUCKET.put(OSM_POI_DATABASE_KEY, bytes(env.OSM_POI_FIXTURE_BASE64))
})

describe("the street and crossing routes", () => {
	const read = async (path: string) => {
		const response = await exports.default.fetch(`https://places.invalid${path}`)

		return {
			status: response.status,
			headers: response.headers,
			body: response.ok ? ((await response.json()) as StreetRouteResponse<Record<string, unknown>>) : null,
		}
	}

	test("answers a country-scoped GB street under registers-first with manifest credit and zero OSM headers", async () => {
		const { status, headers, body } = await read("/v1/streets?street=High%20Street&place=85786019&country=GB")

		expect(status).toBe(200)
		expect(body?.hits).toMatchObject([{ streetID: 1, name: "High Street", lat: 51.45, distanceM: null }])
		expect(body?.source).toBe("os-open-roads:gb")
		expect(body?.release).toBe("2026-11-07b")
		expect(body?.sourceOrder).toBe("registers-first")
		expect(body?.license).toBe("OGL-UK-3.0")
		expect(headers.get("X-Data-Attribution")).toBeNull()
		expect(headers.get("X-OSM-Release")).toBeNull()
	})

	test("routes non-indexed countries and unscoped queries directly to global OSM without probing GB", async () => {
		const { status, headers, body } = await read("/v1/streets?street=Grand-Rue&place=101811727&country=LU")

		expect(status).toBe(200)
		expect(body?.hits).toMatchObject([{ streetID: 103, name: "Grand-Rue", lat: 49.9332 }])
		expect(body?.source).toBe("openstreetmap")
		expect(body?.osmRelease).toBe(OSM_RELEASE)
		expect(body?.license).toBe("ODbL-1.0")
		expect(headers.get("X-Data-Attribution")).toBe(OPENSTREETMAP_CREDIT)
		expect(headers.get("Link")).toBe('<https://www.openstreetmap.org/copyright>; rel="copyright"')
		expect(headers.get("X-OSM-Release")).toBe(OSM_RELEASE)

		// Unscoped crossing without country or near routes directly to global OSM instead of GB OS Open Roads.
		const unscoped = await read("/v1/crossings?first=High%20Street&second=Church%20Lane")

		expect(unscoped.status).toBe(200)
		expect(unscoped.body?.source).toBe("openstreetmap")
		expect(unscoped.body?.hits).toMatchObject([{ lat: 51.4501, lon: -2.55, nodes: 2 }])
	})

	test("forwards country and near on /v1/crossings (including postcode-scoped intersections without place IDs)", async () => {
		const byPlace = await read("/v1/crossings?first=Astor%20Ct&second=Dietz%20Ave&place=85978479&country=US")

		expect(byPlace.status).toBe(200)
		expect(byPlace.body?.source).toBe("openstreetmap")
		expect(byPlace.body?.hits).toEqual([{ lat: 40.863897, lon: -73.119311, nodes: 1 }])

		// Postcode-scoped crossing with near/radius and zero place IDs.
		const byNear = await read(
			"/v1/crossings?first=Astor%20Ct&second=Dietz%20Ave&country=US&near=40.863,-73.119&radius=15000"
		)

		expect(byNear.status).toBe(200)
		expect(byNear.body?.source).toBe("openstreetmap")
		expect(byNear.body?.hits).toEqual([{ lat: 40.863897, lon: -73.119311, nodes: 1 }])

		// Also accepts nearLat/nearLon/nearRadiusM query parameters.
		const byNearFields = await read(
			"/v1/crossings?first=Astor%20Ct&second=Dietz%20Ave&country=US&nearLat=40.863&nearLon=-73.119&nearRadiusM=15000"
		)

		expect(byNearFields.status).toBe(200)
		expect(byNearFields.body?.hits).toEqual([{ lat: 40.863897, lon: -73.119311, nodes: 1 }])

		// Distant near point excludes the Lake Grove crossing and returns null source/license (never GB Crown copyright).
		const miss = await read(
			"/v1/crossings?first=Astor%20Ct&second=Dietz%20Ave&country=US&near=59.3326,18.0649&radius=15000"
		)

		expect(miss.status).toBe(200)
		expect(miss.body?.hits).toEqual([])
		expect(miss.body?.source).toBeNull()
		expect(miss.body?.attribution).toBeNull()
		expect(miss.body?.license).toBeNull()
	})

	test("corroborates permissive manifest and OSM streets under osm-first (register wins) and osm-first-strict (OSM wins)", async () => {
		const osmFirst = await read("/v1/streets?street=High%20Street&place=85786019&country=GB&sourceOrder=osm-first")

		expect(osmFirst.status).toBe(200)
		expect(osmFirst.body?.source).toBe("os-open-roads:gb")
		expect(osmFirst.body?.corroboration?.status).toBe("corroborated")
		expect(osmFirst.body?.corroboration?.primary.source?.source).toBe("os-open-roads:gb")
		expect(osmFirst.body?.corroboration?.secondary?.source?.source).toBe("openstreetmap:planet")
		expect(osmFirst.headers.get("X-Data-Attribution")).toBe(OPENSTREETMAP_CREDIT)
		expect(osmFirst.headers.get("X-OSM-Release")).toBe(OSM_RELEASE)

		const strict = await read("/v1/streets?street=High%20Street&place=85786019&country=GB&sourceOrder=osm-first-strict")

		expect(strict.status).toBe(200)
		expect(strict.body?.source).toBe("openstreetmap")
		expect(strict.body?.hits).toMatchObject([{ streetID: 101 }])
		expect(strict.body?.corroboration?.status).toBe("corroborated")
		expect(strict.body?.corroboration?.primary.source?.source).toBe("openstreetmap:planet")
		expect(strict.body?.corroboration?.secondary?.source?.source).toBe("os-open-roads:gb")
	})

	test("marks streets farther than 50 m apart as disputed under osm-first via near bbox country match", async () => {
		const { status, body } = await read(
			"/v1/streets?street=High%20Street&near=53.1,-2.1&radius=1000&sourceOrder=osm-first"
		)

		expect(status).toBe(200)
		expect(body?.hits).toMatchObject([{ streetID: 2 }])
		expect(body?.source).toBe("os-open-roads:gb")
		expect(body?.corroboration?.status).toBe("disputed")
		expect(body?.corroboration?.distance_m).toBeGreaterThan(50)
	})

	test("answers a street near a point, skipping a namesake outside the radius", async () => {
		const { body } = await read("/v1/streets?street=High%20Street&near=53.1,-2.1&radius=1000")

		expect(body?.hits).toMatchObject([{ streetID: 2 }])
		expect(body?.source).toBe("os-open-roads:gb")
	})

	test("answers crossings in registers-first and osm-first-strict with corroboration", async () => {
		const register = await read("/v1/crossings?first=High%20Street&second=Church%20Lane&place=85786019&country=GB")

		expect(register.body?.hits).toMatchObject([{ lat: 51.45, lon: -2.55, nodes: 1 }])
		expect(register.body?.source).toBe("os-open-roads:gb")

		const strict = await read(
			"/v1/crossings?first=High%20Street&second=Church%20Lane&place=85786019&country=GB&sourceOrder=osm-first-strict"
		)

		expect(strict.body?.source).toBe("openstreetmap")
		expect(strict.body?.hits).toMatchObject([{ lat: 51.4501, lon: -2.55, nodes: 2 }])
		expect(strict.body?.corroboration?.status).toBe("corroborated")
		expect(strict.headers.get("X-OSM-Release")).toBe(OSM_RELEASE)
	})

	test("refuses malformed street parameters with 400 and CORS header", async () => {
		for (const path of [
			"/v1/streets?street=High%20Street",
			"/v1/streets?street=High%20Street&near=53.1,-2.1&radius=99999",
			`/v1/crossings?first=a&second=b&${"place=1&".repeat(9)}`,
			"/v1/streets?street=High%20Street&place=85786019&sourceOrder=bogus",
			"/v1/crossings?first=High%20Street&second=Church%20Lane&country=INVALID",
		]) {
			const response = await read(path)

			expect(response.status).toBe(400)
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*")
		}
	})
})

describe("the landmark route", () => {
	const read = (query: string) => exports.default.fetch(`https://places.invalid/v1/landmarks?${query}`)

	test("answers a Wikidata name with its hits, CC0 license, and no OSM headers", async () => {
		const response = await read("name=Central%20Park&source=wikidata")
		const answer = (await response.json()) as { hits: Array<{ qid: string }>; license: string }

		expect(response.status).toBe(200)
		expect(answer.hits.map(({ qid }) => qid)).toEqual(["Q160409"])
		expect(answer.license).toBe("CC0-1.0")
		expect(response.headers.get("X-Data-Attribution")).toBeNull()
		expect(response.headers.get("X-OSM-Release")).toBeNull()
	})

	test("credits OpenStreetMap in JSON and HTTP headers beside an OpenStreetMap hit", async () => {
		const response = await read("name=Piedmont%20Park&source=openstreetmap")

		const answer = (await response.json()) as {
			hits: Array<{ qid: string }>
			attribution: string
			license: string
		}

		expect(response.status).toBe(200)
		expect(answer.hits.map(({ qid }) => qid)).toEqual(["W1"])
		expect(answer.attribution).toBe("© OpenStreetMap contributors")
		expect(answer.license).toBe("ODbL-1.0")
		expect(response.headers.get("X-Data-Attribution")).toBe(OPENSTREETMAP_CREDIT)
		expect(response.headers.get("Link")).toBe('<https://www.openstreetmap.org/copyright>; rel="copyright"')
		expect(response.headers.get("X-OSM-Release")).toBe(OSM_RELEASE)
	})

	test("bounds the rows one name reads", async () => {
		const answer = (await (await read("name=Crowded&source=openstreetmap")).json()) as { hits: unknown[] }

		expect(answer.hits).toHaveLength(100)
	})

	test("refuses a request with no name or an unknown source with 400 and CORS", async () => {
		const missingName = await read("source=wikidata")
		const badSource = await read("name=Central%20Park&source=every")

		expect(missingName.status).toBe(400)
		expect(missingName.headers.get("Access-Control-Allow-Origin")).toBe("*")
		expect(badSource.status).toBe(400)
		expect(badSource.headers.get("Access-Control-Allow-Origin")).toBe("*")
	})
})

describe("hosted Earth parity routes (geometry and autocomplete)", () => {
	test("GET /v1/place/:id/geometry returns the WOF polygon and 404 when absent", async () => {
		const response = await exports.default.fetch("https://places.invalid/v1/place/85971363/geometry")
		const body = (await response.json()) as PlaceGeometryRouteResponse

		expect(response.status).toBe(200)
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*")
		expect(body.id).toBe(85_971_363)
		expect(body.geometry.type).toBe("Polygon")
		expect(body.license).toBe("CC0-1.0")

		const absent = await exports.default.fetch("https://places.invalid/v1/place/999999/geometry")

		expect(absent.status).toBe(404)
		expect(absent.headers.get("Access-Control-Allow-Origin")).toBe("*")

		const invalid = await exports.default.fetch("https://places.invalid/v1/place/not-an-id/geometry")

		expect(invalid.status).toBe(400)
		expect(invalid.headers.get("Access-Control-Allow-Origin")).toBe("*")

		// Synthetic postcode ids have no polygon geometry and short-circuit to 404.
		const syntheticPostcode = await exports.default.fetch(
			`https://places.invalid/v1/place/${OVERTURE_POSTAL_ID_BASE + 1}/geometry`
		)

		expect(syntheticPostcode.status).toBe(404)
		expect(await exports.default.findPlaceGeometry(OVERTURE_POSTAL_ID_BASE + 1)).toBeNull()
	})

	test("GET /v1/autocomplete returns ranked prefix suggestions capped at limit", async () => {
		const response = await exports.default.fetch("https://places.invalid/v1/autocomplete?q=spring&limit=2")
		const body = (await response.json()) as AutocompleteRouteResponse

		expect(response.status).toBe(200)
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*")
		expect(body.suggestions).toHaveLength(2)
		expect(body.suggestions[0]).toMatchObject({ id: 85_971_363, value: "Springfield", country: "US" })
		expect(body.suggestions[1]).toMatchObject({ id: 85_921_001, value: "Springdale", country: "US" })

		const exact = await exports.default.fetch("https://places.invalid/v1/autocomplete?q=Springfield")
		const exactBody = (await exact.json()) as AutocompleteRouteResponse

		expect(exactBody.suggestions[0]?.value).toBe("Springfield")
		expect(exactBody.suggestions[1]?.value).toBe("Springfield Gardens")

		const invalidLimit = await exports.default.fetch("https://places.invalid/v1/autocomplete?q=spring&limit=50")

		expect(invalidLimit.status).toBe(400)
		expect(invalidLimit.headers.get("Access-Control-Allow-Origin")).toBe("*")
	})
})

describe("the OSM POI route", () => {
	test("answers /v1/pois with normalized name matching, spatial filtering, place containment, and ODbL headers", async () => {
		const byName = await exports.default.fetch("https://places.invalid/v1/pois?name=Hotel%20Wemperhardt")
		const byNameBody = (await byName.json()) as POIRouteResponse

		expect(byName.status).toBe(200)
		expect(byName.headers.get("X-Data-Attribution")).toBe(OPENSTREETMAP_CREDIT)
		expect(byName.headers.get("X-OSM-Release")).toBe(OSM_RELEASE)
		expect(byNameBody.source).toBe("openstreetmap")
		expect(byNameBody.osmRelease).toBe(OSM_RELEASE)

		expect(byNameBody.hits).toMatchObject([
			{ name: "Hôtel Wemperhardt", categoryID: "hotel", country: "LU", street: "Op der Haart" },
		])

		const nearSF = await exports.default.fetch(
			"https://places.invalid/v1/pois?name=Blue%20Bottle%20Coffee&near=37.775,-122.42&radius=5000"
		)

		const nearSFBody = (await nearSF.json()) as POIRouteResponse

		expect(nearSFBody.hits).toHaveLength(1)
		expect(nearSFBody.hits[0]?.country).toBe("US")
		expect(nearSFBody.hits[0]?.distanceM).toBeLessThan(5000)

		const inPlace = await exports.default.fetch(
			"https://places.invalid/v1/pois?name=Hotel%20Wemperhardt&place=101811727"
		)

		expect(((await inPlace.json()) as POIRouteResponse).hits).toHaveLength(1)

		const outsidePlace = await exports.default.fetch(
			"https://places.invalid/v1/pois?name=Hotel%20Wemperhardt&place=85971363"
		)

		expect(((await outsidePlace.json()) as POIRouteResponse).hits).toEqual([])

		const badRequest = await exports.default.fetch("https://places.invalid/v1/pois?near=37.7,-122.4&radius=100")

		expect(badRequest.status).toBe(400)
		expect(badRequest.headers.get("Access-Control-Allow-Origin")).toBe("*")
	})
})

describe("edge caching and rate limiting", () => {
	test("caches public SQLite route answers in caches.default under the versioned cache key", async () => {
		const url = "https://places.invalid/v1/place/85971363/geometry"
		const keyedURL = new URL(url)

		keyedURL.searchParams.set("__mw_v", polygonsDatabaseKey())
		const cacheKey = new Request(keyedURL.toString(), { method: "GET" })
		const edgeCache = (Reflect.get(globalThis, "caches") as { default?: Cache } | undefined)?.default

		expect(edgeCache).toBeDefined()

		const first = await exports.default.fetch(url)

		expect(first.status).toBe(200)

		// Verify the versioned cache entry was written and hits on subsequent requests.
		const cached = await edgeCache!.match(cacheKey)

		expect(cached).toBeDefined()
		expect(((await cached!.json()) as PlaceGeometryRouteResponse).id).toBe(85_971_363)

		// A stale version key misses the edge cache immediately, ensuring data bumps bust cache.
		const staleURL = new URL(url)

		staleURL.searchParams.set("__mw_v", "mailwoman/polygons/stale-version/wof-polygons.db")

		expect(await edgeCache!.match(new Request(staleURL.toString(), { method: "GET" }))).toBeUndefined()
	})

	test("enforces per-IP LIMITER with 429 + Retry-After + CORS on HTTP while exempting RPC", async () => {
		const counts = new Map<string, number>()

		const limiter: GazetteerRequestLimiter = {
			limit: vi.fn(async ({ key }: { key: string }) => {
				const next = (counts.get(key) ?? 0) + 1

				counts.set(key, next)

				return { success: next <= 2 }
			}),
		}

		const ctx = createExecutionContext()

		const workerEnv: GazetteerWorkerEnv = {
			PUBLIC_BUCKET: env.PUBLIC_BUCKET,
			OSM_PLACES_BUCKET: env.OSM_PLACES_BUCKET,
			LIMITER: limiter,
		}

		const worker = new GazetteerWorker(ctx, workerEnv)

		const send = (ip: string) =>
			worker.fetch(
				new Request("https://places.invalid/v1/autocomplete?q=spring", {
					headers: { "cf-connecting-ip": ip },
				})
			)

		expect((await send("203.0.113.10")).status).toBe(200)
		expect((await send("203.0.113.10")).status).toBe(200)

		const limited = await send("203.0.113.10")

		expect(limited.status).toBe(429)
		expect(limited.headers.get("Retry-After")).toBe("60")
		expect(limited.headers.get("Access-Control-Allow-Origin")).toBe("*")

		// Another IP still has its own budget.
		expect((await send("198.51.100.5")).status).toBe(200)

		const callsBeforeRPC = vi.mocked(limiter.limit).mock.calls.length

		// Direct RPC calls bypass fetch and never consult LIMITER.
		await worker.findPlace({ text: "Springfield", placetype: "locality", limit: 1 })
		await worker.autocomplete("spring", 2)
		await worker.findPlaceGeometry(85_971_363)
		await worker.findStreets({ street: "High Street", places: [85_786_019] })
		await worker.findCrossings({ first: "High Street", second: "Church Lane", places: [85_786_019] })
		await worker.findPOIs({ name: "Hotel Wemperhardt" })

		expect(vi.mocked(limiter.limit).mock.calls).toHaveLength(callsBeforeRPC)
	})
})

describe("the gazetteer Worker's RPC entry point", () => {
	test("findPlace returns the candidate table's places for a name, most important first", async () => {
		const candidates = await exports.default.findPlace({ text: "Springfield", placetype: "locality", limit: 3 })

		expect(candidates.map(({ id }) => id)).toEqual([85_971_363, 85_950_393, 85_940_195])
		expect(candidates[0]).toMatchObject({ name: "Springfield", placetype: "locality", country: "US" })
	})

	test("findPlace re-ranks by a bias point near one of the places", async () => {
		const [nearest] = await exports.default.findPlace({
			text: "Springfield",
			placetype: "locality",
			limit: 3,
			bias: [{ lat: 39.8, lon: -89.6 }],
		})

		expect(nearest?.id).toBe(85_940_195)
	})

	test("findPlaceGeometry, autocomplete, findStreets, findCrossings, and findPOIs answer over RPC", async () => {
		const geometry = await exports.default.findPlaceGeometry(85_971_363)

		expect(geometry?.type).toBe("Polygon")
		expect(await exports.default.findPlaceGeometry(999_999)).toBeNull()

		const suggestions = await exports.default.autocomplete("spring", 3)

		expect(suggestions.map((item) => item.value)).toEqual(["Springfield", "Springdale", "Springfield Gardens"])

		const streets = await exports.default.findStreets({
			street: "High Street",
			country: "GB",
			places: [85_786_019],
			sourceOrder: "osm-first-strict",
		})

		expect(streets.source).toBe("openstreetmap")
		expect(streets.corroboration?.status).toBe("corroborated")

		const crossings = await exports.default.findCrossings({
			first: "Grand-Rue",
			second: "Rue de la Poste",
			country: "LU",
			places: [101_811_727],
		})

		expect(crossings.source).toBe("openstreetmap")
		expect(crossings.hits).toHaveLength(1)

		const pois = await exports.default.findPOIs({ name: "Blue Bottle Coffee", country: "JP" })

		expect(pois.hits).toHaveLength(1)
		expect(pois.hits[0]?.street).toBe("Hirano")
	})

	test("readStats reports the reads and statement-cache counters of the open candidate database", async () => {
		await exports.default.findPlace({ text: "Springfield", placetype: "locality", limit: 1 })

		const stats = await exports.default.readStats()

		expect(stats?.requests).toBeGreaterThan(0)
		expect(stats?.cachedStatements).toBeGreaterThan(0)
	})

	test("fetch answers 404 with CORS on unknown paths", async () => {
		const response = await exports.default.fetch("https://gazetteer.invalid/")

		expect(response.status).toBe(404)
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*")
	})

	test("honors MAILWOMAN_SOURCE_ORDER default on HTTP and RPC while letting per-request sourceOrder override it", async () => {
		const worker = new GazetteerWorker(createExecutionContext(), {
			PUBLIC_BUCKET: env.PUBLIC_BUCKET,
			OSM_PLACES_BUCKET: env.OSM_PLACES_BUCKET,
			MAILWOMAN_SOURCE_ORDER: "osm-first-strict",
		})

		const httpDefault = await worker.fetch(
			new Request("https://places.invalid/v1/streets?street=High%20Street&place=85786019&country=GB")
		)

		expect(httpDefault.status).toBe(200)

		const httpBody = (await httpDefault.json()) as StreetRouteResponse<Record<string, unknown>>

		expect(httpBody.source).toBe("openstreetmap")
		expect(httpBody.sourceOrder).toBe("osm-first-strict")
		expect(httpBody.corroboration?.status).toBe("corroborated")

		// Explicit HTTP query param overrides MAILWOMAN_SOURCE_ORDER.
		const httpOverride = await worker.fetch(
			new Request(
				"https://places.invalid/v1/streets?street=High%20Street&place=85786019&country=GB&sourceOrder=registers-first"
			)
		)

		expect(httpOverride.status).toBe(200)

		const overrideBody = (await httpOverride.json()) as StreetRouteResponse<Record<string, unknown>>

		expect(overrideBody.source).toBe("os-open-roads:gb")
		expect(overrideBody.sourceOrder).toBe("registers-first")

		// RPC inherits MAILWOMAN_SOURCE_ORDER when sourceOrder is omitted and honors explicit overrides.
		const rpcDefault = await worker.findStreets({ street: "High Street", country: "GB", places: [85_786_019] })

		expect(rpcDefault.source).toBe("openstreetmap")
		expect(rpcDefault.sourceOrder).toBe("osm-first-strict")

		const rpcCrossingsDefault = await worker.findCrossings({
			first: "High Street",
			second: "Church Lane",
			country: "GB",
			places: [85_786_019],
		})

		expect(rpcCrossingsDefault.source).toBe("openstreetmap")
		expect(rpcCrossingsDefault.sourceOrder).toBe("osm-first-strict")

		const rpcOverride = await worker.findStreets({
			street: "High Street",
			country: "GB",
			places: [85_786_019],
			sourceOrder: "registers-first",
		})

		expect(rpcOverride.source).toBe("os-open-roads:gb")
		expect(rpcOverride.sourceOrder).toBe("registers-first")
	})

	test("fails with HTTP 500 or throws on RPC when MAILWOMAN_SOURCE_ORDER is unrecognized", async () => {
		const worker = new GazetteerWorker(createExecutionContext(), {
			PUBLIC_BUCKET: env.PUBLIC_BUCKET,
			OSM_PLACES_BUCKET: env.OSM_PLACES_BUCKET,
			MAILWOMAN_SOURCE_ORDER: "bogus",
		})

		const httpResponse = await worker.fetch(
			new Request("https://places.invalid/v1/streets?street=High%20Street&place=85786019")
		)

		expect(httpResponse.status).toBe(500)
		expect(httpResponse.headers.get("Access-Control-Allow-Origin")).toBe("*")
		await expect(httpResponse.text()).resolves.toMatch(/Invalid MAILWOMAN_SOURCE_ORDER value "bogus"/)

		await expect(worker.findStreets({ street: "High Street", places: [85_786_019] })).rejects.toThrow(
			/Invalid MAILWOMAN_SOURCE_ORDER value "bogus"/
		)

		await expect(
			worker.findCrossings({ first: "High Street", second: "Church Lane", places: [85_786_019] })
		).rejects.toThrow(/Invalid MAILWOMAN_SOURCE_ORDER value "bogus"/)
	})

	test("excludeOSMSources on findStreets keeps permissive registers while excluding OSM-only streets", async () => {
		const gb = await exports.default.findStreets({
			street: "High Street",
			country: "GB",
			places: [85_786_019],
			excludeOSMSources: true,
		})

		expect(gb.source).toBe("os-open-roads:gb")
		expect(gb.hits).toHaveLength(1)

		const lu = await exports.default.findStreets({
			street: "Grand-Rue",
			country: "LU",
			places: [101_811_727],
			excludeOSMSources: true,
		})

		expect(lu.hits).toEqual([])
		expect(lu.source).toBeNull()
	})

	test("returns 404 for /collections/places/items even when MAILWOMAN_SERVE_ITEMS is set and honors MAILWOMAN_ALLOWED_ORIGINS on CORS", async () => {
		const worker = new GazetteerWorker(createExecutionContext(), {
			PUBLIC_BUCKET: env.PUBLIC_BUCKET,
			OSM_PLACES_BUCKET: env.OSM_PLACES_BUCKET,
			MAILWOMAN_SERVE_ITEMS: "true",
			MAILWOMAN_ALLOWED_ORIGINS: "https://customer.example.com",
		})

		const items = await worker.fetch(
			new Request("https://places.invalid/collections/places/items", {
				headers: { origin: "https://customer.example.com" },
			})
		)

		expect(items.status).toBe(404)

		const allowed = await worker.fetch(
			new Request("https://places.invalid/v1/streets?street=High%20Street&place=85786019&country=GB", {
				headers: { origin: "https://customer.example.com" },
			})
		)

		expect(allowed.status).toBe(200)
		expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("https://customer.example.com")

		const disallowed = await worker.fetch(
			new Request("https://places.invalid/v1/streets?street=High%20Street&place=85786019&country=GB", {
				headers: { origin: "https://evil.example.com" },
			})
		)

		expect(disallowed.status).toBe(403)
		expect(disallowed.headers.get("Access-Control-Allow-Origin")).toBeNull()
	})

	test("serves /.well-known/tdmrep.json and redirects /.well-known/security.txt without requiring admission", async () => {
		const worker = new GazetteerWorker(createExecutionContext(), {
			PUBLIC_BUCKET: env.PUBLIC_BUCKET,
			OSM_PLACES_BUCKET: env.OSM_PLACES_BUCKET,
			MAILWOMAN_ALLOWED_ORIGINS: "https://customer.example.com",
			MAILWOMAN_ALLOW_NON_BROWSER: "false",
		})

		const tdm = await worker.fetch(new Request("https://places.invalid/.well-known/tdmrep.json"))

		expect(tdm.status).toBe(200)
		await expect(tdm.json()).resolves.toEqual([{ location: "/", "tdm-reservation": 1 }])

		const security = await worker.fetch(new Request("https://places.invalid/.well-known/security.txt"))

		expect(security.status).toBe(301)
		expect(security.headers.get("Location")).toBe("https://mailwoman.post/.well-known/security.txt")
	})
})
