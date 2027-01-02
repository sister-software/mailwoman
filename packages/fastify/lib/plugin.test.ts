// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `@mailwoman/fastify` route + decorator tests.
 *
 *   Every case injects a fake runtime pipeline via the `pipeline` option so no model weights
 *   or gazetteer data are needed — the plugin's routing, envelopes, decorator, POI filtering
 *   and prefix encapsulation are all exercised over `fastify.inject`.
 */

import type { MailwomanAPIEngine } from "@mailwoman/api/engine"
import type { TileArchiveProvider } from "@mailwoman/api/tiles/source"
import { MVT_MEDIA_TYPE, TILEJSON_MEDIA_TYPE } from "@mailwoman/api/tiles/tms"
import type { PipelineOpts, PipelineResult } from "@mailwoman/core"
import { createInMemoryByteSource } from "@mailwoman/sdk/storage/object-byte-source"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import Fastify, { type FastifyInstance } from "fastify"
import { extractGeocodeResult } from "mailwoman/geocode"
import { describe, expect, it } from "vitest"

import { mailwomanFastify } from "#plugin"
import type { MailwomanFastifyOptions, InjectedPipeline } from "#shared"

/**
 * A minimal resolved locality node — includes a coordinate so `extractGeocodeResult`
 * returns lat/lon (admin tier).
 */
function localityNode(value: string, lat: number, lon: number): AddressNode {
	return {
		tag: "locality",
		value,
		start: 0,
		end: value.length,
		confidence: 0.9,
		children: [],
		lat,
		lon,
		metadata: { resolver_name: value, resolver_country: "US" },
	}
}

/**
 * Build a fake pipeline whose result is fixed except for the echoed input.
 */
function fakePipeline(overrides: Partial<PipelineResult> = {}): InjectedPipeline {
	return async (raw: string, _opts?: PipelineOpts): Promise<PipelineResult> => {
		const tree: AddressTree = { raw, roots: [localityNode("New York", 40.7128, -74.006)] }

		return {
			input: raw,
			normalized: { raw, normalized: raw },
			queryShape: {
				knownFormats: [],
				segments: null,
				characterClass: null,
				scripts: null,
				tokenClasses: null,
				totalLength: null,
			},
			locale: { locale: "en-US", confidence: 1, alternatives: [], source: "detected", script: [], evidence: null },
			kind: { kind: "structured_address", confidence: 1, alternatives: [], intentMarkers: null },
			phraseProposals: [],
			tree,
			timing: {},
			faults: [],
			poiIntent: null,
			intentMarkers: [],
			path: "full",
			...overrides,
		}
	}
}

/**
 * Register the plugin against a fresh Fastify instance with an injected fake pipeline.
 */
async function buildApp(
	opts: Omit<MailwomanFastifyOptions, "pipeline"> & { pipeline?: InjectedPipeline }
): Promise<FastifyInstance> {
	const app = Fastify()
	await app.register(mailwomanFastify, { pipeline: fakePipeline(), ...opts })
	await app.ready()

	return app
}

