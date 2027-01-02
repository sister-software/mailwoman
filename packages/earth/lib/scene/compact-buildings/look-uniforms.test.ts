// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it, vi } from "vitest"

import { applySuppressionsUpdate, type ResidentTile } from "#scene/compact-buildings/look-uniforms"
import {
	createCompactSuppressionState,
	spatialSuppressionKey,
	type SpatialSuppressionShape,
} from "#scene/compact-buildings/spatial-suppression"

const EMPTY_OCCLUSION = {
	extent: 4096,
	count: 0,
	maxTopM: 0,
	bounds: new Int16Array(0),
	baseDm: new Uint16Array(0),
	topDm: new Uint16Array(0),
	ringOffsets: new Uint32Array(1),
	ringCoords: new Int16Array(0),
	gridOffsets: new Uint32Array(257),
	gridEntries: new Uint32Array(0),
}

function makeEmptyMWB2Bytes(): ArrayBuffer {
	return new Uint8Array([0x4d, 0x57, 0x42, 0x32, 0, 0, 0, 0]).buffer
}

function makeResidentTile(z: number, x: number, y: number, assemblyIDs: readonly number[]): ResidentTile {
	return {
		z,
		x,
		y,
		key: `${z}/${x}/${y}`,
		wallVAO: {} as WebGLVertexArrayObject,
		recipeWallVAO: null,
		recipeWallBuffer: null,
		roofVAO: {} as WebGLVertexArrayObject,
		buffers: [
			{ label: `${z}/${x}/${y}:wall` } as WebGLBuffer,
			{ label: `${z}/${x}/${y}:roof` } as WebGLBuffer,
			{ label: `${z}/${x}/${y}:index` } as WebGLBuffer,
		],
		wallCount: 0,
		recipeWallCount: 0,
		roofIndexCount: 0,
		bytes: 0,
		buildings: 1,
		uploadedAtMs: 0,
		textureStartMs: 0,
		lastDrawn: 0,
		unitMeters: 1,
		occlusion: {
			...EMPTY_OCCLUSION,
			key: `${z}/${x}/${y}`,
			z,
			x,
			y,
			unitMeters: 1,
		},
		assemblyIDs: new Set(assemblyIDs),
		rawBytes: makeEmptyMWB2Bytes(),
	}
}

function makeFakeGL() {
	const bindBuffer = vi.fn()
	const bufferData = vi.fn()

	const gl = {
		ARRAY_BUFFER: 34_962,
		ELEMENT_ARRAY_BUFFER: 34_963,
		STATIC_DRAW: 35_044,
		bindBuffer: (...args: [number, WebGLBuffer | null]) => {
			bindBuffer(...args)
		},
		bufferData: (...args: [number, AllowSharedBufferSource | null, number]) => {
			bufferData(...args)
		},
	} as WebGL2RenderingContext

	return { gl, bindBuffer, bufferData }
}

describe("compact building suppression batching", () => {
	it("produces an order-independent spatialSuppressionKey", () => {
		const shapeA: SpatialSuppressionShape = {
			kind: "circle",
			centerMercX: 0.2945,
			centerMercY: 0.3758,
			radiusMerc: 0.00001,
			bounds: [0.29449, 0.37579, 0.29451, 0.37581],
		}

		const shapeB: SpatialSuppressionShape = {
			kind: "circle",
			centerMercX: 0.2944,
			centerMercY: 0.376,
			radiusMerc: 0.00001,
			bounds: [0.29439, 0.37599, 0.29441, 0.37601],
		}

		expect(spatialSuppressionKey([shapeA, shapeB])).toBe(spatialSuppressionKey([shapeB, shapeA]))
	})

	it("only re-decodes tiles overlapping added or removed shapes", () => {
		const { gl, bindBuffer, bufferData } = makeFakeGL()
		const state = createCompactSuppressionState()
		const midtownTile = makeResidentTile(14, 4824, 6157, [])
		const lowerManhattanTile = makeResidentTile(14, 4823, 6160, [])

		const midtownShape: SpatialSuppressionShape = {
			kind: "circle",
			centerMercX: 0.29446,
			centerMercY: 0.37582,
			radiusMerc: 0.000005,
			bounds: [0.294455, 0.375815, 0.294465, 0.375825],
		}

		const lowerShape: SpatialSuppressionShape = {
			kind: "circle",
			centerMercX: 0.2944,
			centerMercY: 0.37601,
			radiusMerc: 0.000005,
			bounds: [0.294395, 0.376005, 0.294405, 0.376015],
		}

		applySuppressionsUpdate(gl, [midtownTile, lowerManhattanTile], state, undefined, { shapes: [midtownShape] })
		expect(bufferData).toHaveBeenCalledTimes(3)
		expect(bindBuffer).toHaveBeenCalledWith(gl.ARRAY_BUFFER, midtownTile.buffers[0])
		expect(bindBuffer).not.toHaveBeenCalledWith(gl.ARRAY_BUFFER, lowerManhattanTile.buffers[0])

		bindBuffer.mockClear()
		bufferData.mockClear()

		applySuppressionsUpdate(gl, [midtownTile, lowerManhattanTile], state, undefined, {
			shapes: [midtownShape, lowerShape],
		})

		expect(bufferData).toHaveBeenCalledTimes(3)
		expect(bindBuffer).toHaveBeenCalledWith(gl.ARRAY_BUFFER, lowerManhattanTile.buffers[0])
		expect(bindBuffer).not.toHaveBeenCalledWith(gl.ARRAY_BUFFER, midtownTile.buffers[0])
	})

	it("re-decodes each affected tile at most once when assemblyIDs and shapes update together", () => {
		const { gl, bindBuffer, bufferData } = makeFakeGL()
		const state = createCompactSuppressionState()
		const midtownTile = makeResidentTile(14, 4824, 6157, [101])
		const unaffectedTile = makeResidentTile(14, 4825, 6157, [202])

		const midtownShape: SpatialSuppressionShape = {
			kind: "circle",
			centerMercX: 0.29446,
			centerMercY: 0.37582,
			radiusMerc: 0.000005,
			bounds: [0.294455, 0.375815, 0.294465, 0.375825],
		}

		const first = applySuppressionsUpdate(gl, [midtownTile, unaffectedTile], state, undefined, {
			assemblyIDs: new Set([101]),
			shapes: [midtownShape],
		})

		expect(first.changed).toBe(true)
		expect(bufferData).toHaveBeenCalledTimes(3)
		expect(bindBuffer).toHaveBeenCalledWith(gl.ARRAY_BUFFER, midtownTile.buffers[0])
		expect(bindBuffer).not.toHaveBeenCalledWith(gl.ARRAY_BUFFER, unaffectedTile.buffers[0])

		bufferData.mockClear()

		// A repeat with identical IDs and shapes skips decoding completely.
		const second = applySuppressionsUpdate(gl, [midtownTile, unaffectedTile], state, undefined, {
			assemblyIDs: new Set([101]),
			shapes: [midtownShape],
		})

		expect(second.changed).toBe(false)
		expect(bufferData).toHaveBeenCalledTimes(0)
	})
})
