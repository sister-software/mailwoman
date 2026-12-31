// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A MapLibre custom WebGL2 layer that renders pedestrian crossings as fixed
 *   world-meter zebra stripes instead of zoom-crossfaded dashed lines.
 *
 *   Mutes MapLibre's `planet.v4/crosswalks` line layer while keeping the `roads` vector-tile
 *   source active, so stripe counts stay invariant across every fractional zoom level.
 */

import { ASPHALT_START_ZOOM, REFERENCE_LATITUDE } from "@mailwoman/cartographer/base/road-width"
import { MailwomanBaseTileSetID, MailwomanStreetsTileSetID } from "@mailwoman/cartographer/base/theme"
import { TRAIL_WIDTH_METERS } from "@mailwoman/cartographer/base/trails"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import { clamp } from "@mailwoman/core/math/numeric"
import { linearPolylines } from "@mailwoman/spatial/geometries/line-string"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap, MapSourceDataEvent } from "maplibre-gl"

import { MIN_DRAW_OPACITY } from "../dither.ts"
import { ASPHALT_ZOOM_HYSTERESIS } from "../look/asphalt-mode.ts"
import { isTileBehindGlobeHorizon, mercatorWorld } from "../mercator-world.ts"
import { buildRoadCarriagewayIndex, type RoadCarriagewayIndex } from "../road-carriageways.ts"
import {
	queryCachedCrossingFeatures,
	queryCachedRoadsFeatures,
	queryCachedStairwayFeatures,
	resolveRoadsSourceID,
} from "../roads-source-cache.ts"
import { DEFAULT_THRESHOLD_TRANSITION_MS, ThresholdTransition } from "../threshold-transition.ts"
import { linkSceneProgram, PROJECTION_UNIFORMS, type SceneProgram } from "../webgl.ts"
import {
	appendCrosswalkBars,
	appendStairTreadBars,
	CROSSWALK_TILE_EXTENT,
	CROSSWALK_VERTEX_FLOATS,
} from "./geometry.ts"

/**
 * The layer's id in the MapLibre style.
 */
export const VECTOR_CROSSWALKS_LAYER_ID = "vector-crosswalks"

/**
 * Style layer id of MapLibre's dashed crosswalk line layer that this layer supersedes.
 */
export const STYLE_CROSSWALKS_LAYER_ID = `${MailwomanBaseTileSetID}/crosswalks`

/**
 * Layer id for the fixed world-meter pedestrian stair treads layer.
 */
export const VECTOR_STAIR_TREADS_LAYER_ID = "vector-stair-treads"

/**
 * Style layer id of MapLibre's dashed stairway treads layer.
 */
export const STYLE_STAIR_TREADS_LAYER_ID = "roads_steps_treads"

const STAIR_TREAD_MIN_ZOOM = 15
const STAIR_TREAD_FULL_ZOOM = 15.8
const CROSSWALK_CURB_INSET_METERS = 0.25
const REFERENCE_COS_LAT = Math.cos((REFERENCE_LATITUDE * Math.PI) / 180)
const WHITE_BAR_RGB: readonly [number, number, number] = [1, 1, 1]
const STAIR_TREAD_RGB = hexToLinearRGB("#8d96a6")

/**
 * Map zoom at which crosswalk bars begin fading in alongside the asphalt transition.
 */
const CROSSWALK_MIN_ZOOM = ASPHALT_START_ZOOM

/**
 * Maximum opacity of the white zebra crosswalk paint.
 */
const CROSSWALK_MAX_OPACITY = 0.94

/**
 * Vector tile zoom queried for `roads` crossing features.
 */
const CROSSWALK_TILE_ZOOM = 15

/**
 * Coordinate quantization factor for deduplicating crossing segments across adjacent tile queries.
 */
const DEDUPE_COORD_SCALE = 1e7

/**
 * GPU memory budget for resident crosswalk tile buffers before off-screen tiles evict LRU.
 */
const CROSSWALK_GPU_BUDGET_BYTES = 8 * 1024 * 1024

const VERTEX_STRIDE = CROSSWALK_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT

const CROSSWALK_UNIFORMS = [...PROJECTION_UNIFORMS, "u_opacity", "u_color"] as const
const CROSSWALK_ATTRIBUTES = ["a_pos", "a_uv"] as const

const CROSSWALK_VERTEX_SHADER = `
in vec2 a_pos;
in vec2 a_uv;

out vec2 v_uv;

void main() {
	gl_Position = projectTileFor3D(a_pos, 0.0);
	v_uv = a_uv;
}
`

