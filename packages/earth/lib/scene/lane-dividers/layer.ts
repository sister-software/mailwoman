// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Custom WebGL2 layer rendering road lane dividers as fixed world-meter ribbons.
 *
 * Replaces MapLibre's zoom-crossfaded `line-dasharray` lane dividers with analytical
 * `fwidth`-antialiased dashes and solid double-yellow centerlines locked to ground meters.
 */

import {
	type BridgeCorridorRing,
	polylineIntersectsBridgeCorridors,
} from "@mailwoman/cartographer/base/bridge-suppression"
import { ASPHALT_START_ZOOM } from "@mailwoman/cartographer/base/road-width"
import { MailwomanBaseTileSetID, MailwomanStreetsTileSetID } from "@mailwoman/cartographer/base/theme"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import { linearPolylines } from "@mailwoman/spatial/geometries/line-string"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap, MapSourceDataEvent } from "maplibre-gl"

import { MIN_DRAW_OPACITY } from "../dither.ts"
import { ASPHALT_ZOOM_HYSTERESIS } from "../look/asphalt-mode.ts"
import { isTileBehindGlobeHorizon, mercatorWorld } from "../mercator-world.ts"
import { buildRoadCarriagewayIndex, type RoadCarriagewayIndex } from "../road-carriageways.ts"
import {
	queryCachedLaneDividerFeatures,
	queryCachedRoadsFeatures,
	resolveRoadsSourceID,
} from "../roads-source-cache.ts"
import { DEFAULT_THRESHOLD_TRANSITION_MS, ThresholdTransition } from "../threshold-transition.ts"
import { linkSceneProgram, PROJECTION_UNIFORMS, type SceneProgram } from "../webgl.ts"
import {
	appendLaneDividerRibbons,
	LANE_DIVIDER_TILE_EXTENT,
	LANE_DIVIDER_VERTEX_FLOATS,
	laneDividerSpecs,
} from "./geometry.ts"

/**
 * Layer ID of the surface WebGL2 lane divider pass.
 */
export const VECTOR_LANE_DIVIDERS_LAYER_ID = "vector-lane-dividers"

/**
 * Style layer IDs superseded by the surface WebGL2 lane divider pass.
 */
export const STYLE_LANE_DIVIDER_CENTER_ID = `${MailwomanBaseTileSetID}/lane-dividers-center`

const STYLE_LANE_DIVIDER_BASES = [
	`${MailwomanBaseTileSetID}/lane-dividers-center`,
	`${MailwomanBaseTileSetID}/lane-dividers-left`,
	`${MailwomanBaseTileSetID}/lane-dividers-right`,
] as const

const LANE_DIVIDER_TILE_ZOOM = 15
const LANE_DIVIDER_MAX_OPACITY = 0.92
const LANE_DIVIDER_GPU_BUDGET_BYTES = 12 * 1024 * 1024
const DEDUPE_COORD_SCALE = 1e6
const VERTEX_STRIDE = LANE_DIVIDER_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT

const LANE_UNIFORMS = [...PROJECTION_UNIFORMS, "u_opacity", "u_white_override", "u_min_half_units"] as const
const LANE_ATTRIBUTES = ["a_pos", "a_uv", "a_style", "a_offset"] as const
const MIN_RIBBON_HALF_CSS_PX = 0.85

const LANE_VERTEX_SHADER = `
in vec2 a_pos;
in vec2 a_uv;
in vec4 a_style;
in vec2 a_offset;

uniform float u_min_half_units;

out vec2 v_uv;
out vec4 v_style;
out float v_coverage;

void main() {
	float actualHalf = length(a_offset);
	float renderHalf = max(actualHalf, u_min_half_units);
	vec2 pos = a_pos + a_offset * (renderHalf / max(actualHalf, 1e-5));
	gl_Position = projectTileFor3D(pos, 0.0);
	v_uv = a_uv;
	v_style = a_style;
	v_coverage = clamp(sqrt(actualHalf / max(renderHalf, 1e-5)), 0.55, 1.0);
}
`

const LANE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float u_opacity;
uniform vec4 u_white_override;

in vec2 v_uv;
in vec4 v_style;
in float v_coverage;
out vec4 fragColor;

