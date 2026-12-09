// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Mocked HTTP server tests for {@linkcode OSPlacesClient}.
 *
 *   All fixtures use synthetic fictional UK addresses and identifiers derived solely from public `docs.os.uk` schemas.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest"

import { OSAPIError, OSAPIErrorCode, OSAuthMode } from "#os/errors"
import { createOSPlacesClient, OSPlacesDataset } from "#os/places"

interface RecordedRequest {
	pathname: string
	searchParams: URLSearchParams
	headers: IncomingMessage["headers"]
}

const SYNTHETIC_API_KEY = "synthetic-os-places-key"
const SYNTHETIC_UPRN_DPA = "100099900001"
const SYNTHETIC_UPRN_LPI = "100099900002"
const SYNTHETIC_UDPRN = "99900001"
const SYNTHETIC_USRN = "99900001"
const SYNTHETIC_TOID_DPA = "osgb1000000999001"
const SYNTHETIC_TOID_LPI = "osgb1000000999002"

const DPA_ENTRY = {
	DPA: {
		UPRN: SYNTHETIC_UPRN_DPA,
		UDPRN: SYNTHETIC_UDPRN,
		ADDRESS: "42, FICTIONAL MEADOW CLOSE, EXAMPLETON, EX1 1AA",
		BUILDING_NUMBER: "42",
		THOROUGHFARE_NAME: "FICTIONAL MEADOW CLOSE",
		POST_TOWN: "EXAMPLETON",
		POSTCODE: "EX1 1AA",
		LAT: 50.7184,
		LNG: -3.5339,
		CLASSIFICATION_CODE: "RD02",
		LOCAL_CUSTODIAN_CODE_DESCRIPTION: "EXAMPLETON DISTRICT",
		TOPOGRAPHY_LAYER_TOID: SYNTHETIC_TOID_DPA,
		MATCH: 1,
		MATCH_DESCRIPTION: "EXACT",
	},
}

const LPI_ENTRY = {
	LPI: {
		UPRN: SYNTHETIC_UPRN_LPI,
		USRN: SYNTHETIC_USRN,
		ADDRESS: "FLAT 2, 42, FICTIONAL MEADOW CLOSE, EXAMPLETON, EX1 1AA",
		ORGANISATION: "BLUE HERON STUDIO",
		SAO_TEXT: "FLAT 2",
		PAO_START_NUMBER: "42",
		STREET_DESCRIPTION: "FICTIONAL MEADOW CLOSE",
		LOCALITY_NAME: "NORTH MEADOW",
		TOWN_NAME: "EXAMPLETON",
		ADMINISTRATIVE_AREA: "EXEMPLARSHIRE",
		POSTCODE_LOCATOR: "EX1 1AA",
		LAT: 50.71845,
		LNG: -3.53385,
		CLASSIFICATION_CODE: "RD06",
		TOPOGRAPHY_LAYER_TOID: SYNTHETIC_TOID_LPI,
		MATCH: 0.94,
		MATCH_DESCRIPTION: "EXACT",
	},
}

let server: Server
let baseURL: string
let recorded: RecordedRequest[] = []
let overrideHandler: ((req: IncomingMessage, res: ServerResponse, url: URL) => boolean) | null = null

