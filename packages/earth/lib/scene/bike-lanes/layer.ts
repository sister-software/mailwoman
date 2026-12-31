// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Custom WebGL2 layer rendering street bicycle lane markings and pavement badges.
 *
 * Replaces MapLibre's zoom-crossfaded bike lines with curb-aligned world-meter bands.
 * Adds white inner lane stripes and periodic bicycle pavement medallions.
 */

import {
	type BridgeCorridorRing,
	polylineIntersectsBridgeCorridors,
} from "@mailwoman/cartographer/base/bridge-suppression"
import { ASPHALT_START_ZOOM } from "@mailwoman/cartographer/base/road-width"
import { MailwomanBaseTileSetID, MailwomanStreetsTileSetID } from "@mailwoman/cartographer/base/theme"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import { smoothstep } from "@mailwoman/core/math/numeric"
import { linearPolylines } from "@mailwoman/spatial/geometries/line-string"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap, MapSourceDataEvent } from "maplibre-gl"

import { MIN_DRAW_OPACITY } from "../dither.ts"
import { ASPHALT_ZOOM_HYSTERESIS } from "../look/asphalt-mode.ts"
import { isTileBehindGlobeHorizon, mercatorWorld } from "../mercator-world.ts"
import { buildRoadCarriagewayIndex, type RoadCarriagewayIndex } from "../road-carriageways.ts"
import { queryCachedBikeLaneFeatures, queryCachedRoadsFeatures, resolveRoadsSourceID } from "../roads-source-cache.ts"
import { DEFAULT_THRESHOLD_TRANSITION_MS, ThresholdTransition } from "../threshold-transition.ts"
import { linkSceneProgram, PROJECTION_UNIFORMS, type SceneProgram } from "../webgl.ts"
import {
	appendBikeLaneMarkings,
	BIKE_LANE_ICON_FLOATS,
	BIKE_LANE_RIBBON_FLOATS,
	BIKE_LANE_TILE_EXTENT,
	bikeLaneLatitudeScale,
	bikeLaneSpecs,
} from "./geometry.ts"

/**
 * Layer ID of the surface WebGL2 bicycle lane pass.
 */
export const VECTOR_BIKE_LANES_LAYER_ID = "vector-bike-lanes"

/**
 * Anchor style layer ID used to place the WebGL2 bicycle lane pass below lane dividers.
 */
export const STYLE_BIKE_LANES_ANCHOR_ID = `${MailwomanBaseTileSetID}/bike-lanes--narrow`

const STYLE_BIKE_LANE_BASES = [
	`${MailwomanBaseTileSetID}/bike-lanes--narrow`,
	`${MailwomanBaseTileSetID}/bike-lanes-left--narrow`,
	`${MailwomanBaseTileSetID}/bike-lanes`,
	`${MailwomanBaseTileSetID}/bike-lanes-left`,
	`${MailwomanBaseTileSetID}/bike-lanes--wide`,
	`${MailwomanBaseTileSetID}/bike-lanes-left--wide`,
	`${MailwomanBaseTileSetID}/bike-lanes--boulevard`,
	`${MailwomanBaseTileSetID}/bike-lanes-left--boulevard`,
	`${MailwomanBaseTileSetID}/bike-lanes-buffer--narrow`,
	`${MailwomanBaseTileSetID}/bike-lanes-buffer-left--narrow`,
	`${MailwomanBaseTileSetID}/bike-lanes-buffer`,
	`${MailwomanBaseTileSetID}/bike-lanes-buffer-left`,
	`${MailwomanBaseTileSetID}/bike-lanes-buffer--wide`,
	`${MailwomanBaseTileSetID}/bike-lanes-buffer-left--wide`,
	`${MailwomanBaseTileSetID}/bike-lanes-buffer--boulevard`,
	`${MailwomanBaseTileSetID}/bike-lanes-buffer-left--boulevard`,
] as const

