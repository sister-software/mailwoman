// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Measures 64 KiB HTTP/R2 range-chunk reads on a 40,000-street synthetic Houston `lookup.db`.
 *
 * Uses `@sqlite.org/sqlite-wasm` and `range-worker.ts` to verify that position-0, middle, end,
 * and midpoint-transposition edit-1 typos resolve via `street_core_locality` in at most 4 chunks.
 */

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { pathToFileURL } from "@mailwoman/platform-node/module/file-url"
import { resolveModulePath } from "@mailwoman/platform-node/module/resolvers"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { AddressKeyLookup, type AddressStatementRunner } from "@mailwoman/resolver-wof-sqlite/address/keys/lookup"
import { probePigeonholeEdit1InScope } from "@mailwoman/resolver-wof-sqlite/address/keys/lookup/recovery"
import { AddressNameForm, type AddressRecord } from "@mailwoman/resolver-wof-sqlite/address/record"
import { canonicalStreetKey } from "@mailwoman/resolver-wof-sqlite/labels/street/canonical"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKey,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"

import { DEFAULT_CHUNK_SIZE } from "#httpvfs/database"
import type { RangeWorkerCall, RangeWorkerReply, RangeWorkerRequest, SQLValue } from "#httpvfs/worker-protocol"

const NODE_RUNTIME_MODULE_URL = pathToFileURL(resolveModulePath("@sqlite.org/sqlite-wasm")).href
const STREET_COUNT = 40_000
const MAX_PIGEONHOLE_RANGE_CHUNKS = 4

let listener: ((event: MessageEvent<RangeWorkerCall>) => void) | null = null
const waiters = new Map<number, (reply: RangeWorkerReply) => void>()
let nextID = 0

function callWorker(request: RangeWorkerRequest): Promise<RangeWorkerReply> {
	const id = ++nextID

	return new Promise((resolve) => {
		waiters.set(id, resolve)
		listener!({ data: { ...request, id } as RangeWorkerCall } as MessageEvent<RangeWorkerCall>)
	})
}

function makeHoustonRecord(index: number, streetRaw: string, number: string, lat: number): AddressRecord {
	const streetKey = normalizeStreetForKey(streetRaw)

	return {
		source: "usgov-nad",
		sourceRecordID: `houston-${index}`,
		country: "US",
		subdivision: "US-TX",
		number,
		unit: null,
		streetRaw,
		streetKey,
		routeKey: canonicalizeRouteKey(streetKey),
		postcode: null,
		names: [
			{
				level: "locality",
				form: AddressNameForm.Written,
				value: "Houston",
				key: normalizeLocalityForKey("Houston"),
			},
		],
		adminCode: null,
		lat,
		lon: -95.4892,
		placement: "rooftop",
		authority: null,
	}
}

async function* houstonRecords(): AsyncGenerator<AddressRecord> {
	yield makeHoustonRecord(0, "Westheimer Rd", "12345", 29.7381)

	const prefixes = [
		"almeda",
		"bayou",
		"bellaire",
		"bissonnet",
		"braeswood",
		"clear",
		"cypress",
		"dairy",
		"eldorado",
		"fannin",
		"fondren",
		"fuqua",
		"gessner",
		"gulf",
		"hardy",
		"hempstead",
		"hillcroft",
		"holcombe",
		"katy",
		"kirby",
		"kuykendahl",
		"lockwood",
		"long",
		"memorial",
		"montrose",
		"navigation",
		"oak",
		"park",
		"post",
		"richmond",
		"sanfelipe",
		"shepherd",
		"spring",
		"stella",
		"studemont",
		"telephone",
		"travis",
		"voss",
		"washington",
		"yale",
	]

	const suffixes = ["Rd", "St", "Ave", "Blvd", "Dr", "Ln", "Way", "Trl", "Ct", "Pkwy"]

	for (let i = 1; i < STREET_COUNT; i++) {
		const prefix = prefixes[i % prefixes.length]!
		const suffix = suffixes[i % suffixes.length]!
		const tag = i.toString(36).padStart(4, "0")

		yield makeHoustonRecord(i, `${prefix}${tag} ${suffix}`, String(100 + (i % 900)), 29.7 + (i % 1000) * 0.0001)
	}
}

