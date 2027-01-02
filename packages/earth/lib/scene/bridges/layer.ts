// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebGL2 custom layer rendering compact z14 `MWBR1` raised bridge decks and approach ramps.
 *
 * Skips spans inside loaded bespoke landmark `suppressBridgeCorridor` polygons while rendering
 * approach ramps up to each anchorage height with `SceneLook` lighting and horizon mist.
 */

import {
	type BridgeCorridorRing,
	polylineIntersectsBridgeCorridors,
} from "@mailwoman/cartographer/base/bridge-suppression"
import type { ResolvedSceneLook } from "@mailwoman/cartographer/look"
import { pointToTile } from "@mailwoman/cartographer/tiles/coords"
import { mercatorMetersPerWorldUnit } from "@mailwoman/spatial/projection/web-mercator"
import type { LandmarkMesh } from "@mailwoman/structures/landmarks"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"

import {
	applyResolvedLookToCompactBuildings,
	createDefaultCompactBuildingLook,
} from "../compact-buildings/look-uniforms.ts"
import { computeMapSceneHorizon } from "../horizon-haze/pitch.ts"
import { type LandmarkProgram, linkLandmarkProgram } from "../landmarks/shader.ts"
import { cameraMercatorPosition, mercatorWorld } from "../mercator-world.ts"
import { pitchAccordionFactor } from "../vector-buildings/occlusion.ts"
import {
	COMPACT_BRIDGE_ZOOM,
	type CompactBridgeSpan,
	decodeCompactBridgeTile,
	type DecodedBridgeTile,
} from "./format.ts"
import type { BridgeHeightSampler } from "./height-sampler.ts"

/**
 * MapLibre style layer ID for the WebGL2 compact bridges custom layer.
 */
export const COMPACT_BRIDGES_LAYER_ID = "compact-bridges"

/**
 * Lowest zoom at which compact z14 bridge-deck ribbons render.
 */
export const COMPACT_BRIDGES_MIN_ZOOM = 13

const MAX_PROJECTION_TRANSITION = 0.01
const MAX_CONCURRENT_TILE_FETCHES = 6
const MAX_CACHED_TILES = 48
const HTTP_NO_CONTENT = 204
const HTTP_NOT_FOUND = 404
const DECK_THICKNESS_M = 1.25
const PARAPET_HEIGHT_M = 0.85
const MIN_SEGMENT_LEN_M = 0.05
const POSITION_COMPONENTS = 3
const COLOR_COMPONENTS = 4
const DECK_COLOR: readonly [number, number, number, number] = [142, 147, 156, 255]
const SIDE_COLOR: readonly [number, number, number, number] = [184, 182, 178, 255]
const PARAPET_COLOR: readonly [number, number, number, number] = [202, 199, 194, 255]

interface BridgeTileMesh {
	readonly tile: DecodedBridgeTile
	readonly anchorMercX: number
	readonly anchorMercY: number
	readonly anchorLat: number
	vao: WebGLVertexArrayObject | null
	buffers: WebGLBuffer[]
	indexCount: number
}

function tileCenterMercator(z: number, x: number, y: number): { mercX: number; mercY: number; lat: number } {
	const scale = 2 ** z
	const mercX = (x + 0.5) / scale
	const mercY = (y + 0.5) / scale
	const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * mercY))) * 180) / Math.PI

	return { mercX, mercY, lat }
}

