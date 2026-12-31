// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Mocked HTTP server tests for {@linkcode OSLinkedIdentifiersClient}.
 *
 *   All fixtures use synthetic fictional identifiers modeled solely from public `docs.os.uk` specifications.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

import { stringifyJSON } from "@mailwoman/core/values/json"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest"

import { OSAPIErrorCode, OSAuthMode } from "#os/errors"
import { createOSLinkedIdentifiersClient, OSLinkedFeatureType } from "#os/linked-identifiers"

const SYNTHETIC_API_KEY = "synthetic-os-links-key"
const SYNTHETIC_UPRN = "100099900001"
const SYNTHETIC_USRN = "99900001"
const SYNTHETIC_TOID = "osgb1000000999001"
const SYNTHETIC_ROADLINK_TOID = "osgb4000000999009"

let server: Server
let baseURL: string
let overrideHandler: ((req: IncomingMessage, res: ServerResponse, url: URL) => boolean) | null = null

beforeAll(async () => {
	server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1")

		if (overrideHandler?.(req, res, url)) return

		const headerKey = req.headers["key"]
		const queryKey = url.searchParams.get("key")

		if (headerKey !== SYNTHETIC_API_KEY && queryKey !== SYNTHETIC_API_KEY) {
			res.writeHead(401, { "Content-Type": "application/json" })
			res.end(stringifyJSON({ fault: { faultstring: "Invalid ApiKey" } }))

			return
		}

		if (url.pathname === `/search/links/v1/featureTypes/BLPU/${SYNTHETIC_UPRN}`) {
			res.writeHead(200, { "Content-Type": "application/json" })

			res.end(
				stringifyJSON({
					linkedIdentifier: {
						identifier: SYNTHETIC_UPRN,
						identifierType: "UPRN",
						featureType: "BLPU",
						correlations: [
							{
								correlationMethodIdentifier: "BLPU_UPRN_TopographicArea_TOID_9",
								correlatedFeatureType: "TopographicArea",
								correlatedIdentifierType: "TOID",
								correlatedIdentifiers: [
									{ identifier: SYNTHETIC_TOID, versionNumber: 3, versionDate: "2026-10-01", confidence: "Primary" },
									{ identifier: SYNTHETIC_TOID, versionNumber: 3, versionDate: "2026-10-01", confidence: "Primary" },
								],
							},
							{
								correlationMethodIdentifier: "BLPU_UPRN_Street_USRN_11",
								correlatedFeatureType: "Street",
								correlatedIdentifierType: "USRN",
								correlatedIdentifiers: [{ identifier: SYNTHETIC_USRN, confidence: "Primary" }],
							},
						],
					},
				})
			)

			return
		}

		if (url.pathname === `/search/links/v1/featureTypes/Street/${SYNTHETIC_USRN}`) {
			res.writeHead(200, { "Content-Type": "application/json" })

			res.end(
				stringifyJSON({
					linkedIdentifier: {
						identifier: SYNTHETIC_USRN,
						identifierType: "USRN",
						featureType: "Street",
						correlations: [
							{
								correlationMethodIdentifier: "Street_USRN_RoadLink_TOID_2",
								correlatedFeatureType: "RoadLink",
								correlatedIdentifierType: "TOID",
								correlatedIdentifiers: [{ identifier: SYNTHETIC_ROADLINK_TOID }],
							},
							{
								correlationMethodIdentifier: "Street_USRN_BLPU_UPRN_11",
								correlatedFeatureType: "BLPU",
								correlatedIdentifierType: "UPRN",
								correlatedIdentifiers: [{ identifier: SYNTHETIC_UPRN }],
							},
						],
					},
				})
			)

			return
		}

		res.writeHead(404, { "Content-Type": "application/json" })
		res.end(stringifyJSON({ message: "Feature identifier not found" }))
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
	overrideHandler = null
})

describe("OSLinkedIdentifiersClient", () => {
	test("correlates a BLPU UPRN to deduplicated TopographicArea TOID and Street USRN", async () => {
		await using client = createOSLinkedIdentifiersClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		const linked = await client.byUPRN(SYNTHETIC_UPRN)

		expect(linked.identifier).toBe(SYNTHETIC_UPRN)
		expect(linked.identifierType).toBe("UPRN")
		expect(linked.featureType).toBe(OSLinkedFeatureType.BLPU)
		expect(linked.toids).toEqual([SYNTHETIC_TOID])
		expect(linked.usrns).toEqual([SYNTHETIC_USRN])
		expect(linked.uprns).toEqual([])
		expect(linked.correlations).toHaveLength(2)
		expect(linked.correlations[0]?.correlatedIdentifiers[0]?.versionNumber).toBe(3)
	})

	test("correlates a Street USRN to RoadLink TOID and BLPU UPRN with query auth", async () => {
		await using client = createOSLinkedIdentifiersClient({
			apiKey: SYNTHETIC_API_KEY,
			baseURL,
			authMode: OSAuthMode.Query,
		})

		const linked = await client.lookup(OSLinkedFeatureType.Street, SYNTHETIC_USRN)

		expect(linked.uprns).toEqual([SYNTHETIC_UPRN])
		expect(linked.toids).toEqual([SYNTHETIC_ROADLINK_TOID])
	})

	test("throws typed OSAPIError on 404 and malformed JSON", async () => {
		await using client = createOSLinkedIdentifiersClient({ apiKey: SYNTHETIC_API_KEY, baseURL })

		await expect(client.lookup(OSLinkedFeatureType.TopographicArea, "osgb0000000000000")).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.NotFound,
			status: 404,
			retryable: false,
		})

		overrideHandler = (_req, res) => {
			res.writeHead(200, { "Content-Type": "application/json" })
			res.end("not-json")

			return true
		}

		await expect(client.byUPRN(SYNTHETIC_UPRN)).rejects.toMatchObject({
			name: "OSAPIError",
			code: OSAPIErrorCode.InvalidResponse,
			retryable: false,
		})
	})
})
