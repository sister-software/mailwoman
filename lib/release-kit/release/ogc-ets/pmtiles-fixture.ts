// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Minimal PMTiles v3 binary archive builder for deterministic OGC API - Tiles tests and CITE fixtures.
 */

import { writeLocalBuffer } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { PathBuilderLike } from "path-ts"
import { resolvePathBuilder } from "path-ts"

const PMTILES_HEADER_BYTES = 127
const COORD_SCALE = 10_000_000
const COMPRESSION_NONE = 1
const TILE_TYPE_MVT = 1

interface SyntheticPMTileEntry {
	readonly tileID: number
	readonly data: Uint8Array
}

interface SyntheticPMTilesOptions {
	readonly name?: string
	readonly description?: string
	readonly attribution?: string
	readonly minZoom?: number
	readonly maxZoom?: number
	readonly bounds?: readonly [number, number, number, number]
	readonly center?: readonly [number, number, number]
	readonly tiles: readonly SyntheticPMTileEntry[]
}

function encodeVarint(value: number, out: number[]): void {
	let remaining = value

	while (remaining >= 0x80) {
		out.push((remaining & 0x7f) | 0x80)
		remaining = Math.floor(remaining / 128)
	}

	out.push(remaining)
}

function encodeRootDirectory(entries: readonly { tileId: number; offset: number; length: number }[]): Uint8Array {
	const out: number[] = []

	encodeVarint(entries.length, out)

	let lastTileId = 0

	for (const entry of entries) {
		encodeVarint(entry.tileId - lastTileId, out)
		lastTileId = entry.tileId
	}

	for (const _entry of entries) {
		encodeVarint(1, out)
	}

	for (const entry of entries) {
		encodeVarint(entry.length, out)
	}

	for (const [index, entry] of entries.entries()) {
		if (index > 0 && entry.offset === entries[index - 1]!.offset + entries[index - 1]!.length) {
			encodeVarint(0, out)
		} else {
			encodeVarint(entry.offset + 1, out)
		}
	}

	return new Uint8Array(out)
}

/**
 * Encodes a valid PMTiles v3 archive containing uncompressed MVT tiles.
 */
function buildSyntheticPMTiles(options: SyntheticPMTilesOptions): Uint8Array {
	const sorted = options.tiles
		.map((entry) => ({
			tileId: entry.tileID,
			data: entry.data,
		}))
		.toSorted((a, b) => a.tileId - b.tileId)

	let tileDataOffsetCursor = 0

	const directoryEntries = sorted.map((entry) => {
		const offset = tileDataOffsetCursor

		tileDataOffsetCursor += entry.data.byteLength

		return { tileId: entry.tileId, offset, length: entry.data.byteLength }
	})

	const rootDir = encodeRootDirectory(directoryEntries)

	const metadataJSON = stringifyJSON({
		name: options.name ?? "synthetic",
		description: options.description ?? "Synthetic PMTiles fixture",
		...(options.attribution ? { attribution: options.attribution } : {}),
		version: "1.0.0",
		vector_layers: [{ id: "places", fields: { name: "String" } }],
	})

	const metadataBytes = new TextEncoder().encode(metadataJSON)
	const tileDataLength = tileDataOffsetCursor
	const rootDirOffset = PMTILES_HEADER_BYTES
	const metadataOffset = rootDirOffset + rootDir.byteLength
	const leafOffset = metadataOffset + metadataBytes.byteLength
	const tileDataOffset = leafOffset
	const totalBytes = tileDataOffset + tileDataLength

	const out = new Uint8Array(totalBytes)
	const view = new DataView(out.buffer)

	// Magic "PMTiles" + version 3.
	out.set([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73, 3], 0)
	view.setBigUint64(8, BigInt(rootDirOffset), true)
	view.setBigUint64(16, BigInt(rootDir.byteLength), true)
	view.setBigUint64(24, BigInt(metadataOffset), true)
	view.setBigUint64(32, BigInt(metadataBytes.byteLength), true)
	view.setBigUint64(40, BigInt(leafOffset), true)
	view.setBigUint64(48, 0n, true)
	view.setBigUint64(56, BigInt(tileDataOffset), true)
	view.setBigUint64(64, BigInt(tileDataLength), true)
	view.setBigUint64(72, BigInt(sorted.length), true)
	view.setBigUint64(80, BigInt(sorted.length), true)
	view.setBigUint64(88, BigInt(sorted.length), true)

	out[96] = 1
	out[97] = COMPRESSION_NONE
	out[98] = COMPRESSION_NONE
	out[99] = TILE_TYPE_MVT
	out[100] = options.minZoom ?? 0
	out[101] = options.maxZoom ?? 2

	const [minLon, minLat, maxLon, maxLat] = options.bounds ?? [-180, -85, 180, 85]
	const [centerLon, centerLat, centerZoom] = options.center ?? [0, 0, options.minZoom ?? 0]

	view.setInt32(102, Math.round(minLon * COORD_SCALE), true)
	view.setInt32(106, Math.round(minLat * COORD_SCALE), true)
	view.setInt32(110, Math.round(maxLon * COORD_SCALE), true)
	view.setInt32(114, Math.round(maxLat * COORD_SCALE), true)
	out[118] = centerZoom
	view.setInt32(119, Math.round(centerLon * COORD_SCALE), true)
	view.setInt32(123, Math.round(centerLat * COORD_SCALE), true)

	out.set(rootDir, rootDirOffset)
	out.set(metadataBytes, metadataOffset)

	let writeCursor = tileDataOffset

	for (const entry of sorted) {
		out.set(entry.data, writeCursor)
		writeCursor += entry.data.byteLength
	}

	return out
}

/**
 * Writes a synthetic `planet.v4.pmtiles` archive into `directory` for local OGC Tiles testing.
 */
export async function seedSyntheticPMTilesFixture(directory: PathBuilderLike): Promise<string> {
	const filePath = resolvePathBuilder(directory, "planet.v4.pmtiles").toString()

	const bytes = buildSyntheticPMTiles({
		name: "planet.v4",
		description: "Synthetic OGC API - Tiles fixture",
		minZoom: 0,
		maxZoom: 2,
		tiles: [
			{ tileID: 0, data: new Uint8Array([0x1a, 0x00]) },
			{ tileID: 1, data: new Uint8Array([0x1a, 0x00]) },
		],
	})

	await writeLocalBuffer(bytes, filePath)

	return filePath
}
