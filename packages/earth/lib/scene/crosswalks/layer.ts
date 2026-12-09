// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A MapLibre custom WebGL2 layer that renders pedestrian crossings as fixed
 *   world-meter zebra stripes instead of zoom-crossfaded dashed lines.
 *
 *   Mutes MapLibre's `planet.v4/crosswalks` line layer while keeping the `roads` vector-tile
 *   source active, so stripe counts stay invariant across every fractional zoom level.
 */

import { MailwomanBaseTileSetID, MailwomanStreetsTileSetID } from "@mailwoman/cartographer/base/theme"
import type {
	CustomLayerInterface,
	CustomRenderMethodInput,
	DataDrivenPropertyValueSpecification,
	Map as MapLibreMap,
	MapSourceDataEvent,
} from "maplibre-gl"

import { MIN_DRAW_OPACITY, zoomFadeOpacity } from "../dither.ts"
import { isTileBehindGlobeHorizon, mercatorWorld, tileUnitMeters } from "../mercator-world.ts"
import { appendCrosswalkBars, CROSSWALK_TILE_EXTENT, CROSSWALK_VERTEX_FLOATS } from "./geometry.ts"

/**
 * The layer's id in the MapLibre style.
 */
export const VECTOR_CROSSWALKS_LAYER_ID = "vector-crosswalks"

/**
 * Style layer id of MapLibre's dashed crosswalk line layer that this layer supersedes.
 */
export const STYLE_CROSSWALKS_LAYER_ID = `${MailwomanBaseTileSetID}/crosswalks`

/**
 * Map zoom at which crosswalk bars begin fading in alongside the asphalt transition.
 */
const CROSSWALK_MIN_ZOOM = 16.5

/**
 * Map zoom at which crosswalk bars reach full opacity.
 */
const CROSSWALK_FADE_END_ZOOM = 17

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

const PROJECTION_UNIFORMS = [
	"u_projection_matrix",
	"u_projection_tile_mercator_coords",
	"u_projection_clipping_plane",
	"u_projection_transition",
	"u_projection_fallback_matrix",
] as const

const CROSSWALK_UNIFORMS = [...PROJECTION_UNIFORMS, "u_opacity"] as const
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

in vec2 v_uv;
out vec4 fragColor;

void main() {
	vec2 fw = max(fwidth(v_uv), vec2(0.0005));
	vec2 edge = smoothstep(vec2(1.0) + fw, vec2(1.0) - fw, abs(v_uv));
	float aa = edge.x * edge.y;
	float alpha = u_opacity * aa;
	if (alpha <= 0.004) discard;
	fragColor = vec4(vec3(alpha), alpha);
}
`

interface CrosswalkProgram {
	readonly program: WebGLProgram
	readonly uniforms: Map<string, WebGLUniformLocation | null>
	readonly attributes: Map<string, number>
}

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

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type)!
	gl.shaderSource(shader, source)
	gl.compileShader(shader)

	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		throw new Error(`crosswalks shader failed to compile: ${gl.getShaderInfoLog(shader)}`)
	}

	return shader
}

function linkCrosswalkProgram(gl: WebGL2RenderingContext, vertexPrelude: string, define: string): CrosswalkProgram {
	const prelude = `#version 300 es\n${vertexPrelude}\n${define}\n`
	const program = gl.createProgram()!
	gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, prelude + CROSSWALK_VERTEX_SHADER))
	gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, CROSSWALK_FRAGMENT_SHADER))
	gl.linkProgram(program)

	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(`crosswalks shader failed to link: ${gl.getProgramInfoLog(program)}`)
	}

	return {
		program,
		uniforms: new Map(CROSSWALK_UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])),
		attributes: new Map(CROSSWALK_ATTRIBUTES.map((name) => [name, gl.getAttribLocation(program, name)])),
	}
}

function polylineLengthDeg(line: ReadonlyArray<readonly number[]>): number {
	let len = 0

	for (let i = 1; i < line.length; i++) {
		const a = line[i - 1]!
		const b = line[i]!
		len += Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!)
	}

	return len
}

function canonicalSegmentKey(first: readonly number[], last: readonly number[]): string {
	const a = `${Math.round(first[0]! * DEDUPE_COORD_SCALE)},${Math.round(first[1]! * DEDUPE_COORD_SCALE)}`
	const b = `${Math.round(last[0]! * DEDUPE_COORD_SCALE)},${Math.round(last[1]! * DEDUPE_COORD_SCALE)}`

	return a <= b ? `${a}:${b}` : `${b}:${a}`
}

/**
 * Custom WebGL2 MapLibre layer that draws pedestrian crosswalks as fixed world-meter zebra bars.
 */
export class CrosswalksLayer implements CustomLayerInterface {
	readonly id = VECTOR_CROSSWALKS_LAYER_ID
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

	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#program: CrosswalkProgram | null = null
	#variant = ""
	#tiles = new Map<number, ResidentCrosswalkTile>()
	#emptyAtRev = new Map<number, number>()
	#sourceRevision = 0
	#settledRevision = -1
	#savedStyleOpacity: DataDrivenPropertyValueSpecification<number> | undefined
	#styleMuted = false
	#syncFrame = 0
	#frame = 0
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		if (!(gl instanceof WebGL2RenderingContext)) return

