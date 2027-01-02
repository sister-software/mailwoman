// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Two-slot analytic-SDF WebGL2 custom layers for rounded street intersection corners.
 *
 * One tile store builds paired sidewalk-apron and asphalt-curb meshes per z15 tile.
 * The sidewalk slot draws under sidewalks, and the curb slot draws under street fills.
 *
 * Road fills then cover the tucked inner edge without color overlap on the street.
 */

import { ASPHALT_ZOOM_HYSTERESIS } from "@mailwoman/cartographer/base/asphalt-mode"
import { ASPHALT_START_ZOOM } from "@mailwoman/cartographer/base/road-width"
import { MailwomanBaseTileSetID, MailwomanStreetsTileSetID } from "@mailwoman/cartographer/base/theme"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap, MapSourceDataEvent } from "maplibre-gl"

import { MIN_DRAW_OPACITY } from "../dither.ts"
import { isTileBehindGlobeHorizon } from "../mercator-world.ts"
import { queryCachedRoadsFeatures, resolveRoadsSourceID } from "../roads-source-cache.ts"
import { DEFAULT_THRESHOLD_TRANSITION_MS, ThresholdTransition } from "../threshold-transition.ts"
import { z15TileOverlaps } from "../trees/look-state.ts"
import { linkSceneProgram, PROJECTION_UNIFORMS, type SceneProgram } from "../webgl.ts"
import { buildIntersectionFilletsForTile } from "./geometry.ts"
import { FILLET_TILE_ZOOM } from "./graph.ts"
import { FILLET_VERTEX_FLOATS } from "./transitions.ts"

/**
 * Layer ID of the outer white sidewalk-apron intersection fillet pass.
 */
export const INTERSECTION_SIDEWALK_FILLETS_LAYER_ID = "intersection-sidewalk-fillets"

/**
 * Layer ID of the inner asphalt curb intersection fillet pass.
 */
export const INTERSECTION_CURB_FILLETS_LAYER_ID = "intersection-curb-fillets"

const FILLET_GPU_BUDGET_BYTES = 10 * 1024 * 1024
const VERTEX_STRIDE = FILLET_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT

const FILLET_UNIFORMS = [...PROJECTION_UNIFORMS, "u_opacity", "u_color_override"] as const
const FILLET_ATTRIBUTES = ["a_pos", "a_local_m", "a_radius_m", "a_color"] as const

const FILLET_VERTEX_SHADER = `
in vec2 a_pos;
in vec2 a_local_m;
in float a_radius_m;
in vec3 a_color;

out vec2 v_local_m;
out float v_radius_m;
out vec3 v_color;

void main() {
	gl_Position = projectTileFor3D(a_pos, 0.0);
	v_local_m = a_local_m;
	v_radius_m = a_radius_m;
	v_color = a_color;
}
`

const FILLET_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float u_opacity;
uniform vec4 u_color_override;

in vec2 v_local_m;
in float v_radius_m;
in vec3 v_color;
out vec4 fragColor;

void main() {
	float dist = length(v_local_m);
	float fw = max(fwidth(dist), 0.01);
	float r = abs(v_radius_m);
	float aa = v_radius_m < 0.0
		? 1.0 - smoothstep(r - fw, r + fw, dist)
		: smoothstep(r - fw, r + fw, dist);
	float alpha = u_opacity * aa;
	if (alpha <= 0.004) discard;
	vec3 rgb = mix(v_color, u_color_override.rgb, u_color_override.a);
	fragColor = vec4(rgb * alpha, alpha);
}
`

interface UploadedFilletMesh {
	vbo: WebGLBuffer
	ibo: WebGLBuffer
	vao: WebGLVertexArrayObject
	indexCount: number
	bytes: number
}

interface ResidentFilletTile {
	key: number
	x: number
	y: number
	revision: number
	sidewalk: UploadedFilletMesh
	curb: UploadedFilletMesh
	bytes: number
	lastDrawn: number
}

function tileKey(x: number, y: number): number {
	return x * 65_536 + y
}

function linkFilletProgram(gl: WebGL2RenderingContext, vertexPrelude: string, define: string): SceneProgram {
	const prelude = `#version 300 es\n${vertexPrelude}\n${define}\n`

	return linkSceneProgram(gl, {
		label: "intersection-fillets",
		vertex: prelude + FILLET_VERTEX_SHADER,
		fragment: FILLET_FRAGMENT_SHADER,
		uniformNames: FILLET_UNIFORMS,
		attributeNames: FILLET_ATTRIBUTES,
	})
}

