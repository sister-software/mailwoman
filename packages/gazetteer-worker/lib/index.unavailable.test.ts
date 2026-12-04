// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Leaves OpenStreetMap databases absent from `OSM_PLACES_BUCKET`.
 *
 *   Tests verify 503 reporting on required OSM routes and fallback on registers-first streets.
 */

import type { StreetRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/street"
import { env, exports } from "cloudflare:workers"
import { describe, expect, test } from "vitest"

import { OSM_PLACES_DATABASE_KEY, OSM_STREET_TABLE_KEY, STREET_TABLE_KEY } from "#services"

const bytes = (base64: string) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))

describe("absent OpenStreetMap databases", () => {
	test("answers 503 with the cross-origin header on the OSM landmark route", async () => {
		expect(await env.OSM_PLACES_BUCKET.head(OSM_PLACES_DATABASE_KEY)).toBeNull()

		const response = await exports.default.fetch("https://places.invalid/v1/landmarks?name=Anal&source=openstreetmap")

		expect(response.status).toBe(503)
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*")
		expect(response.headers.get("Cache-Control")).toBeNull()
	})

	test("serves GB OS Open Roads streets and returns empty hits when optional OSM streets.db is absent", async () => {
		await env.PUBLIC_BUCKET.put(STREET_TABLE_KEY, bytes(env.STREET_FIXTURE_BASE64))
		expect(await env.OSM_PLACES_BUCKET.head(OSM_STREET_TABLE_KEY)).toBeNull()

		const gbResponse = await exports.default.fetch(
			"https://places.invalid/v1/streets?street=High%20Street&place=85786019"
		)

		expect(gbResponse.status).toBe(200)
		const gbBody = (await gbResponse.json()) as StreetRouteResponse<Record<string, unknown>>

		expect(gbBody.source).toBe("os-open-roads")
		expect(gbBody.hits).toHaveLength(1)

		// A non-GB miss checks optional OSM streets.db and returns 200 with [] instead of 503.
		const missResponse = await exports.default.fetch(
			"https://places.invalid/v1/streets?street=Grand-Rue&place=101811727"
		)

		expect(missResponse.status).toBe(200)
		const missBody = (await missResponse.json()) as StreetRouteResponse<Record<string, unknown>>

		expect(missBody.hits).toEqual([])
		expect(missBody.source).toBe("os-open-roads")
	})
})