void main() {
	float fwY = max(fwidth(v_uv.y), 0.0005);
	float edgeY = smoothstep(1.0 + fwY, 1.0 - fwY, abs(v_uv.y));
	float dashAlpha = 1.0;
	if (v_style.w > 0.5) {
		float cycle = v_style.w;
		float dashLen = 2.0;
		float phase = mod(v_uv.x, cycle);
		float fwX = max(fwidth(v_uv.x), 0.01);
		float startEdge = smoothstep(-fwX, fwX, phase) + smoothstep(cycle - fwX, cycle + fwX, phase);
		float endEdge = 1.0 - smoothstep(dashLen - fwX, dashLen + fwX, phase);
		dashAlpha = clamp(min(startEdge, endEdge), 0.0, 1.0);
	}
	float alpha = u_opacity * v_coverage * edgeY * dashAlpha;
	if (alpha <= 0.004) discard;
	float isWhite = step(0.8, v_style.b);
	vec3 rgb = mix(v_style.rgb, u_white_override.rgb, u_white_override.a * isWhite);
	fragColor = vec4(rgb * alpha, alpha);
}
`

interface ResidentLaneTile {
	key: number
	x: number
	y: number
	vbo: WebGLBuffer
	ibo: WebGLBuffer
	vao: WebGLVertexArrayObject
	indexCount: number
	bytes: number
	lastDrawn: number
}

interface StagedLaneTile {
	seen: Set<string>
	vertices: number[]
	indices: number[]
}

function tileKey(x: number, y: number): number {
	return x * 65_536 + y
}

function linkLaneDividerProgram(gl: WebGL2RenderingContext, vertexPrelude: string, define: string): SceneProgram {
	const prelude = `#version 300 es\n${vertexPrelude}\n${define}\n`

	return linkSceneProgram(gl, {
		label: "lane-dividers",
		vertex: prelude + LANE_VERTEX_SHADER,
		fragment: LANE_FRAGMENT_SHADER,
		uniformNames: LANE_UNIFORMS,
		attributeNames: LANE_ATTRIBUTES,
	})
}

function canonicalRoadKey(first: readonly number[], last: readonly number[], lanes: number): string {
	const a = `${Math.round(first[0]! * DEDUPE_COORD_SCALE)},${Math.round(first[1]! * DEDUPE_COORD_SCALE)}`
	const b = `${Math.round(last[0]! * DEDUPE_COORD_SCALE)},${Math.round(last[1]! * DEDUPE_COORD_SCALE)}`

	return a <= b ? `${a}:${b}:${lanes}` : `${b}:${a}:${lanes}`
}

/**
 * Custom WebGL2 MapLibre layer rendering world-meter solid and dashed lane dividers.
 */
export class LaneDividersLayer implements CustomLayerInterface {
	readonly id: string
	readonly type = "custom" as const
	readonly renderingMode = "3d" as const

