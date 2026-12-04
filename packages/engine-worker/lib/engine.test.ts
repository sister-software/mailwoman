// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createMailwomanAPI } from "@mailwoman/api"
import type { AddressNode, AddressTree } from "@mailwoman/core/decoder"
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { MailwomanLookupLike } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import { describe, expect, test, vi } from "vitest"

import { createEngineWorkerEngine, type ReleasePipeline } from "#engine"

type LookupQuery = Parameters<MailwomanLookupLike["findPlace"]>[0]

const SPRINGFIELDS = [
	{ id: 85_971_363, name: "Springfield", placetype: "locality", country: "US", lat: 37.21, lon: -93.29, score: 1 },
	{ id: 85_950_393, name: "Springfield", placetype: "locality", country: "US", lat: 42.1, lon: -72.59, score: 0.9 },
	{ id: 85_940_195, name: "Springfield", placetype: "locality", country: "US", lat: 39.8, lon: -89.64, score: 0.8 },
]

function node(tag: AddressNode["tag"], value: string, start: number, end: number): AddressNode {
	return { tag, value, start, end, confidence: 0.9, children: [] }
}

/**
 * A pipeline whose parse reads "Springfield" as a locality, as the classifier does.
 */
const pipeline: ReleasePipeline = {
	version: "10.8.0",
	parse: async (input): Promise<AddressTree> => ({ raw: input, roots: [node("locality", "Springfield", 0, 11)] }),
}

/**
 * A lookup over the three Springfields that keeps the nearest first when a bias point is given.
 */
function springfieldLookup() {
	const findPlace = vi.fn(async (query: LookupQuery) => {
		if (query.text.toLowerCase() !== "springfield") return []

		const [bias] = query.bias ?? []

		if (!bias) return SPRINGFIELDS

		const distance = (place: (typeof SPRINGFIELDS)[number]) => Math.hypot(place.lat - bias.lat, place.lon - bias.lon)

		return SPRINGFIELDS.toSorted((a, b) => distance(a) - distance(b))
	})

	return { findPlace }
}

