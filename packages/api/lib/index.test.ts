// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	metricsSnapshot,
	OPENSTREETMAP_ATTRIBUTION,
	OSM_ATTRIBUTION_HEADER,
	OSM_BATCH_EXCLUDED_ERROR,
	OSM_LINK_HEADER,
	OSM_QUOTA_REMAINING_HEADER,
	OSM_RATE_LIMIT_REMAINING_HEADER,
	type OSMEnumerationEvent,
	resetMetricsForTest,
} from "@mailwoman/api-kit"
import type { AddressTree } from "@mailwoman/core/decoder"
import { type GeocodeResult, OPENSTREETMAP_CREDIT, type SourceCorroboration } from "@mailwoman/core/geocode"
import { LicenseObligation } from "@mailwoman/license/obligations"
import { OSMStandardizationRefusedError } from "@mailwoman/license/refusals"
import { buildEngineStamp } from "@mailwoman/license/runtime"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"
import { beforeEach, expect, test } from "vitest"

import {
	createMailwomanAPI,
	type GeocodeInit,
	MAILWOMAN_API_DOC_INFO,
	MAX_ADDRESS_LENGTH,
	type MailwomanAPIEngine,
	type ReverseInit,
} from "#index"
import type { ParseResponse } from "#operations/parse/address"
import type { ReverseResponse } from "#operations/reverse/point"

beforeEach(() => {
	resetMetricsForTest()
})

/**
 * The `detail` text every "engine method absent" 503 includes —
 * see `routes.ts`'s `GEOCODER_UNAVAILABLE_DETAIL`.
 */
const GEOCODER_UNAVAILABLE_DETAIL =
	"install @mailwoman/neural + @mailwoman/resolver-wof-sqlite and provide gazetteer data (MAILWOMAN_CANDIDATE_DB)"

function fixtureParseResponse(address: string, debug?: boolean): ParseResponse {
	return {
		input: address,
		components: [
			{ tag: "house_number", value: "1600" },
			{ tag: "street", value: "Pennsylvania Ave NW" },
		],
		tree: { raw: address, roots: [] },
		debug: debug ? "diagnostic report" : null,
	}
}

function fixtureGeocodeResult(
	address: string,
	coordinateSource: GeocodeResult["coordinate_source"] = null
): GeocodeResult {
	return {
		coordinate_source: coordinateSource,
		input: address,
		components: {},
		dropped_components: null,
		unfollowed_components: null,
		lat: 38.8977,
		lon: -77.0365,
		resolution_tier: "address_point",
		epistemic_status: "observed",
		derivation: null,
		entity: null,
		rooftop: null,
		uncertainty_m: 1,
		locality: null,
		region: null,
		postcode: null,
		house_number: null,
		street: null,
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: null,
		hierarchy: [],
		candidates: [],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: null,
		authoritative: null,
	}
}

const REVERSE_UNAVAILABLE_DETAIL =
	"/reverse requires an admin database with place_bbox (admin-global-priority.db or MAILWOMAN_WOF_ADMIN_DB)"

function fixtureReverseResponse(lat: number, lon: number, init: ReverseInit = {}): ReverseResponse {
	const allPlaces = [
		{
			id: 85_977_539,
			name: "New York",
			placetype: "locality",
			country: "US",
			lat: 40.7128,
			lon: -74.006,
			distanceKm: null,
		},
		{
			id: 85_688_543,
			name: "New York",
			placetype: "region",
			country: "US",
			lat: 42.9538,
			lon: -75.5268,
			distanceKm: null,
		},
		{
			id: 85_633_793,
			name: "United States",
			placetype: "country",
			country: "US",
			lat: 39.8283,
			lon: -98.5795,
			distanceKm: null,
		},
	]

	const filtered = init.layers?.length ? allPlaces.filter((place) => init.layers!.includes(place.placetype)) : allPlaces

	const hierarchy = init.limit != null ? filtered.slice(0, init.limit) : filtered

	return {
		lat,
		lon,
		containment: "polygon",
		hierarchy,
	}
}

/**
 * A fully-wired fixture engine — every method present, exercising every 200 happy path.
 */
const fullEngine: MailwomanAPIEngine = {
	parse: async (address, opts) => fixtureParseResponse(address, opts.debug),
	parseBatch: async (addresses, opts) => ({
		results: addresses.map((a) => (a === "bad" ? { input: a, error: "boom" } : fixtureParseResponse(a, opts.debug))),
	}),
	geocode: async (address) => ({ ...fixtureGeocodeResult(address), tree: null }),
	batch: async (addresses) => ({
		results: addresses.map((a) => (a === "bad" ? { input: a, error: "boom" } : fixtureGeocodeResult(a))),
	}),
	reverse: async (lat, lon, init) => fixtureReverseResponse(lat, lon, init),
	resolveTree: async (tree) => ({ tree }),
	reload: async () => ({ reloaded: true, versions: { wof: "v1" } }),
	health: async () => ({ model: { name: "test-model", version: "0.0.0" } }),
}

// MARK: /parse

test("POST /parse: happy path returns the components + decoded tree", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "1600 Pennsylvania Ave NW" }),
	})

	expect(res.status).toBe(200)
	const body = (await res.json()) as ParseResponse
	expect(body.input).toBe("1600 Pennsylvania Ave NW")
	expect(body.components).toHaveLength(2)
	expect(body.tree.roots).toEqual([])
	expect(body.debug).toBeNull()
})

test("POST /parse: debug:true reaches the engine and rides back in the response", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "1600 Pennsylvania Ave NW", debug: true }),
	})

	const body = (await res.json()) as ParseResponse
	expect(body.debug).toBe("diagnostic report")
})

test("GET /parse?address=&debug=: happy path, first-value query reads", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse?address=1600+Pennsylvania+Ave+NW&debug=true")
	expect(res.status).toBe(200)
	const body = (await res.json()) as ParseResponse
	expect(body.input).toBe("1600 Pennsylvania Ave NW")
	expect(body.debug).toBe("diagnostic report")
})

test('POST /parse: missing address body key -> 400 { error: "address is required" }', async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({}),
	})

	expect(res.status).toBe(400)
	await expect(res.json()).resolves.toEqual({ error: "address is required", detail: null })
})

test('POST /parse: empty-string address -> 400 { error: "address is required" }', async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "   " }),
	})

	expect(res.status).toBe(400)
	await expect(res.json()).resolves.toEqual({ error: "address is required", detail: null })
})

test('GET /parse: absent address -> 400 { error: "address is required" }', async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse")
	expect(res.status).toBe(400)
	await expect(res.json()).resolves.toEqual({ error: "address is required", detail: null })
})

test("POST /parse: engine.parse absent -> 501", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/parse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "1600 Pennsylvania Ave NW" }),
	})

	expect(res.status).toBe(501)
	await expect(res.json()).resolves.toEqual({ error: "parse not implemented", detail: null })
})

test("GET /parse: engine.parse absent -> 501", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/parse?address=x")
	expect(res.status).toBe(501)
	await expect(res.json()).resolves.toEqual({ error: "parse not implemented", detail: null })
})

// MARK: /geocode

test("POST /geocode: happy path passes the GeocodeResult through verbatim", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "1600 Pennsylvania Ave NW" }),
	})

	expect(res.status).toBe(200)

	await expect(res.json()).resolves.toEqual({
		...fixtureGeocodeResult("1600 Pennsylvania Ave NW"),
		tree: null,
		support: null,
	})
})

