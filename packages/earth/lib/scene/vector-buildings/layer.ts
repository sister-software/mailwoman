// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A MapLibre custom WebGL2 layer that extrudes vector-tile `buildings` polygons into opaque
 *   depth-writing GPU geometry with IGN screen-door zoom dissolves and camera-proximity fades.
 *
 *   Replaces MapLibre's alpha-blended `fill-extrusion` layer when compact `MWB2`
 *   building tiles are not active, eliminating translucent see-through walls
 *   while preserving district, commercial, and tagged facade/roof colors.
 */

import { BUILDING_MODELED_STATE } from "@mailwoman/cartographer/base/buildings"
import { MailwomanBaseTileSetID, MailwomanBuildingsTileSetID } from "@mailwoman/cartographer/base/theme"
import landmarkList from "@mailwoman/structures/data/landmarks.json" with { type: "json" }
import { type Landmark, landmarkCovering } from "@mailwoman/structures/landmarks"
import type {
	CustomLayerInterface,
	CustomRenderMethodInput,
	DataDrivenPropertyValueSpecification,
	Map as MapLibreMap,
	MapSourceDataEvent,
} from "maplibre-gl"

import { IGN_DITHER_GLSL, MIN_DRAW_OPACITY, zoomFadeOpacity } from "../dither.ts"
import { cameraMercatorPosition, mercatorWorld, tileUnitMeters } from "../mercator-world.ts"
import { resolveBuildingColors, triangulatePolygon } from "./triangulate.ts"

/**
 * The layer's id in the MapLibre style.
 */
export const VECTOR_BUILDINGS_LAYER_ID = "vector-buildings"

/**
 * Lowest map zoom at which extruded vector buildings begin rising and dissolving in.
 */
const BUILDING_MIN_ZOOM = 11

/**
 * Zoom at which extruded buildings reach full height.
 */
const BUILDING_POP_END_ZOOM = 12

/**
 * Zoom at which extruded buildings reach full screen-door opacity.
 */
const BUILDING_FADE_END_ZOOM = 12.4

/**
 * Minimum vector tile zoom bucketed by the layer.
 */
const MIN_TILE_ZOOM = 12

/**
 * Maximum vector tile zoom emitted by the basemap and Overture building archives.
 */
const MAX_TILE_ZOOM = 15

/**
 * Tile coordinate extent expected by MapLibre's 3D tile projection.
 */
const BUILDING_TILE_EXTENT = 8192

/**
 * Default height in meters for a building without a `height` tag.
 */
const DEFAULT_BUILDING_HEIGHT = 10

/**
 * Minimum extruded building thickness in meters.
 * Thinner extrusions collapse to zero-height slivers.
 */
const MIN_EXTRUDED_HEIGHT_METERS = 0.05

/**
 * Minimum vertex count required for a closed polygon ring.
 */
const MIN_RING_VERTICES = 3

/**
 * Minimum horizontal wall edge length in tile-extent units to avoid degenerate wall normals.
 */
const MIN_WALL_SEGMENT_UNITS = 1e-4

/**
 * GPU memory budget for resident vector-building tile meshes before off-screen tiles evict LRU.
 */
const BUILDING_GPU_BUDGET_BYTES = 36 * 1024 * 1024

/**
 * Interleaved float count per building vertex: tile x/y, altitude (m), normal (3), linear RGB (3).
 */
const VERTEX_FLOATS = 9

const VERTEX_STRIDE = VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT

const LANDMARKS = landmarkList as Landmark[]

interface VectorBuildingsStats {
	tilesResident: number
	buildingsResident: number
	trianglesDrawn: number
	gpuBytes: number
	tileZoom: number
	opacity: number
}

const PROJECTION_UNIFORMS = [
	"u_projection_matrix",
	"u_projection_tile_mercator_coords",
	"u_projection_clipping_plane",
	"u_projection_transition",
	"u_projection_fallback_matrix",
] as const