function installRangeTransport(files: Record<string, Uint8Array<ArrayBuffer>>): {
	rangeRequests: string[]
	reset: () => void
} {
	const rangeRequests: string[] = []

	function sliceRange(url: string, rangeHeader: string): { body: Uint8Array<ArrayBuffer>; contentRange: string } {
		const bytes = files[url]

		if (!bytes) throw new Error(`Unexpected URL ${url}`)

		const match = /^bytes=(\d+)-(\d+)$/u.exec(rangeHeader)

		if (!match) throw new Error(`Bad Range header ${rangeHeader}`)

		const start = Number(match[1])
		const end = Math.min(Number(match[2]), bytes.byteLength - 1)

		rangeRequests.push(`${start}-${end}`)

		return {
			body: bytes.slice(start, end + 1),
			contentRange: `bytes ${start}-${end}/${bytes.byteLength}`,
		}
	}

	vi.stubGlobal("fetch", async (input: string, init?: { headers?: Record<string, string> }) => {
		const range = init?.headers?.Range

		if (!range) {
			const bytes = files[input]

			return bytes ? new Response(bytes, { status: 200 }) : new Response(null, { status: 404 })
		}

		const { body, contentRange } = sliceRange(input, range)

		return new Response(body, { status: 206, headers: { "Content-Range": contentRange } })
	})

	class FakeXHR {
		status = 0
		responseType = ""
		response: ArrayBuffer | null = null
		#url = ""
		#range = ""
		#contentRange: string | null = null

		open(_method: string, url: string): void {
			this.#url = url
		}

		setRequestHeader(name: string, value: string): void {
			if (name.toLowerCase() === "range") {
				this.#range = value
			}
		}

		getResponseHeader(name: string): string | null {
			return name.toLowerCase() === "content-range" ? this.#contentRange : null
		}

		send(): void {
			const { body, contentRange } = sliceRange(this.#url, this.#range)

			this.status = 206
			this.#contentRange = contentRange
			this.response = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
		}
	}

	vi.stubGlobal("XMLHttpRequest", FakeXHR)

	return {
		rangeRequests,
		reset: () => {
			rangeRequests.length = 0
		},
	}
}

function makeWorkerRunner(fileID: string): AddressStatementRunner {
	return {
		async query<Row>(sql: string, parameters: readonly (string | number)[]) {
			const reply = await callWorker({
				type: "query",
				fileID,
				sql,
				parameters: parameters as readonly SQLValue[],
			})

			if ("error" in reply) throw new Error(reply.error)

			return reply.result as Row[]
		},
	}
}

describe("40,000-street Houston Pigeonhole range-chunk budget", () => {
	let lookupBytes: Uint8Array<ArrayBuffer>

	beforeAll(async () => {
		vi.stubGlobal("addEventListener", (type: string, handler: (event: MessageEvent<RangeWorkerCall>) => void) => {
			if (type === "message") {
				listener = handler
			}
		})

		vi.stubGlobal("postMessage", (reply: RangeWorkerReply) => {
			const resolve = waiters.get(reply.id)

			if (resolve) {
				waiters.delete(reply.id)
				resolve(reply)
			}
		})

		await import("#httpvfs/range-worker")

		await using dir = await temporaryDirectory("houston-40k-")

		await buildAddressLayer({
			records: houstonRecords(),
			sources: new Map([["usgov-nad", { license: "CC0-1.0", authority: null }]]),
			manifest: {
				name: "addresses-us-tx-houston-fixture",
				version: "2026-12-21",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source: "fixture",
				sourceVintage: "test",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: dir.path("lookup.db"),
			detailPath: dir.path("detail.db"),
		})

		lookupBytes = Uint8Array.from(await readLocalBuffer(dir.path("lookup.db")))
	}, 60_000)

	afterAll(() => {
		vi.unstubAllGlobals()
	})

	test("resolves position-0, middle, end, and midpoint-transposition edit-1 typos on 40,000 streets in <= 4 64 KiB range chunks", async () => {
		const usLocale = streetLocaleForCountry("US")

		const typos: ReadonlyArray<{ kind: string; street: string }> = [
			{ kind: "position-0", street: "Xestheimer Rd" },
			{ kind: "middle", street: "Westhaimer Rd" },
			{ kind: "end", street: "Westheimez Rd" },
			{ kind: "midpoint-transposition", street: "Westehimer Rd" },
		]

		for (let idx = 0; idx < typos.length; idx++) {
			const item = typos[idx]!
			const url = `https://fixture.test/houston-${idx}.db`
			const fileID = `houston-${idx}`
			const transport = installRangeTransport({ [url]: lookupBytes })

			const openReply = await callWorker({
				type: "open",
				fileID,
				strategy: "range",
				databaseURL: url,
				runtimeModuleURL: NODE_RUNTIME_MODULE_URL,
				chunkSize: DEFAULT_CHUNK_SIZE,
				chunkCacheBytes: 16 * 1024 * 1024,
			})

			expect("error" in openReply).toBe(false)

			const runner = makeWorkerRunner(fileID)

			// Warm sqlite_master only (header chunk 0 already loaded during open).
			await runner.query("SELECT count(*) FROM sqlite_master", [])
			transport.reset()

			const canon = canonicalStreetKey(item.street, usLocale)
			const aliasCols = new Map([["street_core_locality", { status: true, supersededBy: true }]])
			let pigeonholeChunksRead = 0

			const pigeonhole = await probePigeonholeEdit1InScope(runner, {
				scope: {
					level: "locality",
					keyTable: "key_locality",
					aliasTable: "street_alias_locality",
					coreTable: "street_core_locality",
					skelTable: "street_skel_locality",
					streetTable: "street_locality",
					value: "houston",
				},
				canon,
				surfaceLocale: usLocale,
				number: "12345",
				cap: 8,
				getAliasColumns: async () => aliasCols,
				probeNumberForms: async (table, level, scope, street, number, cap) => {
					// Record the exact Pigeonhole `street_core_locality` range-chunk count before house-number confirmation.
					pigeonholeChunksRead = transport.rangeRequests.length

					const rows = await runner.query<{ lat: number; lon: number; address_id: number; source_id: number }>(
						`SELECT lat, lon, address_id, source_id FROM ${table} WHERE scope = ? AND street = ? AND number = ? LIMIT ${cap}`,
						[scope, street, number]
					)

					if (!rows.length) return null

					return {
						level,
						scopeValue: scope,
						hits: rows.map((row) => ({
							lat: Number(row.lat),
							lon: Number(row.lon),
							addressID: Number(row.address_id),
							sourceID: Number(row.source_id),
							level,
						})),
						matchedNumber: number,
						numberMatch: "written",
					}
				},
			})

			expect(pigeonhole.status, `${item.kind}: ${item.street}`).toBe("hit")

			if (pigeonhole.status === "hit") {
				expect(pigeonhole.answer.matchedStreet).toBe("westheimer road")
				expect(pigeonhole.answer.hits[0]?.lat).toBeCloseTo(29.7381, 4)
			}

			expect(
				pigeonholeChunksRead,
				`${item.kind} (${item.street}) Pigeonhole read ${pigeonholeChunksRead} chunks: ${transport.rangeRequests.join(", ")}`
			).toBeLessThanOrEqual(MAX_PIGEONHOLE_RANGE_CHUNKS)

			// Also verify full AddressKeyLookup.find() end-to-end on the same 40,000-street range database.
			const lookup = new AddressKeyLookup(runner, { country: "US" })
			const fullAnswer = await lookup.find({ street: item.street, number: "12345", localities: ["Houston"] })

			expect(fullAnswer, `full AddressKeyLookup ${item.kind}`).toMatchObject({
				level: "locality",
				hits: [{ lat: 29.7381 }],
				matchedStreet: "westheimer road",
				streetMatch: "fuzzy-edit1",
			})

			await callWorker({ type: "close", fileID })
		}
	}, 60_000)
})