const BIKE_LANE_TILE_ZOOM = 15
const BIKE_LANE_GPU_BUDGET_BYTES = 10 * 1024 * 1024
const DEDUPE_COORD_SCALE = 1e6
const RIBBON_STRIDE = BIKE_LANE_RIBBON_FLOATS * Float32Array.BYTES_PER_ELEMENT
const ICON_STRIDE = BIKE_LANE_ICON_FLOATS * Float32Array.BYTES_PER_ELEMENT
const BADGE_TEXTURE_SIZE = 256

const RIBBON_UNIFORMS = [...PROJECTION_UNIFORMS, "u_opacity", "u_color_override"] as const
const RIBBON_ATTRIBUTES = ["a_pos", "a_across", "a_color"] as const

const ICON_UNIFORMS = [...PROJECTION_UNIFORMS, "u_opacity", "u_badge"] as const
const ICON_ATTRIBUTES = ["a_pos", "a_uv"] as const

const RIBBON_VERTEX_SHADER = `
in vec2 a_pos;
in float a_across;
in vec4 a_color;

out float v_across;
out vec4 v_color;

void main() {
	gl_Position = projectTileFor3D(a_pos, 0.0);
	v_across = a_across;
	v_color = a_color;
}
`

const RIBBON_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float u_opacity;
uniform vec4 u_color_override;

in float v_across;
in vec4 v_color;
out vec4 fragColor;

void main() {
	float fw = max(fwidth(v_across), 0.001);
	float edge = smoothstep(1.0 + fw, 1.0 - fw, abs(v_across));
	float alpha = u_opacity * v_color.a * edge;
	if (alpha <= 0.004) discard;
	float isFill = step(0.05, v_color.g - v_color.r);
	vec3 rgb = mix(v_color.rgb, u_color_override.rgb, u_color_override.a * isFill);
	fragColor = vec4(rgb * alpha, alpha);
}
`

const ICON_VERTEX_SHADER = `
in vec2 a_pos;
in vec2 a_uv;

out vec2 v_uv;

void main() {
	gl_Position = projectTileFor3D(a_pos, 0.0);
	v_uv = a_uv;
}
`

const ICON_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float u_opacity;
uniform sampler2D u_badge;

in vec2 v_uv;
out vec4 fragColor;

void main() {
	vec4 texel = texture(u_badge, v_uv);
	float alpha = texel.a * u_opacity;
	if (alpha <= 0.004) discard;
	fragColor = vec4(texel.rgb * alpha, alpha);
}
`

interface UploadedMesh {
	vbo: WebGLBuffer
	ibo: WebGLBuffer
	vao: WebGLVertexArrayObject
	indexCount: number
	bytes: number
}

interface ResidentBikeTile {
	key: number
	x: number
	y: number
	ribbon: UploadedMesh
	icon: UploadedMesh
	bytes: number
	lastDrawn: number
}

interface StagedBikeTile {
	seen: Set<string>
	ribbonVertices: number[]
	ribbonIndices: number[]
	iconVertices: number[]
	iconIndices: number[]
}

function tileKey(x: number, y: number): number {
	return x * 65_536 + y
}

function canonicalBikeKey(first: readonly number[], last: readonly number[], sideSignature: string): string {
	const a = `${Math.round(first[0]! * DEDUPE_COORD_SCALE)},${Math.round(first[1]! * DEDUPE_COORD_SCALE)}`
	const b = `${Math.round(last[0]! * DEDUPE_COORD_SCALE)},${Math.round(last[1]! * DEDUPE_COORD_SCALE)}`

	return a <= b ? `${a}:${b}:${sideSignature}` : `${b}:${a}:${sideSignature}`
}

