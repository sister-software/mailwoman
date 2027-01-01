// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { SchemaOrgPlace } from "@mailwoman/annotations"
import { OPENSTREETMAP_CREDIT } from "@mailwoman/core/geocode"
import { buildEngineStamp } from "@mailwoman/license/runtime"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"
import { expect, test } from "vitest"

import {
	createNominatimApp,
	MAILWOMAN_LICENCE,
	type NominatimEngine,
	type NominatimLookupParams,
	formatNominatimSchemaOrg,
	type NominatimSearchParams,
	type ResolvedAddress,
	toFeatureCollection,
	toNominatimResult,
} from "#index"

const dc: ResolvedAddress = {
	lat: 38.8977,
	lon: -77.0365,
	address: {
		house_number: "1600",
		road: "Pennsylvania Ave NW",
		city: "Washington",
		state: "DC",
		postcode: "20500",
		country: "United States",
		country_code: "us",
	},
}

test("toFeatureCollection: wraps results as a GeoJSON FeatureCollection (geometry + bbox + properties)", () => {
	const r = toNominatimResult({ ...dc, boundingbox: ["38.89", "38.90", "-77.04", "-77.03"] })
	const fc = toFeatureCollection([r, { ...r, lat: "", lon: "" }])

	expect(fc.type).toBe("FeatureCollection")
	expect(fc.features).toHaveLength(1)
	const f = fc.features[0]!
	expect(f.type).toBe("Feature")
	expect(f.geometry).toEqual({ type: "Point", coordinates: [-77.0365, 38.8977] })
	expect(f.bbox).toEqual([-77.04, 38.89, -77.03, 38.9])
	expect(f.properties["display_name"]).toBeDefined()
	expect(f.properties["lat"]).toBeUndefined()
	expect(f.properties["boundingbox"]).toBeUndefined()
})

test("toNominatimResult: renders lat/lon as strings + a joined display_name + license", () => {
	const r = toNominatimResult(dc)
	expect(r.lat).toBe("38.8977")
	expect(r.lon).toBe("-77.0365")
	expect(r.licence).toBe(MAILWOMAN_LICENCE)
	expect(r.display_name).toBe("1600, Pennsylvania Ave NW, Washington, DC, 20500, United States, us")
	expect(typeof r.place_id).toBe("number")
})

test("toNominatimResult: addressdetails checks the address block", () => {
	expect(toNominatimResult(dc).address).toBeUndefined()
	expect(toNominatimResult(dc, { addressdetails: true }).address).toEqual(dc.address)
})

test("toNominatimResult: an explicit displayName overrides the join", () => {
	expect(toNominatimResult({ ...dc, displayName: "The White House" }).display_name).toBe("The White House")
})

test("toNominatimResult: place_id is stable for the same input, distinct across inputs", () => {
	expect(toNominatimResult(dc).place_id).toBe(toNominatimResult(dc).place_id)
	expect(toNominatimResult(dc).place_id).not.toBe(toNominatimResult({ ...dc, lat: 0, lon: 0 }).place_id)
})

test("toNominatimResult: carries class/type/importance/boundingbox when present", () => {
	const r = toNominatimResult({
		...dc,
		category: "building",
		type: "government",
		importance: 0.8,
		boundingbox: ["38.89", "38.90", "-77.04", "-77.03"],
	})

	expect(r.class).toBe("building")
	expect(r.type).toBe("government")
	expect(r.importance).toBe(0.8)
	expect(r.boundingbox).toEqual(["38.89", "38.90", "-77.04", "-77.03"])
})

test("formatNominatimSchemaOrg: projects a result's address into a schema.org Place (#1052)", () => {
	const place = formatNominatimSchemaOrg(toNominatimResult(dc, { addressdetails: true }))

	expect(place["@context"]).toBe("https://schema.org")
	expect(place["@type"]).toBe("Place")
	expect(place.geo).toEqual({ "@type": "GeoCoordinates", latitude: 38.8977, longitude: -77.0365 })
	expect(place.address?.["@type"]).toBe("PostalAddress")
	expect(place.address?.streetAddress).toBe("1600 Pennsylvania Ave NW")
	expect(place.address?.addressLocality).toBe("Washington")
	expect(place.address?.addressRegion).toBe("DC")
	expect(place.address?.postalCode).toBe("20500")
	expect(place.address?.addressCountry).toBe("US")
})