describe("createEngineWorkerEngine", () => {
	test("parse answers the pipeline's tree and its components", async () => {
		const engine = createEngineWorkerEngine({ pipeline: async () => pipeline, lookup: springfieldLookup() })

		const response = await engine.parse!("Springfield", { inputMode: "auto", debug: false })

		expect(response.components).toEqual([{ tag: "locality", value: "Springfield" }])
		expect(response.tree.raw).toBe("Springfield")
		expect(response.debug).toBeNull()
	})

	test("geocode resolves the parsed locality through the lookup and projects the serve engine's result", async () => {
		const lookup = springfieldLookup()
		const engine = createEngineWorkerEngine({ pipeline: async () => pipeline, lookup })

		const response = await engine.geocode!("Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(lookup.findPlace).toHaveBeenCalled()
		expect(response).toMatchObject({ input: "Springfield", locality: "Springfield", lat: 37.21, lon: -93.29 })
		expect(response.tree).toBeNull()
	})

	test("geocode passes the request's bias to the lookup and returns the tree on request", async () => {
		const lookup = springfieldLookup()
		const engine = createEngineWorkerEngine({ pipeline: async () => pipeline, lookup })

		const response = await engine.geocode!("Springfield", {
			inputMode: "auto",
			bias: [{ lat: 39.8, lon: -89.6, weight: 1 }],
			parent: null,
			includeTree: true,
		})

		expect(lookup.findPlace.mock.calls.some(([query]) => query.bias?.[0]?.lat === 39.8)).toBe(true)
		expect(response).toMatchObject({ lat: 39.8, lon: -89.64 })
		expect(response.tree?.raw).toBe("Springfield")
	})

	test("createMailwomanAPI serves /v1/geocode from the engine", async () => {
		const engine = createEngineWorkerEngine({ pipeline: async () => pipeline, lookup: springfieldLookup() })
		const app = createMailwomanAPI(engine)

		const response = await app.request("/v1/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "Springfield" }),
		})

		expect(response.status).toBe(200)
		await expect(response.json()).resolves.toMatchObject({ locality: "Springfield", lat: 37.21 })
	})

	test("health exposes engine, modelVersion, and dataVersions without loading the pipeline", async () => {
		const loadPipeline = vi.fn(async () => pipeline)

		const engine = createEngineWorkerEngine({
			pipeline: loadPipeline,
			lookup: springfieldLookup(),
			modelVersion: "v12.2.0",
			dataVersions: {
				adminGazetteer: "2026-12-01d",
				wofPolygons: "2026-11-25a",
				osmRelease: "2026-08-03",
			},
		})

		await expect(engine.health!()).resolves.toEqual({
			engine: "worker",
			modelVersion: "v12.2.0",
			dataVersions: {
				adminGazetteer: "2026-12-01d",
				wofPolygons: "2026-11-25a",
				osmRelease: "2026-08-03",
			},
		})

		expect(loadPipeline).not.toHaveBeenCalled()

		await engine.parse!("Springfield", { inputMode: "auto", debug: false })
		await expect(engine.health!()).resolves.toMatchObject({ engine: "worker", modelVersion: "10.8.0" })
	})

	test("geocode elevates a parsed street through streetLookup.findStreets and preserves source metadata", async () => {
		const streetPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("street", "Main St", 0, 7), node("locality", "Springfield", 9, 20)],
			}),
		}

		const findStreets = vi.fn(async () => ({
			hits: [{ streetID: 1, name: "Main St", lat: 37.209, lon: -93.292, meters: 320, distanceM: 12 }],
			source: "openstreetmap" as const,
			sourceOrder: "registers-first" as const,
			osmRelease: "2026-08-03",
			attribution: "OpenStreetMap contributors",
			license: "ODbL-1.0",
		}))

		const engine = createEngineWorkerEngine({
			pipeline: async () => streetPipeline,
			lookup: springfieldLookup(),
			streetLookup: { findStreets },
		})

		const response = await engine.geocode!("Main St, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findStreets).toHaveBeenCalled()

		expect(response).toMatchObject({
			resolution_tier: "street",
			lat: 37.209,
			lon: -93.292,
			uncertainty_m: 160,
			coordinate_source: { source: "openstreetmap", release: "2026-08-03" },
		})
	})

	test("geocode resolves intersections through streetLookup.findCrossings and falls back when streetLookup throws", async () => {
		const crossingPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("street", "Main St", 0, 7),
					node("street", "Oak Ave", 10, 17),
					node("locality", "Springfield", 19, 30),
				],
			}),
		}

		const findCrossings = vi.fn(async () => ({
			hits: [{ lat: 37.211, lon: -93.295, nodes: 1 }],
			source: "os-open-roads" as const,
			sourceOrder: "registers-first" as const,
			attribution: "OS Open Roads",
			license: "OGL-3.0",
		}))

		const crossingEngine = createEngineWorkerEngine({
			pipeline: async () => crossingPipeline,
			lookup: springfieldLookup(),
			streetLookup: {
				findStreets: vi.fn(async () => ({
					hits: [],
					source: "os-open-roads" as const,
					sourceOrder: "registers-first" as const,
					attribution: "OS Open Roads",
					license: "OGL-3.0",
				})),
				findCrossings,
			},
		})

		const crossingResponse = await crossingEngine.geocode!("Main St & Oak Ave, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findCrossings).toHaveBeenCalledOnce()

		expect(crossingResponse).toMatchObject({
			resolution_tier: "street",
			lat: 37.211,
			lon: -93.295,
			uncertainty_m: 25,
			coordinate_source: { source: "os-open-roads", release: null },
		})

		const failingEngine = createEngineWorkerEngine({
			pipeline: async () => crossingPipeline,
			lookup: springfieldLookup(),
			streetLookup: {
				findStreets: async () => {
					throw new Error("street RPC offline")
				},
				findCrossings: async () => {
					throw new Error("crossing RPC offline")
				},
			},
		})

		const fallbackResponse = await failingEngine.geocode!("Main St & Oak Ave, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(fallbackResponse).toMatchObject({
			resolution_tier: "admin",
			locality: "Springfield",
			lat: 37.21,
			lon: -93.29,
		})
	})
})