function createBicycleBadgeCanvas(): HTMLCanvasElement {
	const canvas = document.createElement("canvas")
	canvas.width = BADGE_TEXTURE_SIZE
	canvas.height = BADGE_TEXTURE_SIZE
	const ctx = canvas.getContext("2d")

	if (!ctx) return canvas

	const ink = "#3a8371"

	// Crisp white circular pavement medallion with a teal border ring.
	ctx.beginPath()
	ctx.arc(128, 128, 112, 0, Math.PI * 2)
	ctx.fillStyle = "#ffffff"
	ctx.fill()
	ctx.lineWidth = 10
	ctx.strokeStyle = ink
	ctx.stroke()

	// Bicycle pictogram centered inside the medallion.
	ctx.strokeStyle = ink
	ctx.fillStyle = ink
	ctx.lineCap = "round"
	ctx.lineJoin = "round"

	// Rear and front wheels.
	ctx.lineWidth = 10
	ctx.beginPath()
	ctx.arc(82, 146, 26, 0, Math.PI * 2)
	ctx.stroke()

	ctx.beginPath()
	ctx.arc(174, 146, 26, 0, Math.PI * 2)
	ctx.stroke()

	// Diamond frame, fork, handlebars, and saddle.
	ctx.lineWidth = 9.5
	ctx.beginPath()
	// Chainstay and seatstay.
	ctx.moveTo(82, 146)
	ctx.lineTo(123, 146)
	ctx.moveTo(82, 146)
	ctx.lineTo(106, 102)
	// Seat tube, top tube, and down tube.
	ctx.moveTo(123, 146)
	ctx.lineTo(106, 102)
	ctx.lineTo(154, 102)
	ctx.lineTo(123, 146)
	// Front fork and handlebars.
	ctx.moveTo(174, 146)
	ctx.lineTo(154, 102)
	ctx.lineTo(162, 88)
	ctx.lineTo(176, 88)
	// Saddle post and saddle.
	ctx.moveTo(106, 102)
	ctx.lineTo(102, 92)
	ctx.moveTo(92, 92)
	ctx.lineTo(114, 92)
	ctx.stroke()

	// Bottom-bracket hub dot.
	ctx.beginPath()
	ctx.arc(123, 146, 6, 0, Math.PI * 2)
	ctx.fill()

	return canvas
}

function uploadBadgeTexture(gl: WebGL2RenderingContext): WebGLTexture {
	const tex = gl.createTexture()!
	const canvas = createBicycleBadgeCanvas()
	gl.bindTexture(gl.TEXTURE_2D, tex)
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
	gl.generateMipmap(gl.TEXTURE_2D)
	gl.bindTexture(gl.TEXTURE_2D, null)

	return tex
}

function linkBikeProgram(
	gl: WebGL2RenderingContext,
	spec: {
		readonly label: string
		readonly vertexPrelude: string
		readonly define: string
		readonly vertexBody: string
		readonly fragment: string
		readonly uniformNames: readonly string[]
		readonly attributeNames: readonly string[]
	}
): SceneProgram {
	const prelude = `#version 300 es\n${spec.vertexPrelude}\n${spec.define}\n`

	return linkSceneProgram(gl, {
		label: spec.label,
		vertex: prelude + spec.vertexBody,
		fragment: spec.fragment,
		uniformNames: spec.uniformNames,
		attributeNames: spec.attributeNames,
	})
}

/**
 * Custom WebGL2 MapLibre layer rendering world-meter bicycle lane bands, stripes, and badges.
 */
export class BikeLanesLayer implements CustomLayerInterface {
	readonly id: string
	readonly type = "custom" as const
	readonly renderingMode = "3d" as const

	readonly #pass: "surface" | "bridge"
	readonly #mutedLayerIDs: readonly string[]
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#ribbonProgram: SceneProgram | null = null
	#iconProgram: SceneProgram | null = null
	#badgeTexture: WebGLTexture | null = null
	#variant = ""
	#tiles = new Map<number, ResidentBikeTile>()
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
	#colorOverride: readonly [number, number, number, number] = [0, 0, 0, 0]
	#suppressedCorridors: readonly BridgeCorridorRing[] = []