// Echoes `params.addressdetails` into the result so the route test also covers the router forcing it for jsonld.
const jsonldEngine: NominatimEngine = {
	search: async (params) => [toNominatimResult(dc, { addressdetails: params.addressdetails })],
	reverse: async (params) => toNominatimResult(dc, { addressdetails: params.addressdetails }),
}

test("route: /search?format=jsonld returns schema.org Place[] and forces addressdetails (#1052)", async () => {
	const app = createNominatimApp(jsonldEngine)
	const res = await app.request("/search?q=1600+pennsylvania+ave&format=jsonld")
	expect(res.status).toBe(200)
	const body = (await res.json()) as SchemaOrgPlace[]
	expect(Array.isArray(body)).toBe(true)
	const place = body[0]!
	expect(place["@type"]).toBe("Place")
	expect(place.address?.streetAddress).toBe("1600 Pennsylvania Ave NW")
	expect(place.address?.addressLocality).toBe("Washington")
	expect(place.address?.addressCountry).toBe("US")
})

test("route: /reverse?format=jsonld returns a single schema.org Place (#1052)", async () => {
	const app = createNominatimApp(jsonldEngine)
	const res = await app.request("/reverse?lat=38.8977&lon=-77.0365&format=jsonld")
	expect(res.status).toBe(200)
	const place = (await res.json()) as SchemaOrgPlace
	expect(place["@context"]).toBe("https://schema.org")
	expect(place["@type"]).toBe("Place")
	expect(place.address?.addressLocality).toBe("Washington")
	expect(place.address?.addressCountry).toBe("US")
})

const corsEngine: NominatimEngine = { status: async () => ({ status: 0, message: "OK" }) }

test("CORS: permissive Access-Control-Allow-Origin on responses (browser clients)", async () => {
	const app = createNominatimApp(corsEngine)
	const res = await app.request("/status")
	expect(res.headers.get("access-control-allow-origin")).toBe("*")
})

test("CORS: preflight OPTIONS answers 204 with CORS headers", async () => {
	const app = createNominatimApp(corsEngine)

	const res = await app.request("/search", {
		method: "OPTIONS",
		headers: { origin: "https://example.com", "access-control-request-method": "GET" },
	})

	expect(res.status).toBe(204)
	expect(res.headers.get("access-control-allow-origin")).toBe("*")
	expect(res.headers.get("access-control-allow-methods")).toContain("GET")
})

test("CORS: { cors: false } disables the headers (for a proxy that owns CORS)", async () => {
	const app = createNominatimApp(corsEngine, { cors: false })
	const res = await app.request("/status")
	expect(res.headers.get("access-control-allow-origin")).toBeNull()
})

test("root: GET / serves a friendly HTML banner, not a bare 404 (#1022)", async () => {
	const app = createNominatimApp(corsEngine)
	const res = await app.request("/")
	expect(res.status).toBe(200)
	expect(res.headers.get("content-type")).toContain("text/html")
	const body = await res.text()
	expect(body).toContain("@mailwoman/nominatim")
	expect(body).toContain("/search?q=")
	expect(body).toContain('href="https://mailwoman.post/product"')
})

test("/status without an engine method answers 200 OK, not 501 (the one non-501 absent-method default)", async () => {
	const app = createNominatimApp({})
	const res = await app.request("/status")
	expect(res.status).toBe(200)
	await expect(res.json()).resolves.toEqual({ status: 0, message: "OK" })
})

test("absent engine methods answer a 501 naming the unimplemented operation", async () => {
	const app = createNominatimApp({})

	for (const [path, message] of [
		["/search?q=berlin", "this engine does not implement search"],
		["/reverse?lat=52.5&lon=13.4", "this engine does not implement reverse"],
		["/lookup?osm_ids=N1", "this engine does not implement lookup"],
	] as const) {
		const res = await app.request(path)
		expect(res.status).toBe(501)
		await expect(res.json()).resolves.toEqual({ error: message })
	}
})

test("unknown format falls back to jsonv2 (raw results array)", async () => {
	const app = createNominatimApp({ search: async () => [] })
	const res = await app.request("/search?q=berlin&format=xml")
	expect(res.status).toBe(200)
	await expect(res.json()).resolves.toEqual([])
})

