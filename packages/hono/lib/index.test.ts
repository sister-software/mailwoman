// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { MailwomanAPIEngine } from "@mailwoman/api/engine"
import type { TileArchiveProvider } from "@mailwoman/api/tiles/source"
import { MVT_MEDIA_TYPE, TILEJSON_MEDIA_TYPE } from "@mailwoman/api/tiles/tms"
import { createInMemoryByteSource } from "@mailwoman/core/storage/object-byte-source"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { Hono } from "hono"
import { extractGeocodeResult } from "mailwoman/geocode"
import { describe, expect, test } from "vitest"

import { mailwomanHono } from "#index"

const SAMPLE_MVT = new Uint8Array([0x1a, 0x03, 0x6d, 0x76, 0x74])

function makeSingleTilePMTiles(tileData: Uint8Array): Uint8Array {
	// One entry for z=1, x=0, y=0 (Hilbert tileId = 1, runLength = 1, offset = 0).
	const rootDir = new Uint8Array([1, 1, 1, tileData.byteLength, 1])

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
	const out = new Uint8Array(tileDataOffset + tileData.byteLength)
	const view = new DataView(out.buffer)

	out.set([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73, 3], 0)
	view.setBigUint64(8, BigInt(rootDirOffset), true)
	view.setBigUint64(16, BigInt(rootDir.byteLength), true)
	view.setBigUint64(24, BigInt(metadataOffset), true)
	view.setBigUint64(32, BigInt(metadataBytes.byteLength), true)
	view.setBigUint64(40, BigInt(tileDataOffset), true)
	view.setBigUint64(48, 0n, true)
	view.setBigUint64(56, BigInt(tileDataOffset), true)
	view.setBigUint64(64, BigInt(tileData.byteLength), true)
	view.setBigUint64(72, 1n, true)
	view.setBigUint64(80, 1n, true)
	view.setBigUint64(88, 1n, true)
	out[96] = 1
	out[97] = 1
	out[98] = 1
	out[99] = 1
	out[100] = 0
	out[101] = 4
	view.setInt32(102, -180 * 10_000_000, true)
	view.setInt32(106, -85 * 10_000_000, true)
	view.setInt32(110, 180 * 10_000_000, true)
	view.setInt32(114, 85 * 10_000_000, true)
	out[118] = 0
	view.setInt32(119, 0, true)
	view.setInt32(123, 0, true)

	out.set(rootDir, rootDirOffset)
	out.set(metadataBytes, metadataOffset)
	out.set(tileData, tileDataOffset)

	return out
}

const stubEngine: MailwomanAPIEngine = {
	parse: async (address) => ({
		input: address,
		components: [{ tag: "locality", value: address }],
		tree: { raw: address, roots: [] },
		debug: null,
	}),
	geocode: async (address) => ({
		...extractGeocodeResult(address, {
			raw: address,
			roots: [
				{
					tag: "locality",
					value: address,
					start: 0,
					end: address.length,
					confidence: 0.95,
					children: [],
					lat: 40.7128,
					lon: -74.006,
					metadata: { resolver_name: address, resolver_country: "US" },
				},
			],
		}),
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

const archiveBytes = makeSingleTilePMTiles(SAMPLE_MVT)

const stubTiles: TileArchiveProvider = {
	listCatalog: () => [{ id: "planet", title: "Planet vector tiles" }],
	openArchive: async (name) => (name === "planet" ? createInMemoryByteSource("planet.pmtiles", archiveBytes) : null),
}

describe("@mailwoman/hono", () => {
	test("mounts under /geo in parse-only mode with zero data root and returns 404 on disabled capabilities", async () => {
		const host = new Hono()

		await using mw = mailwomanHono({
			profile: "parse-only",
			engine: stubEngine,
		})

		host.route("/geo", mw)

		const parseRes = await host.request("/geo/parse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "Paris" }),
		})

		expect(parseRes.status).toBe(200)
		expect(await parseRes.json()).toMatchObject({ input: "Paris" })

		const readyRes = await host.request("/geo/ready")
		expect(readyRes.status).toBe(200)

		expect(
			(
				await host.request("/geo/geocode", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: stringifyJSON({ address: "Paris" }),
				})
			).status
		).toBe(404)

		expect((await host.request("/geo/reverse?lat=48.85&lon=2.35")).status).toBe(404)
	})

	test("mounts under /geo in geocoder mode serving geocode, reverse, and c.get('mailwoman')", async () => {
		const host = new Hono()

		await using mw = mailwomanHono({
			profile: "geocoder",
			engine: stubEngine,
		})

		let observedEngine: MailwomanAPIEngine | undefined

		mw.get("/_probe", (c) => {
			observedEngine = c.get("mailwoman")

			return c.json({ ok: true })
		})

		host.route("/geo", mw)

		const probeRes = await host.request("/geo/_probe")
		expect(probeRes.status).toBe(200)
		expect(observedEngine).toBe(stubEngine)

		const geoRes = await host.request("/geo/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "New York" }),
		})

		expect(geoRes.status).toBe(200)
		expect(await geoRes.json()).toMatchObject({ lat: 40.7128, lon: -74.006 })

		const revRes = await host.request("/geo/reverse?lat=40.7128&lon=-74.006")
		expect(revRes.status).toBe(200)
		expect(await revRes.json()).toMatchObject({ containment: "polygon" })
	})

	test("mounts under /geo in tiles-only mode serving binary MVT, TileJSON 3.0, and 204 empty tiles", async () => {
		const host = new Hono()

		await using mw = mailwomanHono({
			profile: "tiles-only",
			engine: stubEngine,
			tiles: stubTiles,
		})

		host.route("/geo", mw)

		const tileRes = await host.request("/geo/collections/planet/tiles/WebMercatorQuad/1/0/0?f=mvt")
		expect(tileRes.status).toBe(200)
		expect(tileRes.headers.get("content-type")).toBe(MVT_MEDIA_TYPE)
		expect(new Uint8Array(await tileRes.arrayBuffer())).toEqual(SAMPLE_MVT)

		const emptyRes = await host.request("/geo/collections/planet/tiles/WebMercatorQuad/1/1/1?f=mvt")
		expect(emptyRes.status).toBe(204)

		const tileJSONRes = await host.request("/geo/collections/planet/tiles/WebMercatorQuad?f=tilejson")
		expect(tileJSONRes.status).toBe(200)
		expect(tileJSONRes.headers.get("content-type")).toContain(TILEJSON_MEDIA_TYPE)

		expect(
			(
				await host.request("/geo/parse", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: stringifyJSON({ address: "Paris" }),
				})
			).status
		).toBe(404)
	})
})
