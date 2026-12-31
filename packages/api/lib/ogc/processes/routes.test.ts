// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import { createMailwomanAPI } from "#app"
import type { MailwomanAPIEngine } from "#engine"
import { OGCCollectionID } from "#ogc/collections"
import { OGC_PROCESSES_CONFORMANCE_CLASSES } from "#ogc/processes/catalog"

const fixtureEngine: MailwomanAPIEngine = {
	parse: async (address) => ({
		input: address,
		components: [
			{ tag: "house_number", value: "1600" },
			{ tag: "street", value: "Pennsylvania Ave NW" },
		],
		tree: { raw: address, roots: [] },
		debug: null,
	}),
	geocode: async (address, init) => ({
		coordinate_source: { source: "overture:NAD", release: "2026-10-01" },
		input: address,
		components: { street: "Pennsylvania Ave NW" },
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
		locality: "Washington",
		region: "DC",
		postcode: "20500",
		house_number: "1600",
		street: "Pennsylvania Ave NW",
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: "US",
		hierarchy: [],
		candidates: [],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: null,
		authoritative: null,
		...(init.includePositions
			? {
					positions: [
						{
							lat: 38.8979,
							lon: -77.0366,
							placement: "access" as const,
							rawPlacement: "driveway",
							source: "overture:NAD",
							authority: "dc.gov",
							unit: null,
							distanceM: 12,
							chosen: false,
						},
						{
							lat: 38.8977,
							lon: -77.0365,
							placement: "rooftop" as const,
							rawPlacement: "building",
							source: "overture:NAD",
							authority: "dc.gov",
							unit: null,
							distanceM: 0,
							chosen: true,
						},
					],
				}
			: {}),
		tree: null,
	}),
	reverse: async (lat, lon) => ({
		lat,
		lon,
		containment: "polygon",
		hierarchy: [
			{
				id: 85_931_779,
				name: "Washington",
				placetype: "locality",
				country: "US",
				lat: 38.8977,
				lon: -77.0365,
				distanceKm: null,
			},
		],
	}),
}