		this.#map = map
		this.#gl = gl
		globalThis.__mailwomanCrosswalks = this.stats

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

		if (this.#styleMuted && map.isStyleLoaded() && map.getLayer(STYLE_CROSSWALKS_LAYER_ID)) {
			map.setPaintProperty(STYLE_CROSSWALKS_LAYER_ID, "line-opacity", this.#savedStyleOpacity ?? 1)
		}

		this.#styleMuted = false
		this.#savedStyleOpacity = undefined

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
		if (!map.getLayer(STYLE_CROSSWALKS_LAYER_ID)) return

		const current = map.getPaintProperty(STYLE_CROSSWALKS_LAYER_ID, "line-opacity") as
			| DataDrivenPropertyValueSpecification<number>
			| undefined

		if (current !== 0) {
			if (!this.#styleMuted) {
				this.#savedStyleOpacity = current
				this.#styleMuted = true
			}

			// Zero opacity skips MapLibre's dashed line rendering while keeping the `roads` tile source active.
			map.setPaintProperty(STYLE_CROSSWALKS_LAYER_ID, "line-opacity", 0)
		}
	}

	#visibleTiles(): Array<[number, number, number]> {
		const map = this.#map

		if (!map || map.getZoom() < CROSSWALK_MIN_ZOOM) return []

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

	#roadsSource(map: MapLibreMap): string | null {
		if (map.getSource(MailwomanStreetsTileSetID)) return MailwomanStreetsTileSetID

		if (map.getSource(MailwomanBaseTileSetID)) return MailwomanBaseTileSetID

		return null
	}

	#onSourceData = (event: MapSourceDataEvent): void => {
		if (event.sourceId !== MailwomanStreetsTileSetID && event.sourceId !== MailwomanBaseTileSetID) return

		if (event.isSourceLoaded) {
			this.#sourceRevision++
			this.#scheduleSync()
		}
	}

	#onStyleData = (): void => {
		if (this.#map && !this.#styleMuted) {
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

		const roadsSource = this.#roadsSource(map)

		if (map.getZoom() < CROSSWALK_MIN_ZOOM || !roadsSource || !map.isSourceLoaded(roadsSource)) {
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

		const features = map.querySourceFeatures(roadsSource, {
			sourceLayer: "roads",
			filter: ["==", ["get", "kind_detail"], "crossing"],
		})

		const staged = new Map<number, StagedCrosswalkTile>()

		// A crossing near a z15 tile boundary can appear in two tiles: full in one
		// and clipped at the tile buffer in the neighbor.
		// Keep only the longest copy per feature id so clipped stubs never duplicate bars
		// or shift their centered offsets.
		const bestByID = new Map<
			string,
			{ readonly lines: ReadonlyArray<ReadonlyArray<readonly number[]>>; readonly length: number }
		>()

		const anonymousLines: Array<ReadonlyArray<readonly number[]>> = []

		for (const feature of features) {
			if (feature.properties["is_tunnel"]) continue

			const geom = feature.geometry

			if (geom.type !== "LineString" && geom.type !== "MultiLineString") continue

			const lines: ReadonlyArray<ReadonlyArray<readonly number[]>> =
				geom.type === "LineString" ? [geom.coordinates] : geom.coordinates

			if (feature.id != null) {
				const fid = String(feature.id)
				let totalLen = 0

				for (const line of lines) {
					totalLen += polylineLengthDeg(line)
				}

				const prev = bestByID.get(fid)

				if (!prev || totalLen > prev.length) {
					bestByID.set(fid, { lines, length: totalLen })
				}
			} else {
				for (const line of lines) {
					anonymousLines.push(line)
				}
			}
		}

		const allLines: Array<ReadonlyArray<readonly number[]>> = [...anonymousLines]

		for (const entry of bestByID.values()) {
			for (const line of entry.lines) {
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

			const segKey = canonicalSegmentKey(first, last)

			if (bucket.seen.has(segKey)) continue
			bucket.seen.add(segKey)

			const tilePoints: Array<readonly [number, number]> = []

			for (const coord of line) {
				const [pmx, pmy] = mercatorWorld(coord[0]!, coord[1]!)
				tilePoints.push([(pmx * scale - tx) * CROSSWALK_TILE_EXTENT, (pmy * scale - ty) * CROSSWALK_TILE_EXTENT])
			}

			const unitMeters = tileUnitMeters(ty, CROSSWALK_TILE_ZOOM, CROSSWALK_TILE_EXTENT)
			const emitted = appendCrosswalkBars(tilePoints, unitMeters, bucket.vertices, bucket.indices)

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
		const opacity = zoomFadeOpacity(zoom, CROSSWALK_MIN_ZOOM, CROSSWALK_FADE_END_ZOOM) * CROSSWALK_MAX_OPACITY
		this.stats.opacity = opacity
		this.stats.trianglesDrawn = 0

		if (zoom < CROSSWALK_MIN_ZOOM || opacity <= MIN_DRAW_OPACITY) return

		if (!this.#styleMuted && this.#map.isStyleLoaded()) {
			this.#muteStyleCrosswalks(this.#map)
		}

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

		const visible = this.#visibleTiles()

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
	}
}
