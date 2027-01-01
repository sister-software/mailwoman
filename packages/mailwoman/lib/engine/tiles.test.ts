// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { PortableTileReader } from "@mailwoman/api/tiles/source"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalBuffer } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, test } from "vitest"

import { NodeFileTileSource } from "#engine/tiles"

const COMPRESSION_NONE = 1
const TILE_TYPE_MVT = 1

function encodeVarint(value: number, out: number[]): void {
	let remaining = value

	while (remaining >= 0x80) {
		out.push((remaining & 0x7f) | 0x80)
		remaining = Math.floor(remaining / 128)
	}

	out.push(remaining)
}

function minimalPMTiles(tileData: Uint8Array): Uint8Array {
	const dirOut: number[] = []

	encodeVarint(1, dirOut)
	encodeVarint(0, dirOut)
	encodeVarint(1, dirOut)
	encodeVarint(tileData.byteLength, dirOut)
	encodeVarint(1, dirOut)

	const rootDir = new Uint8Array(dirOut)
	const meta = new TextEncoder().encode(stringifyJSON({ name: "local-demo", version: "1.0.0" }))
	const rootOffset = 127
	const metaOffset = rootOffset + rootDir.byteLength
	const dataOffset = metaOffset + meta.byteLength
	const out = new Uint8Array(dataOffset + tileData.byteLength)
	const view = new DataView(out.buffer)

	out.set([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73, 3], 0)
	view.setBigUint64(8, BigInt(rootOffset), true)
	view.setBigUint64(16, BigInt(rootDir.byteLength), true)
	view.setBigUint64(24, BigInt(metaOffset), true)
	view.setBigUint64(32, BigInt(meta.byteLength), true)
	view.setBigUint64(40, BigInt(dataOffset), true)
	view.setBigUint64(48, 0n, true)
	view.setBigUint64(56, BigInt(dataOffset), true)
	view.setBigUint64(64, BigInt(tileData.byteLength), true)
	view.setBigUint64(72, 1n, true)
	view.setBigUint64(80, 1n, true)
	view.setBigUint64(88, 1n, true)
	out[96] = 1
	out[97] = COMPRESSION_NONE
	out[98] = COMPRESSION_NONE
	out[99] = TILE_TYPE_MVT
	out[100] = 0
	out[101] = 1
	view.setInt32(102, -180 * 10_000_000, true)
	view.setInt32(106, -85 * 10_000_000, true)
	view.setInt32(110, 180 * 10_000_000, true)
	view.setInt32(114, 85 * 10_000_000, true)
	out[118] = 0
	out.set(rootDir, rootOffset)
	out.set(meta, metaOffset)
	out.set(tileData, dataOffset)

	return out
}

describe("NodeFileTileSource", () => {
	test("discovers local .pmtiles archives, reads MVT tiles, rejects path traversal, and disposes handles", async () => {
		await using dir = await temporaryDirectory("mw-node-tiles-")
		const payload = new Uint8Array([0x1a, 0x02, 0x08, 0x01])

		await writeLocalBuffer(minimalPMTiles(payload), dir.path("local-demo.pmtiles"))

		await using source = await NodeFileTileSource.openDirectory(dir.path)

		expect(source.listCatalog().map((entry) => entry.id)).toEqual(["local-demo"])
		expect(await source.openArchive("../escape")).toBeNull()

		const reader = new PortableTileReader(source)
		const hit = await reader.getTile("local-demo", { z: 0, x: 0, y: 0 })

		expect(hit.kind).toBe("tile")

		if (hit.kind === "tile") {
			expect(new Uint8Array(hit.data)).toEqual(payload)
		}

		const oob = await reader.getTile("local-demo", { z: 2, x: 0, y: 0 })

		expect(oob.kind).toBe("out_of_bounds")
	})
})
