// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file `fetchGeonamesPostal` — and specifically what it does with a country GeoNames doesn't publish.
 *
 *   This file tests that behavior. GeoNames covers ~80 countries rather than all of them, so a caller planning a postcode
 *   recipe output needs "this country doesn't exist upstream" kept apart from "the transfer failed". The first is an
 *   acquisition question and the second is a retry. Venezuela is the live instance: it 404s and the country the
 *   gauntlet evidence for the `«locality» «postcode»` defect comes from.
 */

import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import type { PathBuilder } from "path-ts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { fetchGeonamesPostal } from "#sdk/fetch/geonames/postal"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

let server: Server
let baseURL: string
let outRoot: PathBuilder

/**
 * The manifest as written.
 *
 * `parseJSONStrict` rather than a tolerant parse: a corrupt manifest here is
 * a test failure rather than a fallback.
 */
async function readPostalManifest(): Promise<{
	unavailable: string[]
	files: Array<Record<string, unknown>>
	[key: string]: unknown
}> {
	return readLocalJSONFile(outRoot("geonames-postal", "MANIFEST.json"))
}

beforeAll(async () => {
	server = createServer((req, res) => {
		// PT is published.
		// VE isn't.
		// Anything else is a 500, so a transfer failure stays distinguishable from both.
		if (req.url === "/PT.zip") {
			res.writeHead(200)
			res.end("pt-payload")
		} else if (req.url === "/VE.zip") {
			res.writeHead(404)
			res.end("not found")
		} else if (req.url === "/v404/ZZ.zip") {
			// The regression route: a 500 whose URL contains the substring "404".
			// CI drew an ephemeral server port containing "404" and the prose-matching classifier
			// filed a transfer failure as "GeoNames doesn't publish this country".
			// The path plants the same substring deterministically.
			res.writeHead(500)
			res.end("boom")
		} else {
			res.writeHead(500)
			res.end("boom")
		}
	})

	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", resolve)
	})

	baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
	outRoot = fixtures.use(await temporaryDirectory("mw-geonames-postal-")).path
})

afterAll(() => server[Symbol.asyncDispose]())

/**
 * The retry count is what these cases pin.
 *
 * The pause between attempts is absent.
 * The shipped 5 s timeout runs twice per failing transfer and cost this file 20.1 s of the fast leg.
 */
const RETRY_DELAY_MS = 1

describe("fetchGeonamesPostal", () => {
	it("records a 404 country as UNAVAILABLE and still fetches the rest", async () => {
		const summary = await fetchGeonamesPostal({
			retryDelayMs: RETRY_DELAY_MS,
			outRoot,
			baseURL,
			countries: ["pt", "ve"],
		})

		// One absent country must not fail the whole run, because callers pass several countries at once.
		expect(summary.fetched).toBe(1)
		expect(summary.failed).toBe(1)
		expect(summary.failedCodes).toEqual(["VE"])

		const manifest = await readPostalManifest()

		// The durable half: a later reader learns VE isn't published without spending the fetch to rediscover it.
		expect(manifest.unavailable).toEqual(["VE"])
		expect(manifest.files).toHaveLength(1)

		const [pt] = manifest.files

		expect(pt?.country).toBe("PT")
		expect(pt?.bytes).toBe("pt-payload".length)
		expect(manifest.license).toBe("CC-BY-4.0")
		expect(manifest.attribution).toBe("GeoNames")
	})

	it("lower-cases input codes to the upper-case the source uses", async () => {
		const summary = await fetchGeonamesPostal({ retryDelayMs: RETRY_DELAY_MS, outRoot, baseURL, countries: ["  pt  "] })

		expect(summary.fetched).toBe(1)
	})

	it("classifies by STATUS rather than by message prose — a 500 from a URL containing '404' stays a transfer failure", async () => {
		// ~1-2% of ephemeral ports contain the substring "404"; this pins the failure mode
		// with the substring in the path instead, where it is deterministic.
		const summary = await fetchGeonamesPostal({
			retryDelayMs: RETRY_DELAY_MS,
			outRoot,
			baseURL: `${baseURL}/v404`,
			countries: ["ZZ"],
		})

		expect(summary.failedCodes).toEqual(["ZZ"])
		expect((await readPostalManifest()).unavailable).toEqual([])
	})

	it("keeps a transfer failure OUT of `unavailable` — it is a retry rather than a coverage gap", async () => {
		const summary = await fetchGeonamesPostal({ retryDelayMs: RETRY_DELAY_MS, outRoot, baseURL, countries: ["ZZ"] })

		expect(summary.failedCodes).toEqual(["ZZ"])

		const manifest = await readPostalManifest()

		expect(manifest.unavailable).toEqual([])
	})
})
