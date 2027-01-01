// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { Landmark } from "@mailwoman/structures/landmarks"
import { AssetDistribution, EarthDeliveryCacheMode } from "@mailwoman/structures/types"
import type { CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"
import { afterEach, describe, expect, it, vi } from "vitest"

import { LandmarksLayer } from "#scene/landmarks/layer"

const GLB_MAGIC = 0x46_54_6c_67
const GLB_VERSION = 2
const CHUNK_JSON = 0x4e_4f_53_4a
const CHUNK_BIN = 0x00_4e_49_42

function pad4(bytes: Uint8Array, fill: number): Uint8Array {
	const rem = bytes.byteLength % 4

	if (rem === 0) return bytes
	const out = new Uint8Array(bytes.byteLength + (4 - rem))
	out.set(bytes)
	out.fill(fill, bytes.byteLength)

	return out
}

function makeTinyGLB(): Uint8Array {
	const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
	const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])
	const colors = new Uint8Array([200, 200, 200, 255, 200, 200, 200, 255, 200, 200, 200, 255])
	const indices = new Uint32Array([0, 1, 2])
	const posBytes = new Uint8Array(positions.buffer)
	const normBytes = new Uint8Array(normals.buffer)
	const idxBytes = new Uint8Array(indices.buffer)

	const rawBin = new Uint8Array(posBytes.byteLength + normBytes.byteLength + colors.byteLength + idxBytes.byteLength)
	let off = 0
	rawBin.set(posBytes, off)
	const posOff = off
	off += posBytes.byteLength
	rawBin.set(normBytes, off)
	const normOff = off
	off += normBytes.byteLength
	rawBin.set(colors, off)
	const colOff = off
	off += colors.byteLength
	rawBin.set(idxBytes, off)
	const idxOff = off

	const bin = pad4(rawBin, 0)

	const doc = {
		asset: { version: "2.0" },
		meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, mode: 4 }] }],
		buffers: [{ byteLength: bin.byteLength }],
		bufferViews: [
			{ buffer: 0, byteOffset: posOff, byteLength: posBytes.byteLength },
			{ buffer: 0, byteOffset: normOff, byteLength: normBytes.byteLength },
			{ buffer: 0, byteOffset: colOff, byteLength: colors.byteLength },
			{ buffer: 0, byteOffset: idxOff, byteLength: idxBytes.byteLength },
		],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
			{ bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
			{ bufferView: 2, componentType: 5121, normalized: true, count: 3, type: "VEC4" },
			{ bufferView: 3, componentType: 5125, count: 3, type: "SCALAR" },
		],
	}

	const json = pad4(new TextEncoder().encode(stringifyJSON(doc)), 0x20)
	const total = 12 + 8 + json.byteLength + 8 + bin.byteLength
	const glb = new Uint8Array(total)
	const view = new DataView(glb.buffer)
	view.setUint32(0, GLB_MAGIC, true)
	view.setUint32(4, GLB_VERSION, true)
	view.setUint32(8, total, true)
	view.setUint32(12, json.byteLength, true)
	view.setUint32(16, CHUNK_JSON, true)
	glb.set(json, 20)
	const binOff = 20 + json.byteLength
	view.setUint32(binOff, bin.byteLength, true)
	view.setUint32(binOff + 4, CHUNK_BIN, true)
	glb.set(bin, binOff + 8)

	return glb
}

class FakeWebGL2Context {
	readonly VERTEX_SHADER = 0x8b_31
	readonly FRAGMENT_SHADER = 0x8b_30
	readonly COMPILE_STATUS = 0x8b_81
	readonly LINK_STATUS = 0x8b_82
	readonly ARRAY_BUFFER = 0x88_92
	readonly ELEMENT_ARRAY_BUFFER = 0x88_93
	readonly STATIC_DRAW = 0x88_e4
	readonly FLOAT = 0x14_06
	readonly UNSIGNED_BYTE = 0x14_01
	readonly UNSIGNED_INT = 0x14_05
	readonly DEPTH_TEST = 0x0b_71
	readonly LEQUAL = 0x02_03
	readonly BLEND = 0x0b_e2
	readonly CULL_FACE = 0x0b_44
	readonly BACK = 0x04_05
	readonly CCW = 0x09_01
	readonly TRIANGLES = 0x00_04

	deletedVAOs = 0
	deletedBuffers = 0
	uploadedVAOs = 0

	cullFace() {}
	frontFace() {}

	createShader() {
		return {}
	}
	shaderSource() {}
	compileShader() {}
	getShaderParameter() {
		return true
	}
	getShaderInfoLog() {
		return ""
	}
	deleteShader() {}
	createProgram() {
		return {}
	}
	attachShader() {}
	bindAttribLocation() {}
	linkProgram() {}
	getProgramParameter() {
		return true
	}
	getProgramInfoLog() {
		return ""
	}
	deleteProgram() {}
	getUniformLocation() {
		return {}
	}
	createVertexArray() {
		this.uploadedVAOs += 1

		return {}
	}
	deleteVertexArray() {
		this.deletedVAOs += 1
	}
	bindVertexArray() {}
	createBuffer() {
		return {}
	}
	deleteBuffer() {
		this.deletedBuffers += 1
	}
	bindBuffer() {}
	bufferData() {}
	enableVertexAttribArray() {}
	vertexAttribPointer() {}
	useProgram() {}
	enable() {}
	disable() {}
	depthFunc() {}
	depthMask() {}
	uniform1f() {}
	uniform2f() {}
	uniform3f() {}
	uniform3fv() {}
	uniformMatrix4fv() {}
	drawElements() {}
}