test("POST /geocode: support reports the promise the resolved country and the query's script fall inside", async () => {
	const app = createMailwomanAPI({
		geocode: async (address) => ({
			...fixtureGeocodeResult(address),
			countryCode: address === "Nairobi" ? "KE" : "US",
			tree: null,
		}),
	})

	const support = async (address: string): Promise<unknown> => {
		const res = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address }),
		})

		return ((await res.json()) as { support: unknown }).support
	}

	await expect(support("1600 Pennsylvania Ave NW")).resolves.toMatchObject({ input: "en-Latn", depth: "address-point" })
	await expect(support("ニューヨーク州ブルックリン区")).resolves.toMatchObject({ input: "ja-Jpan", depth: "locality" })
	await expect(support("Nairobi")).resolves.toBeNull()
})

test("POST /geocode: the bias points and the tree option reach the engine, and the tree comes back", async () => {
	const received: GeocodeInit[] = []
	const tree: AddressTree = { raw: "Springfield", roots: [] }

	const app = createMailwomanAPI({
		geocode: async (address, init) => {
			received.push(init)

			return { ...fixtureGeocodeResult(address), tree: init.includeTree ? tree : null }
		},
	})

	const post = async (body: object) =>
		app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON(body),
		})

	const biased = await post({
		address: "Springfield",
		bias: [
			{ lat: 39.8, lon: -89.65 },
			{ lat: 42.1, lon: -72.59, weight: 0.6 },
		],
		parent: { id: 85_688_697 },
		include_tree: true,
	})

	expect(biased.status).toBe(200)
	expect(((await biased.json()) as { tree: unknown }).tree).toEqual(tree)

	const plain = await post({ address: "Springfield" })

	expect(((await plain.json()) as { tree: unknown }).tree).toBeNull()

	expect(received).toEqual([
		{
			inputMode: "auto",
			bias: [
				{ lat: 39.8, lon: -89.65 },
				{ lat: 42.1, lon: -72.59, weight: 0.6 },
			],
			parent: { id: 85_688_697, scope: "hard" },
			includeTree: true,
			signal: expect.any(AbortSignal),
		},
		{ inputMode: "auto", bias: [], parent: null, includeTree: false, signal: expect.any(AbortSignal) },
	])

	expect((await post({ address: "Springfield", bias: [{ lat: 91, lon: 0 }] })).status).toBe(400)
})

test("POST /geocode and /batch: OSM geocode attaches attribution, batch excludes OSM rows, and non-OSM rows stay clean", async () => {
	const osm = { source: "openstreetmap:nz", release: "2026-08-06" }
	const nad = { source: "overture:NAD", release: "2026-05-20.0" }
	const sourceFor = (address: string): GeocodeResult["coordinate_source"] => (address === "osm" ? osm : nad)
	const batchInitFlags: Array<boolean | undefined> = []

	const app = createMailwomanAPI({
		geocode: async (address) => ({ ...fixtureGeocodeResult(address, sourceFor(address)), tree: null }),
		batch: async (addresses, opts) => {
			batchInitFlags.push(opts.excludeOSMSources)

			return { results: addresses.map((a) => fixtureGeocodeResult(a, sourceFor(a))) }
		},
	})

	const postRes = async (path: string, body: object) =>
		app.request(path, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON(body),
		})

	const osmGeoRes = await postRes("/geocode", { address: "osm" })
	expect(osmGeoRes.status).toBe(200)
	expect(osmGeoRes.headers.get(OSM_ATTRIBUTION_HEADER)).toBe(OPENSTREETMAP_CREDIT)
	expect(osmGeoRes.headers.get("link")).toContain(OSM_LINK_HEADER)
	const osmGeoBody = (await osmGeoRes.json()) as GeocodeResult & { attribution?: unknown }
	expect(osmGeoBody.coordinate_source).toEqual(osm)
	expect(osmGeoBody.attribution).toEqual(OPENSTREETMAP_ATTRIBUTION)

	const nadGeoRes = await postRes("/geocode", { address: "nad" })
	expect(nadGeoRes.status).toBe(200)
	expect(nadGeoRes.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()
	expect(nadGeoRes.headers.get("link")).toBeNull()
	const nadGeoBody = (await nadGeoRes.json()) as GeocodeResult & { attribution?: unknown }
	expect(nadGeoBody.coordinate_source).toEqual(nad)
	expect(nadGeoBody.attribution).toBeUndefined()

	const batchRes = await postRes("/batch", { addresses: ["osm", "nad"] })
	expect(batchRes.status).toBe(200)
	expect(batchRes.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()
	expect(batchInitFlags).toEqual([true])

	const batch = (await batchRes.json()) as { results: Array<GeocodeResult | { input: string; error: string }> }

	expect(batch.results[0]).toEqual({ input: "osm", error: OSM_BATCH_EXCLUDED_ERROR })
	expect((batch.results[1] as GeocodeResult).coordinate_source).toEqual(nad)
	expect(stringifyJSON(batch.results[1])).not.toContain("openstreetmap")
})

test('POST /geocode: missing address -> 400 { error: "address is required" }', async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({}),
	})

	expect(res.status).toBe(400)
	await expect(res.json()).resolves.toEqual({ error: "address is required", detail: null })
})

test("POST /geocode: engine.geocode absent -> 503 (deps missing in production)", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "x" }),
	})

	expect(res.status).toBe(503)
	await expect(res.json()).resolves.toEqual({ error: "geocoder not available", detail: GEOCODER_UNAVAILABLE_DETAIL })
})

test("POST /geocode: a thrown engine error is recorded as an error tier, then rethrown into the 500 net", async () => {
	const app = createMailwomanAPI({
		geocode: async () => {
			throw new Error("resolver exploded")
		},
	})

	const res = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "x" }),
	})

	expect(res.status).toBe(500)
	await expect(res.json()).resolves.toEqual({ error: "internal error", detail: null })

	const metricsRes = await app.request("/metrics")
	const snapshot = (await metricsRes.json()) as { timings: { errors: number } }
	expect(snapshot.timings.errors).toBe(1)
})

// MARK: /batch

test("POST /batch: happy path returns one row per address, in order, per-row error isolation", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["1600 Pennsylvania Ave NW", "bad"] }),
	})

	expect(res.status).toBe(200)
	const body = (await res.json()) as { results: unknown[] }

	expect(body.results).toEqual([
		{ ...fixtureGeocodeResult("1600 Pennsylvania Ave NW"), support: null },
		{ input: "bad", error: "boom" },
	])
})

test("POST /batch: empty addresses array -> 200 { results: [] }, even with no engine", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: [] }),
	})

	expect(res.status).toBe(200)
	await expect(res.json()).resolves.toEqual({ results: [] })
})

test('POST /batch: wrong body shape -> 400 { error: "body must be { addresses: string[] } " }', async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["ok", 42] }),
	})

	expect(res.status).toBe(400)
	await expect(res.json()).resolves.toEqual({ error: "body must be { addresses: string[] }", detail: null })
})

test("POST /batch: over batchMax -> 413", async () => {
	const app = createMailwomanAPI(fullEngine, { batchMax: 2 })

	const res = await app.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["a", "b", "c"] }),
	})

	expect(res.status).toBe(413)
	await expect(res.json()).resolves.toEqual({ error: "batch too large: 3 > 2", detail: null })
})

