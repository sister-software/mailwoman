// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode, AddressTree } from "@mailwoman/core/decoder"
import type { SpanIndexSearchHit } from "@mailwoman/gazetteer-worker/span-index"
import type { MailwomanLookupLike } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import { describe, expect, test, vi } from "vitest"

import { createEngineWorkerEngine, type ReleasePipeline } from "#engine"

type LookupQuery = Parameters<MailwomanLookupLike["findPlace"]>[0]

function node(tag: AddressNode["tag"], value: string, start: number, end: number): AddressNode {
	return { tag, value, start, end, confidence: 0.9, children: [] }
}

const UNIQUE_SEATTLE = [
	{ id: 101_730_401, name: "Seattle", placetype: "locality", country: "US", lat: 47.6062, lon: -122.3321, score: 1 },
]

const AMBIGUOUS_SPRINGFIELDS = [
	{ id: 85_971_363, name: "Springfield", placetype: "locality", country: "US", lat: 37.21, lon: -93.29, score: 1 },
	{ id: 85_950_393, name: "Springfield", placetype: "locality", country: "US", lat: 42.1, lon: -72.59, score: 0.9 },
]

const SAMPLE_HITS: SpanIndexSearchHit[] = [
	{
		recordID: 0,
		fullID: "wof:8589934593",
		name: "Redmond",
		country: "US",
		parentID: "wof:85688623",
		placetype: "locality",
		lat: 47.674,
		lon: -122.1215,
		population: 73_256,
		sourceLineage: "whosonfirst",
		score: 0.94,
	},
	{
		recordID: 1,
		fullID: "openstreetmap:node:999",
		name: "Redmond OSM",
		country: "US",
		parentID: "wof:85688623",
		placetype: "locality",
		lat: 47.674,
		lon: -122.1215,
		population: null,
		sourceLineage: "openstreetmap",
		score: 0.91,
	},
]

describe("engine-worker lazy opt-in span-index RPC client", () => {
	test("executes zero embedSpan and zero searchSpanIndex calls by default even on fallback misses", async () => {
		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "Redmund", 0, 7), node("country", "US", 9, 11)],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (_query: LookupQuery) => []),
		}

		const embedSpan = vi.fn(async () => new Float32Array([1, 0, 0, 0]))
		const search = vi.fn(async () => SAMPLE_HITS)

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { search },
			embedSpan,
		})

		await engine.geocode!("Redmund, US", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(embedSpan).not.toHaveBeenCalled()
		expect(search).not.toHaveBeenCalled()
	})

	test("executes zero embedSpan and zero searchSpanIndex calls on exact deterministic matches even when opted in", async () => {
		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "Seattle", 0, 7)],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) => (query.text.toLowerCase() === "seattle" ? UNIQUE_SEATTLE : [])),
		}

		const embedSpan = vi.fn(async () => new Float32Array([1, 0, 0, 0]))
		const search = vi.fn(async () => SAMPLE_HITS)

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { search },
			embedSpan,
			neuralSpanRetrieval: true,
		})

		const response = await engine.geocode!("Seattle", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(response).toMatchObject({ locality: "Seattle", lat: 47.6062, lon: -122.3321 })
		expect(embedSpan).not.toHaveBeenCalled()
		expect(search).not.toHaveBeenCalled()
	})

	test("delegates lazily to GAZETTEER.searchSpanIndex on opt-in fallback misses and filters ODbL hits when excludeOSMSources is true", async () => {
		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "Springfield", 0, 11)],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) =>
				query.text.toLowerCase() === "springfield" ? AMBIGUOUS_SPRINGFIELDS : []
			),
		}

		const queryVec = new Float32Array([0.5, 0.5, 0.5, 0.5])
		const embedSpan = vi.fn(async () => queryVec)
		const search = vi.fn(async () => SAMPLE_HITS)
		const onSpanRetrievalHits = vi.fn()

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { search },
			embedSpan,
			neuralSpanRetrieval: true,
			retrievalTopK: 6,
			onSpanRetrievalHits,
		})

		await engine.geocode!("Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
			excludeOSMSources: true,
		})

		expect(embedSpan).toHaveBeenCalledTimes(1)
		expect(search).toHaveBeenCalledTimes(1)

		expect(search).toHaveBeenCalledWith(
			expect.objectContaining({
				country: "US",
				queryVector: queryVec,
				topK: 6,
			})
		)

		// ODbL hit was filtered out while permissive WOF hit with wide spr_id > 2^32 passed through.
		expect(onSpanRetrievalHits).toHaveBeenCalledTimes(1)
		const received = onSpanRetrievalHits.mock.calls[0]?.[0] as SpanIndexSearchHit[]

		expect(received.map((hit) => hit.fullID)).toEqual(["wof:8589934593"])
	})

	test("degrades gracefully when GAZETTEER.searchSpanIndex throws on an opt-in fallback miss", async () => {
		const pipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("locality", "Springfield", 0, 11)],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) =>
				query.text.toLowerCase() === "springfield" ? AMBIGUOUS_SPRINGFIELDS : []
			),
		}

		const embedSpan = vi.fn(async () => new Float32Array([1, 0, 0, 0]))

		const search = vi.fn(async () => {
			throw new Error("R2 transient failure")
		})

		const engine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup,
			spanIndexLookup: { search },
			embedSpan,
			neuralSpanRetrieval: true,
		})

		const response = await engine.geocode!("Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(response).toMatchObject({ locality: "Springfield", lat: 37.21, lon: -93.29 })
		expect(search).toHaveBeenCalledTimes(1)
	})
})