function makeFakeMap(): { readonly map: MapLibreMap; readonly repaints: () => number } {
	let repaintCount = 0

	const partial: Partial<MapLibreMap> = {
		getZoom: () => 16,
		getPitch: () => 45,
		getBearing: () => 0,
		getCenter: () => ({ lng: -74.0182, lat: 40.7014 }) as ReturnType<MapLibreMap["getCenter"]>,
		getBounds: () =>
			({
				getWest: () => -74.03,
				getEast: () => -74,
				getSouth: () => 40.69,
				getNorth: () => 40.71,
			}) as ReturnType<MapLibreMap["getBounds"]>,
		getCanvas: () => ({ width: 800, height: 600, clientWidth: 800, clientHeight: 600 }) as HTMLCanvasElement,
		queryTerrainElevation: () => 0,
		triggerRepaint: () => {
			repaintCount += 1
		},
	}

	return { map: partial as MapLibreMap, repaints: () => repaintCount }
}

const RENDER_ARGS: CustomRenderMethodInput = {
	fov: 45,
	defaultProjectionData: {
		projectionTransition: 0,
		fallbackMatrix: new Float64Array(16),
	},
} as CustomRenderMethodInput

const TEST_TOWER: Landmark = {
	id: "test-earth-tower",
	name: "Synthetic Earth Runtime Tower",
	wikidata: "Q42",
	osm: "way/1",
	anchor: [-74.0182, 40.7014],
	height: 44,
	yaw: 0,
	suppressRadius: 18,
	distribution: AssetDistribution.ServiceRuntime,
	cacheMode: EarthDeliveryCacheMode.NoStore,
	policyRevision: "rights:xx-test-earth-tower@v1:rev1",
	model: {
		format: "glb",
		version: 2,
		source: "xx-synthetic-test",
		sourceURL: "https://earth.mailwoman.post/sources",
		path: "landmarks/test-earth-tower/a1b2c3d4-lod0.glb",
	},
}

const originalWebGL2 = globalThis.WebGL2RenderingContext

afterEach(() => {
	globalThis.WebGL2RenderingContext = originalWebGL2
	vi.restoreAllMocks()
})

function tick(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 10)
	})
}

