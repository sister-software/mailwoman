// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OSM_ATTRIBUTION_HEADER } from "@mailwoman/api-kit"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test } from "vitest"

import {
	API_CAPABILITIES,
	API_PROFILES,
	createMailwomanAPI,
	DATA_ATTRIBUTION_HEADER,
	DATA_LICENSE_HEADER,
	DATA_VINTAGE_HEADER,
	MAILWOMAN_API_DOC_INFO,
	type MailwomanAPIEngine,
	OGCCollectionID,
	parseAPIProfile,
	parseCapabilityList,
	resolveCapabilities,
} from "#index"

const fullEngine: MailwomanAPIEngine = {
	parse: async (address) => ({
		input: address,
		components: [{ tag: "locality", value: "Paris" }],
		tree: { raw: address, roots: [] },
		debug: null,
	}),
	parseBatch: async (addresses) => ({
		results: addresses.map((address) => ({
			input: address,
			components: [{ tag: "locality", value: "Paris" }],
			tree: { raw: address, roots: [] },
			debug: null,
		})),
	}),
	geocode: async (address) => ({
		coordinate_source: { source: "overture:NAD", release: "2026-10-01" },
		input: address,
		components: {},
		dropped_components: null,
		unfollowed_components: null,
		lat: 48.8566,
		lon: 2.3522,
		resolution_tier: "admin",
		epistemic_status: "observed",
		derivation: null,
		entity: null,
		rooftop: null,
		uncertainty_m: 100,
		locality: "Paris",
		region: null,
		postcode: null,
		house_number: null,
		street: null,
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: "FR",
		hierarchy: [],
		candidates: [],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: null,
		authoritative: null,
		tree: null,
	}),
	batch: async () => ({ results: [] }),
	reverse: async (lat, lon) => ({
		lat,
		lon,
		containment: "polygon",
		hierarchy: [],
	}),
	health: async () => ({ model: { name: "fixture", version: "1.0.0" } }),
}

describe("capability registry and profiles", () => {
	test("declares 8 orthogonal capabilities and 4 named preset profiles", () => {
		expect(API_CAPABILITIES).toEqual(["parse", "format", "geocode", "reverse", "poi", "tiles", "ogc", "processes"])

		expect(Object.keys(API_PROFILES)).toEqual(["parse-only", "geocoder", "tiles-only", "full"])
		expect(API_PROFILES["parse-only"]).toEqual(["parse", "format"])
		expect(API_PROFILES.geocoder).toEqual(["parse", "format", "geocode", "reverse"])
		expect(API_PROFILES["tiles-only"]).toEqual(["tiles", "ogc"])
		expect(API_PROFILES.full).not.toContain("ogc:items")
	})

	test("parseCapabilityList validates tokens and implicitly enables ogc for ogc:items", () => {
		const parsed = parseCapabilityList("parse, format, ogc:items")

		expect([...parsed]).toEqual(["parse", "format", "ogc:items", "ogc"])
		expect(() => parseCapabilityList("unknown-cap")).toThrow("Unknown API capability")
		expect(() => parseCapabilityList(" , ")).toThrow("cannot be empty")
	})

	test("parseAPIProfile validates preset names and resolveCapabilities returns null when omitted", () => {
		expect(parseAPIProfile("PARSE-ONLY")).toBe("parse-only")
		expect(() => parseAPIProfile("unknown")).toThrow("Unknown API profile")
		expect(resolveCapabilities({})).toBeNull()
	})
})