	/**
	 * Updates loaded 3D bridge corridors whose 2D bridge-pass bicycle lanes should be omitted.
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
	 * Updates asphalt crossfade zoom range and optional bike-lane fill color override from Look Dev.
	 */
	setRoadLook(asphaltStart: number, _asphaltEnd: number, bikeLaneHex?: string): void {
		this.#asphaltStart = asphaltStart

		if (bikeLaneHex) {
			const [r, g, b] = hexToLinearRGB(bikeLaneHex)
			this.#colorOverride = [r, g, b, 1]
		} else {
			this.#colorOverride = [0, 0, 0, 0]
		}

		this.#map?.triggerRepaint()
	}

	constructor(pass: "surface" | "bridge" = "surface") {
		this.#pass = pass
		this.id = pass === "bridge" ? `${VECTOR_BIKE_LANES_LAYER_ID}--bridge` : VECTOR_BIKE_LANES_LAYER_ID

		this.#mutedLayerIDs =
			pass === "bridge" ? STYLE_BIKE_LANE_BASES.map((base) => `${base}--bridge`) : [...STYLE_BIKE_LANE_BASES]
	}

	onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
		if (!(gl instanceof WebGL2RenderingContext)) return

		this.#map = map
		this.#gl = gl
		this.#badgeTexture = uploadBadgeTexture(gl)
		this.#muteFallbackStyleLayers(map)

