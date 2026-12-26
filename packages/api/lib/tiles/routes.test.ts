// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createInMemoryByteSource } from "@mailwoman/core/storage/object-byte-source"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { Hono } from "hono"
import { Compression, TileType, zxyToTileId } from "pmtiles"
import { describe, expect, test } from "vitest"

import { createMailwomanAPI } from "#app"
import { OGCCollectionID } from "#ogc/collections"
import { registerTileRoutes } from "#tiles/routes"
import type { TileArchiveProvider } from "#tiles/source"
import { MVT_MEDIA_TYPE, OGC_TILES_CONFORMANCE_CLASSES, TILEJSON_MEDIA_TYPE } from "#tiles/tms"

function encodeVarint(value: number, out: number[]): void {
	let remaining = value

	while (remaining >= 0x80) {
		out.push((remaining & 0x7f) | 0x80)
		remaining = Math.floor(remaining / 128)
	}

	out.push(remaining)
}

function makeSyntheticPMTiles(
	tiles: readonly { z: number; x: number; y: number; data: Uint8Array }[],
	minZoom: number,
	maxZoom: number
): Uint8Array {
	const sorted = tiles
		.map((entry) => ({ tileId: zxyToTileId(entry.z, entry.x, entry.y), data: entry.data }))
		.toSorted((a, b) => a.tileId - b.tileId)

	let cursor = 0

	const entries = sorted.map((entry) => {
		const offset = cursor

		cursor += entry.data.byteLength

		return { tileId: entry.tileId, offset, length: entry.data.byteLength }
	})

	const dirOut: number[] = []

	encodeVarint(entries.length, dirOut)

	let lastId = 0

	for (const entry of entries) {
		encodeVarint(entry.tileId - lastId, dirOut)
		lastId = entry.tileId
	}

	for (const _entry of entries) {
		encodeVarint(1, dirOut)
	}

	for (const entry of entries) {
		encodeVarint(entry.length, dirOut)
	}

	for (const [index, entry] of entries.entries()) {
		if (index > 0 && entry.offset === entries[index - 1]!.offset + entries[index - 1]!.length) {
			encodeVarint(0, dirOut)
		} else {
			encodeVarint(entry.offset + 1, dirOut)
		}
	}

	const rootDir = new Uint8Array(dirOut)

	const metadataBytes = new TextEncoder().encode(
		stringifyJSON({
			name: "demo",
			description: "Demo vector tiles",
			version: "2026.1",
			vector_layers: [{ id: "roads", fields: { name: "String" } }],
		})
	)

	const rootDirOffset = 127
	const metadataOffset = rootDirOffset + rootDir.byteLength
	const tileDataOffset = metadataOffset + metadataBytes.byteLength
	const out = new Uint8Array(tileDataOffset + cursor)
	const view = new DataView(out.buffer)

	out.set([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73, 3], 0)
	view.setBigUint64(8, BigInt(rootDirOffset), true)
	view.setBigUint64(16, BigInt(rootDir.byteLength), true)
	view.setBigUint64(24, BigInt(metadataOffset), true)
	view.setBigUint64(32, BigInt(metadataBytes.byteLength), true)
	view.setBigUint64(40, BigInt(tileDataOffset), true)
	view.setBigUint64(48, 0n, true)
	view.setBigUint64(56, BigInt(tileDataOffset), true)
	view.setBigUint64(64, BigInt(cursor), true)
	view.setBigUint64(72, BigInt(sorted.length), true)
	view.setBigUint64(80, BigInt(sorted.length), true)
	view.setBigUint64(88, BigInt(sorted.length), true)

	out[96] = 1
	out[97] = Compression.None
	out[98] = Compression.None
	out[99] = TileType.Mvt
	out[100] = minZoom
	out[101] = maxZoom
	view.setInt32(102, -180 * 10_000_000, true)
	view.setInt32(106, -85 * 10_000_000, true)
	view.setInt32(110, 180 * 10_000_000, true)
	view.setInt32(114, 85 * 10_000_000, true)
	out[118] = minZoom
	view.setInt32(119, 0, true)
	view.setInt32(123, 0, true)

	out.set(rootDir, rootDirOffset)
	out.set(metadataBytes, metadataOffset)

	let writeAt = tileDataOffset

	for (const entry of sorted) {
		out.set(entry.data, writeAt)
		writeAt += entry.data.byteLength
	}

	return out
}

const SAMPLE_MVT = new Uint8Array([0x1a, 0x03, 0x0a, 0x01, 0x61])

function createFixtureProvider(): TileArchiveProvider {
	const archiveBytes = makeSyntheticPMTiles([{ z: 2, x: 1, y: 2, data: SAMPLE_MVT }], 1, 2)
	const source = createInMemoryByteSource("demo", archiveBytes, { etag: '"etag-demo-1"' })

	return {
		listCatalog: () => [
			{
				id: "demo",
				title: "Demo Tiles",
				description: "Demo vector tileset",
				license: "CC0-1.0",
				vintage: "2026-11-01",
			},
		],
		openArchive: async (name) => (name === "demo" ? source : null),
	}
}

