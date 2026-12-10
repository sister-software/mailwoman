// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Leaves OpenStreetMap databases absent from `OSM_PLACES_BUCKET`.
 *
 *   Verifies 503 on required OSM routes and `source: null` misses when OSM streets are absent.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { StreetRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/street"
import { env, exports } from "cloudflare:workers"
import { describe, expect, test } from "vitest"

import { OSM_PLACES_DATABASE_KEY, OSM_STREET_TABLE_KEY, STREET_INDEX_KEY } from "#services"

const bytes = (base64: string) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))

describe("absent OpenStreetMap databases", () => {
	test("answers 503 with the cross-origin header on the OSM landmark route", async () => {
		expect(await env.OSM_PLACES_BUCKET.head(OSM_PLACES_DATABASE_KEY)).toBeNull()

		const response = await exports.default.fetch("https://places.invalid/v1/landmarks?name=Anal&source=openstreetmap")

		expect(response.status).toBe(503)
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*")
		expect(response.headers.get("Cache-Control")).toBeNull()
	})

	test("serves manifest-listed permissive streets and returns null source/license on misses when OSM streets.db is absent", async () => {
		await env.PUBLIC_BUCKET.put(
			STREET_INDEX_KEY,
			stringifyJSON({
				schemaVersion: 1,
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
			"mailwoman/streets/gb/2026-11-07b/manifest.json",
			stringifyJSON({
				schemaVersion: 1,
				country: "GB",
				version: "2026-11-07b",
				source: "os-open-roads:gb",
				release: "2026-11-07b",
				license: "OGL-UK-3.0",
				attribution: "Contains OS data © Crown copyright and database right 2026",
				epistemicStatus: "designated",
				regions: [
					{
						region: "gb",
						subdivision: null,
						file: { path: "streets/gb/2026-11-07b/streets.db" },
					},
				],
			})
		)

		await env.PUBLIC_BUCKET.put("mailwoman/streets/gb/2026-11-07b/streets.db", bytes(env.STREET_FIXTURE_BASE64))
		expect(await env.OSM_PLACES_BUCKET.head(OSM_STREET_TABLE_KEY)).toBeNull()

		const gbResponse = await exports.default.fetch(
			"https://places.invalid/v1/streets?street=High%20Street&place=85786019&country=GB"
		)

		expect(gbResponse.status).toBe(200)
		const gbBody = (await gbResponse.json()) as StreetRouteResponse<Record<string, unknown>>

		expect(gbBody.source).toBe("os-open-roads:gb")
		expect(gbBody.hits).toHaveLength(1)

		// A non-GB miss checks optional OSM streets.db and returns 200 with [] and null source/license (never GB copyright).
		const missResponse = await exports.default.fetch(
			"https://places.invalid/v1/streets?street=Grand-Rue&place=101811727&country=LU"
		)

		expect(missResponse.status).toBe(200)
		const missBody = (await missResponse.json()) as StreetRouteResponse<Record<string, unknown>>

		expect(missBody.hits).toEqual([])
		expect(missBody.source).toBeNull()
		expect(missBody.attribution).toBeNull()
		expect(missBody.license).toBeNull()
	})
})
