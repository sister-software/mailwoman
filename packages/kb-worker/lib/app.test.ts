// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { RateLimit } from "@cloudflare/workers-types"
import type { SearchResponse } from "@mailwoman/react/search/types"
import { describe, expect, test } from "vitest"

import { createKBWorkerApp, type KBEdgeCache, type KBSearchBackend, MAX_QUERY_LENGTH } from "#app"
import { KBIndexAbsentError, type KBLocale } from "#r2/cache"
import { searchKnowledgeBase } from "#search"

import { FIXTURE_RECORDS, fixtureDatabase } from "../test/fixture-db.ts"

function createFixtureBackend(presentLocales: ReadonlySet<KBLocale> = new Set(["en"])): {
	backend: KBSearchBackend
	calls: () => number
} {
	const db = fixtureDatabase(FIXTURE_RECORDS)
	let searchCalls = 0

	return {
		backend: {
			async search(locale: KBLocale, query: string, limit: number) {
				searchCalls++

				if (!presentLocales.has(locale)) {
					throw new KBIndexAbsentError(locale)
				}

				return searchKnowledgeBase(db, query, limit)
			},
			async hasDefaultIndex() {
				return presentLocales.has("en")
			},
		},
		calls: () => searchCalls,
	}
}

function createMemoryEdgeCache(): KBEdgeCache {
	const store = new Map<string, Response>()

	return {
		async match(request: Request) {
			const found = store.get(request.url)

			return found ? found.clone() : undefined
		},
		async put(request: Request, response: Response) {
			store.set(request.url, response.clone())
		},
	}
}

describe("createKBWorkerApp", () => {
	test("answers /health with worker readiness and index status", async () => {
		const { backend: readyBackend } = createFixtureBackend(new Set(["en"]))
		const readyApp = createKBWorkerApp(readyBackend)
		const readyRes = await readyApp.request("https://kb.mailwoman.post/health")

		expect(readyRes.status).toBe(200)
		expect(readyRes.headers.get("access-control-allow-origin")).toBe("*")
		expect(await readyRes.json()).toMatchObject({ worker: "ready", index: "ready" })

		const { backend: pendingBackend } = createFixtureBackend(new Set())
		const pendingApp = createKBWorkerApp(pendingBackend)
		const pendingRes = await pendingApp.request("https://kb.mailwoman.post/health")

		expect(pendingRes.status).toBe(200)
		expect(await pendingRes.json()).toMatchObject({ worker: "ready", index: "pending" })
	})

	test("answers /v1/search with ranked hits, typo correction, and edge caching", async () => {
		const { backend, calls } = createFixtureBackend(new Set(["en"]))
		const edgeCache = createMemoryEdgeCache()
		const app = createKBWorkerApp(backend, { edgeCache })

		const first = await app.request("https://kb.mailwoman.post/v1/search?q=vitrebi&locale=en&limit=5")
		expect(first.status).toBe(200)
		expect(first.headers.get("x-kb-locale")).toBe("en")
		expect(first.headers.get("x-kb-cache")).toBe("miss")
		expect(first.headers.get("access-control-allow-origin")).toBe("*")

		const body = (await first.json()) as SearchResponse
		expect(body.corrected).toBe("viterbi")
		expect(body.hits[0]?.url).toBe("/kb/decoding-and-viterbi")
		expect(calls()).toBe(1)

		// Parameter order normalizes to the same edge-cache key.
		const second = await app.request("https://kb.mailwoman.post/v1/search?limit=5&q=vitrebi")
		expect(second.status).toBe(200)
		expect(second.headers.get("x-kb-cache")).toBe("hit")
		expect(calls()).toBe(1)
	})

	test("validates q length, locale, and limit", async () => {
		const { backend } = createFixtureBackend()
		const app = createKBWorkerApp(backend)

		const tooLong = await app.request(`https://kb.mailwoman.post/v1/search?q=${"a".repeat(MAX_QUERY_LENGTH + 1)}`)
		expect(tooLong.status).toBe(400)

		const badLocale = await app.request("https://kb.mailwoman.post/v1/search?q=viterbi&locale=xx")
		expect(badLocale.status).toBe(400)

		const badLimit = await app.request("https://kb.mailwoman.post/v1/search?q=viterbi&limit=99")
		expect(badLimit.status).toBe(400)

		const empty = await app.request("https://kb.mailwoman.post/v1/search?q=")
		expect(empty.status).toBe(200)
		expect(await empty.json()).toEqual({ query: "", corrected: null, hits: [] })
	})

	test("returns 503 when the requested locale index is absent from R2", async () => {
		const { backend } = createFixtureBackend(new Set(["en"]))
		const app = createKBWorkerApp(backend)

		const res = await app.request("https://kb.mailwoman.post/v1/search?q=viterbi&locale=ja")
		expect(res.status).toBe(503)
		expect(res.headers.get("cache-control")).toBe("no-store")
	})

	test("returns 429 with Retry-After when the rate limiter refuses a client", async () => {
		const { backend } = createFixtureBackend()

		const limiter: RateLimit = {
			async limit() {
				return { success: false }
			},
		}

		const app = createKBWorkerApp(backend, { limiter, limitPeriodSeconds: 45 })

		const res = await app.request("https://kb.mailwoman.post/v1/search?q=viterbi", {
			headers: { "cf-connecting-ip": "203.0.113.10" },
		})

		expect(res.status).toBe(429)
		expect(res.headers.get("retry-after")).toBe("45")
	})
})