beforeAll(async () => {
	server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1")

		recorded.push({ pathname: url.pathname, searchParams: url.searchParams, headers: req.headers })

		if (overrideHandler?.(req, res, url)) return

		const headerKey = req.headers["key"]
		const queryKey = url.searchParams.get("key")

		if (headerKey !== SYNTHETIC_API_KEY && queryKey !== SYNTHETIC_API_KEY) {
			res.writeHead(401, { "Content-Type": "application/json" })
			res.end(stringifyJSON({ fault: { faultstring: "Invalid ApiKey" } }))

			return
		}

		if (url.pathname === "/search/places/v1/find") {
			if (url.searchParams.get("query") === "NO_MATCH_ADDRESS") {
				res.writeHead(200, { "Content-Type": "application/json" })

				res.end(
					stringifyJSON({
						header: {
							uri: url.href,
							query: "NO_MATCH_ADDRESS",
							offset: 0,
							totalresults: 0,
							dataset: "DPA,LPI",
							epoch: "112",
							output_srs: "WGS84",
						},
					})
				)

				return
			}

			res.writeHead(200, { "Content-Type": "application/json" })

			res.end(
				stringifyJSON({
					header: {
						uri: url.href,
						query: url.searchParams.get("query"),
						offset: 0,
						totalresults: 2,
						maxresults: 10,
						dataset: url.searchParams.get("dataset"),
						epoch: "112",
						lastupdate: "2026-11-01",
						output_srs: url.searchParams.get("output_srs"),
					},
					results: [DPA_ENTRY, LPI_ENTRY],
				})
			)

			return
		}

		if (url.pathname === "/search/places/v1/postcode") {
			res.writeHead(200, { "Content-Type": "application/json" })

			res.end(
				stringifyJSON({
					header: {
						uri: url.href,
						query: url.searchParams.get("postcode"),
						offset: 0,
						totalresults: 1,
						dataset: url.searchParams.get("dataset"),
						epoch: "112",
						output_srs: url.searchParams.get("output_srs"),
					},
					results: [DPA_ENTRY],
				})
			)

			return
		}

		if (url.pathname === "/search/places/v1/uprn") {
			res.writeHead(200, { "Content-Type": "application/json" })

			res.end(
				stringifyJSON({
					header: {
						uri: url.href,
						query: url.searchParams.get("uprn"),
						offset: 0,
						totalresults: 1,
						dataset: url.searchParams.get("dataset"),
						epoch: "112",
						output_srs: url.searchParams.get("output_srs"),
					},
					results: [LPI_ENTRY],
				})
			)

			return
		}

		if (url.pathname === "/search/places/v1/nearest") {
			res.writeHead(200, { "Content-Type": "application/json" })

			res.end(
				stringifyJSON({
					header: {
						uri: url.href,
						query: url.searchParams.get("point"),
						offset: 0,
						totalresults: 1,
						dataset: url.searchParams.get("dataset"),
						epoch: "112",
						output_srs: url.searchParams.get("output_srs"),
					},
					results: [DPA_ENTRY],
				})
			)

			return
		}

		res.writeHead(404, { "Content-Type": "application/json" })
		res.end(stringifyJSON({ error: "not found" }))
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
	recorded = []
	overrideHandler = null
})