const CROSSWALK_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float u_opacity;
uniform vec3 u_color;

in vec2 v_uv;
out vec4 fragColor;

void main() {
	vec2 fw = max(fwidth(v_uv), vec2(0.0005));
	vec2 edge = smoothstep(vec2(1.0) + fw, vec2(1.0) - fw, abs(v_uv));
	float aa = edge.x * edge.y;
	float alpha = u_opacity * aa;
	if (alpha <= 0.004) discard;
	fragColor = vec4(u_color * alpha, alpha);
}
`

type CrosswalkProgram = SceneProgram

interface CrosswalksStats {
	tilesResident: number
	crossingsResident: number
	barsResident: number
	trianglesDrawn: number
	gpuBytes: number
	opacity: number
}

interface ResidentCrosswalkTile {
	key: number
	x: number
	y: number
	vbo: WebGLBuffer
	ibo: WebGLBuffer
	vao: WebGLVertexArrayObject
	indexCount: number
	crossingCount: number
	barCount: number
	bytes: number
	lastDrawn: number
}

interface StagedCrosswalkTile {
	seen: Set<string>
	vertices: number[]
	indices: number[]
	crossingCount: number
	barCount: number
}

declare global {
	var __mailwomanCrosswalks: CrosswalksStats | undefined
}

function tileKey(x: number, y: number): number {
	return x * 65_536 + y
}

function linkCrosswalkProgram(gl: WebGL2RenderingContext, vertexPrelude: string, define: string): CrosswalkProgram {
	const prelude = `#version 300 es\n${vertexPrelude}\n${define}\n`

	return linkSceneProgram(gl, {
		label: "crosswalks",
		vertex: prelude + CROSSWALK_VERTEX_SHADER,
		fragment: CROSSWALK_FRAGMENT_SHADER,
		uniformNames: CROSSWALK_UNIFORMS,
		attributeNames: CROSSWALK_ATTRIBUTES,
	})
}

function tileCenterLatitude(z: number, y: number): number {
	const n = Math.PI - (2 * Math.PI * (y + 0.5)) / 2 ** z

	return (180 / Math.PI) * Math.atan(Math.sinh(n))
}

function canonicalSegmentKey(line: ReadonlyArray<readonly number[]>): string {
	const first = line[0]!
	const mid = line[Math.floor(line.length / 2)]!
	const last = line.at(-1)!
	const a = `${Math.round(first[0]! * DEDUPE_COORD_SCALE)},${Math.round(first[1]! * DEDUPE_COORD_SCALE)}`
	const m = `${Math.round(mid[0]! * DEDUPE_COORD_SCALE)},${Math.round(mid[1]! * DEDUPE_COORD_SCALE)}`
	const b = `${Math.round(last[0]! * DEDUPE_COORD_SCALE)},${Math.round(last[1]! * DEDUPE_COORD_SCALE)}`

	return a <= b ? `${a}:${m}:${b}:${line.length}` : `${b}:${m}:${a}:${line.length}`
}

/**
 * Custom WebGL2 MapLibre layer that draws pedestrian crosswalks as fixed world-meter zebra bars.
 */
export class CrosswalksLayer implements CustomLayerInterface {
	readonly id: string
	readonly type = "custom" as const
	readonly renderingMode = "3d" as const

	readonly stats: CrosswalksStats = {
		tilesResident: 0,
		crossingsResident: 0,
		barsResident: 0,
		trianglesDrawn: 0,
		gpuBytes: 0,
		opacity: 0,
	}