const BUILDING_UNIFORMS = [
	...PROJECTION_UNIFORMS,
	"u_unit_meters",
	"u_camera_tile",
	"u_height_scale",
	"u_opacity",
] as const

const BUILDING_ATTRIBUTES = ["a_pos", "a_normal", "a_color"] as const

const BUILDING_VERTEX_SHADER = `
in vec3 a_pos;
in vec3 a_normal;
in vec3 a_color;

uniform float u_unit_meters;
uniform vec3 u_camera_tile;
uniform float u_height_scale;
uniform float u_opacity;

out vec3 v_color;
out float v_opacity;

void main() {
	float altM = a_pos.z * u_height_scale;
	gl_Position = projectTileFor3D(a_pos.xy, altM);

	if (a_normal.z > 0.5) {
		v_color = min(a_color * 1.03, vec3(1.0));
	} else {
		vec2 wallN = normalize(a_normal.xy + vec2(1e-6));
		// Soft north-west directional light plus gentle ground-level ambient darkening.
		float sun = 0.78 + 0.22 * abs(dot(wallN, normalize(vec2(-0.55, -0.83))));
		float groundAO = mix(0.88, 1.0, smoothstep(0.0, 24.0, altM));
		v_color = a_color * sun * groundAO;
	}

	// Mario Odyssey camera-proximity screen-door dissolve when flying close to tall facades.
	vec3 toCamM = vec3((a_pos.xy - u_camera_tile.xy) * u_unit_meters, altM - u_camera_tile.z);
	float camFade = smoothstep(3.0, 14.0, length(toCamM));
	v_opacity = u_opacity * camFade;
}
`

const BUILDING_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec3 v_color;
in float v_opacity;
out vec4 fragColor;

${IGN_DITHER_GLSL}

