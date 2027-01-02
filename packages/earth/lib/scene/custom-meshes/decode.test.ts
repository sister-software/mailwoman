// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	createCompactSuppressionState,
	shouldRetainCompactTileForSuppression,
} from "#scene/compact-buildings/spatial-suppression"
import { decodeMWC1Tile, MWC1_EXTENT, MWC1_VERTEX_STRIDE } from "#scene/custom-meshes/decode"

function buildTestMWC1(options: {
	readonly vertexCount: number
	readonly indices: readonly number[]
	readonly zScaleMm?: number
	readonly suppressedIDs?: readonly number[]
	readonly useU32?: boolean
}): Uint8Array {
	const suppressed = options.suppressedIDs ?? []
	const useU32 = Boolean(options.useU32)
	const flags = (suppressed.length ? 0x01 : 0) | (useU32 ? 0x02 : 0)
	const suppressBytes = suppressed.length ? 4 + suppressed.length * 8 : 0
	const vertexBytes = options.vertexCount * MWC1_VERTEX_STRIDE
	const indexBytes = options.indices.length * (useU32 ? 4 : 2)
	const out = new Uint8Array(20 + suppressBytes + vertexBytes + indexBytes)
	const view = new DataView(out.buffer)

	out.set([0x4d, 0x57, 0x43, 0x31], 0)
	view.setUint16(4, 1, true)
	view.setUint16(6, flags, true)
	view.setUint16(8, options.zScaleMm ?? 20, true)
	view.setUint16(10, 0, true)
	view.setUint32(12, options.vertexCount, true)
	view.setUint32(16, options.indices.length, true)

	let at = 20

	if (suppressed.length) {
		view.setUint32(at, suppressed.length, true)
		at += 4

		for (const id of suppressed) {
			view.setFloat64(at, id, true)
			at += 8
		}
	}

	for (let i = 0; i < options.vertexCount; i++, at += MWC1_VERTEX_STRIDE) {
		view.setInt16(at, i - 10, true)
		view.setInt16(at + 2, i + 10, true)
		view.setInt16(at + 4, 100, true)
		view.setInt8(at + 6, 0)
		view.setInt8(at + 7, 0)
		view.setUint8(at + 8, 227)
		view.setUint8(at + 9, 223)
		view.setUint8(at + 10, 213)
		view.setUint8(at + 11, 0)
		view.setUint8(at + 12, 0)
		view.setUint8(at + 13, 255)
		view.setUint8(at + 14, 0)
		view.setUint8(at + 15, 0)
	}

	for (const idx of options.indices) {
		if (useU32) {
			view.setUint32(at, idx, true)
			at += 4
		} else {
			view.setUint16(at, idx, true)
			at += 2
		}
	}

	return out
}

describe("MWC1 custom mesh tile decoder", () => {
	it("decodes u16 tiles, suppression IDs, and isolates Uint8Array subarray views from slab pools", () => {
		const raw = buildTestMWC1({
			vertexCount: 4,
			indices: [0, 1, 2, 0, 2, 3],
			zScaleMm: 25,
			suppressedIDs: [3_709_946_581_890_276],
		})

		// Embed inside a larger shared slab buffer to guarantee no slab-pool leakage.
		const slab = new Uint8Array(64_000)
		slab.set(raw, 1024)
		const view = slab.subarray(1024, 1024 + raw.byteLength)

		const decoded = decodeMWC1Tile(view)
		expect(MWC1_EXTENT).toBe(16_384)
		expect(decoded.version).toBe(1)
		expect(decoded.zScaleMm).toBe(25)
		expect(decoded.isU32Indices).toBe(false)
		expect(decoded.vertexCount).toBe(4)
		expect(decoded.indexCount).toBe(6)
		expect(decoded.suppressedAssemblyIDs).toEqual([3_709_946_581_890_276])
		expect(decoded.vertices.byteLength).toBe(4 * MWC1_VERTEX_STRIDE)
		expect(decoded.indices).toBeInstanceOf(Uint16Array)
		expect([...decoded.indices]).toEqual([0, 1, 2, 0, 2, 3])
	})

	it("decodes u32 index fallback tiles", () => {
		const raw = buildTestMWC1({
			vertexCount: 3,
			indices: [0, 1, 2],
			useU32: true,
		})

		const decoded = decodeMWC1Tile(raw)
		expect(decoded.isU32Indices).toBe(true)
		expect(decoded.indices).toBeInstanceOf(Uint32Array)
		expect([...decoded.indices]).toEqual([0, 1, 2])
	})

	it("retains mwc1WatchBounds strictly at z14 while preserving Tier 1 landmark retention at coarse zooms", () => {
		const state = createCompactSuppressionState()
		// Bounds covering Manhattan W. R. Grace Building (z14: 4824/6157, z13: 2412/3078, z12: 1206/1539).
		const graceBounds: readonly [number, number, number, number] = [0.29446, 0.37582, 0.2945, 0.37586]
		state.mwc1WatchBounds = [graceBounds]

		expect(shouldRetainCompactTileForSuppression(state, 14, 4824, 6157, new Set(), 14)).toBe(true)
		expect(shouldRetainCompactTileForSuppression(state, 13, 2412, 3078, new Set(), 14)).toBe(false)
		expect(shouldRetainCompactTileForSuppression(state, 12, 1206, 1539, new Set(), 14)).toBe(false)

		state.watchBounds = [graceBounds]
		expect(shouldRetainCompactTileForSuppression(state, 13, 2412, 3078, new Set(), 14)).toBe(true)
	})
})