describe("OSPlacesClient", () => {
	test("parses DPA and LPI records from /find with header auth and repeated fq filters", async () => {
		await using client = createOSPlacesClient({
			apiKey: SYNTHETIC_API_KEY,
			baseURL,
			authMode: OSAuthMode.Header,
		})

		const response = await client.find({
			query: "42 Fictional Meadow Close, Exampleton, EX1 1AA",
			dataset: [OSPlacesDataset.DPA, OSPlacesDataset.LPI],
			maxResults: 5,
			minMatch: 0.5,
			fq: ["CLASSIFICATION_CODE:RD", "COUNTRY_CODE:E"],
		})

		expect(recorded).toHaveLength(1)
		expect(recorded[0]!.pathname).toBe("/search/places/v1/find")
		expect(recorded[0]!.headers["key"]).toBe(SYNTHETIC_API_KEY)
		expect(recorded[0]!.searchParams.get("key")).toBeNull()
		expect(recorded[0]!.searchParams.get("dataset")).toBe("DPA,LPI")
		expect(recorded[0]!.searchParams.get("output_srs")).toBe("WGS84")
		expect(recorded[0]!.searchParams.get("maxresults")).toBe("5")
		expect(recorded[0]!.searchParams.get("minmatch")).toBe("0.5")
		expect(recorded[0]!.searchParams.getAll("fq")).toEqual(["CLASSIFICATION_CODE:RD", "COUNTRY_CODE:E"])

		expect(response.header).toMatchObject({
			totalResults: 2,
			epoch: "112",
			outputSRS: "WGS84",
		})

		expect(response.results[0]).toEqual({
			dataset: OSPlacesDataset.DPA,
			uprn: SYNTHETIC_UPRN_DPA,
			udprn: SYNTHETIC_UDPRN,
			usrn: null,
			toid: SYNTHETIC_TOID_DPA,
			address: "42, FICTIONAL MEADOW CLOSE, EXAMPLETON, EX1 1AA",
			organisation: null,
			subBuilding: null,
			buildingName: null,
			buildingNumber: "42",
			street: "FICTIONAL MEADOW CLOSE",
			dependentLocality: null,
			locality: "EXAMPLETON",
			administrativeArea: "EXAMPLETON DISTRICT",
			postcode: "EX1 1AA",
			lat: 50.7184,
			lon: -3.5339,
			classificationCode: "RD02",
			match: 1,
			matchDescription: "EXACT",
		})

		expect(response.results[1]).toEqual({
			dataset: OSPlacesDataset.LPI,
			uprn: SYNTHETIC_UPRN_LPI,
			udprn: null,
			usrn: SYNTHETIC_USRN,
			toid: SYNTHETIC_TOID_LPI,
			address: "FLAT 2, 42, FICTIONAL MEADOW CLOSE, EXAMPLETON, EX1 1AA",
			organisation: "BLUE HERON STUDIO",
			subBuilding: "FLAT 2",
			buildingName: null,
			buildingNumber: "42",
			street: "FICTIONAL MEADOW CLOSE",
			dependentLocality: "NORTH MEADOW",
			locality: "EXAMPLETON",
			administrativeArea: "EXEMPLARSHIRE",
			postcode: "EX1 1AA",
			lat: 50.71845,
			lon: -3.53385,
			classificationCode: "RD06",
			match: 0.94,
			matchDescription: "EXACT",
		})
	})

	test("supports query-parameter auth across /postcode, /uprn, and /nearest", async () => {
		await using client = createOSPlacesClient({
			apiKey: SYNTHETIC_API_KEY,
			baseURL,
			authMode: OSAuthMode.Query,
		})

		const postcodeRes = await client.postcode({ postcode: "EX1 1AA", dataset: OSPlacesDataset.DPA, maxResults: 3 })
		const uprnRes = await client.uprn({ uprn: SYNTHETIC_UPRN_LPI, dataset: OSPlacesDataset.LPI })
		const nearestRes = await client.nearest({ point: { lat: 50.7184, lon: -3.5339 }, radius: 50, maxResults: 1 })

		expect(postcodeRes.results[0]?.uprn).toBe(SYNTHETIC_UPRN_DPA)
		expect(uprnRes.results[0]?.usrn).toBe(SYNTHETIC_USRN)
		expect(nearestRes.results[0]?.toid).toBe(SYNTHETIC_TOID_DPA)

		expect(recorded.map((entry) => entry.pathname)).toEqual([
			"/search/places/v1/postcode",
			"/search/places/v1/uprn",
			"/search/places/v1/nearest",
		])

		for (const entry of recorded) {
			expect(entry.headers["key"]).toBeUndefined()
			expect(entry.searchParams.get("key")).toBe(SYNTHETIC_API_KEY)
			expect(entry.searchParams.get("output_srs")).toBe("WGS84")
		}

		expect(recorded[2]!.searchParams.get("point")).toBe("50.7184,-3.5339")
		expect(recorded[2]!.searchParams.get("srs")).toBe("WGS84")
		expect(recorded[2]!.searchParams.get("radius")).toBe("50")
	})

	test("returns empty results when OS Places omits results on zero matches", async () => {
		await using client = createOSPlacesClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		const response = await client.find({ query: "NO_MATCH_ADDRESS" })

		expect(response.header.totalResults).toBe(0)
		expect(response.results).toEqual([])
	})

	test("throws typed OSAPIError on 401, 429, 503, timeout, malformed JSON, and missing coordinates", async () => {
		await using badKeyClient = createOSPlacesClient({ apiKey: "wrong-key", baseURL })

		await expect(badKeyClient.find({ query: "EX1 1AA" })).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.Unauthorized,
			status: 401,
			retryable: false,
		})

		await using client = createOSPlacesClient({ apiKey: SYNTHETIC_API_KEY, baseURL, timeoutMs: 80 })

		overrideHandler = (_req, res) => {
			res.writeHead(429, { "Content-Type": "application/json" })
			res.end(stringifyJSON({ fault: { faultstring: "Rate limit exceeded" } }))

			return true
		}

		await expect(client.find({ query: "EX1 1AA" })).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.RateLimited,
			status: 429,
			retryable: true,
		})

		overrideHandler = (_req, res) => {
			res.writeHead(503, { "Content-Type": "application/json" })
			res.end(stringifyJSON({ fault: { faultstring: "Backend down" } }))

			return true
		}

		await expect(client.find({ query: "EX1 1AA" })).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.ServerError,
			status: 503,
			retryable: true,
		})

		overrideHandler = (_req, res) => {
			setTimeout(() => {
				if (!res.writableEnded) {
					res.writeHead(200, { "Content-Type": "application/json" })
					res.end("{}")
				}
			}, 250)

			return true
		}

		await expect(client.find({ query: "EX1 1AA" })).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.Timeout,
			retryable: true,
		})

		overrideHandler = (_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" })
			res.end("{ malformed json")

			return true
		}

		await expect(client.find({ query: "EX1 1AA" })).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.InvalidResponse,
			retryable: false,
		})

		overrideHandler = (_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" })

			res.end(
				stringifyJSON({
					header: { totalresults: 1 },
					results: [{ DPA: { UPRN: SYNTHETIC_UPRN_DPA, ADDRESS: "42 FICTIONAL MEADOW CLOSE" } }],
				})
			)

			return true
		}

		await expect(client.find({ query: "EX1 1AA" })).rejects.toBeInstanceOf(OSAPIError)
	})
})
