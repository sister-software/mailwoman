// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { R2Bucket } from "@cloudflare/workers-types"
import type { AutocompleteRouteResponse } from "@mailwoman/resolver-wof-wasm/remote/autocomplete"
import { createExecutionContext } from "cloudflare:test"
import { env, exports } from "cloudflare:workers"
import { beforeAll, describe, expect, test } from "vitest"

import GazetteerWorker from "#index"
import {
	candidateDatabaseKey,
	type GazetteerWorkerEnv,
	LANDMARK_DATABASE_KEY,
	OSM_POI_DATABASE_KEY,
	OSM_STREET_TABLE_KEY,
} from "#services"

const bytes = (base64: string) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))

/**
 * Wraps an R2 bucket to enforce Cloudflare Workers' per-request I/O context rule.
 *
 * Once a request finishes or aborts, any later I/O on that request's bucket
 * throws `Cannot perform I/O on behalf of a different request`.
 * An optional callback delays in-flight reads to force request overlap.
 */
function makeRequestScopedBucket(
	backing: R2Bucket,
	options: {
		isOpen: () => boolean
		onRead?: () => Promise<void>
	}
): R2Bucket {
	const checkOpen = () => {
		if (!options.isOpen()) {
			throw new Error("Cannot perform I/O on behalf of a different request.")
		}
	}

	return new Proxy(backing, {
		get(target, prop, receiver) {
			if (prop === "head") {
				return async (key: string) => {
					checkOpen()

					if (options.onRead) {
						await options.onRead()
					}

					checkOpen()

					return target.head(key)
				}
			}

			if (prop === "get") {
				return async (key: string, getOptions?: Parameters<R2Bucket["get"]>[1]) => {
					checkOpen()

					if (options.onRead) {
						await options.onRead()
					}

					checkOpen()

					return target.get(key, getOptions)
				}
			}

			const value = Reflect.get(target, prop, receiver)

			return typeof value === "function" ? value.bind(target) : value
		},
	})
}

beforeAll(async () => {
	await env.PUBLIC_BUCKET.put(candidateDatabaseKey(), bytes(env.CANDIDATE_FIXTURE_BASE64))
	await env.PUBLIC_BUCKET.put(LANDMARK_DATABASE_KEY, bytes(env.LANDMARK_FIXTURE_BASE64))
	await env.OSM_PLACES_BUCKET.put(OSM_STREET_TABLE_KEY, bytes(env.OSM_STREET_FIXTURE_BASE64))
	await env.OSM_PLACES_BUCKET.put(OSM_POI_DATABASE_KEY, bytes(env.OSM_POI_FIXTURE_BASE64))
})