test("POST /batch: engine.batch absent -> 503", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["a"] }),
	})

	expect(res.status).toBe(503)
	await expect(res.json()).resolves.toEqual({ error: "geocoder not available", detail: GEOCODER_UNAVAILABLE_DETAIL })
})

test("/batch records whole-call latency under the batch tier", async () => {
	resetMetricsForTest()
	const app = createMailwomanAPI({ batch: async () => ({ results: [] }) })

	await app.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["x"] }),
	})

	const snapshot = metricsSnapshot()
	expect(snapshot.timings.tiers["batch"]).toBe(1)
})

// MARK: /resolve

test("POST /resolve: happy path returns { tree } passed through the engine", async () => {
	const app = createMailwomanAPI(fullEngine)
	const tree = { raw: "Berlin", roots: [] }

	const res = await app.request("/resolve", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ tree }),
	})

	expect(res.status).toBe(200)
	await expect(res.json()).resolves.toEqual({ tree })
})

test('POST /resolve: wrong body shape -> 400 { error: "body must be { tree: AddressTree, opts? } " }', async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/resolve", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({}),
	})

	expect(res.status).toBe(400)
	await expect(res.json()).resolves.toEqual({ error: "body must be { tree: AddressTree, opts? }", detail: null })
})

test("POST /resolve: engine.resolveTree absent -> 503", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/resolve", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ tree: { raw: "x", roots: [] } }),
	})

	expect(res.status).toBe(503)
	await expect(res.json()).resolves.toEqual({ error: "resolver not available", detail: GEOCODER_UNAVAILABLE_DETAIL })
})

// MARK: /reload

test("POST /reload: happy path passes { reloaded, versions } through", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/reload", { method: "POST" })
	expect(res.status).toBe(200)
	await expect(res.json()).resolves.toEqual({ reloaded: true, versions: { wof: "v1" } })
})

test("POST /reload: engine.reload absent -> 503", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/reload", { method: "POST" })
	expect(res.status).toBe(503)
	await expect(res.json()).resolves.toEqual({ error: "geocoder not available", detail: GEOCODER_UNAVAILABLE_DETAIL })
})

test("POST /reload: enableReload false omits the route (404) and reloadToken requires matching auth", async () => {
	const disabled = createMailwomanAPI(fullEngine, { enableReload: false })

	expect((await disabled.request("/reload", { method: "POST" })).status).toBe(404)

	const guarded = createMailwomanAPI(fullEngine, { reloadToken: "admin-reload-secret" })

	expect((await guarded.request("/reload", { method: "POST" })).status).toBe(401)

	expect(
		(await guarded.request("/reload", { method: "POST", headers: { authorization: "Bearer wrong" } })).status
	).toBe(401)

	const viaBearer = await guarded.request("/reload", {
		method: "POST",
		headers: { authorization: "Bearer admin-reload-secret" },
	})

	expect(viaBearer.status).toBe(200)
	await expect(viaBearer.json()).resolves.toEqual({ reloaded: true, versions: { wof: "v1" } })

	const viaHeader = await guarded.request("/reload", {
		method: "POST",
		headers: { "x-reload-token": "admin-reload-secret" },
	})

	expect(viaHeader.status).toBe(200)
})

// MARK: /format — always available

test("POST /format: round-trips components into a formatted string + a non-empty canonicalKey", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/format", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({
			components: { house_number: "1600", road: "Pennsylvania Ave NW", city: "Washington" },
			country: "US",
		}),
	})

	expect(res.status).toBe(200)

	const body = (await res.json()) as {
		formatted: string
		canonicalKey: string
		lines: string[]
		standard?: string
		issues?: unknown[]
		s42Elements?: Record<string, string>
	}

	// The formatter template owns the exact rendering — only pin the required substring.
	expect(body.formatted).toContain("1600")
	expect(body.canonicalKey.length).toBeGreaterThan(0)
	expect(body.lines).toEqual(["1600"])
	expect(body.standard).toBeUndefined()
	expect(body.issues).toBeUndefined()
	expect(body.s42Elements).toBeUndefined()
})

test("POST /format: exposes additive lines, standard, issues, and s42Elements across postal profiles", async () => {
	const app = createMailwomanAPI({})

	const post = (payload: object) =>
		app.request("/format", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON(payload),
		})

	const uspsRes = await post({
		components: {
			house_number: "1600",
			street: "Pennsylvania Avenue Northwest",
			unit: "#4",
			locality: "Washington",
			region: "District of Columbia",
			postcode: "205000003",
		},
		country: "US",
		standard: "usps-pub28",
	})

	expect(uspsRes.status).toBe(200)

	const uspsBody = (await uspsRes.json()) as {
		formatted: string
		lines: string[]
		standard: string
		issues: unknown[]
		s42Elements?: Record<string, string>
	}

	expect(uspsBody.formatted).toBe("1600 PENNSYLVANIA AVE NW # 4\nWASHINGTON DC  20500-0003")
	expect(uspsBody.lines).toEqual(["1600 PENNSYLVANIA AVE NW # 4", "WASHINGTON DC  20500-0003"])
	expect(uspsBody.standard).toBe("usps-pub28")
	expect(uspsBody.issues).toEqual([])
	expect(uspsBody.s42Elements).toBeUndefined()

	const afnorRes = await post({
		components: {
			house_number: "1234",
			street: "Avenue Extrêmementlonguenomderueimpossibleréduire",
			locality: "Paris",
			postcode: "75002",
			cedex: "CEDEX 02",
		},
		country: "FR",
		standard: "afnor-nf-z-10-011",
	})

	expect(afnorRes.status).toBe(200)

	const afnorBody = (await afnorRes.json()) as {
		lines: string[]
		standard: string
		issues: Array<{ code: string; line?: number }>
	}

	expect(afnorBody.standard).toBe("afnor-nf-z-10-011")
	expect(afnorBody.lines).toEqual(["1234 AV EXTREMEMENTLONGUENOMDERUEIMPOSSIBLEREDUIRE", "75002 PARIS CEDEX 02"])
	expect(afnorBody.issues).toEqual([expect.objectContaining({ code: "line_length_exceeded", line: 1 })])

	const s42Res = await post({
		components: {
			house_number: "12",
			street: "Main",
			street_suffix: "Road",
			locality: "Springfield",
			postcode: "102 00",
		},
		country: "CZ",
		options: { standard: "upu-s42" },
	})

	expect(s42Res.status).toBe(200)

	const s42Body = (await s42Res.json()) as {
		standard: string
		lines: string[]
		issues: unknown[]
		s42Elements: Record<string, string>
	}

	expect(s42Body.standard).toBe("upu-s42")
	expect(s42Body.issues).toEqual([])
	expect(s42Body.s42Elements["U40.35.00.00"]).toBe("Springfield")
	expect(s42Body.s42Elements["U40.13.00.00"]).toBe("102 00")

	const badRes = await post({
		components: { locality: "Paris" },
		country: "FR",
		options: { standard: "not-a-standard" },
	})

	expect(badRes.status).toBe(400)
})