describe("OGC API - Tiles 1.0 and MapLibre TileJSON", () => {
	test("serves tileMatrixSets, tileset metadata, TileJSON with z/y/x template, and MVT tiles with strict 200/204/400/404", async () => {
		const app = new Hono()

		registerTileRoutes(app, {
			provider: createFixtureProvider(),
			baseURL: "https://tiles.example.com",
			renderStyle: ({ styleID, lang, tileJSON }) =>
				styleID === "light"
					? { version: 8, name: `light-${lang}`, sources: { demo: { tiles: tileJSON.tiles } } }
					: null,
		})

		const tmsList = await app.request("/tileMatrixSets")

		expect(tmsList.status).toBe(200)

		expect((await tmsList.json()) as { tileMatrixSets: Array<{ id: string }> }).toMatchObject({
			tileMatrixSets: [{ id: "WebMercatorQuad" }],
		})

		const tms = await app.request("/tileMatrixSets/WebMercatorQuad")

		expect(tms.status).toBe(200)
		expect(((await tms.json()) as { tileMatrices: unknown[] }).tileMatrices).toHaveLength(25)

		const badTMS = await app.request("/tileMatrixSets/UnknownTMS")

		expect(badTMS.status).toBe(404)
		expect(badTMS.headers.get("content-type")).toContain("application/problem+json")

		const ogcMeta = await app.request("/collections/demo/tiles/WebMercatorQuad")

		expect(ogcMeta.status).toBe(200)
		expect(ogcMeta.headers.get("vary")).toBe("Accept")
		expect(ogcMeta.headers.get("content-type")).toContain("application/json")

		expect(await ogcMeta.json()).toMatchObject({
			dataType: "vector",
			tileMatrixSetURI: "http://www.opengis.net/def/tilematrixset/OGC/1.0/WebMercatorQuad",
		})

		const tileJSONByQuery = await app.request("/collections/demo/tiles/WebMercatorQuad?f=tilejson")

		expect(tileJSONByQuery.status).toBe(200)
		expect(tileJSONByQuery.headers.get("vary")).toBe("Accept")
		expect(tileJSONByQuery.headers.get("content-type")).toContain(TILEJSON_MEDIA_TYPE)

		expect(await tileJSONByQuery.json()).toMatchObject({
			tilejson: "3.0.0",
			tiles: ["https://tiles.example.com/collections/demo/tiles/WebMercatorQuad/{z}/{y}/{x}?f=mvt"],
			minzoom: 1,
			maxzoom: 2,
		})

		const tileJSONByAccept = await app.request("/collections/demo/tiles/WebMercatorQuad", {
			headers: { Accept: TILEJSON_MEDIA_TYPE },
		})

		expect(tileJSONByAccept.status).toBe(200)
		expect(tileJSONByAccept.headers.get("content-type")).toContain(TILEJSON_MEDIA_TYPE)

		// Canonical OGC ordering: {tileMatrix}/{tileRow}/{tileCol} -> z=2, y=2, x=1.
		const hit = await app.request("/collections/demo/tiles/WebMercatorQuad/2/2/1")

		expect(hit.status).toBe(200)
		expect(hit.headers.get("content-type")).toBe(MVT_MEDIA_TYPE)
		expect(hit.headers.get("x-data-license")).toBe("CC0-1.0")
		expect(hit.headers.get("x-data-vintage")).toBe("2026-11-01")
		expect(new Uint8Array(await hit.arrayBuffer())).toEqual(SAMPLE_MVT)

		// Empty in-bounds tile answers 204.
		const empty = await app.request("/collections/demo/tiles/WebMercatorQuad/2/0/0")

		expect(empty.status).toBe(204)

		// Out-of-bounds zoom (< minZoom or > maxZoom) and out-of-range row/col answer 404 problem+json.
		for (const oobPath of [
			"/collections/demo/tiles/WebMercatorQuad/0/0/0",
			"/collections/demo/tiles/WebMercatorQuad/3/0/0",
			"/collections/demo/tiles/WebMercatorQuad/2/4/0",
		]) {
			const res = await app.request(oobPath)

			expect(res.status, oobPath).toBe(404)
			expect(res.headers.get("content-type")).toContain("application/problem+json")
		}

		// Malformed or negative coordinates answer 400 problem+json.
		for (const badPath of [
			"/collections/demo/tiles/WebMercatorQuad/2/abc/1",
			"/collections/demo/tiles/WebMercatorQuad/2/-1/1",
		]) {
			const res = await app.request(badPath)

			expect(res.status, badPath).toBe(400)
			expect(res.headers.get("content-type")).toContain("application/problem+json")
		}

		// Injected style hook works without bundling @mailwoman/cartographer.
		const styleRes = await app.request("/styles/light.json?lang=fr")

		expect(styleRes.status).toBe(200)

		expect(await styleRes.json()).toMatchObject({
			name: "light-fr",
			sources: {
				demo: {
					tiles: ["https://tiles.example.com/collections/demo/tiles/WebMercatorQuad/{z}/{y}/{x}?f=mvt"],
				},
			},
		})

		expect((await app.request("/styles/missing.json")).status).toBe(404)
	})

	test("createMailwomanAPI with tiles-only profile declares OGC Tiles conformance and marks tiles ready", async () => {
		const app = createMailwomanAPI(
			{},
			{
				profile: "tiles-only",
				ogc: {
					engine: {
						collections: [{ id: OGCCollectionID.PlusCodes, regions: null }],
						search: async () => [],
					},
				},
				tiles: {
					provider: createFixtureProvider(),
				},
			}
		)

		const conformance = (await (await app.request("/conformance?f=json")).json()) as { conformsTo: string[] }

		for (const uri of OGC_TILES_CONFORMANCE_CLASSES) {
			expect(conformance.conformsTo).toContain(uri)
		}

		const readyRes = await app.request("/ready")

		expect(readyRes.status).toBe(200)

		expect(await readyRes.json()).toMatchObject({
			status: "ready",
			capabilities: { tiles: "ready", ogc: "ready", parse: "disabled", geocode: "disabled" },
		})
	})
})