describe("LandmarksLayer generation-bound lifecycle and retry policy", () => {
	it("disposes GPU resources on withdrawal, drops stale in-flight fetches, and retries after transient 401", async () => {
		Object.defineProperty(globalThis, "WebGL2RenderingContext", {
			value: FakeWebGL2Context,
			configurable: true,
			writable: true,
		})

		const gl = new FakeWebGL2Context()
		const rawGL: unknown = gl
		const glContext = rawGL as WebGL2RenderingContext
		const { map } = makeFakeMap()
		const glbBytes = makeTinyGLB()
		const loadedReports: Array<readonly string[]> = []

		let attempt = 0
		const deferred: { resolve: ((response: Response) => void) | null } = { resolve: null }

		const toResponseBody = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes)

		const fetchImpl: typeof fetch = async () => {
			attempt += 1

			if (attempt === 1) {
				// Transient 401 shouldn't poison retries.
				return new Response("unauthorized", { status: 401 })
			}

			if (attempt === 2) {
				return new Response(toResponseBody(glbBytes), {
					status: 200,
				})
			}

			// Deferred fetch that will resolve after withdrawal.
			return new Promise<Response>((resolve) => {
				deferred.resolve = resolve
			})
		}

		const layer = new LandmarksLayer({
			landmarks: [TEST_TOWER],
			resolveModelURL: (path) => `https://runtime.mailwoman.post/earth-runtime/v1/${path}`,
			onLoadedChange: (loaded) => {
				loadedReports.push(loaded.map((entry) => entry.id))
			},
			fetchImpl,
		})

		layer.onAdd(map, glContext)

		// Render 1 triggers attempt 1 (401).
		layer.render(glContext, RENDER_ARGS)
		await tick()
		expect(attempt).toBe(1)
		expect(gl.uploadedVAOs).toBe(0)

		// Render 2 retries immediately because 401 was transient, succeeding and uploading GPU mesh!
		layer.render(glContext, RENDER_ARGS)
		await tick()
		expect(attempt).toBe(2)
		expect(gl.uploadedVAOs).toBe(1)

		// Render 3 draws the loaded landmark and reports it active.
		layer.render(glContext, RENDER_ARGS)
		expect(loadedReports.at(-1)).toEqual(["test-earth-tower"])

		// Withdraw landmark via setLandmarks([]): GPU VAO + 4 buffers disposed immediately and loaded report cleared!
		layer.setLandmarks([])
		expect(gl.deletedVAOs).toBe(1)
		expect(gl.deletedBuffers).toBe(4)
		expect(loadedReports.at(-1)).toEqual([])

		// Start a new fetch on re-add, then withdraw before it resolves so the stale response is ignored.
		layer.setLandmarks([TEST_TOWER])
		layer.render(glContext, RENDER_ARGS)
		await tick()
		expect(attempt).toBe(3)

		layer.setLandmarks([])

		deferred.resolve?.(
			new Response(toResponseBody(glbBytes), {
				status: 200,
			})
		)

		await tick()
		expect(gl.uploadedVAOs).toBe(1)
	})

	it("disposes GPU VAOs and buffers when LRU eviction drops a cached landmark", async () => {
		Object.defineProperty(globalThis, "WebGL2RenderingContext", {
			value: FakeWebGL2Context,
			configurable: true,
			writable: true,
		})

		const gl = new FakeWebGL2Context()
		const rawGL: unknown = gl
		const glContext = rawGL as WebGL2RenderingContext
		const glbBytes = makeTinyGLB()
		const toResponseBody = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes)

		let viewLon = -74.0182
		let viewLat = 40.7014

		const partialMap: Partial<MapLibreMap> = {
			getZoom: () => 16,
			getPitch: () => 45,
			getBearing: () => 0,
			getCenter: () => ({ lng: viewLon, lat: viewLat }) as ReturnType<MapLibreMap["getCenter"]>,
			getBounds: () =>
				({
					getWest: () => viewLon - 0.01,
					getEast: () => viewLon + 0.01,
					getSouth: () => viewLat - 0.01,
					getNorth: () => viewLat + 0.01,
				}) as ReturnType<MapLibreMap["getBounds"]>,
			getCanvas: () => ({ width: 800, height: 600, clientWidth: 800, clientHeight: 600 }) as HTMLCanvasElement,
			queryTerrainElevation: () => 0,
			triggerRepaint: () => {},
		}

		const towerA: Landmark = { ...TEST_TOWER, id: "tower-a", anchor: [-74.0182, 40.7014] }
		const towerB: Landmark = { ...TEST_TOWER, id: "tower-b", anchor: [-73.5, 40.7014] }

		// Budget holds 1 tiny GLB (~108 bytes) so loading tower-b while viewing tower-b evicts tower-a.
		const layer = new LandmarksLayer({
			landmarks: [towerA, towerB],
			resolveModelURL: (path) => `https://tiles.mailwoman.post/${path}`,
			onLoadedChange: () => {},
			gpuBudgetBytes: 120,
			fetchImpl: async () => new Response(toResponseBody(glbBytes), { status: 200 }),
		})

		layer.onAdd(partialMap as MapLibreMap, glContext)

		layer.render(glContext, RENDER_ARGS)
		await tick()
		expect(gl.uploadedVAOs).toBe(1)
		expect(gl.deletedVAOs).toBe(0)

		// Pan away to tower-b so tower-a falls outside the viewport and evicts on upload.
		viewLon = -73.5
		viewLat = 40.7014
		layer.render(glContext, RENDER_ARGS)
		await tick()

		expect(gl.uploadedVAOs).toBe(2)
		expect(gl.deletedVAOs).toBe(1)
		expect(gl.deletedBuffers).toBe(4)
	})

	it("uploads, toggles, replaces, and disposes Look Dev preview overrides cleanly", () => {
		Object.defineProperty(globalThis, "WebGL2RenderingContext", {
			value: FakeWebGL2Context,
			configurable: true,
			writable: true,
		})

		const gl = new FakeWebGL2Context()
		const rawGL: unknown = gl
		const glContext = rawGL as WebGL2RenderingContext
		const { map } = makeFakeMap()
		const glbBytes = makeTinyGLB()

		const layer = new LandmarksLayer({
			landmarks: [TEST_TOWER],
			resolveModelURL: (path) => `https://tiles.mailwoman.post/${path}`,
			onLoadedChange: () => {},
		})

		layer.onAdd(map, glContext)

		const metrics = layer.setPreviewOverride(TEST_TOWER.id, glbBytes)
		expect(metrics.triangleCount).toBe(1)
		expect(metrics.vertexCount).toBe(3)
		expect(metrics.hasVertexColor).toBe(true)
		expect(gl.uploadedVAOs).toBe(1)
		expect(gl.deletedVAOs).toBe(0)

		// Replacing an existing preview disposes the prior preview GPU resources.
		layer.setPreviewOverride(TEST_TOWER.id, glbBytes)
		expect(gl.uploadedVAOs).toBe(2)
		expect(gl.deletedVAOs).toBe(1)
		expect(gl.deletedBuffers).toBe(4)

		// Toggling visibility keeps GPU buffers resident. Clearing disposes them.
		layer.setPreviewOverrideVisible(TEST_TOWER.id, false)
		expect(gl.deletedVAOs).toBe(1)

		layer.clearPreviewOverride(TEST_TOWER.id)
		expect(gl.deletedVAOs).toBe(2)
		expect(gl.deletedBuffers).toBe(8)
	})
})
