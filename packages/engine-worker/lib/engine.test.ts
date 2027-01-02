// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createMailwomanAPI } from "@mailwoman/api"
import { OSM_ATTRIBUTION_HEADER, OSM_LINK_HEADER, OSM_RELEASE_HEADER } from "@mailwoman/api-kit"
import { CORROBORATION_STATUS, OPENSTREETMAP_CREDIT } from "@mailwoman/core/geocode"
import type { AddressPointWorkerQuery } from "@mailwoman/gazetteer-worker/address-points"
import type { MailwomanLookupLike } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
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

	test("createMailwomanAPI serves /geocode from the engine", async () => {
		const engine = createEngineWorkerEngine({ pipeline: async () => pipeline, lookup: springfieldLookup() })
		const app = createMailwomanAPI(engine)

		const response = await app.request("/geocode", {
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
			resolution_tier: "intersection",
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

		const taggedIntersectionPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("intersection_a", "Main St", 0, 7),
					node("intersection_b", "Oak Ave", 10, 17),
					node("locality", "Springfield", 19, 30),
				],
			}),
		}

		const findTaggedCrossings = vi.fn(async () => ({
			hits: [{ lat: 37.211, lon: -93.295, nodes: 2 }],
			source: "openstreetmap" as const,
			sourceOrder: "registers-first" as const,
			osmRelease: "2026-10-26",
			attribution: "OpenStreetMap contributors",
			license: "ODbL-1.0",
		}))

		const taggedEngine = createEngineWorkerEngine({
			pipeline: async () => taggedIntersectionPipeline,
			lookup: springfieldLookup(),
			streetLookup: {
				findStreets: vi.fn(async () => ({
					hits: [],
					source: "openstreetmap" as const,
					sourceOrder: "registers-first" as const,
					attribution: "OpenStreetMap contributors",
					license: "ODbL-1.0",
				})),
				findCrossings: findTaggedCrossings,
			},
		})

		const taggedResponse = await taggedEngine.geocode!("Main St & Oak Ave, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findTaggedCrossings).toHaveBeenCalledOnce()

		expect(taggedResponse).toMatchObject({
			resolution_tier: "intersection",
			lat: 37.211,
			lon: -93.295,
			uncertainty_m: 25,
			coordinate_source: { source: "openstreetmap", release: "2026-10-26" },
		})
	})

	test("geocode resolves rooftop address points through addressPointLookup and skips streetLookup on hit", async () => {
		const rooftopPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("house_number", "1140", 0, 4),
					node("street", "11th Avenue", 5, 16),
					node("locality", "Green Bay", 18, 27),
					node("region", "WI", 29, 31),
					node("postcode", "54304", 32, 37),
				],
			}),
		}

		const lookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) => {
				if (query.text.toLowerCase() === "green bay") {
					return [
						{
							id: 85_937_141,
							name: "Green Bay",
							placetype: "locality",
							country: "US",
							lat: 44.5192,
							lon: -88.0198,
							score: 1,
						},
					]
				}

				if (query.text.toLowerCase() === "wisconsin" || query.text.toLowerCase() === "wi") {
					return [
						{
							id: 85_688_517,
							name: "Wisconsin",
							placetype: "region",
							country: "US",
							lat: 44.63,
							lon: -89.73,
							score: 1,
						},
					]
				}

				return []
			}),
		}

		const findAddressPoint = vi.fn(async (_query: AddressPointWorkerQuery) => ({
			lat: 44.5041,
			lon: -88.0462,
			source: "wisconsin-statewide",
			release: "2026-12-01",
			localityNorm: "green bay",
			postcode: "54304",
			matchedNumber: "1140",
			numberMatch: "written" as const,
			matchedStreet: "11th avenue",
			streetMatch: "written" as const,
		}))

		const findStreets = vi.fn(async () => ({
			hits: [{ streetID: 1, name: "11th Avenue", lat: 44.504, lon: -88.046, meters: 400, distanceM: 10 }],
			source: "openstreetmap" as const,
			sourceOrder: "registers-first" as const,
			osmRelease: "2026-08-03",
			attribution: "OpenStreetMap contributors",
			license: "ODbL-1.0",
		}))

		const findCrossings = vi.fn()

		const engine = createEngineWorkerEngine({
			pipeline: async () => rooftopPipeline,
			lookup,
			addressPointLookup: { find: findAddressPoint },
			streetLookup: { findStreets, findCrossings },
		})

		const response = await engine.geocode!("1140 11th Avenue, Green Bay, WI 54304", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findAddressPoint).toHaveBeenCalledOnce()

		expect(findAddressPoint).toHaveBeenCalledWith(
			expect.objectContaining({
				country: "US",
				subdivision: "US-WI",
				street: "11th Avenue",
				number: "1140",
				postcode: "54304",
				locality: "Green Bay",
			})
		)

		expect(findStreets).not.toHaveBeenCalled()
		expect(findCrossings).not.toHaveBeenCalled()

		expect(response).toMatchObject({
			resolution_tier: "address_point",
			lat: 44.5041,
			lon: -88.0462,
			uncertainty_m: 1,
			coordinate_source: { source: "wisconsin-statewide", release: "2026-12-01" },
		})
	})

	test("geocode falls through to streetLookup when addressPointLookup misses", async () => {
		const numberedStreetPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("house_number", "123", 0, 3),
					node("street", "Main St", 4, 11),
					node("locality", "Springfield", 13, 24),
					node("region", "MO", 26, 28),
				],
			}),
		}

		const findAddressPoint = vi.fn(async () => null)

		const findStreets = vi.fn(async () => ({
			hits: [{ streetID: 1, name: "Main St", lat: 37.209, lon: -93.292, meters: 320, distanceM: 12 }],
			source: "openstreetmap" as const,
			sourceOrder: "registers-first" as const,
			osmRelease: "2026-08-03",
			attribution: "OpenStreetMap contributors",
			license: "ODbL-1.0",
		}))

		const engine = createEngineWorkerEngine({
			pipeline: async () => numberedStreetPipeline,
			lookup: springfieldLookup(),
			addressPointLookup: { find: findAddressPoint },
			streetLookup: { findStreets },
		})

		const response = await engine.geocode!("123 Main St, Springfield, MO", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findAddressPoint).toHaveBeenCalledOnce()

		expect(findAddressPoint).toHaveBeenCalledWith(
			expect.objectContaining({
				country: "US",
				subdivision: "US-MO",
				street: "Main St",
				number: "123",
			})
		)

		expect(findStreets).toHaveBeenCalled()

		expect(response).toMatchObject({
			resolution_tier: "street",
			lat: 37.209,
			lon: -93.292,
			uncertainty_m: 160,
			coordinate_source: { source: "openstreetmap", release: "2026-08-03" },
		})
	})

	test("geocode passes resolved country and optional ISO 3166-2 subdivision for US, FR, GB, and postcode-only queries", async () => {
		const queries: AddressPointWorkerQuery[] = []

		const findAddressPoint = vi.fn(async (query: AddressPointWorkerQuery) => {
			queries.push(query)

			return null
		})

		const cases = [
			{
				input: "350 5th Ave, New York, NY",
				roots: [
					node("house_number", "350", 0, 3),
					node("street", "5th Ave", 4, 11),
					node("locality", "New York", 13, 21),
					node("region", "NY", 23, 25),
				],
				place: { id: 85_977_539, name: "New York", placetype: "locality", country: "US", lat: 40.7128, lon: -74.006 },
				expectedCountry: "US",
				expectedSubdivision: "US-NY",
			},
			{
				input: "10 Rue de Rivoli, 75004 Paris",
				roots: [
					node("house_number", "10", 0, 2),
					node("street", "Rue de Rivoli", 3, 16),
					node("postcode", "75004", 18, 23),
					node("locality", "Paris", 24, 29),
				],
				place: { id: 101_751_119, name: "Paris", placetype: "locality", country: "FR", lat: 48.8566, lon: 2.3522 },
				expectedCountry: "FR",
				expectedSubdivision: undefined,
			},
			{
				input: "10 Downing Street, London SW1A 2AA",
				roots: [
					node("house_number", "10", 0, 2),
					node("street", "Downing Street", 3, 17),
					node("locality", "London", 19, 25),
					node("postcode", "SW1A 2AA", 26, 34),
				],
				place: { id: 101_750_367, name: "London", placetype: "locality", country: "GB", lat: 51.5072, lon: -0.1276 },
				expectedCountry: "GB",
				expectedSubdivision: undefined,
			},
			{
				input: "1140 11th Ave, 54304",
				roots: [
					node("house_number", "1140", 0, 4),
					node("street", "11th Ave", 5, 13),
					node("postcode", "54304", 15, 20),
				],
				place: {
					id: 420_054_304,
					name: "54304",
					placetype: "postalcode",
					country: "US",
					lat: 44.504,
					lon: -88.046,
				},
				expectedCountry: "US",
				expectedSubdivision: undefined,
				expectedNear: { lat: 44.504, lon: -88.046 },
			},
		]

		for (const item of cases) {
			queries.length = 0

			const casePipeline: ReleasePipeline = {
				version: "12.2.0",
				parse: async (input): Promise<AddressTree> => ({ raw: input, roots: item.roots }),
			}

			const caseLookup: MailwomanLookupLike = {
				findPlace: vi.fn(async (query: LookupQuery) =>
					query.text.toLowerCase() === item.place.name.toLowerCase() ? [{ ...item.place, score: 1 }] : []
				),
			}

			const engine = createEngineWorkerEngine({
				pipeline: async () => casePipeline,
				lookup: caseLookup,
				addressPointLookup: { find: findAddressPoint },
			})

			await engine.geocode!(item.input, {
				inputMode: "auto",
				bias: [],
				parent: null,
				includeTree: false,
			})

			expect(queries).toHaveLength(1)
			expect(queries[0]?.country).toBe(item.expectedCountry)
			expect(queries[0]?.subdivision).toBe(item.expectedSubdivision)

			if (item.expectedNear) {
				expect(queries[0]?.near).toEqual(item.expectedNear)
			}
		}
	})

	test("geocode makes zero addressPointLookup calls without both house_number and street or without a resolved country", async () => {
		const findAddressPoint = vi.fn(async () => null)

		const localityEngine = createEngineWorkerEngine({
			pipeline: async () => pipeline,
			lookup: springfieldLookup(),
			addressPointLookup: { find: findAddressPoint },
		})

		await localityEngine.geocode!("Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		const streetOnlyPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("street", "Main St", 0, 7), node("locality", "Springfield", 9, 20)],
			}),
		}

		const streetOnlyEngine = createEngineWorkerEngine({
			pipeline: async () => streetOnlyPipeline,
			lookup: springfieldLookup(),
			addressPointLookup: { find: findAddressPoint },
		})

		await streetOnlyEngine.geocode!("Main St, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		const unresolvedPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("house_number", "10", 0, 2),
					node("street", "Nowhere Ln", 3, 13),
					node("locality", "Nowheresville", 15, 28),
				],
			}),
		}

		const unresolvedEngine = createEngineWorkerEngine({
			pipeline: async () => unresolvedPipeline,
			lookup: { findPlace: vi.fn(async () => []) },
			addressPointLookup: { find: findAddressPoint },
		})

		await unresolvedEngine.geocode!("10 Nowhere Ln, Nowheresville", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findAddressPoint).not.toHaveBeenCalled()
	})

	test("geocode propagates I/O errors from addressPointLookup instead of silently swallowing them", async () => {
		const numberedPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("house_number", "123", 0, 3),
					node("street", "Main St", 4, 11),
					node("locality", "Springfield", 13, 24),
				],
			}),
		}

		const engine = createEngineWorkerEngine({
			pipeline: async () => numberedPipeline,
			lookup: springfieldLookup(),
			addressPointLookup: {
				find: async () => {
					throw new Error("R2 address-layer read failed")
				},
			},
		})

		await expect(
			engine.geocode!("123 Main St, Springfield", {
				inputMode: "auto",
				bias: [],
				parent: null,
				includeTree: false,
			})
		).rejects.toThrow("R2 address-layer read failed")
	})

	test("forwards sourceOrder to streetLookup.findStreets and findCrossings only when configured", async () => {
		const streetPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("street", "Main St", 0, 7), node("locality", "Springfield", 9, 20)],
			}),
		}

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

		const findStreetsWithOrder = vi.fn(async () => ({
			hits: [{ streetID: 1, name: "Main St", lat: 37.209, lon: -93.292, meters: 320, distanceM: 12 }],
			source: "openstreetmap" as const,
			sourceOrder: "osm-first-strict" as const,
			osmRelease: "2026-08-03",
			attribution: "OpenStreetMap contributors",
			license: "ODbL-1.0",
		}))

		const findCrossingsWithOrder = vi.fn(async () => ({
			hits: [{ lat: 37.211, lon: -93.295, nodes: 2 }],
			source: "openstreetmap" as const,
			sourceOrder: "osm-first-strict" as const,
			osmRelease: "2026-08-03",
			attribution: "OpenStreetMap contributors",
			license: "ODbL-1.0",
		}))

		const streetEngine = createEngineWorkerEngine({
			pipeline: async () => streetPipeline,
			lookup: springfieldLookup(),
			streetLookup: { findStreets: findStreetsWithOrder },
			sourceOrder: "osm-first-strict",
		})

		await streetEngine.geocode!("Main St, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findStreetsWithOrder).toHaveBeenCalledWith(expect.objectContaining({ sourceOrder: "osm-first-strict" }))

		const crossingEngine = createEngineWorkerEngine({
			pipeline: async () => crossingPipeline,
			lookup: springfieldLookup(),
			streetLookup: { findStreets: findStreetsWithOrder, findCrossings: findCrossingsWithOrder },
			sourceOrder: "osm-first-strict",
		})

		await crossingEngine.geocode!("Main St & Oak Ave, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findCrossingsWithOrder).toHaveBeenCalledWith(expect.objectContaining({ sourceOrder: "osm-first-strict" }))

		// When sourceOrder is omitted, the RPC query omits sourceOrder so the gazetteer Worker's own default applies.
		const findStreetsDefault = vi.fn(async (_query: unknown) => ({
			hits: [{ streetID: 1, name: "Main St", lat: 37.209, lon: -93.292, meters: 320, distanceM: 12 }],
			source: "os-open-roads" as const,
			sourceOrder: "registers-first" as const,
			attribution: "OS Open Roads",
			license: "OGL-UK-3.0",
		}))

		const defaultEngine = createEngineWorkerEngine({
			pipeline: async () => streetPipeline,
			lookup: springfieldLookup(),
			streetLookup: { findStreets: findStreetsDefault },
		})

		await defaultEngine.geocode!("Main St, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findStreetsDefault.mock.calls[0]?.[0]).not.toHaveProperty("sourceOrder")
	})

	test("forwards sourceOrder to addressPointLookup, stamps OSM coordinate_source and corroboration, and emits ODbL + X-OSM-Release headers via API", async () => {
		const berlinPipeline: ReleasePipeline = {
			version: "12.2.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("street", "Friedrichstraße", 0, 15),
					node("house_number", "100", 16, 19),
					node("postcode", "10117", 21, 26),
					node("locality", "Berlin", 27, 33),
				],
			}),
		}

		const berlinLookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) =>
				query.text.toLowerCase() === "berlin"
					? [
							{
								id: 101_748_779,
								name: "Berlin",
								placetype: "locality",
								country: "DE",
								lat: 52.52,
								lon: 13.405,
								score: 1,
							},
						]
					: []
			),
		}

		const findAddressPoint = vi.fn(async (_query: AddressPointWorkerQuery) => ({
			lat: 52.5208,
			lon: 13.3883,
			source: "openstreetmap:de",
			release: "2026-10-26",
			localityNorm: null,
			postcode: "10117",
			matchedNumber: "100",
			numberMatch: "written" as const,
			matchedStreet: "friedrichstrasse",
			streetMatch: "written" as const,
			corroboration: {
				status: CORROBORATION_STATUS.ObservedOnly,
				agreement_threshold_m: 100,
				distance_m: null,
				primary: {
					source: { source: "openstreetmap:de", release: "2026-10-26" },
					epistemic_status: "observed" as const,
					lat: 52.5208,
					lon: 13.3883,
				},
				secondary: null,
			},
		}))

		const engine = createEngineWorkerEngine({
			pipeline: async () => berlinPipeline,
			lookup: berlinLookup,
			addressPointLookup: { find: findAddressPoint },
			sourceOrder: "osm-first",
		})

		const app = createMailwomanAPI(engine)

		const response = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "Friedrichstraße 100, 10117 Berlin" }),
		})

		expect(response.status).toBe(200)
		expect(response.headers.get(OSM_ATTRIBUTION_HEADER)).toBe(OPENSTREETMAP_CREDIT)
		expect(response.headers.get("link") ?? "").toContain(OSM_LINK_HEADER)
		expect(response.headers.get(OSM_RELEASE_HEADER)).toBe("2026-10-26")

		expect(findAddressPoint).toHaveBeenCalledWith(
			expect.objectContaining({
				country: "DE",
				street: "Friedrichstraße",
				number: "100",
				postcode: "10117",
				sourceOrder: "osm-first",
			})
		)

		const payload = (await response.json()) as Record<string, unknown>

		expect(payload).toMatchObject({
			resolution_tier: "address_point",
			lat: 52.5208,
			lon: 13.3883,
			coordinate_source: { source: "openstreetmap:de", release: "2026-10-26" },
			corroboration: { status: CORROBORATION_STATUS.ObservedOnly, secondary: null },
			attribution: { license: "ODbL-1.0" },
		})
	})

	test("keeps exact GB and SG unit postcodes ahead of streetLookup.findStreets while still using street fallback for outward GB and US ZIP codes", async () => {
		const makeFindStreets = () =>
			vi.fn(async () => ({
				hits: [{ streetID: 1, name: "Middle St", lat: 50.943, lon: -2.633, meters: 600, distanceM: 15 }],
				source: "openstreetmap" as const,
				sourceOrder: "registers-first" as const,
				osmRelease: "2026-10-26",
				attribution: "OpenStreetMap contributors",
				license: "ODbL-1.0",
			}))

		const gbUnitFindStreets = makeFindStreets()

		const gbUnitEngine = createEngineWorkerEngine({
			pipeline: async () => ({
				version: "12.2.0",
				parse: async (input): Promise<AddressTree> => ({
					raw: input,
					roots: [
						node("house_number", "17", 0, 2),
						node("street", "Middle St", 3, 12),
						node("locality", "Yeovil", 14, 20),
						node("postcode", "W12 8PY", 21, 28),
					],
				}),
			}),
			lookup: {
				findPlace: vi.fn(async (query: LookupQuery) => {
					if (query.placetype === "postalcode") {
						return [
							{
								id: 9_700_000_076_313,
								name: "W128PY",
								placetype: "postalcode",
								country: "GB",
								lat: 50.94158,
								lon: -2.63077,
								score: 1,
							},
						]
					}

					return [
						{
							id: 101_852_529,
							name: "Yeovil",
							placetype: "locality",
							country: "GB",
							lat: 50.94172,
							lon: -2.6379,
							score: 1,
						},
					]
				}),
			},
			streetLookup: { findStreets: gbUnitFindStreets },
		})

		const gbUnitRes = await gbUnitEngine.geocode!("17 Middle St, Yeovil W12 8PY", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(gbUnitFindStreets).not.toHaveBeenCalled()
		expect(gbUnitRes.resolution_tier).toBe("postcode")
		expect(gbUnitRes.lat).toBeCloseTo(50.94158, 5)

		const sgUnitFindStreets = makeFindStreets()

		const sgUnitEngine = createEngineWorkerEngine({
			pipeline: async () => ({
				version: "12.2.0",
				parse: async (input): Promise<AddressTree> => ({
					raw: input,
					roots: [
						node("house_number", "83", 0, 2),
						node("street", "Serangoon Rd", 3, 15),
						node("locality", "Singapore", 17, 26),
						node("postcode", "217988", 27, 33),
					],
				}),
			}),
			lookup: {
				findPlace: vi.fn(async (query: LookupQuery) => {
					if (query.placetype === "postalcode") {
						return [
							{
								id: 24_201,
								name: "217988",
								placetype: "postalcode",
								country: "SG",
								lat: 1.3067342,
								lon: 103.8518154,
								score: 1,
							},
						]
					}

					return [
						{
							id: 102_032_341,
							name: "Singapore",
							placetype: "locality",
							country: "SG",
							lat: 1.366923,
							lon: 103.801292,
							score: 1,
						},
					]
				}),
			},
			streetLookup: { findStreets: sgUnitFindStreets },
		})

		const sgUnitRes = await sgUnitEngine.geocode!("83 Serangoon Rd, Singapore 217988", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(sgUnitFindStreets).not.toHaveBeenCalled()
		expect(sgUnitRes.resolution_tier).toBe("postcode")
		expect(sgUnitRes.lat).toBeCloseTo(1.3067342, 6)

		const gbOutwardFindStreets = makeFindStreets()

		const gbOutwardEngine = createEngineWorkerEngine({
			pipeline: async () => ({
				version: "12.2.0",
				parse: async (input): Promise<AddressTree> => ({
					raw: input,
					roots: [
						node("house_number", "10", 0, 2),
						node("street", "Middle St", 3, 12),
						node("locality", "London", 14, 20),
						node("postcode", "SW1A", 21, 25),
					],
				}),
			}),
			lookup: {
				findPlace: vi.fn(async (query: LookupQuery) => {
					if (query.placetype === "postalcode") {
						return [
							{
								id: 9_700_000_000_001,
								name: "SW1A",
								placetype: "postalcode",
								country: "GB",
								lat: 51.503,
								lon: -0.127,
								score: 1,
							},
						]
					}

					return [
						{
							id: 101_750_367,
							name: "London",
							placetype: "locality",
							country: "GB",
							lat: 51.5074,
							lon: -0.1278,
							score: 1,
						},
					]
				}),
			},
			streetLookup: { findStreets: gbOutwardFindStreets },
		})

		const gbOutwardRes = await gbOutwardEngine.geocode!("10 Middle St, London SW1A", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(gbOutwardFindStreets).toHaveBeenCalled()
		expect(gbOutwardRes.resolution_tier).toBe("street")
	})

	test("passes country and near to findCrossings and resolves postcode-scoped intersections without a locality", async () => {
		const postcodeCrossingPipeline: ReleasePipeline = {
			version: "12.5.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("intersection_a", "Astor Ct", 0, 8),
					node("intersection_b", "Dietz Ave", 11, 20),
					node("postcode", "11755", 22, 27),
				],
			}),
		}

		const postcodeLookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) => {
				if (query.text === "11755") {
					return [
						{
							id: 420_011_755,
							name: "11755",
							placetype: "postalcode",
							country: "US",
							lat: 40.8618,
							lon: -73.1185,
							score: 1,
						},
					]
				}

				return []
			}),
		}

		const corroboration = {
			status: CORROBORATION_STATUS.ObservedOnly,
			agreement_threshold_m: 50,
			distance_m: null,
			primary: {
				source: { source: "openstreetmap:planet", release: "2026-10-26" },
				epistemic_status: "observed" as const,
				lat: 40.863897,
				lon: -73.119311,
			},
			secondary: null,
		}

		const findCrossings = vi.fn(async () => ({
			hits: [{ lat: 40.863897, lon: -73.119311, nodes: 1 }],
			source: "openstreetmap",
			release: "2026-10-26",
			sourceOrder: "registers-first" as const,
			osmRelease: "2026-10-26",
			corroboration,
			attribution: "© OpenStreetMap contributors",
			license: "ODbL-1.0",
		}))

		const engine = createEngineWorkerEngine({
			pipeline: async () => postcodeCrossingPipeline,
			lookup: postcodeLookup,
			streetLookup: {
				findStreets: vi.fn(async () => ({
					hits: [],
					source: null,
					sourceOrder: "registers-first" as const,
					attribution: null,
					license: null,
				})),
				findCrossings,
			},
		})

		const response = await engine.geocode!("Astor Ct & Dietz Ave, 11755", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findCrossings).toHaveBeenCalledOnce()

		expect(findCrossings).toHaveBeenCalledWith(
			expect.objectContaining({
				first: "Astor Ct",
				second: "Dietz Ave",
				country: "US",
				near: { lat: 40.8618, lon: -73.1185, radiusM: 15_000 },
			})
		)

		expect(response).toMatchObject({
			resolution_tier: "intersection",
			lat: 40.863897,
			lon: -73.119311,
			uncertainty_m: 25,
			coordinate_source: { source: "openstreetmap", release: "2026-10-26" },
			corroboration,
		})
	})

	test("forwards resolved country to findStreets and preserves manifest release on permissive hits", async () => {
		const usStreetPipeline: ReleasePipeline = {
			version: "12.5.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [node("street", "Main St", 0, 7), node("locality", "Springfield", 9, 20)],
			}),
		}

		const findStreets = vi.fn(async () => ({
			hits: [{ streetID: 1, name: "Main St", lat: 37.209, lon: -93.292, meters: 320, distanceM: null }],
			source: "tiger:us",
			release: "TIGER2023",
			sourceOrder: "registers-first" as const,
			attribution: "U.S. Census Bureau TIGER/Line",
			license: "LicenseRef-USGov-Public-Domain",
		}))

		const engine = createEngineWorkerEngine({
			pipeline: async () => usStreetPipeline,
			lookup: springfieldLookup(),
			streetLookup: { findStreets },
		})

		const response = await engine.geocode!("Main St, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findStreets).toHaveBeenCalledWith(expect.objectContaining({ street: "Main St", country: "US" }))

		expect(response).toMatchObject({
			resolution_tier: "street",
			coordinate_source: { source: "tiger:us", release: "TIGER2023" },
		})
	})

	test("threads include_standardized and postal_standard on POST /geocode and serves POST /standardize with policy enforcement", async () => {
		const redmondPipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("house_number", "15860", 0, 5),
					node("street", "NE ONE MICROWSOFT WAY", 6, 27),
					node("locality", "REDMUND", 28, 35),
					node("region", "WA", 36, 38),
				],
			}),
		}

		const redmondLookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) => {
				const text = query.text.trim().toLowerCase()

				if (text === "redmund" || text === "redmond") {
					return [
						{
							id: 101_729_803,
							name: "Redmond",
							placetype: "locality",
							country: "US",
							lat: 47.674,
							lon: -122.1215,
							score: 1,
						},
					]
				}

				if (text === "wa" || text === "washington") {
					return [
						{
							id: 85_688_623,
							name: "Washington",
							placetype: "region",
							country: "US",
							lat: 47.4,
							lon: -120.5,
							score: 1,
						},
					]
				}

				return []
			}),
		}

		const findAddressPoint = vi.fn(async (query: AddressPointWorkerQuery) => ({
			lat: 47.640115,
			lon: -122.128886,
			source: "usgov-nad",
			release: "2026-12-21",
			localityNorm: query.includeRecord ? "redmond" : null,
			postcode: query.includeRecord ? "98052" : null,
			matchedNumber: "15860",
			numberMatch: "written" as const,
			matchedStreet: "northeast one microsoft way",
			streetMatch: "fuzzy-edit1" as const,
			...(query.includeRecord
				? {
						record: {
							streetRaw: "Northeast ONE MICROSOFT Way",
							number: "15860",
							unit: null,
							postcode: "98052",
							locality: "REDMOND",
							region: "WA",
							names: [
								{ level: "locality", form: "postal", value: "REDMOND" },
								{ level: "region", form: "written", value: "WA" },
							],
							adminCode: "5357535",
							authority: "co.king.wa.us",
							source: "usgov-nad",
							license: "LicenseRef-USGov-Public-Domain",
							sourceRecordID: "NAD-1197343",
							sourceTextDisagreement: false,
						},
					}
				: {}),
		}))

		const engine = createEngineWorkerEngine({
			pipeline: async () => redmondPipeline,
			lookup: redmondLookup,
			addressPointLookup: { find: findAddressPoint },
			dataPolicy: "strict",
		})

		const app = createMailwomanAPI(engine, { dataPolicy: "strict" })

		// Default /geocode doesn't set includeRecord: true.
		const defaultRes = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "15860 NE ONE MICROWSOFT WAY\nREDMUND WA" }),
		})

		expect(defaultRes.status).toBe(200)
		expect(findAddressPoint.mock.calls[0]?.[0]?.includeRecord).toBeUndefined()
		const defaultBody = (await defaultRes.json()) as Record<string, unknown>

		expect(defaultBody["standardized"]).toBeUndefined()

		// /geocode with include_standardized: true requests includeRecord: true and projects canonical USPS Pub 28 output.
		const stdGeoRes = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				address: "15860 NE ONE MICROWSOFT WAY\nREDMUND WA",
				include_standardized: true,
				postal_standard: "usps-pub28",
			}),
		})

		expect(stdGeoRes.status).toBe(200)
		expect(findAddressPoint.mock.calls[1]?.[0]?.includeRecord).toBe(true)
		const stdGeoBody = (await stdGeoRes.json()) as Record<string, unknown>

		expect(stdGeoBody["locality"]).toBe("REDMUND")

		expect(stdGeoBody["standardized"]).toMatchObject({
			action: "FIX",
			basis: "address_point",
			standard: "usps-pub28",
			formatted: "15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052",
			lines: ["15860 NE ONE MICROSOFT WAY", "REDMOND WA  98052"],
		})

		// /standardize accepts component dictionaries and passes excludeOSMSources: true by default.
		const stdRes = await app.request("/standardize", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				components: {
					house_number: "15860",
					street: "NE ONE MICROWSOFT WAY",
					locality: "REDMUND",
					region: "WA",
				},
				country: "US",
				postal_standard: "usps-pub28",
			}),
		})

		expect(stdRes.status).toBe(200)
		expect(findAddressPoint.mock.calls[2]?.[0]?.excludeOSMSources).toBe(true)
		const stdBody = (await stdRes.json()) as Record<string, unknown>

		expect(stdBody["action"]).toBe("FIX")
		expect(stdBody["formatted"]).toBe("15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052")
		expect(stdBody["corrections"]).toHaveLength(3)

		// /standardize refuses allow_osm_standardization: true under MAILWOMAN_DATA_POLICY=strict with HTTP 403.
		const refusedRes = await app.request("/standardize", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				address: "15860 NE ONE MICROWSOFT WAY\nREDMUND WA",
				allow_osm_standardization: true,
			}),
		})

		expect(refusedRes.status).toBe(403)
	})

	test("routes Japanese block addresses through blockAddressNumberPairs to addressPointLookup", async () => {
		const jpBlockPipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("prefecture", "東京都", 0, 3),
					node("municipality", "千代田区", 3, 7),
					node("district", "丸の内", 7, 10),
					node("block", "一丁目", 10, 13),
					node("house_number", "9-1", 13, 16),
				],
			}),
		}

		const jpLookup: MailwomanLookupLike = {
			findPlace: vi.fn(async (query: LookupQuery) => {
				if (query.text === "東京都") {
					return [
						{
							id: 85_672_779,
							name: "東京都",
							placetype: "region",
							country: "JP",
							lat: 35.6895,
							lon: 139.6917,
							score: 1,
						},
					]
				}

				if (query.text === "千代田区") {
					return [
						{
							id: 102_030_001,
							name: "千代田区",
							placetype: "locality",
							country: "JP",
							lat: 35.694,
							lon: 139.7536,
							score: 1,
						},
					]
				}

				return []
			}),
		}

		const findAddressPoint = vi.fn(async (_query: AddressPointWorkerQuery) => ({
			lat: 35.681236,
			lon: 139.767125,
			source: "jp-mlit-isj",
			release: "2026-12-01",
			localityNorm: "千代田区",
			postcode: "100-0005",
			matchedNumber: "9-1",
			numberMatch: "written" as const,
			matchedStreet: "丸の内一丁目",
			streetMatch: "written" as const,
		}))

		const engine = createEngineWorkerEngine({
			pipeline: async () => jpBlockPipeline,
			lookup: jpLookup,
			addressPointLookup: { find: findAddressPoint },
		})

		const response = await engine.geocode!("東京都千代田区丸の内一丁目9-1", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(findAddressPoint).toHaveBeenCalledOnce()

		expect(findAddressPoint).toHaveBeenCalledWith(
			expect.objectContaining({
				country: "JP",
				street: "丸の内一丁目",
				number: "9-1",
			})
		)

		expect(findAddressPoint.mock.calls[0]?.[0]).not.toHaveProperty("budget")

		expect(response).toMatchObject({
			resolution_tier: "address_point",
			lat: 35.681236,
			lon: 139.767125,
			coordinate_source: { source: "jp-mlit-isj", release: "2026-12-01" },
		})
	})

	test("shares engine-worker WorkBudgetTracker with applyAddressPoint without serializing tracker over RPC", async () => {
		const secondaryProbePipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input): Promise<AddressTree> => ({
				raw: input,
				roots: [
					node("house_number", "100", 0, 3),
					node("street", "Main St, Apt 4", 4, 18),
					node("locality", "Springfield", 20, 31),
				],
			}),
		}

		const observedQueries: AddressPointWorkerQuery[] = []

		const findAddressPoint = vi.fn(async (query: AddressPointWorkerQuery) => {
			observedQueries.push(query)

			if (query.street === "Main St") {
				return {
					lat: 37.2105,
					lon: -93.2912,
					source: "usgov-nad",
					release: "2026-12-21",
					localityNorm: "springfield",
					postcode: "65806",
					matchedNumber: "100",
					numberMatch: "written" as const,
					matchedStreet: "main st",
					streetMatch: "written" as const,
				}
			}

			return null
		})

		// With maxFallbackPasses at 0, applyAddressPoint skips the comma-unit retry
		// and marks the shared budget truncated.
		const zeroFallbackEngine = createEngineWorkerEngine({
			pipeline: async () => secondaryProbePipeline,
			lookup: springfieldLookup(),
			addressPointLookup: { find: findAddressPoint },
			workBudget: { maxQueries: 24, maxRowsScanned: 10_000, maxRangeFetches: 32, maxFallbackPasses: 0 },
		})

		const truncatedRes = await zeroFallbackEngine.geocode!("100 Main St, Apt 4, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
			includeStandardized: true,
		})

		expect(observedQueries).toHaveLength(1)
		expect(observedQueries[0]?.street).toBe("Main St, Apt 4")
		expect(observedQueries[0]).not.toHaveProperty("budget")
		expect(truncatedRes.resolution_tier).toBe("admin")

		// With fallback budget available, applyAddressPoint executes the secondary comma-unit retry.
		observedQueries.length = 0

		const defaultBudgetEngine = createEngineWorkerEngine({
			pipeline: async () => secondaryProbePipeline,
			lookup: springfieldLookup(),
			addressPointLookup: { find: findAddressPoint },
		})

		const recoveredRes = await defaultBudgetEngine.geocode!("100 Main St, Apt 4, Springfield", {
			inputMode: "auto",
			bias: [],
			parent: null,
			includeTree: false,
		})

		expect(observedQueries.map((query) => query.street)).toEqual(["Main St, Apt 4", "Main St"])
		expect(observedQueries.every((query) => !("budget" in query))).toBe(true)
		expect(recoveredRes.resolution_tier).toBe("address_point")
	})

	test("forwards inputMode to pipeline.parse, runs permissive streetLookup when excludeOSMSources is true, and implements batch", async () => {
		const seenInputModes: Array<string | undefined> = []

		const trackingPipeline: ReleasePipeline = {
			version: "13.1.0",
			parse: async (input, opts): Promise<AddressTree> => {
				seenInputModes.push(opts?.inputMode)

				return {
					raw: input,
					roots: [node("street", "High Street", 0, 11), node("locality", "Springfield", 13, 24)],
				}
			},
		}

		const findStreets = vi.fn(async (_query: { excludeOSMSources?: boolean }) => ({
			hits: [{ streetID: 1, name: "High Street", lat: 51.45, lon: -2.55, meters: 200, distanceM: null }],
			source: "os-open-roads:gb",
			release: "2026-11-07b",
			sourceOrder: "registers-first" as const,
			attribution: "OS OpenData",
			license: "OGL-UK-3.0",
		}))

		const engine = createEngineWorkerEngine({
			pipeline: async () => trackingPipeline,
			lookup: springfieldLookup(),
			streetLookup: { findStreets },
		})

		await engine.parse!("High Street, Springfield", { inputMode: "formatted", debug: false })
		expect(seenInputModes).toEqual(["formatted"])

		const standardized = await engine.standardize!(
			{ address: "High Street, Springfield" },
			{ inputMode: "auto", postalStandard: "national", allowOSMStandardization: false }
		)

		expect(findStreets).toHaveBeenCalled()
		expect(findStreets.mock.calls[0]?.[0]).toMatchObject({ excludeOSMSources: true })
		expect(standardized.resolution_tier).toBe("street")

		const batch = await engine.batch!(["High Street, Springfield"], {
			inputMode: "auto",
			excludeOSMSources: true,
			allowOSMStandardization: false,
		})

		expect(batch.results).toHaveLength(1)
		expect(batch.results[0]).toMatchObject({ resolution_tier: "street" })
	})
})