// A postcode the client sends with a prefix prints as sent, and the layout's prefix
// is added only where the layout prints one and the value lacks it.
test.each([
	["FI", "FI-15860", "FI-15860 HOLLOLA"],
	["FI", "15860", "15860 HOLLOLA"],
	["CY", "CY-2008", "CY-2008 STROVOLOS"],
	["HR", "HR-10000", "HR-10000 ZAGREB"],
	["HR", "10000", "HR-10000 ZAGREB"],
])("POST /format: prints %s's postcode %s as %s", async (country, postcode, line) => {
	const app = createMailwomanAPI({})
	const locality = line.split(" ")[1]

	const res = await app.request("/format", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ components: { postcode, locality }, country }),
	})

	expect(res.status).toBe(200)
	const body = (await res.json()) as { formatted: string }
	expect(body.formatted).toBe(line)
})

test("POST /format: a multi-span component value collapses to its first span", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/format", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({
			components: { house_number: ["1600", "1601"], road: "Pennsylvania Ave NW" },
			country: "US",
		}),
	})

	expect(res.status).toBe(200)
	const body = (await res.json()) as { formatted: string }
	expect(body.formatted).toContain("1600")
	expect(body.formatted).not.toContain("1601")
})

test("POST /format: a missing required field -> 400 in the api-kit envelope, NOT the raw zod shape", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/format", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ country: "US" }), // components missing
	})

	expect(res.status).toBe(400)
	const body = (await res.json()) as Record<string, unknown>
	expect(body["error"]).toBe("invalid request body")
	expect(typeof body["detail"]).toBe("string")
	// The api-kit envelope is exactly {error, detail?} — assert the raw zod validator shape leaked nowhere.
	expect(body["success"]).toBeUndefined()
	expect(body["issues"]).toBeUndefined()
	expect(Object.keys(body).toSorted()).toEqual(["detail", "error"])
})

// MARK: /health

test("GET /health: with an engine, spreads engine.health() alongside status + uptime_s", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/health")
	expect(res.status).toBe(200)
	const body = (await res.json()) as Record<string, unknown>
	expect(body["status"]).toBe("ok")
	expect(typeof body["uptime_s"]).toBe("number")
	expect(body["model"]).toEqual({ name: "test-model", version: "0.0.0" })
})

test("GET /health: without an engine, still answers 200 with status + uptime_s (health answers even when broken)", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/health")
	expect(res.status).toBe(200)
	const body = (await res.json()) as Record<string, unknown>
	expect(body["status"]).toBe("ok")
	expect(typeof body["uptime_s"]).toBe("number")
})

// MARK: /metrics

test("GET /metrics: reflects a recorded /geocode call", async () => {
	const app = createMailwomanAPI(fullEngine)
	const before = (await (await app.request("/metrics")).json()) as { timings: { total: number } }
	expect(before.timings.total).toBe(0)

	await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "1600 Pennsylvania Ave NW" }),
	})

	const after = (await (await app.request("/metrics")).json()) as {
		timings: { total: number; tiers: Record<string, number> }
	}

	expect(after.timings.total).toBe(1)
	expect(after.timings.tiers["address_point"]).toBe(1)
})

// MARK: /openapi.json

test("GET /openapi.json: absent unless the caller passes the document metadata", async () => {
	const res = await createMailwomanAPI(fullEngine).request("/openapi.json")

	expect(res.status).toBe(404)
})

test("GET /openapi.json: documents all 12 native paths, and is not self-referenced", async () => {
	const app = createMailwomanAPI(fullEngine, { docInfo: MAILWOMAN_API_DOC_INFO })

	const res = await app.request("/openapi.json")
	expect(res.status).toBe(200)

	const doc = (await res.json()) as {
		openapi: string
		paths: Record<string, { get?: unknown; post?: unknown }>
		components?: { schemas?: Record<string, unknown> }
	}

	expect(doc.openapi).toBe("3.1.0")

	expect(Object.keys(doc.paths).toSorted()).toEqual(
		[
			"/health",
			"/ready",
			"/metrics",
			"/batch",
			"/format",
			"/geocode",
			"/parse",
			"/parse/batch",
			"/reload",
			"/resolve",
			"/reverse",
			"/standardize",
		].toSorted()
	)

	expect(doc.paths["/parse/batch"]?.post).toBeDefined()
	expect(doc.paths["/reverse"]?.get).toBeDefined()
	expect(doc.paths["/reverse"]?.post).toBeDefined()
	expect(doc.paths["/standardize"]?.post).toBeDefined()
	expect(doc.components?.schemas?.["ParseBatchRequest"]).toBeDefined()
	expect(doc.components?.schemas?.["ParseBatchResponse"]).toBeDefined()
	expect(doc.components?.schemas?.["ReverseRequest"]).toBeDefined()
	expect(doc.components?.schemas?.["ReverseResponse"]).toBeDefined()
	expect(doc.components?.schemas?.["ReversePlace"]).toBeDefined()
	expect(doc.components?.schemas?.["StandardizeRequest"]).toBeDefined()
	expect(doc.components?.schemas?.["StandardizeResponse"]).toBeDefined()
	expect(doc.paths["/openapi.json"]).toBeUndefined()
})

test("GET /openapi.json: full-info document config lands (license, contact, servers, security, tags)", async () => {
	const app = createMailwomanAPI(fullEngine, { docInfo: MAILWOMAN_API_DOC_INFO })

	const res = await app.request("/openapi.json")

	const doc = (await res.json()) as {
		info: { license?: { name: string }; contact?: { name?: string; url?: string } }
		servers?: Array<{ url: string }>
		security?: unknown[]
		tags?: Array<{ name: string }>
	}

	expect(doc.info.license?.name).toBe("AGPL-3.0-only OR LicenseRef-Commercial")
	expect(doc.info.contact?.url).toBe("https://mailwoman.post")
	expect(doc.servers?.[0]?.url).toBe("http://{host}:{port}")
	expect(doc.security).toEqual([])
	expect(doc.tags?.map((t) => t.name)).toContain("meta")
})

// MARK: cors + body limit + the 500 safety net

test("CORS: permissive Access-Control-Allow-Origin on responses (browser clients), GET/POST/OPTIONS", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/health")
	expect(res.headers.get("access-control-allow-origin")).toBe("*")
})

test("CORS: preflight OPTIONS answers 204 with GET/POST/OPTIONS in Allow-Methods", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/geocode", {
		method: "OPTIONS",
		headers: { origin: "https://example.com", "access-control-request-method": "POST" },
	})

	expect(res.status).toBe(204)
	const allowed = res.headers.get("access-control-allow-methods") ?? ""
	expect(allowed).toContain("GET")
	expect(allowed).toContain("POST")
	expect(allowed).toContain("OPTIONS")
})

test("CORS: { cors: false } disables the headers (for a proxy that owns CORS)", async () => {
	const app = createMailwomanAPI(fullEngine, { cors: false })

	const res = await app.request("/health")
	expect(res.headers.get("access-control-allow-origin")).toBeNull()
})

test("bodyLimitBytes: an oversized POST answers 413, not a buffered crash", async () => {
	const app = createMailwomanAPI(fullEngine, { bodyLimitBytes: 16 })

	const res = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "well over sixteen bytes" }),
	})

	expect(res.status).toBe(413)
	await expect(res.json()).resolves.toEqual({ error: "request body too large", detail: null })
})

test("an engine fault answers the native 500 envelope without leaking raw internal error text", async () => {
	const app = createMailwomanAPI({
		parse: async () => {
			throw new Error("model exploded")
		},
	})

	const res = await app.request("/parse?address=x")
	expect(res.status).toBe(500)
	await expect(res.json()).resolves.toEqual({ error: "internal error", detail: null })
})

