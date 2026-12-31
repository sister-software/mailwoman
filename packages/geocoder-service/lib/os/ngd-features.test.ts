// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Mocked HTTP server tests for {@linkcode OSNGDFeaturesClient}.
 *
 *   All GeoJSON building footprints and identifiers are synthetic fixtures modeled from public `docs.os.uk` schemas.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest"

import { OSAPIErrorCode, OSAuthMode } from "#os/errors"
import { createOSNGDFeaturesClient } from "#os/ngd-features"

const SYNTHETIC_API_KEY = "synthetic-os-ngd-key"
const COLLECTION_ID = "bld-fts-buildingpart-1"

const SYNTHETIC_FEATURES = [
	{
		type: "Feature",
		id: "osgb1000000999001",
		geometry: {
			type: "Polygon",
			coordinates: [
				[
					[-3.534, 50.7183],
					[-3.5338, 50.7183],
					[-3.5338, 50.7185],
					[-3.534, 50.7185],
					[-3.534, 50.7183],
				],
			],
		},
		properties: {
			osid: "00000000-0000-4000-8000-000000000001",
			toid: "osgb1000000999001",
			description: "Residential Building",
		},
	},
	{
		type: "Feature",
		id: "osgb1000000999002",
		geometry: {
			type: "Polygon",
			coordinates: [
				[
					[-3.5337, 50.7183],
					[-3.5335, 50.7183],
					[-3.5335, 50.7185],
					[-3.5337, 50.7185],
					[-3.5337, 50.7183],
				],
			],
		},
		properties: {
			osid: "00000000-0000-4000-8000-000000000002",
			toid: "osgb1000000999002",
			description: "Community Hall",
		},
	},
	{
		type: "Feature",
		id: "osgb1000000999003",
		geometry: {
			type: "Polygon",
			coordinates: [
				[
					[-3.5334, 50.7183],
					[-3.5332, 50.7183],
					[-3.5332, 50.7185],
					[-3.5334, 50.7185],
					[-3.5334, 50.7183],
				],
			],
		},
		properties: {
			osid: "00000000-0000-4000-8000-000000000003",
			toid: "osgb1000000999003",
			description: "Greenhouse",
		},
	},
]

let server: Server
let baseURL: string
let recordedURLs: string[] = []
let overrideHandler: ((req: IncomingMessage, res: ServerResponse, url: URL) => boolean) | null = null

beforeAll(async () => {
	server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1")

		recordedURLs.push(req.url ?? "/")

		if (overrideHandler?.(req, res, url)) return

		const headerKey = req.headers["key"]
		const queryKey = url.searchParams.get("key")

		if (headerKey !== SYNTHETIC_API_KEY && queryKey !== SYNTHETIC_API_KEY) {
			res.writeHead(401, { "Content-Type": "application/json" })
			res.end(stringifyJSON({ fault: { faultstring: "Invalid ApiKey" } }))

			return
		}

		if (url.pathname === `/features/ngd/ofa/v1/collections/${COLLECTION_ID}/items`) {
			const filter = url.searchParams.get("filter")
			const limit = Number(url.searchParams.get("limit") ?? "10")
			const offset = Number(url.searchParams.get("offset") ?? "0")

			const matching = filter?.includes("osgb1000000999001") ? [SYNTHETIC_FEATURES[0]!] : SYNTHETIC_FEATURES
			const slice = matching.slice(offset, offset + limit)
			const nextOffset = offset + slice.length

			const links: Array<{ href: string; rel: string; type: string }> = [
				{ href: `${baseURL}${url.pathname}${url.search}`, rel: "self", type: "application/geo+json" },
			]

			if (nextOffset < matching.length) {
				const nextParams = new URLSearchParams(url.searchParams)

				nextParams.set("offset", String(nextOffset))
				nextParams.delete("key")

				links.push({
					href: `${baseURL}${url.pathname}?${nextParams.toString()}`,
					rel: "next",
					type: "application/geo+json",
				})
			}

			res.writeHead(200, { "Content-Type": "application/geo+json" })

			res.end(
				stringifyJSON({
					type: "FeatureCollection",
					features: slice,
					links,
					numberReturned: slice.length,
					numberMatched: matching.length,
					timeStamp: "2026-12-09T10:00:00Z",
				})
			)

			return
		}

		res.writeHead(404, { "Content-Type": "application/json" })
		res.end(stringifyJSON({ error: "collection not found" }))
	})

	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", resolve)
	})

	const { port } = server.address() as AddressInfo
	baseURL = `http://127.0.0.1:${port}`
})

afterAll(async () => {
	await new Promise<void>((resolve, reject) => {
		server.close((error) => (error ? reject(error) : resolve()))
	})
})

beforeEach(() => {
	recordedURLs = []
	overrideHandler = null
})

describe("OSNGDFeaturesClient", () => {
	test("queries bbox and CQL2 filter parameters cleanly", async () => {
		await using client = createOSNGDFeaturesClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		const page = await client.fetchPage<{ toid: string; description: string }>(COLLECTION_ID, {
			bbox: [-3.54, 50.71, -3.53, 50.72],
			limit: 5,
			filter: "toid = 'osgb1000000999001'",
			filterLang: "cql2-text",
		})

		expect(page.type).toBe("FeatureCollection")
		expect(page.numberReturned).toBe(1)
		expect(page.nextHref).toBeNull()
		expect(page.features[0]?.properties.toid).toBe("osgb1000000999001")

		const parsedRequest = new URL(recordedURLs[0]!, baseURL)

		expect(parsedRequest.searchParams.get("bbox")).toBe("-3.54,50.71,-3.53,50.72")
		expect(parsedRequest.searchParams.get("limit")).toBe("5")
		expect(parsedRequest.searchParams.get("filter")).toBe("toid = 'osgb1000000999001'")
		expect(parsedRequest.searchParams.get("filter-lang")).toBe("cql2-text")
	})

	test("follows rel='next' links across pages with query auth and honors maxFeatures", async () => {
		await using client = createOSNGDFeaturesClient({
			apiKey: SYNTHETIC_API_KEY,
			baseURL,
			authMode: OSAuthMode.Query,
		})

		const all = await client.collectItems<{ toid: string }>(COLLECTION_ID, { limit: 1 })

		expect(all.map((feature) => feature.properties.toid)).toEqual([
			"osgb1000000999001",
			"osgb1000000999002",
			"osgb1000000999003",
		])

		expect(recordedURLs).toHaveLength(3)

		recordedURLs = []

		const capped = await client.collectItems<{ toid: string }>(COLLECTION_ID, { limit: 1 }, { maxFeatures: 2 })

		expect(capped).toHaveLength(2)
		expect(recordedURLs).toHaveLength(2)
	})

	test("refuses cross-origin rel='next' pagination links and malformed FeatureCollections", async () => {
		await using client = createOSNGDFeaturesClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		await expect(client.fetchPageByURL("https://untrusted.example/features?offset=10")).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.InvalidResponse,
		})

		overrideHandler = (_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" })
			res.end(stringifyJSON({ type: "NotAFeatureCollection", features: [] }))

			return true
		}

		await expect(client.fetchPage(COLLECTION_ID)).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.InvalidResponse,
		})
	})
})