		map.on("sourcedata", this.#onSourceData)
		map.on("moveend", this.#onMoveEnd)
		map.on("idle", this.#onIdle)
		this.#scheduleSync()
	}

	onRemove(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
		map.off("sourcedata", this.#onSourceData)
		map.off("moveend", this.#onMoveEnd)
		map.off("idle", this.#onIdle)

		if (this.#syncFrame) {
			cancelAnimationFrame(this.#syncFrame)
			this.#syncFrame = 0
		}

		this.#restoreFallbackStyleLayers(map)

		if (gl instanceof WebGL2RenderingContext) {
			this.#clearTiles(gl)

			if (this.#ribbonProgram) {
				gl.deleteProgram(this.#ribbonProgram.program)
				this.#ribbonProgram = null
			}

			if (this.#iconProgram) {
				gl.deleteProgram(this.#iconProgram.program)
				this.#iconProgram = null
			}

			if (this.#badgeTexture) {
				gl.deleteTexture(this.#badgeTexture)
				this.#badgeTexture = null
			}
		}

		this.#map = null
		this.#gl = null
	}

	#muteFallbackStyleLayers(map: MapLibreMap): void {
		for (const layerID of this.#mutedLayerIDs) {
			if (!map.getLayer(layerID)) continue

			if (!this.#savedVisibilities.has(layerID)) {
				const prior = map.getLayoutProperty(layerID, "visibility")
				this.#savedVisibilities.set(layerID, prior === "visible" || prior === "none" ? prior : undefined)
			}

			map.setLayoutProperty(layerID, "visibility", "none")
		}
	}

	#restoreFallbackStyleLayers(map: MapLibreMap): void {
		for (const [layerID, prior] of this.#savedVisibilities) {
			if (map.getLayer(layerID)) {
				map.setLayoutProperty(layerID, "visibility", prior ?? "visible")
			}
		}

		this.#savedVisibilities.clear()
	}

	#createRibbonVAO(
		gl: WebGL2RenderingContext,
		program: SceneProgram,
		vbo: WebGLBuffer,
		ibo: WebGLBuffer
	): WebGLVertexArrayObject {
		const vao = gl.createVertexArray()!
		gl.bindVertexArray(vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)

		const pos = program.attributes.get("a_pos") ?? -1
		const across = program.attributes.get("a_across") ?? -1
		const color = program.attributes.get("a_color") ?? -1

		if (pos >= 0) {
			gl.enableVertexAttribArray(pos)
			gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, RIBBON_STRIDE, 0)
		}

		if (across >= 0) {
			gl.enableVertexAttribArray(across)
			gl.vertexAttribPointer(across, 1, gl.FLOAT, false, RIBBON_STRIDE, 8)
		}

		if (color >= 0) {
			gl.enableVertexAttribArray(color)
			gl.vertexAttribPointer(color, 4, gl.FLOAT, false, RIBBON_STRIDE, 12)
		}

		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bindVertexArray(null)

		return vao
	}

	#createIconVAO(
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

		if (pos >= 0) {
			gl.enableVertexAttribArray(pos)
			gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, ICON_STRIDE, 0)
		}

		if (uv >= 0) {
			gl.enableVertexAttribArray(uv)
			gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, ICON_STRIDE, 8)
		}

		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bindVertexArray(null)

		return vao
	}

	#ensurePrograms(gl: WebGL2RenderingContext, shaderData: CustomRenderMethodInput["shaderData"]): void {
		if (this.#variant === shaderData.variantName && this.#ribbonProgram && this.#iconProgram) return

		if (this.#ribbonProgram) {
			gl.deleteProgram(this.#ribbonProgram.program)
		}

		if (this.#iconProgram) {
			gl.deleteProgram(this.#iconProgram.program)
		}

		const ribbonProgram = linkBikeProgram(gl, {
			label: "bike-lanes-ribbon",
			vertexPrelude: shaderData.vertexShaderPrelude,
			define: shaderData.define,
			vertexBody: RIBBON_VERTEX_SHADER,
			fragment: RIBBON_FRAGMENT_SHADER,
			uniformNames: RIBBON_UNIFORMS,
			attributeNames: RIBBON_ATTRIBUTES,
		})

		const iconProgram = linkBikeProgram(gl, {
			label: "bike-lanes-icon",
			vertexPrelude: shaderData.vertexShaderPrelude,
			define: shaderData.define,
			vertexBody: ICON_VERTEX_SHADER,
			fragment: ICON_FRAGMENT_SHADER,
			uniformNames: ICON_UNIFORMS,
			attributeNames: ICON_ATTRIBUTES,
		})

		this.#ribbonProgram = ribbonProgram
		this.#iconProgram = iconProgram
		this.#variant = shaderData.variantName

		for (const tile of this.#tiles.values()) {
			gl.deleteVertexArray(tile.ribbon.vao)
			tile.ribbon.vao = this.#createRibbonVAO(gl, ribbonProgram, tile.ribbon.vbo, tile.ribbon.ibo)
			gl.deleteVertexArray(tile.icon.vao)
			tile.icon.vao = this.#createIconVAO(gl, iconProgram, tile.icon.vbo, tile.icon.ibo)
		}
	}

	#visibleTiles(allowFadeOut = false): Array<[number, number, number]> {
		const map = this.#map

		if (!map || (!allowFadeOut && map.getZoom() < this.#asphaltStart - ASPHALT_ZOOM_HYSTERESIS)) return []

		const seen = new Set<string>()
		const tiles: Array<[number, number, number]> = []

		for (const id of map.coveringTiles({
			tileSize: 256,
			minzoom: BIKE_LANE_TILE_ZOOM,
			maxzoom: BIKE_LANE_TILE_ZOOM,
		})) {
			const { x, y, z } = id.canonical

			if (z !== BIKE_LANE_TILE_ZOOM) continue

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
		kind: "ribbon" | "icon",
		rawVertices: readonly number[],
		rawIndices: readonly number[]
	): UploadedMesh {
		const vertices = new Float32Array(rawVertices)
		const indices = new Uint32Array(rawIndices)

		const vbo = gl.createBuffer()!
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
		gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)

		const ibo = gl.createBuffer()!
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)

		const vao =
			kind === "ribbon" && this.#ribbonProgram
				? this.#createRibbonVAO(gl, this.#ribbonProgram, vbo, ibo)
				: kind === "icon" && this.#iconProgram
					? this.#createIconVAO(gl, this.#iconProgram, vbo, ibo)
					: gl.createVertexArray()!

		return {
			vbo,
			ibo,
			vao,
			indexCount: indices.length,
			bytes: vertices.byteLength + indices.byteLength,
		}
	}

	#stageMissing(map: MapLibreMap, roadsSource: string, missingKeys: ReadonlySet<number>): Map<number, StagedBikeTile> {
		const allRoadFeatures = queryCachedRoadsFeatures(map, roadsSource)
		const features = queryCachedBikeLaneFeatures(map, roadsSource)
		const scale = 2 ** BIKE_LANE_TILE_ZOOM
		const carriagewayByTile = new Map<number, RoadCarriagewayIndex>()
		const staged = new Map<number, StagedBikeTile>()
		const wantBridge = this.#pass === "bridge"

		for (const feature of features) {
			if (Boolean(feature.properties["is_bridge"]) !== wantBridge) continue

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
				const [midMX, midMY] = mercatorWorld((first[0]! + last[0]!) * 0.5, (first[1]! + last[1]!) * 0.5)
				const ownerX = Math.floor(midMX * scale)
				const ownerY = Math.floor(midMY * scale)
				const key = tileKey(ownerX, ownerY)

				if (!missingKeys.has(key)) continue

				const latScale = bikeLaneLatitudeScale(BIKE_LANE_TILE_ZOOM, ownerY)
				const specs = bikeLaneSpecs(feature.properties, latScale)

				if (!specs.length) continue

				let tile = staged.get(key)

				if (!tile) {
					tile = {
						seen: new Set(),
						ribbonVertices: [],
						ribbonIndices: [],
						iconVertices: [],
						iconIndices: [],
					}

					staged.set(key, tile)
				}

				const sideSig = specs.map((s) => `${s.sideSign}:${s.isTrack ? 1 : 0}`).join(",")
				const dedupeKey = canonicalBikeKey(first, last, sideSig)

				if (tile.seen.has(dedupeKey)) continue
				tile.seen.add(dedupeKey)

				const tilePts = line.map((coord): readonly [number, number] => {
					const [mx, my] = mercatorWorld(coord[0]!, coord[1]!)

					return [(mx * scale - ownerX) * BIKE_LANE_TILE_EXTENT, (my * scale - ownerY) * BIKE_LANE_TILE_EXTENT]
				})

				const unitMeters = tileUnitMeters(BIKE_LANE_TILE_ZOOM, ownerY, BIKE_LANE_TILE_EXTENT)
				let index = carriagewayByTile.get(key)

				if (!index) {
					index = buildRoadCarriagewayIndex(allRoadFeatures, {
						z: BIKE_LANE_TILE_ZOOM,
						tx: ownerX,
						ty: ownerY,
						extent: BIKE_LANE_TILE_EXTENT,
						unitMeters,
						pass: this.#pass,
					})

					carriagewayByTile.set(key, index)
				}

				const endpointTrims = index.endpointTrimMeters(tilePts)
				appendBikeLaneMarkings(tilePts, unitMeters, specs, latScale, tile, endpointTrims)
			}
		}

		return staged
	}

	#syncMissingTiles(): void {
		const map = this.#map
		const gl = this.#gl

		if (!map || !gl || !map.getLayer(this.id)) return

		this.#muteFallbackStyleLayers(map)

		try {
			if (map.getLayoutProperty(this.id, "visibility") === "none") return
		} catch {
			// Continue when layer layout lookup is unavailable during teardown.
		}

		const roadsSource = resolveRoadsSourceID(map)

		if (map.getZoom() < this.#asphaltStart - ASPHALT_ZOOM_HYSTERESIS || !roadsSource) return

		const rev = this.#sourceRevision
		const visible = this.#visibleTiles()
		const missingKeys = new Set<number>()
		const missingCoords = new Map<number, readonly [number, number]>()

		for (const [x, y] of visible) {
			const key = tileKey(x, y)

			if (!this.#tiles.has(key) && this.#emptyAtRev.get(key) !== rev) {
				missingKeys.add(key)
				missingCoords.set(key, [x, y])
			}
		}

		if (!missingKeys.size) return

		const staged = this.#stageMissing(map, roadsSource, missingKeys)
		let uploaded = false

		for (const [key, [tx, ty]] of missingCoords) {
			const built = staged.get(key)

			if (!built || !built.ribbonIndices.length) {
				this.#emptyAtRev.set(key, rev)

				continue
			}

			this.#emptyAtRev.delete(key)
			const ribbon = this.#uploadMesh(gl, "ribbon", built.ribbonVertices, built.ribbonIndices)
			const icon = this.#uploadMesh(gl, "icon", built.iconVertices, built.iconIndices)
			const bytes = ribbon.bytes + icon.bytes

			this.#tiles.set(key, {
				key,
				x: tx,
				y: ty,
				ribbon,
				icon,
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

	#releaseTile(gl: WebGL2RenderingContext, tile: ResidentBikeTile): void {
		gl.deleteVertexArray(tile.ribbon.vao)
		gl.deleteBuffer(tile.ribbon.vbo)
		gl.deleteBuffer(tile.ribbon.ibo)
		gl.deleteVertexArray(tile.icon.vao)
		gl.deleteBuffer(tile.icon.vbo)
		gl.deleteBuffer(tile.icon.ibo)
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
		if (this.#gpuBytes <= BIKE_LANE_GPU_BUDGET_BYTES) return

		const candidates = [...this.#tiles.values()]
			.filter((tile) => tile.lastDrawn !== this.#frame)
			.toSorted((a, b) => a.lastDrawn - b.lastDrawn)

		for (const tile of candidates) {
			if (this.#gpuBytes <= BIKE_LANE_GPU_BUDGET_BYTES) break
			this.#releaseTile(gl, tile)
			this.#tiles.delete(tile.key)
		}
	}

	render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput): void {
		if (!(gl instanceof WebGL2RenderingContext) || !this.#map) return

		const zoom = this.#map.getZoom()

		const fade = this.#fadeTransition.sample(zoom, performance.now(), {
			threshold: this.#asphaltStart,
			hysteresis: ASPHALT_ZOOM_HYSTERESIS,
			durationMs: DEFAULT_THRESHOLD_TRANSITION_MS,
		})

		const opacity = fade.weight

		if (opacity <= MIN_DRAW_OPACITY) return

		this.#frame++
		const hadPrograms = this.#ribbonProgram !== null && this.#iconProgram !== null
		this.#ensurePrograms(gl, args.shaderData)
		const ribbonProgram = this.#ribbonProgram!
		const iconProgram = this.#iconProgram!

		if (!hadPrograms && this.#tiles.size) {
			for (const tile of this.#tiles.values()) {
				gl.deleteVertexArray(tile.ribbon.vao)
				tile.ribbon.vao = this.#createRibbonVAO(gl, ribbonProgram, tile.ribbon.vbo, tile.ribbon.ibo)
				gl.deleteVertexArray(tile.icon.vao)
				tile.icon.vao = this.#createIconVAO(gl, iconProgram, tile.icon.vbo, tile.icon.ibo)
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

		gl.disable(gl.DEPTH_TEST)
		gl.depthMask(false)
		gl.disable(gl.CULL_FACE)
		gl.enable(gl.BLEND)
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

		const drawList: Array<{
			readonly tile: ResidentBikeTile
			readonly data: ReturnType<CustomRenderMethodInput["getProjectionData"]>
		}> = []

		for (const [x, y, wrap] of visible) {
			const tile = this.#tiles.get(tileKey(x, y))

			if (!tile) continue

			tile.lastDrawn = this.#frame

			const data = args.getProjectionData({
				tileID: { wrap, canonical: { x, y, z: BIKE_LANE_TILE_ZOOM } },
				applyGlobeMatrix: true,
			})

			if (isTileBehindGlobeHorizon(x, y, BIKE_LANE_TILE_ZOOM, data.clippingPlane, data.projectionTransition)) {
				continue
			}

			drawList.push({ tile, data })
		}

		if (!drawList.length) {
			this.#evict(gl)

			return
		}

		// Pass 1: green bike lane pavement bands and white inner stripes.
		gl.useProgram(ribbonProgram.program)
		const ribbonUniform = (name: string) => ribbonProgram.uniforms.get(name) ?? null
		gl.uniform1f(ribbonUniform("u_opacity"), opacity)

		gl.uniform4f(
			ribbonUniform("u_color_override"),
			this.#colorOverride[0],
			this.#colorOverride[1],
			this.#colorOverride[2],
			this.#colorOverride[3]
		)

		for (const { tile, data } of drawList) {
			this.#mainMatrix.set(data.mainMatrix)
			this.#fallbackMatrix.set(data.fallbackMatrix)
			gl.uniformMatrix4fv(ribbonUniform("u_projection_matrix"), false, this.#mainMatrix)
			gl.uniform4fv(ribbonUniform("u_projection_tile_mercator_coords"), data.tileMercatorCoords)
			gl.uniform4fv(ribbonUniform("u_projection_clipping_plane"), data.clippingPlane)
			gl.uniform1f(ribbonUniform("u_projection_transition"), data.projectionTransition)
			gl.uniformMatrix4fv(ribbonUniform("u_projection_fallback_matrix"), false, this.#fallbackMatrix)

			gl.bindVertexArray(tile.ribbon.vao)
			gl.drawElements(gl.TRIANGLES, tile.ribbon.indexCount, gl.UNSIGNED_INT, 0)
		}

		// Pass 2: circular bicycle pavement badges fade in at z20 above the painted bands.
		const iconOpacity = opacity * smoothstep(20, 20.4, zoom)

		if (this.#badgeTexture && iconOpacity > MIN_DRAW_OPACITY) {
			gl.useProgram(iconProgram.program)
			const iconUniform = (name: string) => iconProgram.uniforms.get(name) ?? null
			gl.uniform1f(iconUniform("u_opacity"), iconOpacity)
			gl.activeTexture(gl.TEXTURE0)
			gl.bindTexture(gl.TEXTURE_2D, this.#badgeTexture)
			gl.uniform1i(iconUniform("u_badge"), 0)

			for (const { tile, data } of drawList) {
				if (!tile.icon.indexCount) continue

				this.#mainMatrix.set(data.mainMatrix)
				this.#fallbackMatrix.set(data.fallbackMatrix)
				gl.uniformMatrix4fv(iconUniform("u_projection_matrix"), false, this.#mainMatrix)
				gl.uniform4fv(iconUniform("u_projection_tile_mercator_coords"), data.tileMercatorCoords)
				gl.uniform4fv(iconUniform("u_projection_clipping_plane"), data.clippingPlane)
				gl.uniform1f(iconUniform("u_projection_transition"), data.projectionTransition)
				gl.uniformMatrix4fv(iconUniform("u_projection_fallback_matrix"), false, this.#fallbackMatrix)

				gl.bindVertexArray(tile.icon.vao)
				gl.drawElements(gl.TRIANGLES, tile.icon.indexCount, gl.UNSIGNED_INT, 0)
			}

			gl.bindTexture(gl.TEXTURE_2D, null)
		}

		gl.bindVertexArray(null)
		this.#evict(gl)

		if (fade.animating) {
			this.#map.triggerRepaint()
		}
	}
}