test("malformed JSON answers a 400 envelope, not a 500", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/format", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: "{truncated",
	})

	expect(res.status).toBe(400)
	await expect(res.json()).resolves.toEqual({ error: "invalid request body", detail: "malformed JSON" })
})

test(`POST /parse: an address past ${MAX_ADDRESS_LENGTH} chars -> 400`, async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "a".repeat(MAX_ADDRESS_LENGTH + 1) }),
	})

	expect(res.status).toBe(400)
})

test(`POST /parse: an address exactly at ${MAX_ADDRESS_LENGTH} chars is accepted`, async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "a".repeat(MAX_ADDRESS_LENGTH) }),
	})

	expect(res.status).toBe(200)
})

test("POST /batch: the length bound applies PER ROW, not just to the request", async () => {
	// The row cap bounds the number of addresses that arrive.
	// Without a per-element bound one request is still `batchMax` unbounded bodies.
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["350 5th Ave", "a".repeat(MAX_ADDRESS_LENGTH + 1)] }),
	})

	expect(res.status).toBe(400)
})

// MARK: engine stamp

const stamp = buildEngineStamp({ version: "9.2.0", expression: "AGPL-3.0-only OR LicenseRef-Commercial" })

test("engine option: every native body carries `engine` and every response carries the two headers", async () => {
	const app = createMailwomanAPI(fullEngine, { engine: stamp })

	const post = (path: string, body: unknown) =>
		app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: stringifyJSON(body) })

	for (const res of [
		await post("/parse", { address: "1600 Pennsylvania Ave NW" }),
		await post("/parse/batch", { addresses: ["1600 Pennsylvania Ave NW"] }),
		await post("/geocode", { address: "1600 Pennsylvania Ave NW" }),
		await post("/reverse", { lat: 40.7128, lon: -74.006 }),
		await app.request("/reverse?lat=40.7128&lon=-74.006"),
		await post("/resolve", { tree: { raw: "x", roots: [] } }),
		await post("/format", { components: { house_number: "1600", road: "Pennsylvania Ave NW" }, country: "US" }),
	]) {
		expect(res.status).toBe(200)
		expect(res.headers.get("server")).toBe("mailwoman/9.2.0 (AGPL-3.0-only)")
		expect(res.headers.get("link")).toBe('<https://mailwoman.post/license>; rel="license"')
		expect(((await res.json()) as { engine: EngineStamp }).engine).toEqual(stamp)
	}

	const health = await app.request("/health")

	expect(health.headers.get("link")).toBe('<https://mailwoman.post/license>; rel="license"')
	expect((await health.json()) as object).not.toHaveProperty("engine")
})

test("engine option: /batch stamps the envelope once, not the rows", async () => {
	const app = createMailwomanAPI(fullEngine, { engine: stamp })

	const res = await app.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["a", "b"] }),
	})

	const body = (await res.json()) as { engine: EngineStamp; results: object[] }

	expect(body.engine).toEqual(stamp)
	expect(body.results).toHaveLength(2)

	for (const row of body.results) {
		expect(row).not.toHaveProperty("engine")
	}
})

test("no engine option: no `engine` field and no headers", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "1600 Pennsylvania Ave NW" }),
	})

	expect(res.headers.get("server")).toBeNull()
	expect(res.headers.get("link")).toBeNull()
	expect((await res.json()) as object).not.toHaveProperty("engine")
})

// MARK: OSM bulk extraction safeguards (#2560)

function makeOSMCorroboration(primarySource: string, secondarySource: string): SourceCorroboration {
	return {
		status: "corroborated",
		agreement_threshold_m: 50,
		distance_m: 3.1,
		primary: {
			lat: 48.8566,
			lon: 2.3522,
			source: { source: primarySource, release: "2026-11-20" },
			epistemic_status: "observed",
		},
		secondary: {
			lat: 48.8566,
			lon: 2.3522,
			source: { source: secondarySource, release: "2026-11-20" },
			epistemic_status: "observed",
		},
	}
}

test("POST /geocode: enforces per-key OSM rate limit and daily quota without blocking other keys or non-OSM tiers", async () => {
	let clock = 1_700_000_000_000

	const app = createMailwomanAPI(
		{
			geocode: async (address) => {
				if (address.startsWith("osm:")) {
					return {
						...fixtureGeocodeResult(address, { source: "openstreetmap:de", release: "2026-11-20" }),
						tree: null,
					}
				}

				if (address.startsWith("corrob:")) {
					return {
						...fixtureGeocodeResult(address, { source: "ban:fr", release: "2026-07-10" }),
						corroboration: makeOSMCorroboration("ban:fr", "openstreetmap:fr"),
						tree: null,
					}
				}

				return {
					...fixtureGeocodeResult(address, { source: "overture:NAD", release: "2026-05-20.0" }),
					tree: null,
				}
			},
		},
		{
			engine: stamp,
			osmProtection: {
				rateLimit: { maxPerWindow: 2, windowMs: 60_000, maxPerDay: 3, dayWindowMs: 86_400_000, now: () => clock },
			},
		}
	)

	const post = (address: string, clientIP: string) =>
		app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json", "cf-connecting-ip": clientIP },
			body: stringifyJSON({ address }),
		})

	// 1st call: direct OSM consumes budget and receives attribution plus both Link relations.
	const first = await post("osm:1", "203.0.113.10")
	expect(first.status).toBe(200)
	expect(first.headers.get(OSM_RATE_LIMIT_REMAINING_HEADER)).toBe("1")
	expect(first.headers.get(OSM_QUOTA_REMAINING_HEADER)).toBe("2")
	expect(first.headers.get(OSM_ATTRIBUTION_HEADER)).toBe(OPENSTREETMAP_CREDIT)
	expect(first.headers.get("link")).toContain('rel="license"')
	expect(first.headers.get("link")).toContain(OSM_LINK_HEADER)

	// 2nd call: OSM-corroborated BAN result also triggers OSM accounting and attribution.
	const second = await post("corrob:2", "203.0.113.10")
	expect(second.status).toBe(200)
	expect(second.headers.get(OSM_RATE_LIMIT_REMAINING_HEADER)).toBe("0")
	expect(second.headers.get(OSM_QUOTA_REMAINING_HEADER)).toBe("1")
	expect(second.headers.get(OSM_ATTRIBUTION_HEADER)).toBe(OPENSTREETMAP_CREDIT)
	expect(((await second.json()) as { attribution?: unknown }).attribution).toEqual(OPENSTREETMAP_ATTRIBUTION)

	// 3rd call in the same window returns 429 with Retry-After and refuses to return OSM coordinates.
	const rateLimited = await post("osm:3", "203.0.113.10")
	expect(rateLimited.status).toBe(429)
	expect(rateLimited.headers.get("retry-after")).toBe("60")
	const rateLimitedBody = (await rateLimited.json()) as { error: string; lat?: unknown }
	expect(rateLimitedBody.error).toBe("osm rate limit exceeded")
	expect(rateLimitedBody.lat).toBeUndefined()

	// Non-OSM addresses for the exact same exhausted client still answer 200 with zero OSM headers.
	const nad = await post("nad:1", "203.0.113.10")
	expect(nad.status).toBe(200)
	expect(nad.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()

	// A separate client IP has its own independent budget.
	const beta = await post("osm:1", "203.0.113.11")
	expect(beta.status).toBe(200)

	// After the 1-minute window passes, the first client's 3rd daily OSM result succeeds
	// and the 4th hits the daily quota.
	clock += 60_000
	expect((await post("osm:4", "203.0.113.10")).status).toBe(200)
	const dailyLimited = await post("osm:5", "203.0.113.10")
	expect(dailyLimited.status).toBe(429)
	expect(Number(dailyLimited.headers.get("retry-after"))).toBeGreaterThan(80_000)
	expect(((await dailyLimited.json()) as { error: string }).error).toBe("osm daily quota exceeded")

	expect(metricsSnapshot().osm).toMatchObject({
		served: 4,
		rate_limited: 1,
		quota_exceeded: 1,
	})
})

