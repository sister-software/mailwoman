// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OPENSTREETMAP_ATTRIBUTION, OSM_ATTRIBUTION_HEADER } from "@mailwoman/api-kit/osm"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import { createMailwomanAPI } from "#app"
import type { ReverseInit } from "#engine"
import type { ReverseResponse } from "#operations/reverse/point"

const NYC_HIERARCHY = [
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

describe("reverse routes with POI attribution, policy checks, and formatting", () => {
	test("non-OSM admin reverse omits X-Data-Attribution and populates formatted display text", async () => {
		const app = createMailwomanAPI({
			reverse: async (lat, lon) => ({
				lat,
				lon,
				containment: "polygon",
				hierarchy: NYC_HIERARCHY,
				osmUsed: false,
			}),
		})

		const res = await app.request("/reverse?lat=40.7128&lon=-74.006")
		expect(res.status).toBe(200)
		expect(res.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()

		const body = (await res.json()) as ReverseResponse
		expect(body.attribution).toBeUndefined()
		expect(body.formatted).toContain("New York")
	})

	test("OSM POI reverse attaches X-Data-Attribution, forwards radius, and respects rate limits", async () => {
		const seenInits: ReverseInit[] = []

		const app = createMailwomanAPI(
			{
				reverse: async (lat, lon, init) => {
					seenInits.push(init)

					return {
						lat,
						lon,
						containment: "polygon",
						hierarchy: NYC_HIERARCHY,
						pois: [
							{
								name: "Joe's Coffee",
								category: "cafe",
								brandWikidata: null,
								lat: 40.713,
								lon: -74.0061,
								country: "US",
								distanceM: 24,
								street: "Broadway",
							},
						],
						osmUsed: true,
						osmRelease: "2026-10-26",
					}
				},
			},
			{
				osmProtection: {
					rateLimit: { maxPerWindow: 1, windowMs: 60_000, maxPerDay: 10 },
				},
			}
		)

		const first = await app.request("/reverse?lat=40.7128&lon=-74.006&layers=admin,poi&radius=250&limit=3")
		expect(first.status).toBe(200)
		expect(first.headers.get(OSM_ATTRIBUTION_HEADER)).toBe(OPENSTREETMAP_ATTRIBUTION.notice)
		expect(seenInits).toEqual([{ layers: ["admin", "poi"], limit: 3, radius: 250 }])

		const body = (await first.json()) as ReverseResponse
		expect(body.attribution).toEqual(OPENSTREETMAP_ATTRIBUTION)
		expect(body.pois?.[0]?.name).toBe("Joe's Coffee")

		const limited = await app.request("/reverse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ lat: 40.7128, lon: -74.006, layers: ["poi"], radius: 250 }),
		})

		expect(limited.status).toBe(429)
		expect(limited.headers.get("Retry-After")).toBeTruthy()
	})

	test("MAILWOMAN_DATA_POLICY=no-share-alike refuses poi reverse with 403 while admitting admin reverse", async () => {
		const app = createMailwomanAPI(
			{
				reverse: async (lat, lon) => ({
					lat,
					lon,
					containment: "polygon",
					hierarchy: NYC_HIERARCHY,
				}),
			},
			{ dataPolicy: "no-share-alike" }
		)

		const refused = await app.request("/reverse?lat=40.7128&lon=-74.006&layers=poi")
		expect(refused.status).toBe(403)

		const allowed = await app.request("/reverse?lat=40.7128&lon=-74.006&layers=admin")
		expect(allowed.status).toBe(200)
	})

	test("invalid radius returns 400", async () => {
		const app = createMailwomanAPI({
			reverse: async (lat, lon) => ({
				lat,
				lon,
				containment: "polygon",
				hierarchy: NYC_HIERARCHY,
			}),
		})

		expect((await app.request("/reverse?lat=40.7&lon=-74&radius=0")).status).toBe(400)
		expect((await app.request("/reverse?lat=40.7&lon=-74&radius=99999")).status).toBe(400)
	})
})