	readonly #pass: "surface" | "bridge"
	readonly #mode: "crosswalk" | "steps"
	readonly #styleLayerID: string
	readonly #barColor: readonly [number, number, number]
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#program: CrosswalkProgram | null = null
	#variant = ""
	#tiles = new Map<number, ResidentCrosswalkTile>()
	#emptyAtRev = new Map<number, number>()
	#sourceRevision = 0
	#settledRevision = -1
	#savedStyleVisibility: "visible" | "none" | undefined
	#styleMuted = false
	#syncFrame = 0
	#frame = 0
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)
	#asphaltStart = CROSSWALK_MIN_ZOOM
	#fadeTransition = new ThresholdTransition()

	/**
	 * Updates the asphalt crossfade zoom range from the scene look store.
	 */
	setRoadLook(asphaltStart: number, _asphaltEnd: number): void {
		this.#asphaltStart = asphaltStart
		this.#map?.triggerRepaint()
	}

	constructor(pass: "surface" | "bridge" = "surface", mode: "crosswalk" | "steps" = "crosswalk") {
		this.#pass = pass
		this.#mode = mode

		if (mode === "steps") {
			this.id = VECTOR_STAIR_TREADS_LAYER_ID
			this.#styleLayerID = STYLE_STAIR_TREADS_LAYER_ID
			this.#barColor = STAIR_TREAD_RGB
		} else {
			this.id = pass === "bridge" ? `${VECTOR_CROSSWALKS_LAYER_ID}--bridge` : VECTOR_CROSSWALKS_LAYER_ID
			this.#styleLayerID = pass === "bridge" ? `${STYLE_CROSSWALKS_LAYER_ID}--bridge` : STYLE_CROSSWALKS_LAYER_ID
			this.#barColor = WHITE_BAR_RGB
		}
	}

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		if (!(gl instanceof WebGL2RenderingContext)) return

		this.#map = map
		this.#gl = gl

		if (this.#mode === "crosswalk" && this.#pass === "surface") {
			globalThis.__mailwomanCrosswalks = this.stats
		}

		map.on("sourcedata", this.#onSourceData)
		map.on("styledata", this.#onStyleData)
		map.on("moveend", this.#onMoveEnd)
		map.on("idle", this.#onIdle)

		if (map.getStyle()?.layers?.length) {
			this.#muteStyleCrosswalks(map)
			this.#scheduleSync()
		}
	}

	onRemove(map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		map.off("sourcedata", this.#onSourceData)
		map.off("styledata", this.#onStyleData)
		map.off("moveend", this.#onMoveEnd)
		map.off("idle", this.#onIdle)

		if (this.#syncFrame) {
			cancelAnimationFrame(this.#syncFrame)
			this.#syncFrame = 0
		}

		if (this.#styleMuted && map.getStyle()?.layers?.length) {
			try {
				if (map.getLayer(this.#styleLayerID)) {
					map.setLayoutProperty(this.#styleLayerID, "visibility", this.#savedStyleVisibility ?? "visible")
				}
			} catch {
				// Skip layout restoration when the style is tearing down.
			}
		}

		this.#styleMuted = false
		this.#savedStyleVisibility = undefined

		if (gl instanceof WebGL2RenderingContext) {
			this.#clearTiles(gl)

			if (this.#program) {
				gl.deleteProgram(this.#program.program)
				this.#program = null
			}
		}

		if (globalThis.__mailwomanCrosswalks === this.stats) {
			globalThis.__mailwomanCrosswalks = undefined
		}

		this.#map = null
		this.#gl = null
	}

	#createTileVAO(
		gl: WebGL2RenderingContext,
		program: CrosswalkProgram,
		vbo: WebGLBuffer,
		ibo: WebGLBuffer
	): WebGLVertexArrayObject {
		const vao = gl.createVertexArray()!
		gl.bindVertexArray(vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)

		const pos = program.attributes.get("a_pos") ?? -1
		const uv = program.attributes.get("a_uv") ?? -1

		if (pos >= 0) {
			gl.enableVertexAttribArray(pos)
			gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, VERTEX_STRIDE, 0)
		}

		if (uv >= 0) {
			gl.enableVertexAttribArray(uv)
			gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, VERTEX_STRIDE, 8)
		}

		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bindVertexArray(null)

		return vao
	}

	#ensureProgram(gl: WebGL2RenderingContext, shaderData: CustomRenderMethodInput["shaderData"]): void {
		if (this.#variant === shaderData.variantName && this.#program) return

		if (this.#program) {
			gl.deleteProgram(this.#program.program)
		}

		const program = linkCrosswalkProgram(gl, shaderData.vertexShaderPrelude, shaderData.define)
		this.#program = program
		this.#variant = shaderData.variantName

		for (const tile of this.#tiles.values()) {
			gl.deleteVertexArray(tile.vao)
			tile.vao = this.#createTileVAO(gl, program, tile.vbo, tile.ibo)
		}
	}

	#muteStyleCrosswalks(map: MapLibreMap): void {
		if (!map.getLayer(this.#styleLayerID)) return

		const current = map.getLayoutProperty(this.#styleLayerID, "visibility") as "visible" | "none" | undefined

		if (current === "none") return

		if (!this.#styleMuted) {
			this.#savedStyleVisibility = current
			this.#styleMuted = true
		}

		// Hide MapLibre's dashed crosswalk layer so the painter skips it while other road layers keep tiles loading.
		map.setLayoutProperty(this.#styleLayerID, "visibility", "none")
	}

	#visibleTiles(allowFadeOut = false): Array<[number, number, number]> {
		const map = this.#map
		const minZoom = this.#mode === "steps" ? STAIR_TREAD_MIN_ZOOM : this.#asphaltStart - ASPHALT_ZOOM_HYSTERESIS

		if (!map || (!allowFadeOut && map.getZoom() < minZoom)) return []

		const seen = new Set<string>()
		const tiles: Array<[number, number, number]> = []

		for (const id of map.coveringTiles({
			tileSize: 256,
			minzoom: CROSSWALK_TILE_ZOOM,
			maxzoom: CROSSWALK_TILE_ZOOM,
		})) {
			const { x, y, z } = id.canonical

			if (z !== CROSSWALK_TILE_ZOOM) continue
			const key = `${x}/${y}/${id.wrap}`

			if (seen.has(key)) continue
			seen.add(key)
			tiles.push([x, y, id.wrap])
		}

		return tiles
	}

	#onSourceData = (event: MapSourceDataEvent): void => {
		if (event.sourceId !== MailwomanStreetsTileSetID && event.sourceId !== MailwomanBaseTileSetID) return

		if (event.isSourceLoaded || event.tile != null) {
			this.#sourceRevision++
			this.#scheduleSync()
		}
	}

	#onStyleData = (): void => {
		if (this.#map) {
			this.#muteStyleCrosswalks(this.#map)
		}
	}

	#onMoveEnd = (): void => {
		this.#scheduleSync()
	}

	#onIdle = (): void => {
		if (this.#settledRevision !== this.#sourceRevision) {
			this.#sourceRevision++
			this.#settledRevision = this.#sourceRevision
			this.#scheduleSync()
		}
	}

	#scheduleSync(): void {
		if (this.#syncFrame) return

		this.#syncFrame = requestAnimationFrame(() => {
			this.#syncFrame = 0
			this.#syncMissingTiles()
		})
	}

	#syncMissingTiles(): void {
		const map = this.#map
		const gl = this.#gl

		if (!map || !gl || !map.getLayer(this.id)) return

		this.#muteStyleCrosswalks(map)

		try {
			if (map.getLayoutProperty(this.id, "visibility") === "none") return
		} catch {
			// Continue when layer layout lookup is unavailable during teardown.
		}

		const roadsSource = resolveRoadsSourceID(map)
		const minSyncZoom = this.#mode === "steps" ? STAIR_TREAD_MIN_ZOOM : CROSSWALK_MIN_ZOOM

		if (map.getZoom() < minSyncZoom || !roadsSource) {
			return
		}

		const rev = this.#sourceRevision
		const visible = this.#visibleTiles()
		const missing = new Map<number, [number, number]>()

		for (const [x, y] of visible) {
			const key = tileKey(x, y)

			if (!this.#tiles.has(key) && this.#emptyAtRev.get(key) !== rev) {
				missing.set(key, [x, y])
			}
		}

		if (!missing.size) return

		const scale = 2 ** CROSSWALK_TILE_ZOOM
		const allRoadFeatures = this.#mode === "crosswalk" ? queryCachedRoadsFeatures(map, roadsSource) : []
		const carriagewayByTile = new Map<number, RoadCarriagewayIndex>()

		const features =
			this.#mode === "steps"
				? queryCachedStairwayFeatures(map, roadsSource)
				: queryCachedCrossingFeatures(map, roadsSource)

		const staged = new Map<number, StagedCrosswalkTile>()

		// Merged crossing MultiLineStrings can share quantized feature IDs across distinct
		// intersections, so collect individual polylines and deduplicate by geometry per tile.
		const allLines: Array<ReadonlyArray<readonly number[]>> = []

		const wantBridge = this.#pass === "bridge"

		for (const feature of features) {
			if (feature.properties["is_tunnel"]) continue

			if (Boolean(feature.properties["is_bridge"]) !== wantBridge) continue

			const lines = linearPolylines(feature.geometry)

			if (!lines) continue

			for (const line of lines) {
				allLines.push(line)
			}
		}

		for (const line of allLines) {
			if (line.length < 2) continue

			const first = line[0]!
			const last = line.at(-1)!
			const midLon = (first[0]! + last[0]!) * 0.5
			const midLat = (first[1]! + last[1]!) * 0.5
			const [mx, my] = mercatorWorld(midLon, midLat)
			const tx = Math.floor(mx * scale)
			const ty = Math.floor(my * scale)
			const key = tileKey(tx, ty)

			if (!missing.has(key)) continue

			let bucket = staged.get(key)

			if (!bucket) {
				bucket = { seen: new Set<string>(), vertices: [], indices: [], crossingCount: 0, barCount: 0 }
				staged.set(key, bucket)
			}

			const segKey = canonicalSegmentKey(line)

			if (bucket.seen.has(segKey)) continue
			bucket.seen.add(segKey)

			const tilePoints: Array<readonly [number, number]> = []

			for (const coord of line) {
				const [pmx, pmy] = mercatorWorld(coord[0]!, coord[1]!)
				tilePoints.push([(pmx * scale - tx) * CROSSWALK_TILE_EXTENT, (pmy * scale - ty) * CROSSWALK_TILE_EXTENT])
			}

			const unitMeters = tileUnitMeters(CROSSWALK_TILE_ZOOM, ty, CROSSWALK_TILE_EXTENT)
			let emitted: number

			if (this.#mode === "steps") {
				const latRad = (tileCenterLatitude(CROSSWALK_TILE_ZOOM, ty) * Math.PI) / 180
				const latScale = Math.cos(latRad) / REFERENCE_COS_LAT

				emitted = appendStairTreadBars(
					tilePoints,
					unitMeters,
					TRAIL_WIDTH_METERS * latScale,
					bucket.vertices,
					bucket.indices
				)
			} else {
				let index = carriagewayByTile.get(key)

				if (!index) {
					index = buildRoadCarriagewayIndex(allRoadFeatures, {
						z: CROSSWALK_TILE_ZOOM,
						tx,
						ty,
						extent: CROSSWALK_TILE_EXTENT,
						unitMeters,
						pass: this.#pass,
					})

					carriagewayByTile.set(key, index)
				}

				emitted = appendCrosswalkBars(tilePoints, unitMeters, bucket.vertices, bucket.indices, (x, y) =>
					index.containsPointOnAsphalt(x, y, CROSSWALK_CURB_INSET_METERS)
				)
			}

			if (emitted > 0) {
				bucket.crossingCount++
				bucket.barCount += emitted
			}
		}

		let uploaded = false

		for (const [key, [tx, ty]] of missing) {
			const bucket = staged.get(key)

			if (!bucket || !bucket.indices.length) {
				this.#emptyAtRev.set(key, rev)

				continue
			}

			this.#emptyAtRev.delete(key)

			const vertices = new Float32Array(bucket.vertices)
			const indices = new Uint32Array(bucket.indices)

			const vbo = gl.createBuffer()!
			gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
			gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)

			const ibo = gl.createBuffer()!
			gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
			gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)

			const vao = this.#program ? this.#createTileVAO(gl, this.#program, vbo, ibo) : gl.createVertexArray()!
			const bytes = vertices.byteLength + indices.byteLength

			this.#tiles.set(key, {
				key,
				x: tx,
				y: ty,
				vbo,
				ibo,
				vao,
				indexCount: indices.length,
				crossingCount: bucket.crossingCount,
				barCount: bucket.barCount,
				bytes,
				lastDrawn: this.#frame,
			})

			this.stats.gpuBytes += bytes
			this.stats.crossingsResident += bucket.crossingCount
			this.stats.barsResident += bucket.barCount
			uploaded = true
		}

		this.stats.tilesResident = this.#tiles.size

		if (uploaded) {
			map.triggerRepaint()
		}
	}

	#releaseTile(gl: WebGL2RenderingContext, tile: ResidentCrosswalkTile): void {
		gl.deleteVertexArray(tile.vao)
		gl.deleteBuffer(tile.vbo)
		gl.deleteBuffer(tile.ibo)
		this.stats.gpuBytes -= tile.bytes
		this.stats.crossingsResident -= tile.crossingCount
		this.stats.barsResident -= tile.barCount
	}

	#clearTiles(gl: WebGL2RenderingContext): void {
		for (const tile of this.#tiles.values()) {
			this.#releaseTile(gl, tile)
		}

		this.#tiles.clear()
		this.stats.tilesResident = 0
		this.stats.crossingsResident = 0
		this.stats.barsResident = 0
		this.stats.gpuBytes = 0
	}

	#evict(gl: WebGL2RenderingContext): void {
		if (this.stats.gpuBytes <= CROSSWALK_GPU_BUDGET_BYTES) return

		const candidates = [...this.#tiles.values()]
			.filter((tile) => tile.lastDrawn !== this.#frame)
			.toSorted((a, b) => a.lastDrawn - b.lastDrawn)

		for (const tile of candidates) {
			if (this.stats.gpuBytes <= CROSSWALK_GPU_BUDGET_BYTES) break
			this.#releaseTile(gl, tile)
			this.#tiles.delete(tile.key)
		}

		this.stats.tilesResident = this.#tiles.size
	}

	render(gl: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput): void {
		if (!(gl instanceof WebGL2RenderingContext) || !this.#map) return

		const zoom = this.#map.getZoom()
		let opacity: number
		let animating = false

		if (this.#mode === "steps") {
			opacity = clamp((zoom - STAIR_TREAD_MIN_ZOOM) / (STAIR_TREAD_FULL_ZOOM - STAIR_TREAD_MIN_ZOOM), 0, 1)
		} else {
			const fade = this.#fadeTransition.sample(zoom, performance.now(), {
				threshold: this.#asphaltStart,
				hysteresis: ASPHALT_ZOOM_HYSTERESIS,
				durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
			})

			opacity = fade.weight * CROSSWALK_MAX_OPACITY
			animating = fade.animating
		}

		this.stats.opacity = opacity
		this.stats.trianglesDrawn = 0

		if (opacity <= MIN_DRAW_OPACITY) return

		this.#frame++
		const hadProgram = this.#program !== null
		this.#ensureProgram(gl, args.shaderData)
		const program = this.#program!

		if (!hadProgram && this.#tiles.size) {
			for (const tile of this.#tiles.values()) {
				gl.deleteVertexArray(tile.vao)
				tile.vao = this.#createTileVAO(gl, program, tile.vbo, tile.ibo)
			}
		}

		const visible = this.#visibleTiles(animating)

		if (!visible.length) return

		const rev = this.#sourceRevision
		let hasMissing = false

		for (const [x, y] of visible) {
			const key = tileKey(x, y)

			if (!this.#tiles.has(key) && this.#emptyAtRev.get(key) !== rev) {
				hasMissing = true

				break
			}
		}

		if (hasMissing) {
			this.#scheduleSync()
		}

		gl.useProgram(program.program)
		gl.disable(gl.DEPTH_TEST)
		gl.depthMask(false)
		gl.disable(gl.CULL_FACE)
		gl.enable(gl.BLEND)
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

		const uniform = (name: string) => program.uniforms.get(name) ?? null
		gl.uniform1f(uniform("u_opacity"), opacity)
		gl.uniform3f(uniform("u_color"), this.#barColor[0], this.#barColor[1], this.#barColor[2])

		let trianglesDrawn = 0

		for (const [x, y, wrap] of visible) {
			const tile = this.#tiles.get(tileKey(x, y))

			if (!tile) continue

			tile.lastDrawn = this.#frame

			const data = args.getProjectionData({
				tileID: { wrap, canonical: { x, y, z: CROSSWALK_TILE_ZOOM } },
				applyGlobeMatrix: true,
			})

			if (isTileBehindGlobeHorizon(x, y, CROSSWALK_TILE_ZOOM, data.clippingPlane, data.projectionTransition)) {
				continue
			}

			this.#mainMatrix.set(data.mainMatrix)
			this.#fallbackMatrix.set(data.fallbackMatrix)
			gl.uniformMatrix4fv(uniform("u_projection_matrix"), false, this.#mainMatrix)
			gl.uniform4fv(uniform("u_projection_tile_mercator_coords"), data.tileMercatorCoords)
			gl.uniform4fv(uniform("u_projection_clipping_plane"), data.clippingPlane)
			gl.uniform1f(uniform("u_projection_transition"), data.projectionTransition)
			gl.uniformMatrix4fv(uniform("u_projection_fallback_matrix"), false, this.#fallbackMatrix)

			gl.bindVertexArray(tile.vao)
			gl.drawElements(gl.TRIANGLES, tile.indexCount, gl.UNSIGNED_INT, 0)
			trianglesDrawn += tile.indexCount / 3
		}

		gl.bindVertexArray(null)
		this.stats.trianglesDrawn = trianglesDrawn
		this.#evict(gl)

		if (animating) {
			this.#map.triggerRepaint()
		}
	}
}