test("POST /geocode: flags sequential house-number enumeration on OSM results but ignores non-OSM streets", async () => {
	const flaggedEvents: OSMEnumerationEvent[] = []

	const app = createMailwomanAPI(
		{
			geocode: async (address) => {
				const [prefix, houseNumber] = address.split(":")

				return {
					...fixtureGeocodeResult(
						address,
						prefix === "osm"
							? { source: "openstreetmap:nz", release: "2026-08-06" }
							: { source: "overture:NAD", release: "2026-05-20.0" }
					),
					countryCode: prefix === "osm" ? "NZ" : "US",
					street: "Queen Street",
					house_number: houseNumber ?? null,
					tree: null,
				}
			},
		},
		{
			osmProtection: {
				enumeration: {
					sequentialThreshold: 4,
					maxSequentialStep: 2,
					distinctThreshold: 10,
					onFlag: (event) => flaggedEvents.push(event),
				},
			},
		}
	)

	const post = (address: string) =>
		app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json", "x-api-key": "walker-secret" },
			body: stringifyJSON({ address }),
		})

	// Non-OSM sequential queries never trigger OSM enumeration flags.
	for (const n of ["2", "4", "6", "8", "10"]) {
		expect((await post(`nad:${n}`)).status).toBe(200)
	}

	expect(flaggedEvents).toHaveLength(0)

	// OSM sequential even-numbered walk crosses sequentialThreshold=4 on the fourth house.
	for (const n of ["2", "4", "6", "8"]) {
		expect((await post(`osm:${n}`)).status).toBe(200)
	}

	expect(flaggedEvents).toHaveLength(1)

	expect(flaggedEvents[0]).toMatchObject({
		event: "osm_enumeration_suspected",
		reason: "sequential",
		country: "NZ",
		street: "queen street",
		distinctHouseNumbers: 4,
		sequentialRunLength: 4,
	})

	expect(flaggedEvents[0]?.clientKey).not.toContain("walker-secret")
	expect(metricsSnapshot().osm.enumeration_flagged).toBe(1)
})

test("POST /batch: strips OSM corroboration from register rows, excludes primary OSM rows, and preserves attribution when opt-out", async () => {
	const batchEngine: MailwomanAPIEngine = {
		batch: async (addresses) => ({
			results: addresses.map((address) => {
				if (address === "osm-primary") {
					return fixtureGeocodeResult(address, { source: "openstreetmap:de", release: "2026-11-20" })
				}

				if (address === "ban-with-osm-corrob") {
					return {
						...fixtureGeocodeResult(address, { source: "ban:fr", release: "2026-07-10" }),
						corroboration: makeOSMCorroboration("ban:fr", "openstreetmap:fr"),
					}
				}

				return fixtureGeocodeResult(address, { source: "overture:NAD", release: "2026-05-20.0" })
			}),
		}),
	}

	// Default batch excludes primary OSM rows and strips secondary OSM corroboration.
	const defaultApp = createMailwomanAPI(batchEngine)

	const defaultRes = await defaultApp.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["osm-primary", "ban-with-osm-corrob", "nad"] }),
	})

	expect(defaultRes.status).toBe(200)
	expect(defaultRes.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()

	const defaultBody = (await defaultRes.json()) as {
		results: Array<GeocodeResult | { input: string; error: string }>
	}

	expect(defaultBody.results[0]).toEqual({ input: "osm-primary", error: OSM_BATCH_EXCLUDED_ERROR })
	expect((defaultBody.results[1] as GeocodeResult).coordinate_source?.source).toBe("ban:fr")
	expect((defaultBody.results[1] as GeocodeResult).corroboration).toBeUndefined()
	expect((defaultBody.results[2] as GeocodeResult).coordinate_source?.source).toBe("overture:NAD")
	expect(stringifyJSON(defaultBody.results[1])).not.toContain("openstreetmap")
	expect(metricsSnapshot().osm.batch_excluded).toBe(2)

	// Explicit excludeFromBatch: false attaches attribution headers and per-row attribution on OSM rows.
	const optOutApp = createMailwomanAPI(batchEngine, { osmProtection: { excludeFromBatch: false } })

	const optOutRes = await optOutApp.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["osm-primary", "nad"] }),
	})

	expect(optOutRes.status).toBe(200)
	expect(optOutRes.headers.get(OSM_ATTRIBUTION_HEADER)).toBe(OPENSTREETMAP_CREDIT)
	expect(optOutRes.headers.get("link")).toContain(OSM_LINK_HEADER)

	const optOutBody = (await optOutRes.json()) as {
		results: Array<GeocodeResult & { attribution?: unknown }>
	}

	expect(optOutBody.results[0]?.attribution).toEqual(OPENSTREETMAP_ATTRIBUTION)
	expect(optOutBody.results[1]?.attribution).toBeUndefined()
})

test("POST /batch excludes rows with OSM entity or corrections[] and sets allowOSMStandardization=false", async () => {
	const receivedBatchOpts: Array<{ excludeOSMSources?: boolean; allowOSMStandardization?: boolean }> = []

	const batchEngine: MailwomanAPIEngine = {
		batch: async (addresses, opts) => {
			receivedBatchOpts.push({
				excludeOSMSources: opts.excludeOSMSources,
				allowOSMStandardization: opts.allowOSMStandardization,
			})

			return {
				results: addresses.map((address) => {
					if (address === "osm-entity") {
						return {
							...fixtureGeocodeResult(address, null),
							resolution_tier: "venue",
							entity: {
								name: "Corner Cafe",
								categoryID: "cafe",
								confidence: 0.9,
								country: "DE",
								source: "openstreetmap:de",
								license: "ODbL-1.0",
								obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike],
							},
						}
					}

					if (address === "osm-correction") {
						return {
							...fixtureGeocodeResult(address, { source: "usgov-nad", release: "2026-11-21" }),
							corrections: [
								{
									field: "street",
									from: "Hauptstr",
									to: "Hauptstraße",
									source: "openstreetmap:de",
									license: "ODbL-1.0",
									obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike],
								},
							],
						} as GeocodeResult
					}

					return {
						...fixtureGeocodeResult(address, { source: "usgov-nad", release: "2026-11-21" }),
						entity: {
							name: "Chevron",
							categoryID: "gas_station",
							confidence: 0.98,
							country: "US",
							source: "overture:places",
							license: "CDLA-Permissive-2.0",
							obligations: [LicenseObligation.Attribution],
							brand_wikidata: "Q319642",
							source_record_id: "gers-1",
						},
					}
				}),
			}
		},
	}

	const app = createMailwomanAPI(batchEngine)

	const res = await app.request("/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["osm-entity", "osm-correction", "permissive-entity"] }),
	})

	expect(res.status).toBe(200)
	expect(res.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()
	expect(receivedBatchOpts).toEqual([{ excludeOSMSources: true, allowOSMStandardization: false }])

	const body = (await res.json()) as {
		results: Array<GeocodeResult | { input: string; error: string }>
	}

	expect(body.results[0]).toEqual({ input: "osm-entity", error: OSM_BATCH_EXCLUDED_ERROR })
	expect(body.results[1]).toEqual({ input: "osm-correction", error: OSM_BATCH_EXCLUDED_ERROR })
	expect((body.results[2] as GeocodeResult).entity?.license).toBe("CDLA-Permissive-2.0")
})