describe("@mailwoman/fastify", () => {
	it("POST /parse returns ordered components + the decoded tree", async () => {
		await using app = await buildApp({ pipeline: fakePipeline() })
		const res = await app.inject({ method: "POST", url: "/parse", payload: { address: "New York" } })

		expect(res.statusCode).toBe(200)
		const body = res.json()
		expect(body.input).toBe("New York")
		expect(body.debug).toBeNull()
		expect(body.components).toContainEqual({ tag: "locality", value: "New York" })
		expect(body.tree.roots).toHaveLength(1)
	})

	it("POST /geocode returns a GeocodeResult with the resolved coordinate", async () => {
		await using app = await buildApp({ pipeline: fakePipeline() })
		const res = await app.inject({ method: "POST", url: "/geocode", payload: { address: "New York" } })

		expect(res.statusCode).toBe(200)
		const body = res.json()

		expect(body.input).toBe("New York")
		expect(body.lat).toBeCloseTo(40.7128)
		expect(body.lon).toBeCloseTo(-74.006)
		expect(body.locality).toBe("New York")
	})

	it("POST /poi returns the pipeline's POI intent when a database is configured", async () => {
		const poiIntent = {
			type: "intent" as const,
			intent: {
				subject: {
					kind: "category" as const,
					categoryIDs: ["eat_and_drink.coffee"],
					matched: "coffee",
					countryBinding: null,
				},
				relation: null,
				anchor: null,
				limit: null,
			},
			results: [],
		}

		await using app = await buildApp({
			pipeline: fakePipeline({ poiIntent, path: "poi" }),
			poiDatabasePath: "/tmp/poi.db",
		})

		const res = await app.inject({ method: "POST", url: "/poi", payload: { query: "coffee near Union Square" } })

		expect(res.statusCode).toBe(200)
		expect(res.json()).toMatchObject({ type: "intent", results: [] })
	})

	it("POST /poi answers 501 with a clean envelope when no poiDatabasePath is configured", async () => {
		await using app = await buildApp({ pipeline: fakePipeline() })
		const res = await app.inject({ method: "POST", url: "/poi", payload: { query: "coffee near Union Square" } })

		expect(res.statusCode).toBe(501)

		const body = res.json()

		expect(body.error).toBe("poi search not configured")
		expect(body.detail).toContain("poiDatabasePath")
	})

	it("POST /poi returns not_poi_query when the pipeline produced no intent", async () => {
		await using app = await buildApp({ pipeline: fakePipeline(), poiDatabasePath: "/tmp/poi.db" })

		const res = await app.inject({ method: "POST", url: "/poi", payload: { query: "New York" } })

		expect(res.statusCode).toBe(200)
		expect(res.json()).toEqual({ type: "not_poi_query" })
	})

	it("GET /parse parses the address query parameter", async () => {
		await using app = await buildApp({ pipeline: fakePipeline() })
		const res = await app.inject({ method: "GET", url: "/parse?address=New%20York" })

		expect(res.statusCode).toBe(200)
		expect(res.json().components).toContainEqual({ tag: "locality", value: "New York" })
	})

	it("GET /health returns the shared health response", async () => {
		await using app = await buildApp({ pipeline: fakePipeline() })

		const res = await app.inject({ method: "GET", url: "/health" })

		expect(res.statusCode).toBe(200)
		const body = res.json()

		expect(body.status).toBe("ok")
		expect(typeof body.uptime_s).toBe("number")
		expect(typeof body.version).toBe("string")
	})

	it("rejects a blank address with the API error envelope", async () => {
		await using app = await buildApp({ pipeline: fakePipeline() })

		const res = await app.inject({ method: "POST", url: "/parse", payload: { address: "   " } })

		expect(res.statusCode).toBe(400)
		expect(res.json()).toEqual({ error: "address is required", detail: null })
	})

	it("rejects a body that fails the operation schema with the API error envelope", async () => {
		await using app = await buildApp({ pipeline: fakePipeline() })

		const res = await app.inject({ method: "POST", url: "/parse", payload: { text: "New York" } })

		expect(res.statusCode).toBe(400)
		expect(res.json().error).toBe("invalid request")
	})

	it("exposes the fastify.mailwoman decorator with parse/geocode/poi", async () => {
		await using app = await buildApp({ pipeline: fakePipeline(), poiDatabasePath: "/tmp/poi.db" })
		const parsed = await app.mailwoman.parse("New York")
		const geo = await app.mailwoman.geocode("New York")
		const poi = await app.mailwoman.poi("New York")

		expect(parsed.components).toContainEqual({ tag: "locality", value: "New York" })
		expect(geo.lat).toBeCloseTo(40.7128)
		expect(poi).toEqual({ type: "not_poi_query" })
	})

	it("the decorator's geocode hands a request's options to the pipeline as resolve options", async () => {
		const calls: Array<PipelineOpts | undefined> = []
		const inner = fakePipeline()

		const recording: InjectedPipeline = (raw, opts) => {
			calls.push(opts)

			return inner(raw, opts)
		}

		await using app = await buildApp({ pipeline: recording })

		await app.mailwoman.geocode("New York", {
			inputMode: "fragmented",
			bias: [{ lat: 40.7, lon: -74 }],
			parentPlace: { id: 85_977_539, source: "caller", strength: "hard" },
			defaultCountry: "US",
		})

		expect(calls).toEqual([
			{
				inputMode: "fragmented",
				resolveOpts: {
					bias: [{ lat: 40.7, lon: -74 }],
					parentPlace: { id: 85_977_539, source: "caller", strength: "hard" },
					defaultCountry: { country: "US", source: "caller" },
				},
			},
		])
	})

	it("passes the registration's locale to every pipeline call, and none when the registration states none", async () => {
		const seen: Array<string | undefined> = []
		const inner = fakePipeline()

		const recording: InjectedPipeline = (raw, opts) => {
			seen.push(opts?.locale)

			return inner(raw, opts)
		}

		await using stated = await buildApp({ pipeline: recording, locale: "fr-FR", poiDatabasePath: "/tmp/poi.db" })

		await stated.mailwoman.parse("10 rue de la Paix")
		await stated.mailwoman.geocode("10 rue de la Paix")
		await stated.mailwoman.poi("café")

		await using unstated = await buildApp({ pipeline: recording })

		await unstated.mailwoman.parse("10 rue de la Paix")
		await unstated.mailwoman.geocode("10 rue de la Paix")

		expect(seen).toEqual(["fr-FR", "fr-FR", "fr-FR", undefined, undefined])
	})

	it("the decorator's poi throws when POI is not configured", async () => {
		await using app = await buildApp({ pipeline: fakePipeline() })
		await expect(app.mailwoman.poi("coffee")).rejects.toThrow(/not configured/)
	})

	it("honors Fastify's register prefix", async () => {
		await using app = await buildApp({ pipeline: fakePipeline(), prefix: "/geo" })

		const prefixed = await app.inject({ method: "POST", url: "/geo/parse", payload: { address: "New York" } })
		expect(prefixed.statusCode).toBe(200)

		const unprefixed = await app.inject({ method: "POST", url: "/parse", payload: { address: "New York" } })
		expect(unprefixed.statusCode).toBe(404)
	})

	it("mounts under /geo in parse-only mode and returns 404 for disabled geocode and reverse routes", async () => {
		await using app = await buildApp({ pipeline: fakePipeline(), prefix: "/geo", profile: "parse-only" })

		expect((await app.inject({ method: "POST", url: "/geo/parse", payload: { address: "Paris" } })).statusCode).toBe(
			200
		)

		expect((await app.inject({ method: "GET", url: "/geo/ready" })).statusCode).toBe(200)

		expect((await app.inject({ method: "POST", url: "/geo/geocode", payload: { address: "Paris" } })).statusCode).toBe(
			404
		)

		expect((await app.inject({ method: "GET", url: "/geo/reverse?lat=48.85&lon=2.35" })).statusCode).toBe(404)
	})

	it("mounts under /geo in geocoder mode with reverse and bridges OGC Tiles with binary MVT and 204 responses", async () => {
		const sampleMVT = new Uint8Array([0x1a, 0x03, 0x6d, 0x76, 0x74])
		const rootDir = new Uint8Array([1, 1, 1, sampleMVT.byteLength, 1])

		const metadataBytes = new TextEncoder().encode(
			stringifyJSON({
				name: "planet",
				description: "Planet vector tiles",
				version: "2026.1",
				vector_layers: [{ id: "roads", fields: { name: "String" } }],
			})
		)

		const rootDirOffset = 127
		const metadataOffset = rootDirOffset + rootDir.byteLength
		const tileDataOffset = metadataOffset + metadataBytes.byteLength
		const archiveBytes = new Uint8Array(tileDataOffset + sampleMVT.byteLength)
		const view = new DataView(archiveBytes.buffer)

		archiveBytes.set([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73, 3], 0)
		view.setBigUint64(8, BigInt(rootDirOffset), true)
		view.setBigUint64(16, BigInt(rootDir.byteLength), true)
		view.setBigUint64(24, BigInt(metadataOffset), true)
		view.setBigUint64(32, BigInt(metadataBytes.byteLength), true)
		view.setBigUint64(40, BigInt(tileDataOffset), true)
		view.setBigUint64(48, 0n, true)
		view.setBigUint64(56, BigInt(tileDataOffset), true)
		view.setBigUint64(64, BigInt(sampleMVT.byteLength), true)
		view.setBigUint64(72, 1n, true)
		view.setBigUint64(80, 1n, true)
		view.setBigUint64(88, 1n, true)
		archiveBytes[96] = 1
		archiveBytes[97] = 1
		archiveBytes[98] = 1
		archiveBytes[99] = 1
		archiveBytes[100] = 0
		archiveBytes[101] = 4
		view.setInt32(102, -180 * 10_000_000, true)
		view.setInt32(106, -85 * 10_000_000, true)
		view.setInt32(110, 180 * 10_000_000, true)
		view.setInt32(114, 85 * 10_000_000, true)
		archiveBytes[118] = 0
		view.setInt32(119, 0, true)
		view.setInt32(123, 0, true)
		archiveBytes.set(rootDir, rootDirOffset)
		archiveBytes.set(metadataBytes, metadataOffset)
		archiveBytes.set(sampleMVT, tileDataOffset)

		const stubEngine: MailwomanAPIEngine = {
			parse: async (address) => ({
				input: address,
				components: [{ tag: "locality", value: address }],
				tree: { raw: address, roots: [] },
				debug: null,
			}),
			geocode: async (address) => ({
				...extractGeocodeResult(address, { raw: address, roots: [localityNode(address, 40.7128, -74.006)] }),
				tree: null,
			}),
			reverse: async (lat, lon) => ({
				lat,
				lon,
				containment: "polygon",
				hierarchy: [
					{
						id: 85_977_539,
						name: "New York",
						placetype: "locality",
						country: "US",
						lat: 40.7128,
						lon: -74.006,
						distanceKm: null,
					},
				],
			}),
		}

		const stubTiles: TileArchiveProvider = {
			listCatalog: () => [{ id: "planet", title: "Planet vector tiles" }],
			openArchive: async (name) =>
				name === "planet" ? createInMemoryByteSource("planet.pmtiles", archiveBytes) : null,
		}

		const app = Fastify()

		await app.register(mailwomanFastify, {
			engine: stubEngine,
			tiles: stubTiles,
			enable: ["geocode", "reverse", "tiles", "ogc", "processes"],
			prefix: "/geo",
		})

		await app.ready()

		try {
			const rev = await app.inject({ method: "GET", url: "/geo/reverse?lat=40.7128&lon=-74.006" })
			expect(rev.statusCode).toBe(200)
			expect(rev.json()).toMatchObject({ containment: "polygon" })

			const proc = await app.inject({ method: "GET", url: "/geo/processes" })
			expect(proc.statusCode).toBe(200)

			const tile = await app.inject({
				method: "GET",
				url: "/geo/collections/planet/tiles/WebMercatorQuad/1/0/0?f=mvt",
			})

			expect(tile.statusCode).toBe(200)
			expect(tile.headers["content-type"]).toBe(MVT_MEDIA_TYPE)
			expect(new Uint8Array(tile.rawPayload)).toEqual(sampleMVT)

			const empty = await app.inject({
				method: "GET",
				url: "/geo/collections/planet/tiles/WebMercatorQuad/1/1/1?f=mvt",
			})

			expect(empty.statusCode).toBe(204)

			const tileJSON = await app.inject({
				method: "GET",
				url: "/geo/collections/planet/tiles/WebMercatorQuad?f=tilejson",
			})

			expect(tileJSON.statusCode).toBe(200)
			expect(tileJSON.headers["content-type"]).toContain(TILEJSON_MEDIA_TYPE)

			// Disabled `parse` capability returns 404.
			expect((await app.inject({ method: "POST", url: "/geo/parse", payload: { address: "Paris" } })).statusCode).toBe(
				404
			)
		} finally {
			await app.close()
		}
	})
})