	readonly #pass: "surface" | "bridge"
	readonly #mutedLayerIDs: readonly string[]
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#program: SceneProgram | null = null
	#variant = ""
	#tiles = new Map<number, ResidentLaneTile>()
	#emptyAtRev = new Map<number, number>()
	#sourceRevision = 0
	#settledRevision = -1
	#savedVisibilities = new Map<string, "visible" | "none" | undefined>()
	#syncFrame = 0
	#frame = 0
	#gpuBytes = 0
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)
	#asphaltStart = ASPHALT_START_ZOOM
	#fadeTransition = new ThresholdTransition()
	#whiteOverride: readonly [number, number, number, number] = [0, 0, 0, 0]
	#suppressedCorridors: readonly BridgeCorridorRing[] = []

	/**
	 * Updates loaded 3D bridge corridors whose 2D bridge-pass lane dividers should be omitted.
	 */
	setSuppressedCorridors(corridors: readonly BridgeCorridorRing[]): void {
		if (this.#pass !== "bridge") return

		this.#suppressedCorridors = corridors
		this.#emptyAtRev.clear()

		this.#sourceRevision++

		if (this.#gl) {
			this.#clearTiles(this.#gl)
		}

		this.#scheduleSync()
		this.#map?.triggerRepaint()
	}

	/**
	 * Updates asphalt crossfade zoom range and optional lane-marking ink color from Look Dev.
	 */
	setRoadLook(asphaltStart: number, _asphaltEnd: number, laneMarkingHex?: string): void {
		this.#asphaltStart = asphaltStart

		if (laneMarkingHex) {
			const [r, g, b] = hexToLinearRGB(laneMarkingHex)
			this.#whiteOverride = [r, g, b, 1]
		} else {
			this.#whiteOverride = [0, 0, 0, 0]
		}

		this.#map?.triggerRepaint()
	}

	constructor(pass: "surface" | "bridge" = "surface") {
		this.#pass = pass
		this.id = pass === "bridge" ? `${VECTOR_LANE_DIVIDERS_LAYER_ID}--bridge` : VECTOR_LANE_DIVIDERS_LAYER_ID
		this.#mutedLayerIDs = STYLE_LANE_DIVIDER_BASES.map((baseID) => (pass === "bridge" ? `${baseID}--bridge` : baseID))
	}

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		if (!(gl instanceof WebGL2RenderingContext)) return

		this.#map = map
		this.#gl = gl
		map.on("sourcedata", this.#onSourceData)
		map.on("styledata", this.#onStyleData)
		map.on("moveend", this.#onMoveEnd)
		map.on("idle", this.#onIdle)

		if (map.getStyle()?.layers?.length) {
			this.#muteStyleLayers(map)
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

		if (map.getStyle()?.layers?.length) {
			for (const [layerID, visibility] of this.#savedVisibilities) {
				try {
					if (map.getLayer(layerID)) {
						map.setLayoutProperty(layerID, "visibility", visibility ?? "visible")
					}
				} catch {
					// Skip layout restoration when the style is tearing down.
				}
			}
		}

		this.#savedVisibilities.clear()

		if (gl instanceof WebGL2RenderingContext) {
			this.#clearTiles(gl)

			if (this.#program) {
				gl.deleteProgram(this.#program.program)
				this.#program = null
			}
		}

		this.#map = null
		this.#gl = null
	}

	#createTileVAO(
		gl: WebGL2RenderingContext,
		program: SceneProgram,
		vbo: WebGLBuffer,
		ibo: WebGLBuffer
	): WebGLVertexArrayObject {
		const vao = gl.createVertexArray()!
		gl.bindVertexArray(vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)

		const pos = program.attributes.get("a_pos") ?? -1
		const uv = program.attributes.get("a_uv") ?? -1
		const style = program.attributes.get("a_style") ?? -1
		const offset = program.attributes.get("a_offset") ?? -1

		if (pos >= 0) {
			gl.enableVertexAttribArray(pos)
			gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, VERTEX_STRIDE, 0)
		}

		if (uv >= 0) {
			gl.enableVertexAttribArray(uv)
			gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, VERTEX_STRIDE, 8)
		}

		if (style >= 0) {
			gl.enableVertexAttribArray(style)
			gl.vertexAttribPointer(style, 4, gl.FLOAT, false, VERTEX_STRIDE, 16)
		}

		if (offset >= 0) {
			gl.enableVertexAttribArray(offset)
			gl.vertexAttribPointer(offset, 2, gl.FLOAT, false, VERTEX_STRIDE, 32)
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

		const program = linkLaneDividerProgram(gl, shaderData.vertexShaderPrelude, shaderData.define)
		this.#program = program
		this.#variant = shaderData.variantName

		for (const tile of this.#tiles.values()) {
			gl.deleteVertexArray(tile.vao)
			tile.vao = this.#createTileVAO(gl, program, tile.vbo, tile.ibo)
		}
	}

	#muteStyleLayers(map: MapLibreMap): void {
		for (const layerID of this.#mutedLayerIDs) {
			if (!map.getLayer(layerID)) continue

			const current = map.getLayoutProperty(layerID, "visibility") as "visible" | "none" | undefined

			if (current === "none") continue

			if (!this.#savedVisibilities.has(layerID)) {
				this.#savedVisibilities.set(layerID, current)
			}

			map.setLayoutProperty(layerID, "visibility", "none")
		}
	}

	#visibleTiles(allowFadeOut = false): Array<[number, number, number]> {
		const map = this.#map

		if (!map || (!allowFadeOut && map.getZoom() < this.#asphaltStart - ASPHALT_ZOOM_HYSTERESIS)) return []

		const seen = new Set<string>()
		const tiles: Array<[number, number, number]> = []

		for (const id of map.coveringTiles({
			tileSize: 256,
			minzoom: LANE_DIVIDER_TILE_ZOOM,
			maxzoom: LANE_DIVIDER_TILE_ZOOM,
		})) {
			const { x, y, z } = id.canonical

			if (z !== LANE_DIVIDER_TILE_ZOOM) continue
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
			this.#muteStyleLayers(this.#map)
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

		this.#muteStyleLayers(map)

		try {
			if (map.getLayoutProperty(this.id, "visibility") === "none") return
		} catch {
			// Continue when layer layout lookup is unavailable during teardown.
		}

		const roadsSource = resolveRoadsSourceID(map)

		if (map.getZoom() < this.#asphaltStart - ASPHALT_ZOOM_HYSTERESIS || !roadsSource) return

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

		const staged = this.#stageMissing(map, roadsSource, missing)
		let uploaded = false

		for (const [key, [tx, ty]] of missing) {
			const bucket = staged.get(key)

			if (!bucket || !bucket.indices.length) {
				this.#emptyAtRev.set(key, rev)

				continue
			}

			this.#emptyAtRev.delete(key)
			this.#uploadTile(gl, key, tx, ty, bucket)
			uploaded = true
		}

		if (uploaded) {
			map.triggerRepaint()
		}
	}

	#stageMissing(
		map: MapLibreMap,
		roadsSource: string,
		missing: ReadonlyMap<number, readonly [number, number]>
	): Map<number, StagedLaneTile> {
		const wantBridge = this.#pass === "bridge"
		const scale = 2 ** LANE_DIVIDER_TILE_ZOOM
		const allRoadFeatures = queryCachedRoadsFeatures(map, roadsSource)
		const features = queryCachedLaneDividerFeatures(map, roadsSource)
		const carriagewayByTile = new Map<number, RoadCarriagewayIndex>()

		const staged = new Map<number, StagedLaneTile>()

		for (const feature of features) {
			const hasBridge = feature.properties["is_bridge"] != null

			if (hasBridge !== wantBridge) continue

			const lanes = Number(feature.properties["lanes"])
			const kind = String(feature.properties["kind"] ?? "")
			const oneway = feature.properties["oneway"]
			const isOneway = oneway === "yes" || oneway === "-1" || oneway === true
			const specs = laneDividerSpecs(lanes, isOneway, kind)

			if (!specs.length) continue

			const lines = linearPolylines(feature.geometry)

			if (!lines) continue

			for (const line of lines) {
				if (line.length < 2) continue

				if (wantBridge && this.#suppressedCorridors.length) {
					const geoLine = line.map((coord): readonly [number, number] => [coord[0]!, coord[1]!])

					if (polylineIntersectsBridgeCorridors(geoLine, this.#suppressedCorridors)) continue
				}

				const first = line[0]!
				const last = line.at(-1)!
				const [mx, my] = mercatorWorld((first[0]! + last[0]!) * 0.5, (first[1]! + last[1]!) * 0.5)
				const tx = Math.floor(mx * scale)
				const ty = Math.floor(my * scale)
				const key = tileKey(tx, ty)

				if (!missing.has(key)) continue

				let bucket = staged.get(key)

				if (!bucket) {
					bucket = { seen: new Set<string>(), vertices: [], indices: [] }
					staged.set(key, bucket)
				}

				const segKey = canonicalRoadKey(first, last, lanes)

				if (bucket.seen.has(segKey)) continue
				bucket.seen.add(segKey)

				const tilePoints: Array<readonly [number, number]> = []

				for (const coord of line) {
					const [pmx, pmy] = mercatorWorld(coord[0]!, coord[1]!)

					tilePoints.push([
						(pmx * scale - tx) * LANE_DIVIDER_TILE_EXTENT,
						(pmy * scale - ty) * LANE_DIVIDER_TILE_EXTENT,
					])
				}

				const unitMeters = tileUnitMeters(LANE_DIVIDER_TILE_ZOOM, ty, LANE_DIVIDER_TILE_EXTENT)
				let index = carriagewayByTile.get(key)

				if (!index) {
					index = buildRoadCarriagewayIndex(allRoadFeatures, {
						z: LANE_DIVIDER_TILE_ZOOM,
						tx,
						ty,
						extent: LANE_DIVIDER_TILE_EXTENT,
						unitMeters,
						pass: this.#pass,
					})

					carriagewayByTile.set(key, index)
				}

				const endpointTrims = index.endpointTrimMeters(tilePoints)
				appendLaneDividerRibbons(tilePoints, unitMeters, specs, bucket.vertices, bucket.indices, endpointTrims)
			}
		}

		return staged
	}

	#uploadTile(gl: WebGL2RenderingContext, key: number, x: number, y: number, bucket: StagedLaneTile): void {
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
			x,
			y,
			vbo,
			ibo,
			vao,
			indexCount: indices.length,
			bytes,
			lastDrawn: this.#frame,
		})

		this.#gpuBytes += bytes
	}

	#releaseTile(gl: WebGL2RenderingContext, tile: ResidentLaneTile): void {
		gl.deleteVertexArray(tile.vao)
		gl.deleteBuffer(tile.vbo)
		gl.deleteBuffer(tile.ibo)
		this.#gpuBytes -= tile.bytes
	}

	#clearTiles(gl: WebGL2RenderingContext): void {
		for (const tile of this.#tiles.values()) {
			this.#releaseTile(gl, tile)
		}

		this.#tiles.clear()
		this.#gpuBytes = 0
	}

	#evict(gl: WebGL2RenderingContext): void {
		if (this.#gpuBytes <= LANE_DIVIDER_GPU_BUDGET_BYTES) return

		const candidates = [...this.#tiles.values()]
			.filter((tile) => tile.lastDrawn !== this.#frame)
			.toSorted((a, b) => a.lastDrawn - b.lastDrawn)

		for (const tile of candidates) {
			if (this.#gpuBytes <= LANE_DIVIDER_GPU_BUDGET_BYTES) break
			this.#releaseTile(gl, tile)
			this.#tiles.delete(tile.key)
		}
	}

	render(gl: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput): void {
		if (!(gl instanceof WebGL2RenderingContext) || !this.#map) return

		const zoom = this.#map.getZoom()

		const fade = this.#fadeTransition.sample(zoom, performance.now(), {
			threshold: this.#asphaltStart,
			hysteresis: ASPHALT_ZOOM_HYSTERESIS,
			durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
		})

		const opacity = fade.weight * LANE_DIVIDER_MAX_OPACITY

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

		const visible = this.#visibleTiles(fade.animating)

		if (!visible.length) return

		const rev = this.#sourceRevision

		for (const [x, y] of visible) {
			const key = tileKey(x, y)

			if (!this.#tiles.has(key) && this.#emptyAtRev.get(key) !== rev) {
				this.#scheduleSync()

				break
			}
		}

		gl.useProgram(program.program)
		gl.disable(gl.DEPTH_TEST)
		gl.depthMask(false)
		gl.disable(gl.CULL_FACE)
		gl.enable(gl.BLEND)
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

		const uniform = (name: string) => program.uniforms.get(name) ?? null
		const pixelsPerTileUnit = (512 * 2 ** zoom) / (2 ** LANE_DIVIDER_TILE_ZOOM * LANE_DIVIDER_TILE_EXTENT)
		gl.uniform1f(uniform("u_opacity"), opacity)
		gl.uniform1f(uniform("u_min_half_units"), MIN_RIBBON_HALF_CSS_PX / Math.max(pixelsPerTileUnit, 1e-6))

		gl.uniform4f(
			uniform("u_white_override"),
			this.#whiteOverride[0],
			this.#whiteOverride[1],
			this.#whiteOverride[2],
			this.#whiteOverride[3]
		)

		for (const [x, y, wrap] of visible) {
			const tile = this.#tiles.get(tileKey(x, y))

			if (!tile) continue

			tile.lastDrawn = this.#frame

			const data = args.getProjectionData({
				tileID: { wrap, canonical: { x, y, z: LANE_DIVIDER_TILE_ZOOM } },
				applyGlobeMatrix: true,
			})

			if (isTileBehindGlobeHorizon(x, y, LANE_DIVIDER_TILE_ZOOM, data.clippingPlane, data.projectionTransition)) {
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
		}

		gl.bindVertexArray(null)
		this.#evict(gl)

		if (fade.animating) {
			this.#map.triggerRepaint()
		}
	}
}