describe("capability-filtered HTTP app, /ready, and provenance headers", () => {
	test("parse-only profile mounts parse, format, health, ready, and openapi while returning 404 on geocode and reverse", async () => {
		const app = createMailwomanAPI(fullEngine, {
			profile: "parse-only",
			docInfo: MAILWOMAN_API_DOC_INFO,
			ogc: {
				engine: {
					collections: [{ id: OGCCollectionID.Places, regions: null }],
					search: async () => [],
				},
			},
		})

		const parseRes = await app.request("/parse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "10 Rue de Rivoli, Paris" }),
		})

		expect(parseRes.status).toBe(200)

		const parseBatchRes = await app.request("/parse/batch", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ addresses: ["10 Rue de Rivoli, Paris"] }),
		})

		expect(parseBatchRes.status).toBe(200)

		const formatRes = await app.request("/format", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ components: { locality: "Paris" }, country: "FR" }),
		})

		expect(formatRes.status).toBe(200)

		expect((await app.request("/health")).status).toBe(200)

		const readyRes = await app.request("/ready")

		expect(readyRes.status).toBe(200)

		const readyBody = (await readyRes.json()) as {
			status: string
			capabilities: Record<string, string>
		}

		expect(readyBody.status).toBe("ready")
		expect(readyBody.capabilities["parse"]).toBe("ready")
		expect(readyBody.capabilities["format"]).toBe("ready")
		expect(readyBody.capabilities["geocode"]).toBe("disabled")
		expect(readyBody.capabilities["reverse"]).toBe("disabled")
		expect(readyBody.capabilities["ogc"]).toBe("disabled")

		const geocodeRes = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "Paris" }),
		})

		expect(geocodeRes.status).toBe(404)
		expect((await app.request("/reverse?lat=48.8566&lon=2.3522")).status).toBe(404)
		expect((await app.request("/collections")).status).toBe(404)
		expect((await app.request("/conformance")).status).toBe(404)

		const openAPIRes = await app.request("/openapi.json")

		expect(openAPIRes.status).toBe(200)

		const spec = (await openAPIRes.json()) as { paths: Record<string, unknown> }

		expect(spec.paths["/parse"]).toBeDefined()
		expect(spec.paths["/parse/batch"]).toBeDefined()
		expect(spec.paths["/format"]).toBeDefined()
		expect(spec.paths["/health"]).toBeDefined()
		expect(spec.paths["/ready"]).toBeDefined()
		expect(spec.paths["/geocode"]).toBeUndefined()
		expect(spec.paths["/reverse"]).toBeUndefined()
		expect(spec.paths["/collections"]).toBeUndefined()
	})

	test("tiles-only profile mounts OGC collections without /search when geocode is disabled", async () => {
		const app = createMailwomanAPI(
			{},
			{
				profile: "tiles-only",
				docInfo: MAILWOMAN_API_DOC_INFO,
				ogc: {
					engine: {
						collections: [{ id: OGCCollectionID.PlusCodes, regions: null }],
						search: async () => [],
					},
				},
			}
		)

		expect((await app.request("/collections")).status).toBe(200)
		expect((await app.request("/search?q=Paris")).status).toBe(404)
		expect((await app.request("/parse", { method: "POST" })).status).toBe(404)
	})

	test("GET /ready returns 503 when an enabled capability is degraded and surfaces policy refusals", async () => {
		const app = createMailwomanAPI(
			{
				readiness: async () => ({
					capabilities: { parse: "ready", geocode: "degraded" },
					dataPolicy: "strict",
					policyRefusals: ["strict policy refuses candidate.db and non-permissive layers"],
					layers: { "address-points": "2026-10-01" },
				}),
			},
			{ profile: "geocoder", dataPolicy: "strict" }
		)

		const res = await app.request("/ready")

		expect(res.status).toBe(503)

		const body = (await res.json()) as {
			status: string
			data_policy: string | null
			policy_refusals: string[]
			layers: Record<string, string>
		}

		expect(body.status).toBe("degraded")
		expect(body.data_policy).toBe("strict")
		expect(body.policy_refusals).toEqual(["strict policy refuses candidate.db and non-permissive layers"])
		expect(body.layers).toEqual({ "address-points": "2026-10-01" })
	})

	test("stamps X-Data-License and X-Data-Vintage uniformly while omitting X-Data-Attribution on non-OSM responses", async () => {
		const stamp: EngineStamp = {
			name: "mailwoman",
			version: "13.1.0",
			license: "AGPL-3.0-only",
			license_url: "https://mailwoman.post/license",
			notice: null,
		}

		const app = createMailwomanAPI(
			{
				geocode: async (address) => ({
					...(await fullEngine.geocode!(address, {
						inputMode: "auto",
						bias: [],
						parent: null,
						includeTree: false,
					})),
					coordinate_source:
						address === "osm"
							? { source: "openstreetmap:fr", release: "2026-10-26" }
							: { source: "ban:fr", release: "2026-10-01" },
				}),
			},
			{
				engine: stamp,
				provenance: { vintage: "2026-11-01" },
			}
		)

		const nonOSM = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json", origin: "https://example.org" },
			body: stringifyJSON({ address: "ban" }),
		})

		expect(nonOSM.status).toBe(200)
		expect(nonOSM.headers.get(DATA_LICENSE_HEADER)).toBe("AGPL-3.0-only")
		expect(nonOSM.headers.get(DATA_VINTAGE_HEADER)).toBe("2026-11-01")
		expect(nonOSM.headers.get(DATA_ATTRIBUTION_HEADER)).toBeNull()

		const exposed = nonOSM.headers.get("access-control-expose-headers") ?? ""

		expect(exposed).toContain(DATA_LICENSE_HEADER)
		expect(exposed).toContain(DATA_VINTAGE_HEADER)
		expect(exposed).toContain(DATA_ATTRIBUTION_HEADER)

		const osmRes = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "osm" }),
		})

		expect(osmRes.status).toBe(200)
		expect(osmRes.headers.get(OSM_ATTRIBUTION_HEADER)).toContain("OpenStreetMap")
		expect(osmRes.headers.get(DATA_LICENSE_HEADER)).toBe("ODbL-1.0")
		expect(osmRes.headers.get(DATA_VINTAGE_HEADER)).toBe("2026-10-26")
	})
})