function composeENUToClip(
	mercatorToClip: ArrayLike<number>,
	anchorMercX: number,
	anchorMercY: number,
	metersToMerc: number,
	out: Float32Array
): void {
	const m0 = mercatorToClip[0]!
	const m1 = mercatorToClip[1]!
	const m2 = mercatorToClip[2]!
	const m3 = mercatorToClip[3]!
	const m4 = mercatorToClip[4]!
	const m5 = mercatorToClip[5]!
	const m6 = mercatorToClip[6]!
	const m7 = mercatorToClip[7]!
	const m8 = mercatorToClip[8]!
	const m9 = mercatorToClip[9]!
	const m10 = mercatorToClip[10]!
	const m11 = mercatorToClip[11]!
	const m12 = mercatorToClip[12]!
	const m13 = mercatorToClip[13]!
	const m14 = mercatorToClip[14]!
	const m15 = mercatorToClip[15]!

	out[0] = m0 * metersToMerc
	out[1] = m1 * metersToMerc
	out[2] = m2 * metersToMerc
	out[3] = m3 * metersToMerc
	out[4] = -m4 * metersToMerc
	out[5] = -m5 * metersToMerc
	out[6] = -m6 * metersToMerc
	out[7] = -m7 * metersToMerc
	out[8] = m8 * metersToMerc
	out[9] = m9 * metersToMerc
	out[10] = m10 * metersToMerc
	out[11] = m11 * metersToMerc
	out[12] = m0 * anchorMercX + m4 * anchorMercY + m12
	out[13] = m1 * anchorMercX + m5 * anchorMercY + m13
	out[14] = m2 * anchorMercX + m6 * anchorMercY + m14
	out[15] = m3 * anchorMercX + m7 * anchorMercY + m15
}

/**
 * Builds local ENU triangle buffers for one tile's bridge spans, skipping spans inside
 * loaded bespoke landmark `suppressedCorridors` while preserving external approach ramps.
 */
export function buildBridgeRibbonGeometry(
	spans: readonly CompactBridgeSpan[],
	suppressedCorridors: readonly BridgeCorridorRing[],
	anchorMercX: number,
	anchorMercY: number,
	metersPerWorld: number
): LandmarkMesh {
	const positions: number[] = []
	const normals: number[] = []
	const colors: number[] = []
	const indices: number[] = []

	const pushQuad = (
		p0: readonly [number, number, number],
		p1: readonly [number, number, number],
		p2: readonly [number, number, number],
		p3: readonly [number, number, number],
		normal: readonly [number, number, number],
		rgba: readonly [number, number, number, number]
	) => {
		const base = positions.length / POSITION_COMPONENTS

		for (const p of [p0, p1, p2, p3]) {
			positions.push(p[0], p[1], p[2])
			normals.push(normal[0], normal[1], normal[2])
			colors.push(rgba[0], rgba[1], rgba[2], rgba[3])
		}

		indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
	}

	for (const span of spans) {
		const geoLine = span.points.map((point): readonly [number, number] => [point.lon, point.lat])

		if (suppressedCorridors.length && polylineIntersectsBridgeCorridors(geoLine, suppressedCorridors)) {
			continue
		}

		const localPoints = span.points.map((point) => {
			const [mx, my] = mercatorWorld(point.lon, point.lat)

			return [(mx - anchorMercX) * metersPerWorld, -(my - anchorMercY) * metersPerWorld, point.elevationM] as const
		})

		const halfW = Math.max(1.5, span.halfWidthM)

		for (let i = 0; i + 1 < localPoints.length; i++) {
			const a = localPoints[i]!
			const b = localPoints[i + 1]!
			const dx = b[0] - a[0]
			const dy = b[1] - a[1]
			const segLen = Math.hypot(dx, dy)

			if (segLen < MIN_SEGMENT_LEN_M) continue

			// Unit right-hand perpendicular vector in ENU plane.
			const rx = dy / segLen
			const ry = -dx / segLen

			const aLeft: [number, number, number] = [a[0] - rx * halfW, a[1] - ry * halfW, a[2]]
			const aRight: [number, number, number] = [a[0] + rx * halfW, a[1] + ry * halfW, a[2]]
			const bRight: [number, number, number] = [b[0] + rx * halfW, b[1] + ry * halfW, b[2]]
			const bLeft: [number, number, number] = [b[0] - rx * halfW, b[1] - ry * halfW, b[2]]

			// Top asphalt roadway deck.
			pushQuad(aLeft, aRight, bRight, bLeft, [0, 0, 1], DECK_COLOR)

			// Right-side fascia & parapet wall.
			const aRightLow: [number, number, number] = [aRight[0], aRight[1], Math.max(0, aRight[2] - DECK_THICKNESS_M)]
			const bRightLow: [number, number, number] = [bRight[0], bRight[1], Math.max(0, bRight[2] - DECK_THICKNESS_M)]
			const aRightTop: [number, number, number] = [aRight[0], aRight[1], aRight[2] + PARAPET_HEIGHT_M]
			const bRightTop: [number, number, number] = [bRight[0], bRight[1], bRight[2] + PARAPET_HEIGHT_M]

			pushQuad(aRightLow, bRightLow, bRight, aRight, [rx, ry, 0], SIDE_COLOR)
			pushQuad(aRight, bRight, bRightTop, aRightTop, [rx, ry, 0], PARAPET_COLOR)

			// Left-side fascia & parapet wall.
			const aLeftLow: [number, number, number] = [aLeft[0], aLeft[1], Math.max(0, aLeft[2] - DECK_THICKNESS_M)]
			const bLeftLow: [number, number, number] = [bLeft[0], bLeft[1], Math.max(0, bLeft[2] - DECK_THICKNESS_M)]
			const aLeftTop: [number, number, number] = [aLeft[0], aLeft[1], aLeft[2] + PARAPET_HEIGHT_M]
			const bLeftTop: [number, number, number] = [bLeft[0], bLeft[1], bLeft[2] + PARAPET_HEIGHT_M]

			pushQuad(bLeftLow, aLeftLow, aLeft, bLeft, [-rx, -ry, 0], SIDE_COLOR)
			pushQuad(bLeft, aLeft, aLeftTop, bLeftTop, [-rx, -ry, 0], PARAPET_COLOR)
		}
	}

	return {
		positions: new Float32Array(positions),
		normals: new Float32Array(normals),
		colors: new Uint8Array(colors),
		indices: new Uint32Array(indices),
	}
}