class IntersectionFilletsStore {
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#refCount = 0
	#program: SceneProgram | null = null
	#variant = ""
	#tiles = new Map<number, ResidentFilletTile>()
	#dirtyTiles = new Set<number>()
	#seenLoadedTiles = new WeakSet<object>()
	#emptyAtRev = new Map<number, number>()
	#sourceRevision = 0
	#settledRevision = -1
	#syncFrame = 0
	#frame = 0
	#gpuBytes = 0
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)
	#asphaltStart = ASPHALT_START_ZOOM
	#fadeTransition = new ThresholdTransition()
	#sidewalkOverride: readonly [number, number, number, number] = [0, 0, 0, 0]
	#curbOverride: readonly [number, number, number, number] = [0, 0, 0, 0]

	setRoadLook(asphaltStart: number, _asphaltEnd: number, sidewalkHex?: string, curbHex?: string): void {
		this.#asphaltStart = asphaltStart

		if (sidewalkHex) {
			const [r, g, b] = hexToLinearRGB(sidewalkHex)
			this.#sidewalkOverride = [r, g, b, 1]
		} else {
			this.#sidewalkOverride = [0, 0, 0, 0]
		}

		if (curbHex) {
			const [r, g, b] = hexToLinearRGB(curbHex)
			this.#curbOverride = [r, g, b, 1]
		} else {
			this.#curbOverride = [0, 0, 0, 0]
		}

		this.#map?.triggerRepaint()
	}

	attach(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#refCount++

		if (this.#refCount > 1) return

		this.#map = map
		this.#gl = gl
		map.on("sourcedata", this.#onSourceData)
		map.on("moveend", this.#onMoveEnd)
		map.on("idle", this.#onIdle)
		this.#scheduleSync()
	}

	detach(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#refCount = Math.max(0, this.#refCount - 1)

		if (this.#refCount > 0) return

		map.off("sourcedata", this.#onSourceData)
		map.off("moveend", this.#onMoveEnd)
		map.off("idle", this.#onIdle)

		if (this.#syncFrame) {
			cancelAnimationFrame(this.#syncFrame)
			this.#syncFrame = 0
		}

		this.#clearTiles(gl)

		if (this.#program) {
			gl.deleteProgram(this.#program.program)
			this.#program = null
		}

		this.#map = null
		this.#gl = null
	}

	#createVAO(
		gl: WebGL2RenderingContext,
		program: SceneProgram,
		vbo: WebGLBuffer,
		ibo: WebGLBuffer
	): WebGLVertexArrayObject {
		const vao = gl.createVertexArray()!
		gl.bindVertexArray(vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)

		const pos = program.attributes.get("a_pos") ?? -1
		const local = program.attributes.get("a_local_m") ?? -1
		const radius = program.attributes.get("a_radius_m") ?? -1
		const color = program.attributes.get("a_color") ?? -1

		if (pos >= 0) {
			gl.enableVertexAttribArray(pos)
			gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, VERTEX_STRIDE, 0)
		}

		if (local >= 0) {
			gl.enableVertexAttribArray(local)
			gl.vertexAttribPointer(local, 2, gl.FLOAT, false, VERTEX_STRIDE, 8)
		}

		if (radius >= 0) {
			gl.enableVertexAttribArray(radius)
			gl.vertexAttribPointer(radius, 1, gl.FLOAT, false, VERTEX_STRIDE, 16)
		}

		if (color >= 0) {
			gl.enableVertexAttribArray(color)
			gl.vertexAttribPointer(color, 3, gl.FLOAT, false, VERTEX_STRIDE, 20)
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

		const program = linkFilletProgram(gl, shaderData.vertexShaderPrelude, shaderData.define)
		this.#program = program
		this.#variant = shaderData.variantName

		for (const tile of this.#tiles.values()) {
			gl.deleteVertexArray(tile.sidewalk.vao)
			tile.sidewalk.vao = this.#createVAO(gl, program, tile.sidewalk.vbo, tile.sidewalk.ibo)
			gl.deleteVertexArray(tile.curb.vao)
			tile.curb.vao = this.#createVAO(gl, program, tile.curb.vbo, tile.curb.ibo)
		}
	}

	#visibleTiles(allowFadeOut = false): Array<[number, number, number]> {
		const map = this.#map

		if (!map || (!allowFadeOut && map.getZoom() < this.#asphaltStart - ASPHALT_ZOOM_HYSTERESIS)) return []

		const seen = new Set<string>()
		const tiles: Array<[number, number, number]> = []

		for (const id of map.coveringTiles({
			tileSize: 256,
			minzoom: FILLET_TILE_ZOOM,
			maxzoom: FILLET_TILE_ZOOM,
		})) {
			const { x, y, z } = id.canonical

			if (z !== FILLET_TILE_ZOOM) continue

			const key = `${x}/${y}/${id.wrap}`

			if (seen.has(key)) continue
			seen.add(key)
			tiles.push([x, y, id.wrap])
		}

		return tiles
	}

	#onSourceData = (event: MapSourceDataEvent): void => {
		if (event.sourceId !== MailwomanStreetsTileSetID && event.sourceId !== MailwomanBaseTileSetID) return

		const tile = event.tile as
			| { state?: string; tileID?: { canonical?: { z: number; x: number; y: number } } }
			| undefined

		const canonical = tile?.tileID?.canonical

		if (tile && canonical) {
			if (tile.state != null && tile.state !== "loaded") return

			if (this.#seenLoadedTiles.has(tile)) return
			this.#seenLoadedTiles.add(tile)

			for (const residentTile of this.#tiles.values()) {
				if (z15TileOverlaps(residentTile.x, residentTile.y, canonical.z, canonical.x, canonical.y)) {
					this.#dirtyTiles.add(residentTile.key)
				}
			}

			for (const emptyKey of this.#emptyAtRev.keys()) {
				const rx = Math.floor(emptyKey / 65_536)
				const ry = emptyKey - rx * 65_536

				if (z15TileOverlaps(rx, ry, canonical.z, canonical.x, canonical.y)) {
					this.#emptyAtRev.delete(emptyKey)
				}
			}

			this.#sourceRevision++
			this.#scheduleSync()

			return
		}

		if (event.isSourceLoaded) {
			this.#scheduleSync()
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

	#uploadMesh(
		gl: WebGL2RenderingContext,
		rawVertices: readonly number[],
		rawIndices: readonly number[]
	): UploadedFilletMesh {
		const vertices = new Float32Array(rawVertices)
		const indices = new Uint32Array(rawIndices)

		const vbo = gl.createBuffer()!
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
		gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)

		const ibo = gl.createBuffer()!
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)

		const vao = this.#program ? this.#createVAO(gl, this.#program, vbo, ibo) : gl.createVertexArray()!

		return {
			vbo,
			ibo,
			vao,
			indexCount: indices.length,
			bytes: vertices.byteLength + indices.byteLength,
		}
	}

	#syncMissingTiles(): void {
		const map = this.#map
		const gl = this.#gl

		if (!map || !gl) return

		const roadsSource = resolveRoadsSourceID(map)

		if (map.getZoom() < this.#asphaltStart - ASPHALT_ZOOM_HYSTERESIS || !roadsSource) return

		const rev = this.#sourceRevision
		const visible = this.#visibleTiles()
		const missing: Array<readonly [number, number, number]> = []

		for (const [x, y] of visible) {
			const key = tileKey(x, y)
			const existing = this.#tiles.get(key)

			if ((!existing || this.#dirtyTiles.has(key)) && this.#emptyAtRev.get(key) !== rev) {
				missing.push([key, x, y])
			}
		}

		if (!missing.length) return

		const features = queryCachedRoadsFeatures(map, roadsSource)
		let uploaded = false

		for (const [key, tx, ty] of missing) {
			const staged = buildIntersectionFilletsForTile(features, tx, ty)
			const previous = this.#tiles.get(key)
			this.#dirtyTiles.delete(key)

			if (!staged.curbIndices.length && !staged.sidewalkIndices.length) {
				if (previous) {
					this.#releaseTile(gl, previous)
					this.#tiles.delete(key)
				}

				this.#emptyAtRev.set(key, rev)

				continue
			}

			if (previous) {
				this.#releaseTile(gl, previous)
			}

			this.#emptyAtRev.delete(key)
			const sidewalk = this.#uploadMesh(gl, staged.sidewalkVertices, staged.sidewalkIndices)
			const curb = this.#uploadMesh(gl, staged.curbVertices, staged.curbIndices)
			const bytes = sidewalk.bytes + curb.bytes

			this.#tiles.set(key, {
				key,
				x: tx,
				y: ty,
				revision: rev,
				sidewalk,
				curb,
				bytes,
				lastDrawn: this.#frame,
			})

			this.#gpuBytes += bytes
			uploaded = true
		}

		if (uploaded) {
			map.triggerRepaint()
		}
	}

	#releaseTile(gl: WebGL2RenderingContext, tile: ResidentFilletTile): void {
		gl.deleteVertexArray(tile.sidewalk.vao)
		gl.deleteBuffer(tile.sidewalk.vbo)
		gl.deleteBuffer(tile.sidewalk.ibo)
		gl.deleteVertexArray(tile.curb.vao)
		gl.deleteBuffer(tile.curb.vbo)
		gl.deleteBuffer(tile.curb.ibo)
		this.#gpuBytes -= tile.bytes
	}

	#clearTiles(gl: WebGL2RenderingContext): void {
		for (const tile of this.#tiles.values()) {
			this.#releaseTile(gl, tile)
		}

		this.#tiles.clear()
		this.#dirtyTiles.clear()
		this.#emptyAtRev.clear()
		this.#gpuBytes = 0
	}

	#evict(gl: WebGL2RenderingContext): void {
		if (this.#gpuBytes <= FILLET_GPU_BUDGET_BYTES) return

		const candidates = [...this.#tiles.values()]
			.filter((tile) => tile.lastDrawn !== this.#frame)
			.toSorted((a, b) => a.lastDrawn - b.lastDrawn)

		for (const tile of candidates) {
			if (this.#gpuBytes <= FILLET_GPU_BUDGET_BYTES) break
			this.#releaseTile(gl, tile)
			this.#tiles.delete(tile.key)
		}
	}

	renderSlot(slot: "sidewalk" | "curb", gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
		if (!this.#map) return

		const zoom = this.#map.getZoom()

		const fade = this.#fadeTransition.sample(zoom, performance.now(), {
			threshold: this.#asphaltStart,
			hysteresis: ASPHALT_ZOOM_HYSTERESIS,
			durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
		})

		const opacity = fade.weight

		if (opacity <= MIN_DRAW_OPACITY) return

		if (slot === "sidewalk") {
			this.#frame++
		}

		const hadProgram = this.#program !== null
		this.#ensureProgram(gl, args.shaderData)
		const program = this.#program!

		if (!hadProgram && this.#tiles.size) {
			for (const tile of this.#tiles.values()) {
				gl.deleteVertexArray(tile.sidewalk.vao)
				tile.sidewalk.vao = this.#createVAO(gl, program, tile.sidewalk.vbo, tile.sidewalk.ibo)
				gl.deleteVertexArray(tile.curb.vao)
				tile.curb.vao = this.#createVAO(gl, program, tile.curb.vbo, tile.curb.ibo)
			}
		}

		const visible = this.#visibleTiles(fade.animating)

		if (!visible.length) return

		const rev = this.#sourceRevision

		for (const [x, y] of visible) {
			const key = tileKey(x, y)
			const existing = this.#tiles.get(key)

			if ((!existing || this.#dirtyTiles.has(key)) && this.#emptyAtRev.get(key) !== rev) {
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
		const override = slot === "sidewalk" ? this.#sidewalkOverride : this.#curbOverride
		gl.uniform1f(uniform("u_opacity"), opacity)
		gl.uniform4f(uniform("u_color_override"), override[0], override[1], override[2], override[3])

		for (const [x, y, wrap] of visible) {
			const tile = this.#tiles.get(tileKey(x, y))

			if (!tile) continue

			tile.lastDrawn = this.#frame

			const data = args.getProjectionData({
				tileID: { wrap, canonical: { x, y, z: FILLET_TILE_ZOOM } },
				applyGlobeMatrix: true,
			})

			if (isTileBehindGlobeHorizon(x, y, FILLET_TILE_ZOOM, data.clippingPlane, data.projectionTransition)) {
				continue
			}

			this.#mainMatrix.set(data.mainMatrix)
			this.#fallbackMatrix.set(data.fallbackMatrix)
			gl.uniformMatrix4fv(uniform("u_projection_matrix"), false, this.#mainMatrix)
			gl.uniform4fv(uniform("u_projection_tile_mercator_coords"), data.tileMercatorCoords)
			gl.uniform4fv(uniform("u_projection_clipping_plane"), data.clippingPlane)
			gl.uniform1f(uniform("u_projection_transition"), data.projectionTransition)
			gl.uniformMatrix4fv(uniform("u_projection_fallback_matrix"), false, this.#fallbackMatrix)

			const mesh = slot === "sidewalk" ? tile.sidewalk : tile.curb
			gl.bindVertexArray(mesh.vao)
			gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0)
		}

		gl.bindVertexArray(null)

		if (slot === "curb") {
			this.#evict(gl)
		}

		if (fade.animating) {
			this.#map.triggerRepaint()
		}
	}
}

/**
 * Creates the paired sidewalk-apron and asphalt-curb intersection fillet layers backed by one store.
 */
export function createIntersectionFilletLayers(): {
	readonly sidewalkLayer: CustomLayerInterface
	readonly curbLayer: CustomLayerInterface
	readonly setRoadLook: (asphaltStart: number, asphaltEnd: number, sidewalkHex?: string, curbHex?: string) => void
} {
	const store = new IntersectionFilletsStore()

	const makeSlot = (id: string, slot: "sidewalk" | "curb"): CustomLayerInterface => ({
		id,
		type: "custom",
		renderingMode: "3d",
		onAdd(map, gl) {
			if (gl instanceof WebGL2RenderingContext) {
				store.attach(map, gl)
			}
		},
		onRemove(map, gl) {
			if (gl instanceof WebGL2RenderingContext) {
				store.detach(map, gl)
			}
		},
		render(gl, args) {
			if (gl instanceof WebGL2RenderingContext) {
				store.renderSlot(slot, gl, args)
			}
		},
	})

	return {
		sidewalkLayer: makeSlot(INTERSECTION_SIDEWALK_FILLETS_LAYER_ID, "sidewalk"),
		curbLayer: makeSlot(INTERSECTION_CURB_FILLETS_LAYER_ID, "curb"),
		setRoadLook: (asphaltStart, asphaltEnd, sidewalkHex, curbHex) =>
			store.setRoadLook(asphaltStart, asphaltEnd, sidewalkHex, curbHex),
	}
}
