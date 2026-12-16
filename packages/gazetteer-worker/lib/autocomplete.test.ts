// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { R2Bucket } from "@cloudflare/workers-types"
import { AncestrieBuilder } from "@mailwoman/ancestrie"
import { AUTOCOMPLETE_INDEX_EXTENSION } from "@mailwoman/browser-runtime/resources"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { env } from "cloudflare:workers"
import { describe, expect, test } from "vitest"

import {
	autocompleteIndexPrefix,
	candidateDatabaseKey,
	createGazetteerScope,
	GazetteerServices,
	type GazetteerWorkerEnv,
} from "#services"

async function gzipCompress(raw: Uint8Array): Promise<Uint8Array> {
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(raw)
			controller.close()
		},
	}).pipeThrough(new CompressionStream("gzip"))

	return new Uint8Array(await new Response(stream).arrayBuffer())
}

const candidateFixture = Uint8Array.from(atob(env.CANDIDATE_FIXTURE_BASE64), (character) => character.charCodeAt(0))

describe("CandidateAutocompleteLookup with gzipped .anct partitions", () => {
	test("decompresses gzip-encoded .anct partitions and skips opening candidate.db when .anct fills limit", async () => {
		const builder = new AncestrieBuilder()

		builder.add({
			id: 1,
			tokens: ["sydney"],
			parentIDs: [],
			rank: 6.5,
			payload: {
				i: 101_931_627,
				n: "Sydney",
				t: "locality",
				c: "AU",
				y: -33.8688,
				x: 151.2093,
				p: "New South Wales, Australia",
			},
		})

		const rawPartition = builder.seal()
		const gzippedPartition = await gzipCompress(rawPartition)
		const prefix = autocompleteIndexPrefix()
		const partitionKey = `${prefix}/s${AUTOCOMPLETE_INDEX_EXTENSION}`

		const manifest = {
			version: "test",
			floor: 1000,
			entries: 1,
			files: {
				s: { entries: 1, bytes: rawPartition.byteLength },
			},
		}

		await env.PUBLIC_BUCKET.put(`${prefix}/index.json`, stringifyJSON(manifest), {
			httpMetadata: { contentType: "application/json" },
		})

		await env.PUBLIC_BUCKET.put(partitionKey, gzippedPartition, {
			httpMetadata: { contentEncoding: "gzip" },
		})

		await env.PUBLIC_BUCKET.put(candidateDatabaseKey(), candidateFixture)

		let candidateReads = 0

		const countingBucket: R2Bucket = new Proxy(env.PUBLIC_BUCKET, {
			get(target, prop, receiver) {
				if (prop === "head" || prop === "get") {
					return (key: string, ...rest: unknown[]) => {
						if (key === candidateDatabaseKey()) {
							candidateReads++
						}

						return Reflect.apply(target[prop], target, [key, ...rest])
					}
				}

				const value = Reflect.get(target, prop, receiver)

				return typeof value === "function" ? value.bind(target) : value
			},
		})

		const workerEnv: GazetteerWorkerEnv = {
			PUBLIC_BUCKET: countingBucket,
			OSM_PLACES_BUCKET: env.OSM_PLACES_BUCKET,
		}

		const scope = createGazetteerScope(workerEnv)
		const lookup = await scope.resolve(GazetteerServices.candidateAutocomplete)

		const fastHits = await lookup.suggest("Sydney", { limit: 1 })

		expect(fastHits).toHaveLength(1)
		expect(fastHits[0]?.value).toBe("Sydney")
		expect(fastHits[0]?.label).toBe("Sydney, New South Wales, Australia")
		expect(candidateReads).toBe(0)

		// A query not satisfied by `.anct` lazily opens `candidate.db` and answers from SQLite.
		const fallbackHits = await lookup.suggest("Springfield", { limit: 2 })

		expect(fallbackHits.some((hit) => hit.value === "Springfield")).toBe(true)
		expect(candidateReads).toBeGreaterThan(0)
	})
})