export interface CompactBridgesLayerOptions {
	readonly tileURL: (z: number, x: number, y: number) => string
	readonly heightSampler?: BridgeHeightSampler
}

/**
 * Custom WebGL2 layer drawing raised `MWBR1` roadway decks and approach ramps.
 */
export class CompactBridgesLayer implements CustomLayerInterface {
	readonly id = COMPACT_BRIDGES_LAYER_ID
	readonly type = "custom"
	readonly renderingMode = "3d"

	readonly #tileURL: (z: number, x: number, y: number) => string
	readonly #heightSampler: BridgeHeightSampler | null
	readonly #tiles = new Map<string, BridgeTileMesh>()
	readonly #emptyTiles = new Set<string>()
	readonly #inFlight = new Set<string>()
	readonly #mvp = new Float32Array(16)
	#suppressedCorridors: readonly BridgeCorridorRing[] = []
	#suppressedCorridorKey = ""
	#look = createDefaultCompactBuildingLook()
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#program: LandmarkProgram | null = null

	constructor(options: CompactBridgesLayerOptions) {
		this.#tileURL = options.tileURL
		this.#heightSampler = options.heightSampler ?? null
	}

	setSceneLook(look: ResolvedSceneLook): void {
		applyResolvedLookToCompactBuildings(this.#look, look)
		this.#map?.triggerRepaint()
	}

	setSuppressedCorridors(corridors: readonly BridgeCorridorRing[]): void {
		const nextKey = corridors
			.map((ring) => ring.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join(";"))
			.toSorted()
			.join("|")

		if (nextKey === this.#suppressedCorridorKey) return
		this.#suppressedCorridorKey = nextKey
		this.#suppressedCorridors = corridors

		if (this.#gl) {
			for (const entry of this.#tiles.values()) {
				this.#rebuildTileGPU(this.#gl, entry)
			}
		}

		this.#map?.triggerRepaint()
	}

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		if (!(gl instanceof WebGL2RenderingContext)) return
		this.#map = map
		this.#gl = gl
		this.#program = linkLandmarkProgram(gl)
	}

	onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		if (gl instanceof WebGL2RenderingContext) {
			for (const entry of this.#tiles.values()) {
				this.#disposeEntryGPU(gl, entry)
			}

			if (this.#program) {
				gl.deleteProgram(this.#program.program)
			}
		}

		this.#tiles.clear()
		this.#emptyTiles.clear()
		this.#inFlight.clear()
		this.#heightSampler?.clearTiles()
		this.#program = null
		this.#gl = null
		this.#map = null
	}

	#disposeEntryGPU(gl: WebGL2RenderingContext, entry: BridgeTileMesh): void {
		if (entry.vao) {
			gl.deleteVertexArray(entry.vao)
			entry.vao = null
		}

		for (const buffer of entry.buffers) {
			gl.deleteBuffer(buffer)
		}

		entry.buffers = []
		entry.indexCount = 0
	}