test("POST /geocode forwards allow_osm_standardization and maps policy refusal to 403", async () => {
	const seenFlags: Array<boolean | undefined> = []

	const engine: MailwomanAPIEngine = {
		geocode: async (address, opts) => {
			seenFlags.push(opts.allowOSMStandardization)

			if (opts.allowOSMStandardization) {
				throw new OSMStandardizationRefusedError()
			}

			return { ...fixtureGeocodeResult(address, null), tree: null }
		},
	}

	const app = createMailwomanAPI(engine)

	const defaultRes = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "10 Downing St, London" }),
	})

	expect(defaultRes.status).toBe(200)

	const refusedRes = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "10 Downing St, London", allow_osm_standardization: true }),
	})

	expect(refusedRes.status).toBe(403)
	const refusedBody = (await refusedRes.json()) as { error: string; detail: string }
	expect(refusedBody.error).toBe("osm_standardization_refused")
	expect(refusedBody.detail).toMatch(/MAILWOMAN_DATA_POLICY refuses share-alike/u)
	expect(seenFlags).toEqual([undefined, true])
})

test("GET /openapi.json: documents 429 on /geocode and the DataAttribution schema", async () => {
	const app = createMailwomanAPI(fullEngine, { docInfo: MAILWOMAN_API_DOC_INFO })
	const res = await app.request("/openapi.json")
	expect(res.status).toBe(200)

	const doc = (await res.json()) as {
		paths: Record<string, { post?: { responses?: Record<string, unknown> } }>
		components?: { schemas?: Record<string, unknown> }
	}

	expect(doc.paths["/geocode"]?.post?.responses?.["429"]).toBeDefined()
	expect(doc.components?.schemas?.["DataAttribution"]).toBeDefined()
	expect(doc.components?.schemas?.["AddressPlacement"]).toBeDefined()
	expect(doc.components?.schemas?.["AddressPositionPreference"]).toBeDefined()
	expect(doc.components?.schemas?.["AddressPosition"]).toBeDefined()
})

test("POST /geocode: forwards include_positions and position_preference and projects placement, source_snapshot_date, and positions", async () => {
	const received: GeocodeInit[] = []

	const app = createMailwomanAPI({
		geocode: async (address, init) => {
			received.push(init)

			const positions = init.includePositions
				? [
						{
							lat: 48.85661,
							lon: 2.35221,
							placement: "entrance" as const,
							rawPlacement: "entrée",
							source: "ban:fr",
							authority: "ign.fr",
							unit: null,
							distanceM: 4.2,
							chosen: init.positionPreference !== "rooftop",
						},
						{
							lat: 48.8567,
							lon: 2.3523,
							placement: "rooftop" as const,
							rawPlacement: "bâtiment",
							source: "ban:fr",
							authority: "ign.fr",
							unit: null,
							distanceM: 8.1,
							chosen: init.positionPreference === "rooftop",
						},
					]
				: undefined

			return {
				...fixtureGeocodeResult(address, {
					source: "ban:fr",
					release: "2026-12-01",
					source_snapshot_date: "2026-11-15",
				}),
				placement: init.positionPreference === "rooftop" ? "rooftop" : "entrance",
				rooftop: {
					localityNorm: "paris",
					postcode: "75004",
					placement: init.positionPreference === "rooftop" ? "rooftop" : "entrance",
				},
				...(positions ? { positions } : {}),
				tree: null,
			}
		},
	})

	const res = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({
			address: "10 Rue de Rivoli, 75004 Paris",
			include_positions: true,
			position_preference: "entrance",
		}),
	})

	expect(res.status).toBe(200)
	const body = (await res.json()) as GeocodeResult

	expect(received[0]).toMatchObject({
		includePositions: true,
		positionPreference: "entrance",
	})

	expect(body.placement).toBe("entrance")
	expect(body.rooftop?.placement).toBe("entrance")

	expect(body.coordinate_source).toEqual({
		source: "ban:fr",
		release: "2026-12-01",
		source_snapshot_date: "2026-11-15",
	})

	expect(body.positions).toHaveLength(2)
	expect(body.positions?.[0]).toMatchObject({ placement: "entrance", rawPlacement: "entrée", chosen: true })

	// Invalid position_preference is refused with 400.
	const bad = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "10 Rue de Rivoli, 75004 Paris", position_preference: "unknown" }),
	})

	expect(bad.status).toBe(400)
})

test("POST /geocode exposes profile=legal|functional and kind=address|grid_reference", async () => {
	const received: GeocodeInit[] = []

	const app = createMailwomanAPI({
		geocode: async (address, init) => {
			received.push(init)

			if (init.profile === "legal") {
				return {
					...fixtureGeocodeResult(address),
					lat: null,
					lon: null,
					resolution_tier: "admin",
					kind: "grid_reference",
					epistemic_status: "unresolved",
					tree: null,
				}
			}

			return {
				...fixtureGeocodeResult(address),
				lat: 28.622788,
				lon: 77.213033,
				resolution_tier: "digipin",
				kind: "grid_reference",
				epistemic_status: "derived",
				tree: null,
			}
		},
	})

	const functionalRes = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "39J-49L-L8T4" }),
	})

	expect(functionalRes.status).toBe(200)
	const functionalBody = (await functionalRes.json()) as GeocodeResult

	expect(received[0]?.profile).toBeUndefined()
	expect(functionalBody.kind).toBe("grid_reference")
	expect(functionalBody.lat).toBeCloseTo(28.622788, 5)

	const legalRes = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "39J-49L-L8T4", profile: "legal" }),
	})

	expect(legalRes.status).toBe(200)
	const legalBody = (await legalRes.json()) as GeocodeResult

	expect(received[1]?.profile).toBe("legal")
	expect(legalBody.kind).toBe("grid_reference")
	expect(legalBody.lat).toBeNull()
	expect(legalBody.lon).toBeNull()
	expect(legalBody.epistemic_status).toBe("unresolved")

	const invalidRes = await app.request("/geocode", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "39J-49L-L8T4", profile: "strict" }),
	})

	expect(invalidRes.status).toBe(400)
})

// MARK: /parse/batch

test("POST /parse/batch: happy path returns ordered rows with per-row error isolation", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["1600 Pennsylvania Ave NW", "bad"], debug: true }),
	})

	expect(res.status).toBe(200)
	const body = (await res.json()) as { results: unknown[] }

	expect(body.results).toEqual([
		fixtureParseResponse("1600 Pennsylvania Ave NW", true),
		{ input: "bad", error: "boom" },
	])
})