describe("OGC API - Processes 1.0 Core and opt-in RoutableAccessHint", () => {
	test("lists enabled processes, serves JSON Schema descriptions, and executes synchronously", async () => {
		const app = createMailwomanAPI(fixtureEngine, {
			profile: "full",
			ogc: {
				engine: {
					collections: [{ id: OGCCollectionID.Places, regions: null }],
					search: async () => [],
				},
			},
		})

		const conformance = (await (await app.request("/conformance?f=json")).json()) as { conformsTo: string[] }

		for (const uri of OGC_PROCESSES_CONFORMANCE_CLASSES) {
			expect(conformance.conformsTo).toContain(uri)
		}

		const listRes = await app.request("/processes")

		expect(listRes.status).toBe(200)

		const listBody = (await listRes.json()) as { processes: Array<{ id: string }> }

		expect(listBody.processes.map((p) => p.id)).toEqual([
			"parse-address",
			"geocode",
			"reverse-geocode",
			"standardize-address",
			"format-address",
		])

		const descRes = await app.request("/processes/geocode")

		expect(descRes.status).toBe(200)

		expect(await descRes.json()).toMatchObject({
			id: "geocode",
			jobControlOptions: ["sync-execute"],
			outputTransmission: ["value"],
			inputs: {
				address: { minOccurs: 1 },
				include_access_hint: { schema: { type: "boolean" } },
			},
		})

		const execRes = await app.request("/processes/geocode/execution", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				inputs: {
					address: "1600 Pennsylvania Ave NW, Washington DC",
					include_access_hint: true,
					access_hint_router: "valhalla",
				},
			}),
		})

		expect(execRes.status).toBe(200)

		const execBody = (await execRes.json()) as {
			result: {
				access_hint: {
					accessKind: string
					routablePoint: { lat: number; lon: number }
					displayPoint: { lat: number; lon: number }
					router_payload: { lat: number; display_lat: number; street: string }
				}
			}
		}

		expect(execBody.result.access_hint.accessKind).toBe("entrance")
		expect(execBody.result.access_hint.routablePoint).toEqual({ lat: 38.8979, lon: -77.0366 })
		expect(execBody.result.access_hint.displayPoint).toEqual({ lat: 38.8977, lon: -77.0365 })
		expect(execBody.result.access_hint.router_payload.street).toBe("Pennsylvania Ave NW")
		expect(execBody.result.access_hint.router_payload.display_lat).toBe(38.8977)

		const parseExec = await app.request("/processes/parse-address/execution", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ inputs: { address: "1600 Pennsylvania Ave NW" }, response: "raw" }),
		})

		expect(parseExec.status).toBe(200)
		expect(await parseExec.json()).toMatchObject({ input: "1600 Pennsylvania Ave NW" })

		const reverseExec = await app.request("/processes/reverse-geocode/execution", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ inputs: { lat: 38.8977, lon: -77.0365 } }),
		})

		expect(reverseExec.status).toBe(200)
		expect(await reverseExec.json()).toMatchObject({ result: { containment: "polygon" } })

		const formatExec = await app.request("/processes/format-address/execution", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ inputs: { components: { locality: "Paris" }, country: "FR" } }),
		})

		expect(formatExec.status).toBe(200)
		expect(await formatExec.json()).toMatchObject({ result: { formatted: "Paris" } })
	})

	test("omits disabled processes, returns RFC 7807 problem+json on /processes/*, and preserves application/json on Features", async () => {
		const app = createMailwomanAPI(fixtureEngine, {
			capabilities: ["parse", "format", "processes", "ogc"],
			ogc: {
				engine: {
					collections: [{ id: OGCCollectionID.Places, regions: null }],
					search: async () => [],
				},
			},
		})

		const listBody = (await (await app.request("/processes")).json()) as { processes: Array<{ id: string }> }

		expect(listBody.processes.map((p) => p.id)).toEqual(["parse-address", "format-address"])

		const disabledProcess = await app.request("/processes/geocode")

		expect(disabledProcess.status).toBe(404)
		expect(disabledProcess.headers.get("content-type")).toContain("application/problem+json")
		expect(await disabledProcess.json()).toMatchObject({ status: 404, title: "No Such Process" })

		const badInputs = await app.request("/processes/parse-address/execution", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ inputs: {} }),
		})

		expect(badInputs.status).toBe(400)
		expect(badInputs.headers.get("content-type")).toContain("application/problem+json")

		// OGC Features errors remain application/json { error, detail }.
		const featuresErr = await app.request("/collections/does-not-exist")

		expect(featuresErr.status).toBe(404)
		expect(featuresErr.headers.get("content-type")).toContain("application/json")
		expect(await featuresErr.json()).toMatchObject({ error: "collection not found" })
	})

	test("POST /geocode omits access_hint by default and attaches it only when include_access_hint is true", async () => {
		const app = createMailwomanAPI(fixtureEngine)

		const defaultRes = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "1600 Pennsylvania Ave NW" }),
		})

		expect(defaultRes.status).toBe(200)

		const defaultBody = (await defaultRes.json()) as Record<string, unknown>

		expect(defaultBody["access_hint"]).toBeUndefined()
		expect(defaultBody["positions"]).toBeUndefined()

		const optInRes = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				address: "1600 Pennsylvania Ave NW",
				include_access_hint: true,
				access_hint_router: "graphhopper",
			}),
		})

		expect(optInRes.status).toBe(200)

		const optInBody = (await optInRes.json()) as {
			access_hint: { accessKind: string; router_payload: { point: [number, number]; pointHint: string } }
		}

		expect(optInBody.access_hint.accessKind).toBe("entrance")
		expect(optInBody.access_hint.router_payload.point).toEqual([-77.0366, 38.8979])
		expect(optInBody.access_hint.router_payload.pointHint).toBe("Pennsylvania Ave NW")
	})
})