	#rebuildTileGPU(gl: WebGL2RenderingContext, entry: BridgeTileMesh): void {
		this.#disposeEntryGPU(gl, entry)

		const metersPerWorld = mercatorMetersPerWorldUnit(entry.anchorLat)

		const mesh = buildBridgeRibbonGeometry(
			entry.tile.spans,
			this.#suppressedCorridors,
			entry.anchorMercX,
			entry.anchorMercY,
			metersPerWorld
		)

		if (!mesh.indices.length) return

		const vao = gl.createVertexArray()!
		gl.bindVertexArray(vao)

		const posBuf = gl.createBuffer()!
		gl.bindBuffer(gl.ARRAY_BUFFER, posBuf)
		gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW)
		gl.enableVertexAttribArray(0)
		gl.vertexAttribPointer(0, POSITION_COMPONENTS, gl.FLOAT, false, 0, 0)

		const normBuf = gl.createBuffer()!
		gl.bindBuffer(gl.ARRAY_BUFFER, normBuf)
		gl.bufferData(gl.ARRAY_BUFFER, mesh.normals!, gl.STATIC_DRAW)
		gl.enableVertexAttribArray(1)
		gl.vertexAttribPointer(1, POSITION_COMPONENTS, gl.FLOAT, false, 0, 0)

		const colBuf = gl.createBuffer()!
		gl.bindBuffer(gl.ARRAY_BUFFER, colBuf)
		gl.bufferData(gl.ARRAY_BUFFER, mesh.colors!, gl.STATIC_DRAW)
		gl.enableVertexAttribArray(2)
		gl.vertexAttribPointer(2, COLOR_COMPONENTS, gl.UNSIGNED_BYTE, true, 0, 0)

		const idxBuf = gl.createBuffer()!
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW)

		gl.bindVertexArray(null)

		entry.vao = vao
		entry.buffers = [posBuf, normBuf, colBuf, idxBuf]
		entry.indexCount = mesh.indices.length
	}

	#requestTile(x: number, y: number): void {
		const key = `${COMPACT_BRIDGE_ZOOM}/${x}/${y}`

		if (
			this.#tiles.has(key) ||
			this.#emptyTiles.has(key) ||
			this.#inFlight.has(key) ||
			this.#inFlight.size >= MAX_CONCURRENT_TILE_FETCHES
		) {
			return
		}

		this.#inFlight.add(key)

		void fetch(this.#tileURL(COMPACT_BRIDGE_ZOOM, x, y))
			.then(async (response) => {
				if (response.status === HTTP_NO_CONTENT || response.status === HTTP_NOT_FOUND) {
					this.#emptyTiles.add(key)

					return
				}

				if (!response.ok) return

				const bytes = new Uint8Array(await response.arrayBuffer())

				if (!bytes.byteLength) {
					this.#emptyTiles.add(key)

					return
				}

				const gl = this.#gl

				if (!gl) return

				const tile = decodeCompactBridgeTile(bytes, COMPACT_BRIDGE_ZOOM, x, y)
				const { mercX, mercY, lat } = tileCenterMercator(COMPACT_BRIDGE_ZOOM, x, y)

				const entry: BridgeTileMesh = {
					tile,
					anchorMercX: mercX,
					anchorMercY: mercY,
					anchorLat: lat,
					vao: null,
					buffers: [],
					indexCount: 0,
				}

				this.#rebuildTileGPU(gl, entry)
				this.#tiles.set(key, entry)
				this.#heightSampler?.setTileSpans(key, tile.spans)
				this.#evictOverflow(gl)
				this.#map?.triggerRepaint()
			})
			.catch(() => {
				this.#emptyTiles.add(key)
			})
			.finally(() => {
				this.#inFlight.delete(key)
			})
	}

	#evictOverflow(gl: WebGL2RenderingContext): void {
		while (this.#tiles.size > MAX_CACHED_TILES) {
			const oldestKey = this.#tiles.keys().next().value

			if (oldestKey === undefined) break

			const oldest = this.#tiles.get(oldestKey)

			if (oldest) {
				this.#disposeEntryGPU(gl, oldest)
			}

			this.#tiles.delete(oldestKey)
			this.#heightSampler?.deleteTile(oldestKey)
		}
	}

	render(gl: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput): void {
		const map = this.#map
		const program = this.#program

		if (!map || !program || !(gl instanceof WebGL2RenderingContext)) return

		const projection = args.defaultProjectionData
		const zoom = map.getZoom()

		if (zoom < COMPACT_BRIDGES_MIN_ZOOM || projection.projectionTransition > MAX_PROJECTION_TRANSITION) {
			return
		}

		const bounds = map.getBounds()
		const [, minX, minY] = pointToTile(COMPACT_BRIDGE_ZOOM, bounds.getWest(), bounds.getNorth())
		const [, maxX, maxY] = pointToTile(COMPACT_BRIDGE_ZOOM, bounds.getEast(), bounds.getSouth())
		const visibleKeys: string[] = []

		for (let tx = minX; tx <= maxX; tx++) {
			for (let ty = minY; ty <= maxY; ty++) {
				const key = `${COMPACT_BRIDGE_ZOOM}/${tx}/${ty}`
				visibleKeys.push(key)
				this.#requestTile(tx, ty)
			}
		}

		const pitchExpand = pitchAccordionFactor(map.getPitch(), this.#look.pitchAccordion)
		this.#heightSampler?.setPitchExpand(pitchExpand)

		const drawable = visibleKeys
			.map((key) => this.#tiles.get(key))
			.filter((entry): entry is BridgeTileMesh => entry != null && entry.vao != null && entry.indexCount > 0)

		if (!drawable.length) return

		const fog = computeMapSceneHorizon(map, {
			hazeStartRatio: this.#look.hazeStartRatio,
			hazeStrength: this.#look.hazeStrength,
		})

		const cam = cameraMercatorPosition(map, args.fov)
		const uniform = (name: string) => program.uniforms.get(name) ?? null

		gl.useProgram(program.program)
		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)
		gl.depthMask(true)
		gl.disable(gl.BLEND)
		gl.disable(gl.CULL_FACE)

		gl.uniform1f(uniform("u_pitch_expand"), pitchExpand)
		gl.uniform1f(uniform("u_height_scale"), 1)
		gl.uniform2f(uniform("u_yaw_sin_cos"), 0, 1)
		gl.uniform3f(uniform("u_fallback_color"), 0.56, 0.58, 0.61)
		gl.uniform1f(uniform("u_use_vertex_color"), 1)
		gl.uniform3fv(uniform("u_sun_dir"), this.#look.sunDir)
		gl.uniform3fv(uniform("u_shadow_color"), this.#look.shadowColor)
		gl.uniform3fv(uniform("u_midtone_color"), this.#look.midtoneColor)
		gl.uniform3fv(uniform("u_key_color"), this.#look.keyColor)
		gl.uniform1f(uniform("u_wrap_bias"), this.#look.wrapBias)
		gl.uniform1f(uniform("u_wrap_scale"), this.#look.wrapScale)
		gl.uniform1f(uniform("u_fog_start_m"), fog.fogStartM)
		gl.uniform1f(uniform("u_fog_end_m"), fog.fogEndM)
		gl.uniform1f(uniform("u_fog_power"), fog.fogPower)
		gl.uniform1f(uniform("u_fog_strength"), fog.fogStrength)
		gl.uniform3fv(uniform("u_haze_color"), this.#look.hazeRGB)

		for (const entry of drawable) {
			const metersPerWorld = mercatorMetersPerWorldUnit(entry.anchorLat)

			composeENUToClip(projection.fallbackMatrix, entry.anchorMercX, entry.anchorMercY, 1 / metersPerWorld, this.#mvp)

			const camRelEastM = (cam.x - entry.anchorMercX) * metersPerWorld
			const camRelNorthM = -(cam.y - entry.anchorMercY) * metersPerWorld

			gl.uniformMatrix4fv(uniform("u_mvp"), false, this.#mvp)
			gl.uniform3f(uniform("u_camera_rel_m"), camRelEastM, camRelNorthM, cam.altitudeMeters)

			gl.bindVertexArray(entry.vao)
			gl.drawElements(gl.TRIANGLES, entry.indexCount, gl.UNSIGNED_INT, 0)
		}

		gl.bindVertexArray(null)
	}
}