test("POST /parse/batch: falls back to engine.parse with per-row error and blank-input isolation", async () => {
	const seenModes: string[] = []

	const app = createMailwomanAPI({
		parse: async (address, opts) => {
			seenModes.push(opts.inputMode)

			if (address === "bad") throw new Error("parse boom")

			return fixtureParseResponse(address, opts.debug)
		},
	})

	const res = await app.request("/parse/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["1600 Pennsylvania Ave NW", "bad", "   "] }),
	})

	expect(res.status).toBe(200)
	const body = (await res.json()) as { results: unknown[] }

	expect(seenModes).toEqual(["formatted", "formatted"])

	expect(body.results).toEqual([
		fixtureParseResponse("1600 Pennsylvania Ave NW", false),
		{ input: "bad", error: "parse boom" },
		{ input: "", error: "address is required" },
	])
})

test("POST /parse/batch: empty addresses array -> 200 { results: [] }, even with no engine", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/parse/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: [] }),
	})

	expect(res.status).toBe(200)
	await expect(res.json()).resolves.toEqual({ results: [] })
})

test('POST /parse/batch: wrong body shape -> 400 { error: "body must be { addresses: string[] }" }', async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/parse/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["ok", 42] }),
	})

	expect(res.status).toBe(400)
	await expect(res.json()).resolves.toEqual({ error: "body must be { addresses: string[] }", detail: null })
})

test("POST /parse/batch: over batchMax -> 413", async () => {
	const app = createMailwomanAPI(fullEngine, { batchMax: 2 })

	const res = await app.request("/parse/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["a", "b", "c"] }),
	})

	expect(res.status).toBe(413)
	await expect(res.json()).resolves.toEqual({ error: "batch too large: 3 > 2", detail: null })
})

test("POST /parse/batch: engine.parse and engine.parseBatch absent -> 501", async () => {
	const app = createMailwomanAPI({})

	const res = await app.request("/parse/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["1600 Pennsylvania Ave NW"] }),
	})

	expect(res.status).toBe(501)
	await expect(res.json()).resolves.toEqual({ error: "parse not implemented", detail: null })
})

test("POST /parse/batch: stamps envelope once and records parse_batch timing", async () => {
	resetMetricsForTest()
	const app = createMailwomanAPI(fullEngine, { engine: stamp })

	const res = await app.request("/parse/batch", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ addresses: ["a", "b"] }),
	})

	expect(res.status).toBe(200)
	const body = (await res.json()) as { engine: EngineStamp; results: object[] }
	expect(body.engine).toEqual(stamp)
	expect(body.results).toHaveLength(2)

	for (const row of body.results) {
		expect(row).not.toHaveProperty("engine")
	}

	expect(metricsSnapshot().timings.tiers["parse_batch"]).toBe(1)
})

// MARK: /reverse

test("GET /reverse: happy path forwards lat, lon, layers, and limit", async () => {
	const calls: Array<{ lat: number; lon: number; init: ReverseInit }> = []

	const app = createMailwomanAPI({
		reverse: async (lat, lon, init) => {
			calls.push({ lat, lon, init })

			return fixtureReverseResponse(lat, lon, init)
		},
	})

	const res = await app.request("/reverse?lat=40.7128&lon=-74.006&layers=locality,country&limit=1")
	expect(res.status).toBe(200)

	const body = (await res.json()) as ReverseResponse
	expect(body.lat).toBe(40.7128)
	expect(body.lon).toBe(-74.006)
	expect(body.containment).toBe("polygon")
	expect(body.hierarchy).toHaveLength(1)
	expect(body.hierarchy[0]?.placetype).toBe("locality")
	expect(calls).toEqual([{ lat: 40.7128, lon: -74.006, init: { layers: ["locality", "country"], limit: 1 } }])
})

test("GET /reverse: accepts zero coordinates and comma-separated layers with whitespace", async () => {
	const calls: Array<{ lat: number; lon: number; init: ReverseInit }> = []

	const app = createMailwomanAPI({
		reverse: async (lat, lon, init) => {
			calls.push({ lat, lon, init })

			return fixtureReverseResponse(lat, lon, init)
		},
	})

	const res = await app.request("/reverse?lat=0&lon=0&layers=region,%20country")
	expect(res.status).toBe(200)
	expect(calls).toEqual([{ lat: 0, lon: 0, init: { layers: ["region", "country"] } }])
})

test("POST /reverse: happy path forwards lat, lon, layers, and limit", async () => {
	const app = createMailwomanAPI(fullEngine)

	const res = await app.request("/reverse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ lat: 40.7128, lon: -74.006, layers: ["region", "country"], limit: 2 }),
	})

	expect(res.status).toBe(200)
	const body = (await res.json()) as ReverseResponse
	expect(body.containment).toBe("polygon")
	expect(body.hierarchy.map((p) => p.placetype)).toEqual(["region", "country"])
})

test("GET /reverse: missing, non-numeric, out-of-range coordinates, or invalid limit -> 400", async () => {
	const app = createMailwomanAPI(fullEngine)

	for (const path of [
		"/reverse",
		"/reverse?lat=&lon=0",
		"/reverse?lat=abc&lon=0",
		"/reverse?lat=91&lon=0",
		"/reverse?lat=-90.1&lon=0",
		"/reverse?lat=0&lon=181",
		"/reverse?lat=0&lon=-180.1",
		"/reverse?lat=40&lon=-74&limit=0",
		"/reverse?lat=40&lon=-74&limit=1.5",
		"/reverse?lat=40&lon=-74&limit=65",
		`/reverse?lat=40&lon=-74&layers=${Array.from({ length: 17 }, (_, i) => `l${i}`).join(",")}`,
	]) {
		const res = await app.request(path)
		expect(res.status, path).toBe(400)
	}
})

test("POST /reverse: out-of-range coordinates or invalid limit -> 400", async () => {
	const app = createMailwomanAPI(fullEngine)

	for (const payload of [
		{},
		{ lat: 91, lon: 0 },
		{ lat: -91, lon: 0 },
		{ lat: 0, lon: 181 },
		{ lat: 0, lon: -181 },
		{ lat: "40.7", lon: -74 },
		{ lat: 40.7, lon: -74, limit: 0 },
		{ lat: 40.7, lon: -74, limit: 65 },
	]) {
		const res = await app.request("/reverse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON(payload),
		})

		expect(res.status, stringifyJSON(payload)).toBe(400)
	}
})

test("GET and POST /reverse: engine.reverse absent -> 503 with place_bbox guidance", async () => {
	const app = createMailwomanAPI({})

	const getRes = await app.request("/reverse?lat=40.7128&lon=-74.006")
	expect(getRes.status).toBe(503)

	await expect(getRes.json()).resolves.toEqual({
		error: "reverse geocoder not available",
		detail: REVERSE_UNAVAILABLE_DETAIL,
	})

	const postRes = await app.request("/reverse", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ lat: 40.7128, lon: -74.006 }),
	})

	expect(postRes.status).toBe(503)

	await expect(postRes.json()).resolves.toEqual({
		error: "reverse geocoder not available",
		detail: REVERSE_UNAVAILABLE_DETAIL,
	})
})

test("/reverse records timing under the reverse tier", async () => {
	resetMetricsForTest()
	const app = createMailwomanAPI(fullEngine)

	await app.request("/reverse?lat=40.7128&lon=-74.006")
	expect(metricsSnapshot().timings.tiers["reverse"]).toBe(1)
})