describe("concurrent /v1/autocomplete requests in workerd", () => {
	test("never reuses a prior request's R2 binding or awaits an overlapping aborted request's I/O", async () => {
		// Request 1 starts an R2 read and stalls until released, simulating a slow or aborted keystroke.
		let releaseRequest1!: () => void
		let request1Blocked!: () => void

		const request1Started = new Promise<void>((resolve) => {
			request1Blocked = resolve
		})

		const request1Barrier = new Promise<void>((resolve) => {
			releaseRequest1 = resolve
		})

		let request1Open = true
		let request1Reads = 0

		const env1: GazetteerWorkerEnv = {
			PUBLIC_BUCKET: makeRequestScopedBucket(env.PUBLIC_BUCKET, {
				isOpen: () => request1Open,
				onRead: async () => {
					request1Reads++

					if (request1Reads === 1) {
						request1Blocked()
						await request1Barrier
					}
				},
			}),
			OSM_PLACES_BUCKET: makeRequestScopedBucket(env.OSM_PLACES_BUCKET, {
				isOpen: () => request1Open,
			}),
		}

		const worker1 = new GazetteerWorker(createExecutionContext(), env1)

		const req1Promise = worker1.fetch(
			new Request("https://places.invalid/v1/autocomplete?q=sp&limit=6&near=37.21,-93.29&zoom=13")
		)

		await request1Started

		// Request 2 arrives with its own request-scoped env while Request 1 is still blocked in R2 I/O.
		let request2Open = true

		const env2: GazetteerWorkerEnv = {
			PUBLIC_BUCKET: makeRequestScopedBucket(env.PUBLIC_BUCKET, { isOpen: () => request2Open }),
			OSM_PLACES_BUCKET: makeRequestScopedBucket(env.OSM_PLACES_BUCKET, { isOpen: () => request2Open }),
		}

		const worker2 = new GazetteerWorker(createExecutionContext(), env2)

		// Cancel Request 1's I/O context before releasing it (simulating client abort mid-flight).
		request1Open = false
		releaseRequest1()

		const [res1, res2] = await Promise.all([
			req1Promise,
			worker2.fetch(new Request("https://places.invalid/v1/autocomplete?q=spring&limit=6&near=37.21,-93.29&zoom=13")),
		])

		request2Open = false

		// Request 1 was aborted, so 503 is expected for Request 1.
		// Request 2 must succeed with 200.
		expect(res1.status).toBe(503)
		expect(res2.status, `Request 2 failed: ${res2.ok ? "" : await res2.clone().text()}`).toBe(200)

		const body2 = (await res2.json()) as AutocompleteRouteResponse

		expect(body2.suggestions.some((item) => item.value === "Springfield")).toBe(true)

		// Request 3 arrives AFTER Request 2 closed its I/O context, with an uncached query requiring new R2 reads.
		let request3Open = true

		const env3: GazetteerWorkerEnv = {
			PUBLIC_BUCKET: makeRequestScopedBucket(env.PUBLIC_BUCKET, { isOpen: () => request3Open }),
			OSM_PLACES_BUCKET: makeRequestScopedBucket(env.OSM_PLACES_BUCKET, { isOpen: () => request3Open }),
		}

		const worker3 = new GazetteerWorker(createExecutionContext(), env3)

		const res3 = await worker3.fetch(
			new Request("https://places.invalid/v1/autocomplete?q=central&limit=6&near=40.78,-73.96&zoom=13")
		)

		request3Open = false

		expect(res3.status, `Request 3 failed: ${res3.ok ? "" : await res3.clone().text()}`).toBe(200)
	})

	test("answers overlapping per-character keystrokes through exports.default.fetch", async () => {
		const queries = Array.from({ length: 8 }, (_, index) => "springfield".slice(0, index + 1))

		const responses = await Promise.all(
			queries.map((q) =>
				exports.default.fetch(
					`https://places.invalid/v1/autocomplete?q=${encodeURIComponent(q)}&limit=6&near=37.21,-93.29&zoom=13`
				)
			)
		)

		for (const [index, response] of responses.entries()) {
			const detail = response.ok ? "" : await response.text()

			expect(response.status, `query "${queries[index]}" returned ${response.status}: ${detail}`).toBe(200)
		}
	})

	test("returns local OSM POI prefix hits for near + local zoom and degrades to 200 when OSM_PLACES_BUCKET fails", async () => {
		const localResponse = await exports.default.fetch(
			"https://places.invalid/v1/autocomplete?q=prospect+park&limit=6&near=51.4369,-0.1792&zoom=13"
		)

		expect(localResponse.status).toBe(200)

		const localBody = (await localResponse.json()) as AutocompleteRouteResponse

		expect(localBody.suggestions.some((item) => item.value === "Prospect Park Cafe")).toBe(true)
		expect(localBody.suggestions.some((item) => item.value === "Prospect Park" && item.country === "US")).toBe(false)

		const failingOSMBucket = makeRequestScopedBucket(env.OSM_PLACES_BUCKET, {
			isOpen: () => false,
		})

		const degradedWorker = new GazetteerWorker(createExecutionContext(), {
			PUBLIC_BUCKET: env.PUBLIC_BUCKET,
			OSM_PLACES_BUCKET: failingOSMBucket,
		})

		const degraded = await degradedWorker.fetch(
			new Request("https://places.invalid/v1/autocomplete?q=spring&limit=6&near=37.21,-93.29&zoom=13")
		)

		expect(degraded.status).toBe(200)

		const degradedBody = (await degraded.json()) as AutocompleteRouteResponse

		expect(degradedBody.suggestions.some((item) => item.value === "Springfield")).toBe(true)
	})
})