void main() {
	screenDoorDiscard(v_opacity);
	fragColor = vec4(v_color, 1.0);
}
`

interface BuildingProgram {
	program: WebGLProgram
	uniforms: Map<string, WebGLUniformLocation | null>
	attributes: Map<string, number>
}

interface ResidentBuildingTile {
	key: number
	x: number
	y: number
	zoom: number
	vbo: WebGLBuffer
	ibo: WebGLBuffer
	vao: WebGLVertexArrayObject
	indexCount: number
	buildingCount: number
	bytes: number
	unitMeters: number
	lastDrawn: number
}

interface StagedTileMesh {
	seen: Set<string>
	vertices: number[]
	indices: number[]
	buildingCount: number
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type)!
	gl.shaderSource(shader, source)
	gl.compileShader(shader)

	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		throw new Error(`vector building shader failed to compile: ${gl.getShaderInfoLog(shader)}`)
	}

	return shader
}

function linkProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): BuildingProgram {
	const program = gl.createProgram()!
	gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, vertex))
	gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, fragment))
	gl.linkProgram(program)

	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(`vector building shader failed to link: ${gl.getProgramInfoLog(program)}`)
	}

	return {
		program,
		uniforms: new Map(BUILDING_UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])),
		attributes: new Map(BUILDING_ATTRIBUTES.map((name) => [name, gl.getAttribLocation(program, name)])),
	}
}

function activeTileZoomFor(zoom: number): number {
	return Math.min(MAX_TILE_ZOOM, Math.max(MIN_TILE_ZOOM, Math.floor(zoom)))
}

function tileKey(x: number, y: number, zoom: number): number {
	return x * 2 ** zoom + y
}

interface ExtrudedPolygonInput {
	readonly rings: ReadonlyArray<ReadonlyArray<readonly number[]>>
	readonly tx: number
	readonly ty: number
	readonly scale: number
	readonly baseM: number
	readonly topM: number
	readonly wallRGB: readonly [number, number, number]
	readonly roofRGB: readonly [number, number, number]
}

function appendExtrudedPolygon(mesh: StagedTileMesh, input: ExtrudedPolygonInput): void {
	const { rings, tx, ty, scale, baseM, topM, wallRGB, roofRGB } = input
	const coords: number[] = []
	const holeStarts: number[] = []
	const ringStarts: number[] = []
	const ringLengths: number[] = []

	for (let r = 0; r < rings.length; r++) {
		const ring = rings[r]!

		if (ring.length < MIN_RING_VERTICES) continue
		const startVert = coords.length / 2

		if (r > 0) {
			holeStarts.push(startVert)
		}

		ringStarts.push(startVert)
		// Drop repeated closing vertex if present.
		const last = ring.at(-1)!
		const first = ring[0]!

		const count =
			ring.length > MIN_RING_VERTICES && last[0] === first[0] && last[1] === first[1] ? ring.length - 1 : ring.length

		for (let i = 0; i < count; i++) {
			const pt = ring[i]!
			const [mx, my] = mercatorWorld(pt[0]!, pt[1]!)
			coords.push((mx * scale - tx) * BUILDING_TILE_EXTENT, (my * scale - ty) * BUILDING_TILE_EXTENT)
		}

		ringLengths.push(count)
	}

	if (!ringLengths.length || ringLengths[0]! < MIN_RING_VERTICES) return

	const verts = mesh.vertices
	const indices = mesh.indices

	// 1. Extrude vertical wall quads around the outer ring and any interior courtyard holes.
	for (let r = 0; r < ringStarts.length; r++) {
		const start = ringStarts[r]!
		const len = ringLengths[r]!

		for (let i = 0; i < len; i++) {
			const j = (i + 1) % len
			const x0 = coords[(start + i) * 2]!
			const y0 = coords[(start + i) * 2 + 1]!
			const x1 = coords[(start + j) * 2]!
			const y1 = coords[(start + j) * 2 + 1]!
			const dx = x1 - x0
			const dy = y1 - y0
			const segLen = Math.hypot(dx, dy)

			if (segLen < MIN_WALL_SEGMENT_UNITS) continue
			const nx = dy / segLen
			const ny = -dx / segLen
			const baseIdx = verts.length / VERTEX_FLOATS

			verts.push(
				x0,
				y0,
				baseM,
				nx,
				ny,
				0,
				wallRGB[0],
				wallRGB[1],
				wallRGB[2],
				x1,
				y1,
				baseM,
				nx,
				ny,
				0,
				wallRGB[0],
				wallRGB[1],
				wallRGB[2],
				x1,
				y1,
				topM,
				nx,
				ny,
				0,
				wallRGB[0],
				wallRGB[1],
				wallRGB[2],
				x0,
				y0,
				topM,
				nx,
				ny,
				0,
				wallRGB[0],
				wallRGB[1],
				wallRGB[2]
			)

			indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3)
		}
	}

	// 2. Triangulate flat roof polygon (preserving interior courtyard holes).
	const roofTris = triangulatePolygon(coords, holeStarts)

	if (!roofTris.length) return

	const roofBaseIdx = verts.length / VERTEX_FLOATS
	const totalVerts = coords.length / 2

	for (let v = 0; v < totalVerts; v++) {
		verts.push(coords[v * 2]!, coords[v * 2 + 1]!, topM, 0, 0, 1, roofRGB[0], roofRGB[1], roofRGB[2])
	}

	for (const triIdx of roofTris) {
		indices.push(roofBaseIdx + triIdx)
	}
}

/**
 * Custom WebGL2 MapLibre layer rendering opaque extruded vector buildings with IGN screen-door dithering.
 */
export class VectorBuildingsLayer implements CustomLayerInterface {
	readonly id = VECTOR_BUILDINGS_LAYER_ID
	readonly type = "custom"
	readonly renderingMode = "3d"

	readonly stats: VectorBuildingsStats = {
		tilesResident: 0,
		buildingsResident: 0,
		trianglesDrawn: 0,
		gpuBytes: 0,
		tileZoom: 0,
		opacity: 0,
	}

	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#variant = ""
	#program: BuildingProgram | null = null
	#tiles = new Map<number, ResidentBuildingTile>()
	#empty = new Set<number>()
	#activeSourceID: string | null = null
	#activeTileZoom = 0
	#frame = 0
	#syncFrame = 0
	#hiddenLayers = new Map<string, DataDrivenPropertyValueSpecification<number> | undefined>()

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#map = map
		this.#gl = gl
		map.on("sourcedata", this.#onSourceData)
		map.on("styledata", this.#onStyleData)
		map.on("moveend", this.#onMoveEnd)

		map.on("idle", this.#onIdle)
		;(globalThis as { __mailwomanVectorBuildings?: VectorBuildingsStats }).__mailwomanVectorBuildings = this.stats
		this.#scheduleSync(false)
	}

	onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		cancelAnimationFrame(this.#syncFrame)
		map.off("sourcedata", this.#onSourceData)
		map.off("styledata", this.#onStyleData)
		map.off("moveend", this.#onMoveEnd)
		map.off("idle", this.#onIdle)

		for (const [layerID, opacity] of this.#hiddenLayers) {
			if (map.getLayer(layerID)) {
				map.setPaintProperty(layerID, "fill-extrusion-opacity", opacity)
			}
		}

		this.#hiddenLayers.clear()
		this.#clearTiles(gl)

		if (this.#program) {
			gl.deleteProgram(this.#program.program)
			this.#program = null
		}

		this.#map = null
		this.#gl = null
	}

	#createTileVAO(
		gl: WebGL2RenderingContext,
		program: BuildingProgram,
		vbo: WebGLBuffer,
		ibo: WebGLBuffer
	): WebGLVertexArrayObject {
		const vao = gl.createVertexArray()!
		gl.bindVertexArray(vao)
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)

		const pos = program.attributes.get("a_pos") ?? -1
		const norm = program.attributes.get("a_normal") ?? -1
		const col = program.attributes.get("a_color") ?? -1

		if (pos >= 0) {
			gl.enableVertexAttribArray(pos)
			gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, VERTEX_STRIDE, 0)
		}

		if (norm >= 0) {
			gl.enableVertexAttribArray(norm)
			gl.vertexAttribPointer(norm, 3, gl.FLOAT, false, VERTEX_STRIDE, 12)
		}

		if (col >= 0) {
			gl.enableVertexAttribArray(col)
			gl.vertexAttribPointer(col, 3, gl.FLOAT, false, VERTEX_STRIDE, 24)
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

		const prelude = `#version 300 es\n${shaderData.vertexShaderPrelude}\n${shaderData.define}\n`
		const program = linkProgram(gl, prelude + BUILDING_VERTEX_SHADER, BUILDING_FRAGMENT_SHADER)
		this.#program = program
		this.#variant = shaderData.variantName

		for (const tile of this.#tiles.values()) {
			gl.deleteVertexArray(tile.vao)
			tile.vao = this.#createTileVAO(gl, program, tile.vbo, tile.ibo)
		}
	}

	#resolveSourceID(map: MapLibreMap): string | null {
		if (map.getSource(MailwomanBuildingsTileSetID)) return MailwomanBuildingsTileSetID

		if (map.getSource(MailwomanBaseTileSetID)) return MailwomanBaseTileSetID

		return null
	}

	#muteExtrudedBuildingLayers(map: MapLibreMap): void {
		for (const styleLayer of map.getStyle().layers) {
			if (
				styleLayer.type === "fill-extrusion" &&
				"source-layer" in styleLayer &&
				styleLayer["source-layer"] === "buildings"
			) {
				const current = map.getPaintProperty(styleLayer.id, "fill-extrusion-opacity") as
					| DataDrivenPropertyValueSpecification<number>
					| undefined

				if (current !== 0) {
					if (!this.#hiddenLayers.has(styleLayer.id)) {
						this.#hiddenLayers.set(styleLayer.id, current)
					}

					// Zero opacity skips fill-extrusion rendering while keeping the vector tile source active.
					map.setPaintProperty(styleLayer.id, "fill-extrusion-opacity", 0)
				}
			}
		}
	}

	#visibleTiles(tileZoom: number): Array<[number, number, number]> {
		const map = this.#map

		if (!map || map.getZoom() < BUILDING_MIN_ZOOM) return []

		const seen = new Set<string>()
		const tiles: Array<[number, number, number]> = []

		for (const id of map.coveringTiles({ tileSize: 256, minzoom: tileZoom, maxzoom: tileZoom })) {
			const { x, y, z } = id.canonical

			if (z !== tileZoom) continue
			const key = `${x}/${y}/${id.wrap}`

			if (seen.has(key)) continue
			seen.add(key)
			tiles.push([x, y, id.wrap])
		}

		return tiles
	}

	#onSourceData = (event: MapSourceDataEvent): void => {
		const map = this.#map

		if (!map) return
		const sourceID = this.#resolveSourceID(map)

		if (!sourceID || event.sourceId !== sourceID) return

		if (event.isSourceLoaded) {
			this.#scheduleSync(false)
		}
	}

	#onStyleData = (): void => {
		this.#scheduleSync(false)
	}

	#onMoveEnd = (): void => {
		this.#scheduleSync(false)
	}

	#onIdle = (): void => {
		this.#scheduleSync(true)
	}

	#scheduleSync(settled: boolean): void {
		if (this.#syncFrame) return

		this.#syncFrame = requestAnimationFrame(() => {
			this.#syncFrame = 0
			this.#syncMissingTiles(settled)
		})
	}

	#syncMissingTiles(settled: boolean): void {
		const map = this.#map
		const gl = this.#gl

		if (!map || !gl || !map.isStyleLoaded()) return

		this.#muteExtrudedBuildingLayers(map)

		const sourceID = this.#resolveSourceID(map)
		const zoom = map.getZoom()

		if (!sourceID || zoom < BUILDING_MIN_ZOOM) return

		const tileZoom = activeTileZoomFor(zoom)

		if (sourceID !== this.#activeSourceID || tileZoom !== this.#activeTileZoom) {
			this.#clearTiles(gl)
			this.#empty.clear()
			this.#activeSourceID = sourceID
			this.#activeTileZoom = tileZoom
			this.stats.tileZoom = tileZoom
		}

		const visible = this.#visibleTiles(tileZoom)
		const missing = new Map<number, [number, number]>()

		for (const [x, y] of visible) {
			const key = tileKey(x, y, tileZoom)

			if (!this.#tiles.has(key) && !this.#empty.has(key)) {
				missing.set(key, [x, y])
			}
		}

		if (!missing.size) return

		const scale = 2 ** tileZoom
		const features = map.querySourceFeatures(sourceID, { sourceLayer: "buildings" })
		const staged = new Map<number, StagedTileMesh>()

		for (const feature of features) {
			const geom = feature.geometry

			if (geom.type !== "Polygon" && geom.type !== "MultiPolygon") continue

			if (feature.id != null) {
				const state = map.getFeatureState({ source: sourceID, sourceLayer: "buildings", id: feature.id }) as Record<
					string,
					unknown
				>

				if (state[BUILDING_MODELED_STATE]) continue
			}

			const props = feature.properties
			const baseRaw = Number(props["min_height"])
			const baseM = Number.isFinite(baseRaw) && baseRaw > 0 ? baseRaw : 0
			const heightRaw = Number(props["height"])
			const topM = Number.isFinite(heightRaw) && heightRaw > 0 ? heightRaw : baseM + DEFAULT_BUILDING_HEIGHT

			if (topM <= baseM + MIN_EXTRUDED_HEIGHT_METERS) continue

			const polygons: ReadonlyArray<ReadonlyArray<ReadonlyArray<readonly number[]>>> =
				geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates

			const { wall, roof } = resolveBuildingColors(props)

			for (const poly of polygons) {
				const outer = poly[0]

				if (!outer || outer.length < MIN_RING_VERTICES) continue
				let sumLon = 0
				let sumLat = 0
				const n = outer.length > 1 ? outer.length - 1 : outer.length

				for (let i = 0; i < n; i++) {
					sumLon += outer[i]![0]!
					sumLat += outer[i]![1]!
				}

				const cLon = sumLon / n
				const cLat = sumLat / n

				if (landmarkCovering(LANDMARKS, cLon, cLat)) continue

				const [mx, my] = mercatorWorld(cLon, cLat)
				const tx = Math.floor(mx * scale)
				const ty = Math.floor(my * scale)
				const key = tileKey(tx, ty, tileZoom)

				if (!missing.has(key)) continue

				let bucket = staged.get(key)

				if (!bucket) {
					bucket = { seen: new Set<string>(), vertices: [], indices: [], buildingCount: 0 }
					staged.set(key, bucket)
				}

				const dedup = `${String(feature.id ?? "")}:${Math.round(cLon * 1e6)}:${Math.round(cLat * 1e6)}:${Math.round(baseM * 10)}:${Math.round(topM * 10)}`

				if (bucket.seen.has(dedup)) continue
				bucket.seen.add(dedup)

				bucket.buildingCount++

				appendExtrudedPolygon(bucket, {
					rings: poly,
					tx,
					ty,
					scale,
					baseM,
					topM,
					wallRGB: wall,
					roofRGB: roof,
				})
			}
		}

		let uploaded = false

		for (const [key, [x, y]] of missing) {
			const bucket = staged.get(key)

			if (!bucket || !bucket.indices.length) {
				if (settled && map.areTilesLoaded()) {
					this.#empty.add(key)
				}

				continue
			}

			this.#uploadTile(gl, key, x, y, tileZoom, bucket)
			uploaded = true
		}

		if (uploaded) {
			this.#evict(gl)
			map.triggerRepaint()
		}
	}

	#uploadTile(
		gl: WebGL2RenderingContext,
		key: number,
		x: number,
		y: number,
		zoom: number,
		bucket: StagedTileMesh
	): void {
		const vertexData = new Float32Array(bucket.vertices)
		const indexData = new Uint32Array(bucket.indices)

		const vbo = gl.createBuffer()!
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
		gl.bufferData(gl.ARRAY_BUFFER, vertexData, gl.STATIC_DRAW)

		const ibo = gl.createBuffer()!
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexData, gl.STATIC_DRAW)

		const vao = this.#program ? this.#createTileVAO(gl, this.#program, vbo, ibo) : gl.createVertexArray()!
		const bytes = vertexData.byteLength + indexData.byteLength

		this.#tiles.set(key, {
			key,
			x,
			y,
			zoom,
			vbo,
			ibo,
			vao,
			indexCount: indexData.length,
			buildingCount: bucket.buildingCount,
			bytes,
			unitMeters: tileUnitMeters(y, zoom, BUILDING_TILE_EXTENT),
			lastDrawn: this.#frame,
		})

		this.stats.tilesResident = this.#tiles.size
		this.stats.buildingsResident += bucket.buildingCount
		this.stats.gpuBytes += bytes
	}

	#releaseTile(gl: WebGL2RenderingContext, tile: ResidentBuildingTile): void {
		gl.deleteVertexArray(tile.vao)
		gl.deleteBuffer(tile.vbo)
		gl.deleteBuffer(tile.ibo)
		this.stats.buildingsResident -= tile.buildingCount
		this.stats.gpuBytes -= tile.bytes
	}

	#clearTiles(gl: WebGL2RenderingContext): void {
		for (const tile of this.#tiles.values()) {
			this.#releaseTile(gl, tile)
		}

		this.#tiles.clear()
		this.stats.tilesResident = 0
		this.stats.buildingsResident = 0
		this.stats.gpuBytes = 0
	}

	#evict(gl: WebGL2RenderingContext): void {
		if (this.stats.gpuBytes <= BUILDING_GPU_BUDGET_BYTES) return

		const candidates = [...this.#tiles.values()]
			.filter((tile) => tile.lastDrawn !== this.#frame)
			.toSorted((a, b) => a.lastDrawn - b.lastDrawn)

		for (const tile of candidates) {
			if (this.stats.gpuBytes <= BUILDING_GPU_BUDGET_BYTES) break
			this.#releaseTile(gl, tile)
			this.#tiles.delete(tile.key)
		}

		this.stats.tilesResident = this.#tiles.size
	}

	render(gl: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput): void {
		if (!(gl instanceof WebGL2RenderingContext) || !this.#map) return

		const zoom = this.#map.getZoom()
		const opacity = zoomFadeOpacity(zoom, BUILDING_MIN_ZOOM, BUILDING_FADE_END_ZOOM)
		const heightScale = zoomFadeOpacity(zoom, BUILDING_MIN_ZOOM, BUILDING_POP_END_ZOOM)
		this.stats.opacity = opacity
		this.stats.trianglesDrawn = 0

		if (zoom < BUILDING_MIN_ZOOM || opacity <= MIN_DRAW_OPACITY) return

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

		const tileZoom = activeTileZoomFor(zoom)

		if (tileZoom !== this.#activeTileZoom) {
			this.#scheduleSync(false)
		}

		const drawZoom = this.#activeTileZoom || tileZoom
		const visible = this.#visibleTiles(drawZoom)

		if (!visible.length) return

		let hasMissing = false

		for (const [x, y] of visible) {
			const key = tileKey(x, y, drawZoom)

			if (!this.#tiles.has(key) && !this.#empty.has(key)) {
				hasMissing = true

				break
			}
		}

		if (hasMissing) {
			this.#scheduleSync(false)
		}

		const cam = cameraMercatorPosition(this.#map, args.fov)
		const scale = 2 ** drawZoom

		gl.useProgram(program.program)
		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)
		gl.depthMask(true)
		gl.disable(gl.CULL_FACE)
		gl.disable(gl.BLEND)

		const uniform = (name: string) => program.uniforms.get(name) ?? null
		gl.uniform1f(uniform("u_height_scale"), heightScale)
		gl.uniform1f(uniform("u_opacity"), opacity)

		let trianglesDrawn = 0

		for (const [x, y, wrap] of visible) {
			const tile = this.#tiles.get(tileKey(x, y, drawZoom))

			if (!tile) continue

			tile.lastDrawn = this.#frame

			const data = args.getProjectionData({
				tileID: { wrap, canonical: { x, y, z: drawZoom } },
				applyGlobeMatrix: true,
			})

			gl.uniformMatrix4fv(uniform("u_projection_matrix"), false, Float32Array.from(data.mainMatrix))
			gl.uniform4fv(uniform("u_projection_tile_mercator_coords"), data.tileMercatorCoords)
			gl.uniform4fv(uniform("u_projection_clipping_plane"), data.clippingPlane)
			gl.uniform1f(uniform("u_projection_transition"), data.projectionTransition)
			gl.uniformMatrix4fv(uniform("u_projection_fallback_matrix"), false, Float32Array.from(data.fallbackMatrix))
			gl.uniform1f(uniform("u_unit_meters"), tile.unitMeters)

			const camTileX = (cam.x * scale - (x + wrap * scale)) * BUILDING_TILE_EXTENT
			const camTileY = (cam.y * scale - y) * BUILDING_TILE_EXTENT
			gl.uniform3f(uniform("u_camera_tile"), camTileX, camTileY, cam.altitudeMeters)

			gl.bindVertexArray(tile.vao)
			gl.drawElements(gl.TRIANGLES, tile.indexCount, gl.UNSIGNED_INT, 0)
			trianglesDrawn += tile.indexCount / 3
		}

		gl.bindVertexArray(null)
		this.stats.trianglesDrawn = trianglesDrawn
		this.#evict(gl)
	}
}