test("format=jsonld forces addressdetails on search and reverse, but plain parseBool governs lookup", async () => {
	const seen: Array<boolean | null | undefined> = []

	const app = createNominatimApp({
		search: async (p) => {
			seen.push(p.addressdetails)

			return []
		},
		reverse: async (p) => {
			seen.push(p.addressdetails)

			return null
		},
		lookup: async (p) => {
			seen.push(p.addressdetails)

			return []
		},
	})

	await app.request("/search?q=x&format=jsonld")
	await app.request("/reverse?lat=1&lon=1&format=jsonld")
	await app.request("/lookup?osm_ids=N1&format=jsonld")
	expect(seen).toEqual([true, true, false])
})

test("reverse with a null engine result serializes null (jsonv2) and an empty FeatureCollection (geojson)", async () => {
	const app = createNominatimApp({ reverse: async () => null })

	const plain = await app.request("/reverse?lat=52.5&lon=13.4")
	expect(plain.status).toBe(200)
	await expect(plain.json()).resolves.toBeNull()

	const geo = await app.request("/reverse?lat=52.5&lon=13.4&format=geojson")
	await expect(geo.json()).resolves.toEqual({ type: "FeatureCollection", features: [] })
})

test("/reverse 400 bodies are the exact legacy envelopes (missing and out-of-range)", async () => {
	const app = createNominatimApp({ reverse: async () => null })

	const missing = await app.request("/reverse")
	expect(missing.status).toBe(400)
	await expect(missing.json()).resolves.toEqual({ error: "lat and lon are required" })

	const outOfRange = await app.request("/reverse?lat=91&lon=0")
	expect(outOfRange.status).toBe(400)
	await expect(outOfRange.json()).resolves.toEqual({ error: "lat must be in [-90, 90] and lon in [-180, 180]" })
})

test("lookup has no jsonld branch — format=jsonld returns the raw results (legacy quirk preserved)", async () => {
	const results = [{ place_id: 1, licence: "L", lat: "1", lon: "2", display_name: "X" }]
	const app = createNominatimApp({ lookup: async () => results })
	const res = await app.request("/lookup?osm_ids=N1&format=jsonld")
	await expect(res.json()).resolves.toEqual(results)
})

test("repeated single-valued params are treated as absent (asString(array) → undefined; never a 400)", async () => {
	let seen = null as NominatimSearchParams | null

	const app = createNominatimApp({
		search: async (p) => {
			seen = p

			return []
		},
	})

	const res = await app.request("/search?q=berlin&q=paris&limit=5")
	expect(res.status).toBe(200)
	expect(seen?.q).toBeNull()
	expect(seen?.limit).toBe(5)
})

test("countrycodes and osm_ids comma-split; limit defaults to 10 on absent/invalid", async () => {
	const seenSearch: NominatimSearchParams[] = []
	const seenLookup: NominatimLookupParams[] = []

	const app = createNominatimApp({
		search: async (p) => {
			seenSearch.push(p)

			return []
		},
		lookup: async (p) => {
			seenLookup.push(p)

			return []
		},
	})

	await app.request("/search?q=x&countrycodes=de,fr")
	await app.request("/search?q=x&limit=abc")
	await app.request("/lookup?osm_ids=N1,W2,R3")
	expect(seenSearch[0]?.countrycodes).toEqual(["de", "fr"])
	expect(seenSearch[1]?.limit).toBe(10)
	expect(seenSearch[0]?.limit).toBe(10)
	expect(seenLookup[0]?.osmIDs).toEqual(["N1", "W2", "R3"])
})

test("/search preserves limit=0, clamps oversized limit to 50, and rejects negative limit with 400", async () => {
	const seenLimits: number[] = []

	const app = createNominatimApp({
		search: async (p) => {
			seenLimits.push(p.limit)

			return []
		},
	})

	const zeroRes = await app.request("/search?q=berlin&limit=0")
	expect(zeroRes.status).toBe(200)

	const hugeRes = await app.request("/search?q=berlin&limit=999999")
	expect(hugeRes.status).toBe(200)

	const negRes = await app.request("/search?q=berlin&limit=-2")
	expect(negRes.status).toBe(400)

	expect(seenLimits).toEqual([0, 50])
})

