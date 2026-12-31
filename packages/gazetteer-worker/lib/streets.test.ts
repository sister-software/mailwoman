// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/core/values/json"
import { env } from "cloudflare:workers"
import { describe, expect, test } from "vitest"

import { R2StreetTableReader, resolveMultiSourceStreetQuery } from "#streets"

const bytes = (base64: string) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))

describe("R2StreetTableReader", () => {
	test("handles an absent streets/index.json gracefully by returning null so queries route to OSM", async () => {
		const reader = new R2StreetTableReader(env.PUBLIC_BUCKET, {
			indexKey: "mailwoman/streets/absent-index.json",
		})

		expect(await reader.hasCatalog()).toBe(false)
		expect(await reader.findStreets({ street: "Astor Ct", country: "US", places: [85_978_479] })).toBeNull()
		expect(await reader.findCrossings({ first: "Astor Ct", second: "Dietz Ave", country: "US" })).toBeNull()

		const result = await resolveMultiSourceStreetQuery({
			sourceOrder: "registers-first",
			hasRegisterCatalog: () => reader.hasCatalog(),
			readRegister: () => reader.findCrossings({ first: "Astor Ct", second: "Dietz Ave", country: "US" }),
			readOSM: async () => [{ lat: 40.863897, lon: -73.119311, nodes: 1 }],
		})

		expect(result.usesOSM).toBe(true)
		expect(result.response.source).toBe("openstreetmap")
		expect(result.response.hits).toEqual([{ lat: 40.863897, lon: -73.119311, nodes: 1 }])
	})

	test("routes multi-country permissive tables by country or near bbox and enforces bounded LRU eviction", async () => {
		const indexKey = "mailwoman/streets/test-multi/index.json"

		await env.PUBLIC_BUCKET.put(
			indexKey,
			stringifyJSON({
				schemaVersion: 1,
				updatedAt: "2026-12-10T00:00:00Z",
				countries: {
					GB: {
						version: "2026-11-07b",
						manifest: "streets/test-multi/gb/manifest.json",
						bbox: { minLat: 49.8, maxLat: 60.9, minLon: -8.6, maxLon: 1.8 },
					},
					US: {
						version: "2026-12-10",
						manifest: "streets/test-multi/us/manifest.json",
						bbox: { minLat: 24.4, maxLat: 49.4, minLon: -124.8, maxLon: -66.9 },
					},
					LU: {
						version: "2026-12-10",
						manifest: "streets/test-multi/lu/manifest.json",
						bbox: { minLat: 49.4, maxLat: 50.2, minLon: 5.7, maxLon: 6.6 },
					},
				},
			})
		)

		await env.PUBLIC_BUCKET.put(
			"mailwoman/streets/test-multi/gb/manifest.json",
			stringifyJSON({
				schemaVersion: 1,
				country: "GB",
				version: "2026-11-07b",
				source: "os-open-roads:gb",
				release: "2026-11-07b",
				license: "OGL-UK-3.0",
				attribution: "Contains OS data © Crown copyright and database right 2026",
				epistemicStatus: "designated",
				regions: [{ region: "gb", subdivision: null, file: { path: "streets/test-multi/gb/streets.db" } }],
			})
		)

		await env.PUBLIC_BUCKET.put(
			"mailwoman/streets/test-multi/us/manifest.json",
			stringifyJSON({
				schemaVersion: 2,
				country: "US",
				version: "2026-12-10",
				source: "tiger:us",
				release: "TIGER2023",
				license: "LicenseRef-USGov-Public-Domain",
				attribution: "U.S. Census Bureau TIGER/Line",
				epistemicStatus: "designated",
				capabilities: ["streets", "crossings", "street-prefix", "crossing-adj", "h3-prefix"],
				regions: [
					{
						region: "us-ny",
						subdivision: "US-NY",
						bbox: { minLat: 40.47, maxLat: 45.02, minLon: -79.77, maxLon: -71.77 },
						file: { path: "streets/test-multi/us/streets-ny.db" },
					},
				],
			})
		)

		await env.PUBLIC_BUCKET.put(
			"mailwoman/streets/test-multi/lu/manifest.json",
			stringifyJSON({
				schemaVersion: 1,
				country: "LU",
				version: "2026-12-10",
				source: "act:lu",
				release: "2026-12-10",
				license: "CC0-1.0",
				attribution: "Administration du cadastre et de la topographie",
				epistemicStatus: "designated",
				regions: [{ region: "lu", subdivision: null, file: { path: "streets/test-multi/lu/streets.db" } }],
			})
		)

		await env.PUBLIC_BUCKET.put("mailwoman/streets/test-multi/gb/streets.db", bytes(env.STREET_FIXTURE_BASE64))
		await env.PUBLIC_BUCKET.put("mailwoman/streets/test-multi/us/streets-ny.db", bytes(env.OSM_STREET_FIXTURE_BASE64))
		await env.PUBLIC_BUCKET.put("mailwoman/streets/test-multi/lu/streets.db", bytes(env.OSM_STREET_FIXTURE_BASE64))

		const reader = new R2StreetTableReader(env.PUBLIC_BUCKET, { indexKey, maxOpenTables: 2 })

		const usCrossing = await reader.findCrossings({
			first: "Astor Ct",
			second: "Dietz Ave",
			country: "US",
			near: { lat: 40.863, lon: -73.119, radiusM: 15_000 },
		})

		expect(usCrossing?.metadata).toMatchObject({
			source: "tiger:us",
			release: "TIGER2023",
			license: "LicenseRef-USGov-Public-Domain",
		})

		expect(usCrossing?.hits).toEqual([{ lat: 40.863897, lon: -73.119311, nodes: 1 }])

		const gbStreet = await reader.findStreets({ street: "High Street", country: "GB", places: [85_786_019] })

		expect(gbStreet?.metadata.source).toBe("os-open-roads:gb")

		// A third country (LU) evicts the oldest open handle and still answers.
		const luCrossing = await reader.findCrossings({
			first: "Grand-Rue",
			second: "Rue de la Poste",
			near: { lat: 49.933, lon: 6.206, radiusM: 5000 },
		})

		expect(luCrossing?.metadata.source).toBe("act:lu")
		expect(luCrossing?.hits).toHaveLength(1)

		// Unscoped query without country or near never picks a random permissive country.
		expect(await reader.findCrossings({ first: "High Street", second: "Church Lane" })).toBeNull()
	})
})