test("an engine fault answers the clean legacy 500 envelope", async () => {
	const app = createNominatimApp({
		search: async () => {
			throw new Error("resolver exploded")
		},
	})

	const res = await app.request("/search?q=x")
	expect(res.status).toBe(500)
	await expect(res.json()).resolves.toEqual({ error: "internal error" })
})

test("GET /openapi.json serves the emitted 3.1 document with all five paths", async () => {
	const app = createNominatimApp({})
	const res = await app.request("/openapi.json")
	const doc = (await res.json()) as { openapi: string; paths: Record<string, unknown> }
	expect(doc.openapi).toBe("3.1.0")
	expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(["/", "/search", "/reverse", "/lookup", "/status"]))
})

const stamp = buildEngineStamp({ version: "9.2.0", expression: "AGPL-3.0-only OR LicenseRef-Commercial" })

test("engine option: each jsonv2 result carries `engine` beside an unchanged `licence`; the geojson collection carries it once", async () => {
	const app = createNominatimApp(jsonldEngine, { engine: stamp })

	const jsonv2 = await app.request("/search?q=1600+Pennsylvania&format=jsonv2")

	expect(jsonv2.headers.get("link")).toBe('<https://mailwoman.post/license>; rel="license"')

	const results = (await jsonv2.json()) as Array<{ licence: string; engine: EngineStamp }>

	expect(results.length).toBeGreaterThan(0)

	for (const r of results) {
		expect(r.licence).toBe(MAILWOMAN_LICENCE)
		expect(r.engine).toEqual(stamp)
	}

	const geojson = (await (await app.request("/search?q=1600+Pennsylvania&format=geojson")).json()) as {
		engine: EngineStamp
		features: object[]
	}

	expect(geojson.engine).toEqual(stamp)

	for (const f of geojson.features) {
		expect(f).not.toHaveProperty("engine")
	}

	const reverse = (await (await app.request("/reverse?lat=38.8977&lon=-77.0365")).json()) as { engine: EngineStamp }

	expect(reverse.engine).toEqual(stamp)

	const jsonld = (await (await app.request("/search?q=1600+Pennsylvania&format=jsonld")).json()) as object[]

	for (const place of jsonld) {
		expect(place).not.toHaveProperty("engine")
	}
})

test("no engine option: results and headers are unchanged", async () => {
	const res = await createNominatimApp(jsonldEngine).request("/search?q=1600+Pennsylvania&format=jsonv2")

	expect(res.headers.get("server")).toBeNull()

	for (const r of (await res.json()) as object[]) {
		expect(r).not.toHaveProperty("engine")
	}
})

test("route: an OpenStreetMap row's stamp and credit reach /search in jsonv2 and geojson, and a non-OSM row gains neither", async () => {
	const rows = [
		toNominatimResult({ ...dc, coordinateSource: { source: "openstreetmap:nz", release: "2026-08-06" } }),
		toNominatimResult({ ...dc, lon: -77.03, coordinateSource: { source: "overture:NAD", release: "2026-05-20.0" } }),
	]

	const app = createNominatimApp({ search: async () => rows })

	const jsonv2 = (await (await app.request("/search?q=x&format=jsonv2")).json()) as Array<{
		licence: string
		mailwoman?: { coordinate_source: { source: string } }
	}>

	expect(jsonv2[0]?.mailwoman?.coordinate_source.source).toBe("openstreetmap:nz")
	expect(jsonv2[0]?.licence).toContain(OPENSTREETMAP_CREDIT)
	expect(jsonv2[1]?.mailwoman?.coordinate_source.source).toBe("overture:NAD")
	expect(jsonv2[1]?.licence).toBe(MAILWOMAN_LICENCE)

	const geojson = (await (await app.request("/search?q=x&format=geojson")).json()) as {
		features: Array<{ properties: { licence: string; mailwoman?: { coordinate_source: { source: string } } } }>
	}

	expect(geojson.features.map((f) => f.properties.mailwoman?.coordinate_source.source)).toEqual([
		"openstreetmap:nz",
		"overture:NAD",
	])

	expect(geojson.features[1]?.properties.licence).not.toContain("OpenStreetMap")
})
