// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A MapLibre custom WebGL2 layer that renders stylized multi-archetype trees.
 *
 *   Each z15 tile uploads static GPU instance buffers sorted by canopy prominence
 *   so zoom-in ramps density smoothly without re-allocating arrays.
 *   IGN screen-door dithering dissolves zoom emergence, low-to-high detail cross-fades,
 *   and camera-proximity occlusion in the opaque depth-writing pass.
 *
 *   Positions pass through MapLibre's 3D tile projection so every tree aligns with both Mercator
 *   and Globe projections and writes exact depth into the shared depth buffer.
 */

import {
	MailwomanBaseTileSetID,
	MailwomanNatureTileSetID,
	MailwomanTreesTileSetID,
} from "@mailwoman/cartographer/base/theme"
import { TreeLayers } from "@mailwoman/cartographer/base/trees"
import type {
	CustomLayerInterface,
	CustomRenderMethodInput,
	DataDrivenPropertyValueSpecification,
	Map as MapLibreMap,
	MapSourceDataEvent,
} from "maplibre-gl"

import { MIN_DRAW_OPACITY, TREE_MIN_ZOOM, treeRenderState, zoomFadeOpacity } from "../dither.ts"
import { cameraMercatorPosition, isTileBehindGlobeHorizon, mercatorWorld, tileUnitMeters } from "../mercator-world.ts"
import {
	buildTreeArchetypes,
	classifyTreeInstance,
	TREE_ARCHETYPE_COUNT,
	TREE_FOLIAGE_PALETTE,
	TREE_VERTEX_STRIDE,
	type TreeArchetypePair,
	type TreeDetailGeometry,
} from "./archetypes.ts"
import { linkTreeProgram, TREE_FRAGMENT_SHADER, TREE_VERTEX_SHADER } from "./shader.ts"

type TreeProgram = ReturnType<typeof linkTreeProgram>

/**
 * The layer's id in the MapLibre style.
 */
export const INSTANCED_TREES_LAYER_ID = "instanced-trees"

/**
 * The vector tile zoom that supplies `trees` points.
 */
const TREE_TILE_ZOOM = 15

/**
 * Tile coordinate extent expected by MapLibre's 3D tile projection.
 */
const TREE_TILE_EXTENT = 8192

const TREE_TILE_SCALE = 2 ** TREE_TILE_ZOOM
const MID_ZOOM_TREE_CULL_ZOOM = 14.8
const MID_ZOOM_TREE_RADIUS_METERS = 1500
const EARTH_CIRCUMFERENCE_METERS = 40_075_016.686

/**
 * GPU memory budget for resident tree instance buffers before off-screen tiles evict LRU.
 */
const TREE_GPU_BUDGET_BYTES = 16 * 1024 * 1024

/**
 * Floats per packed tree instance: tile x/y, crown diameter, height, yaw, palette index, shade, and lean.
 */
const INSTANCE_FLOATS = 8

const INSTANCE_STRIDE = INSTANCE_FLOATS * Float32Array.BYTES_PER_ELEMENT

/**
 * Diagnostics published on `globalThis.__mailwomanTrees3d` for profiling and verification.
 */
interface InstancedTreesStats {
	tilesResident: number
	treesResident: number
	treesDrawn: number
	trianglesDrawn: number
	gpuBytes: number
	density: number
	detailLowWeight: number
	detailHighWeight: number
}

/**
 * Camera pitch in degrees below which tree trunks collapse flat and canopies lower toward the ground.
 */
const TRUNK_COLLAPSE_MIN_PITCH = 8

/**
 * Camera pitch in degrees at which tree trunks reach full height underneath their canopies.
 */
const TRUNK_COLLAPSE_FULL_PITCH = 34

interface UploadedDetailMesh {
	vbo: WebGLBuffer
	ibo: WebGLBuffer
	indexCount: number
	triangleCount: number
}

interface UploadedArchetype {
	low: UploadedDetailMesh
	high: UploadedDetailMesh
}

interface TileArchetypeBatch {
	archetype: number
	instanceBuffer: WebGLBuffer
	lowVAO: WebGLVertexArrayObject
	highVAO: WebGLVertexArrayObject
	count: number
	bytes: number
}

interface ResidentTreeTile {
	key: number
	x: number
	y: number
	batches: TileArchetypeBatch[]
	treeCount: number
	bytes: number
	unitMeters: number
	lastDrawn: number
}

interface StagedTree {
	lx: number
	ly: number
	crown: number
	height: number
	yaw: number
	paletteIndex: number
	shadeJitter: number
	lean: number
	priority: number
}

function tileNumericKey(x: number, y: number): number {
	return x * TREE_TILE_SCALE + y
}

const PALETTE_UNIFORM_DATA = new Float32Array(TREE_FOLIAGE_PALETTE.flatMap(([r, g, b]) => [r, g, b]))

/**
 * Custom WebGL2 MapLibre layer rendering multi-archetype instanced trees.
 *
 * Uses dual-detail cross-fades and IGN screen-door dithering in the opaque depth-writing pass.
 */
export class InstancedTreesLayer implements CustomLayerInterface {
	readonly id = INSTANCED_TREES_LAYER_ID
	readonly type = "custom"
	readonly renderingMode = "3d"

	readonly stats: InstancedTreesStats = {
		tilesResident: 0,
		treesResident: 0,
		treesDrawn: 0,
		trianglesDrawn: 0,
		gpuBytes: 0,
		density: 0,
		detailLowWeight: 0,
		detailHighWeight: 0,
	}

	#archetypePairs: readonly TreeArchetypePair[] = buildTreeArchetypes()
	#meshes: UploadedArchetype[] = []
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#variant = ""
	#program: TreeProgram | null = null
	#tiles = new Map<number, ResidentTreeTile>()
	#emptyAtRev = new Map<number, number>()
	#sourceRevision = 0
	#settledRevision = -1
	#activeSourceID: string | null = null
	#frame = 0
	#syncFrame = 0
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)
	#hiddenTreeLayers = new Map<string, DataDrivenPropertyValueSpecification<number> | undefined>()

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#map = map
		this.#gl = gl

		this.#meshes = this.#archetypePairs.map((pair) => ({
			low: this.#uploadStaticMesh(gl, pair.low),
			high: this.#uploadStaticMesh(gl, pair.high),
		}))

		map.on("sourcedata", this.#onSourceData)
		map.on("styledata", this.#onStyleData)
		map.on("moveend", this.#onMoveEnd)

		map.on("idle", this.#onIdle)
		;(globalThis as { __mailwomanTrees3d?: InstancedTreesStats }).__mailwomanTrees3d = this.stats
		this.#hideExtrudedTreeLayers(map)
		this.#scheduleSync()
	}

	onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		cancelAnimationFrame(this.#syncFrame)
		map.off("sourcedata", this.#onSourceData)
		map.off("styledata", this.#onStyleData)
		map.off("moveend", this.#onMoveEnd)
		map.off("idle", this.#onIdle)

		for (const [layerID, opacity] of this.#hiddenTreeLayers) {
			if (map.getLayer(layerID)) {
				map.setPaintProperty(layerID, "fill-extrusion-opacity", opacity)
			}
		}

		this.#hiddenTreeLayers.clear()
		this.#clearTiles(gl)

		for (const mesh of this.#meshes) {
			gl.deleteBuffer(mesh.low.vbo)
			gl.deleteBuffer(mesh.low.ibo)
			gl.deleteBuffer(mesh.high.vbo)
			gl.deleteBuffer(mesh.high.ibo)
		}

		this.#meshes = []

		if (this.#program) {
			gl.deleteProgram(this.#program.program)
			this.#program = null
		}

		this.#map = null
		this.#gl = null
	}

	#uploadStaticMesh(gl: WebGL2RenderingContext, geom: TreeDetailGeometry): UploadedDetailMesh {
		const vbo = gl.createBuffer()!
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
		gl.bufferData(gl.ARRAY_BUFFER, geom.vertices, gl.STATIC_DRAW)

		const ibo = gl.createBuffer()!
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW)

		return { vbo, ibo, indexCount: geom.indices.length, triangleCount: geom.triangleCount }
	}

	#createBatchVAO(
		gl: WebGL2RenderingContext,
		program: TreeProgram,
		mesh: UploadedDetailMesh,
		instanceBuffer: WebGLBuffer
	): WebGLVertexArrayObject {
		const vao = gl.createVertexArray()!
		gl.bindVertexArray(vao)

		gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo)
		const pos = program.attributes.get("a_position") ?? -1
		const norm = program.attributes.get("a_normal") ?? -1
		const col = program.attributes.get("a_color") ?? -1

		if (pos >= 0) {
			gl.enableVertexAttribArray(pos)
			gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, TREE_VERTEX_STRIDE, 0)
		}

		if (norm >= 0) {
			gl.enableVertexAttribArray(norm)
			gl.vertexAttribPointer(norm, 3, gl.FLOAT, false, TREE_VERTEX_STRIDE, 12)
		}

		if (col >= 0) {
			gl.enableVertexAttribArray(col)
			gl.vertexAttribPointer(col, 4, gl.FLOAT, false, TREE_VERTEX_STRIDE, 24)
		}

		gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer)
		const instPosScale = program.attributes.get("a_inst_pos_scale") ?? -1
		const instStyle = program.attributes.get("a_inst_style") ?? -1

		if (instPosScale >= 0) {
			gl.enableVertexAttribArray(instPosScale)
			gl.vertexAttribPointer(instPosScale, 4, gl.FLOAT, false, INSTANCE_STRIDE, 0)
			gl.vertexAttribDivisor(instPosScale, 1)
		}

		if (instStyle >= 0) {
			gl.enableVertexAttribArray(instStyle)
			gl.vertexAttribPointer(instStyle, 4, gl.FLOAT, false, INSTANCE_STRIDE, 16)
			gl.vertexAttribDivisor(instStyle, 1)
		}

		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo)
		gl.bindVertexArray(null)

		return vao
	}

	#ensureProgram(gl: WebGL2RenderingContext, shaderData: CustomRenderMethodInput["shaderData"]): void {
		if (this.#variant === shaderData.variantName && this.#program) return

		if (this.#program) {
			gl.deleteProgram(this.#program.program)
		}

		const prelude = `#version 300 es\n${shaderData.vertexShaderPrelude}\n${shaderData.define}\n`
		const program = linkTreeProgram(gl, prelude + TREE_VERTEX_SHADER, TREE_FRAGMENT_SHADER)
		this.#program = program
		this.#variant = shaderData.variantName

		// Rebuild VAOs against the new program's attribute locations while keeping static instance buffers intact.
		for (const tile of this.#tiles.values()) {
			for (const batch of tile.batches) {
				gl.deleteVertexArray(batch.lowVAO)
				gl.deleteVertexArray(batch.highVAO)
				const mesh = this.#meshes[batch.archetype]!
				batch.lowVAO = this.#createBatchVAO(gl, program, mesh.low, batch.instanceBuffer)
				batch.highVAO = this.#createBatchVAO(gl, program, mesh.high, batch.instanceBuffer)
			}
		}
	}

	#resolveSourceID(map: MapLibreMap): string | null {
		for (const id of [MailwomanTreesTileSetID, MailwomanNatureTileSetID, MailwomanBaseTileSetID]) {
			if (map.getSource(id)) return id
		}

		return null
	}

	#hideExtrudedTreeLayers(map: MapLibreMap): void {
		for (const layer of TreeLayers) {
			if (!map.getLayer(layer.id)) continue

			const current = map.getPaintProperty(layer.id, "fill-extrusion-opacity") as
				| DataDrivenPropertyValueSpecification<number>
				| undefined

			if (current === 0) continue

			if (!this.#hiddenTreeLayers.has(layer.id)) {
				this.#hiddenTreeLayers.set(layer.id, current)
			}

			// Keep visibility intact so MapLibre continues fetching dedicated `trees` vector tiles.
			map.setPaintProperty(layer.id, "fill-extrusion-opacity", 0)
		}
	}

	#visibleTiles(): Array<[number, number, number]> {
		const map = this.#map

		if (!map || map.getZoom() < TREE_MIN_ZOOM) return []

		const zoom = map.getZoom()
		const center = map.getCenter()
		const [centerMX, centerMY] = mercatorWorld(center.lng, center.lat)
		const metersPerMercator = EARTH_CIRCUMFERENCE_METERS * Math.max(0.1, Math.cos((center.lat * Math.PI) / 180))
		const maxTreeDistMerc = zoom < MID_ZOOM_TREE_CULL_ZOOM ? MID_ZOOM_TREE_RADIUS_METERS / metersPerMercator : Infinity

		const seen = new Set<string>()
		const tiles: Array<[number, number, number]> = []

		for (const id of map.coveringTiles({ tileSize: 256, minzoom: TREE_TILE_ZOOM, maxzoom: TREE_TILE_ZOOM })) {
			const { x, y, z } = id.canonical

			if (z !== TREE_TILE_ZOOM) continue

			if (maxTreeDistMerc < Infinity) {
				const tileCenterMX = (x + 0.5) / TREE_TILE_SCALE
				const tileCenterMY = (y + 0.5) / TREE_TILE_SCALE

				if (Math.hypot(tileCenterMX - centerMX, tileCenterMY - centerMY) > maxTreeDistMerc) continue
			}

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
			this.#sourceRevision++
			this.#scheduleSync()
		}
	}

	#onStyleData = (): void => {
		if (this.#map) {
			this.#hideExtrudedTreeLayers(this.#map)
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

		this.#hideExtrudedTreeLayers(map)

		try {
			if (map.getLayoutProperty(this.id, "visibility") === "none") return
		} catch {
			// Continue when layer layout lookup is unavailable during teardown.
		}

		const sourceID = this.#resolveSourceID(map)

		if (sourceID !== this.#activeSourceID) {
			this.#clearTiles(gl)
			this.#emptyAtRev.clear()

			this.#sourceRevision++
			this.#activeSourceID = sourceID
		}

		if (!sourceID || map.getZoom() < TREE_MIN_ZOOM || !map.isSourceLoaded(sourceID)) return

		const rev = this.#sourceRevision
		const visible = this.#visibleTiles()
		const missing = new Map<number, [number, number]>()

		for (const [x, y] of visible) {
			const key = tileNumericKey(x, y)

			if (!this.#tiles.has(key) && this.#emptyAtRev.get(key) !== rev) {
				missing.set(key, [x, y])
			}
		}

		if (!missing.size) return

		const features = map.querySourceFeatures(sourceID, {
			sourceLayer: "trees",
			filter: ["==", ["get", "kind"], "tree"],
		})

		const perTileBuckets = new Map<number, { seen: Set<number>; archetypes: StagedTree[][] }>()

		for (const feature of features) {
			if (feature.geometry.type !== "Point") continue
			const [lon, lat] = feature.geometry.coordinates as [number, number]
			const [mx, my] = mercatorWorld(lon, lat)
			const tx = Math.floor(mx * TREE_TILE_SCALE)
			const ty = Math.floor(my * TREE_TILE_SCALE)
			const key = tileNumericKey(tx, ty)

			if (!missing.has(key)) continue

			const height = Number(feature.properties["height"])
			const crown = Number(feature.properties["crown_diameter"])

			if (!(height > 0 && crown > 0)) continue

			const lx = (mx * TREE_TILE_SCALE - tx) * TREE_TILE_EXTENT
			const ly = (my * TREE_TILE_SCALE - ty) * TREE_TILE_EXTENT
			const dedupKey = Math.round(lx) * TREE_TILE_EXTENT + Math.round(ly)

			let bucket = perTileBuckets.get(key)

			if (!bucket) {
				bucket = {
					seen: new Set<number>(),
					archetypes: Array.from({ length: TREE_ARCHETYPE_COUNT }, () => []),
				}

				perTileBuckets.set(key, bucket)
			}

			if (bucket.seen.has(dedupKey)) continue
			bucket.seen.add(dedupKey)

			const conifer = feature.properties["leaf_type"] === "needleleaved"
			const cls = classifyTreeInstance(lon, lat, height, crown, conifer)
			// Priority sorts dominant canopy emergents first with small jitter so prefix thinning stays organic.
			const jitter = ((dedupKey * 2_654_435_761) >>> 24) / 255
			const priority = height + crown * 0.6 + jitter * 1.8
			const lean = ((cls.shadeJitter - 1) / 0.09) * 0.035

			bucket.archetypes[cls.archetype]!.push({
				lx,
				ly,
				crown,
				height,
				yaw: cls.yawRadians,
				paletteIndex: cls.paletteIndex,
				shadeJitter: cls.shadeJitter,
				lean,
				priority,
			})
		}

		let uploaded = false

		for (const [key, [x, y]] of missing) {
			const bucket = perTileBuckets.get(key)

			if (!bucket || !bucket.seen.size) {
				this.#emptyAtRev.set(key, rev)

				continue
			}

			this.#emptyAtRev.delete(key)
			this.#uploadTile(gl, key, x, y, bucket.archetypes)
			uploaded = true
		}

		if (uploaded) {
			this.#evict(gl)
			map.triggerRepaint()
		}
	}

	#uploadTile(gl: WebGL2RenderingContext, key: number, x: number, y: number, archetypes: StagedTree[][]): void {
		const batches: TileArchetypeBatch[] = []
		let treeCount = 0
		let bytes = 0

		for (let archetype = 0; archetype < archetypes.length; archetype++) {
			const list = archetypes[archetype]!

			if (!list.length) continue

			// Sort tallest and widest trees to the front so prefix `instanceCount` renders dominant canopies first.
			list.sort((a, b) => b.priority - a.priority)

			const packed = new Float32Array(list.length * INSTANCE_FLOATS)

			for (let i = 0; i < list.length; i++) {
				const t = list[i]!
				const offset = i * INSTANCE_FLOATS
				packed[offset] = t.lx
				packed[offset + 1] = t.ly
				packed[offset + 2] = t.crown
				packed[offset + 3] = t.height
				packed[offset + 4] = t.yaw
				packed[offset + 5] = t.paletteIndex
				packed[offset + 6] = t.shadeJitter
				packed[offset + 7] = t.lean
			}

			const instanceBuffer = gl.createBuffer()!
			gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer)
			gl.bufferData(gl.ARRAY_BUFFER, packed, gl.STATIC_DRAW)

			const mesh = this.#meshes[archetype]!
			const program = this.#program
			const lowVAO = program ? this.#createBatchVAO(gl, program, mesh.low, instanceBuffer) : gl.createVertexArray()!
			const highVAO = program ? this.#createBatchVAO(gl, program, mesh.high, instanceBuffer) : gl.createVertexArray()!

			batches.push({
				archetype,
				instanceBuffer,
				lowVAO,
				highVAO,
				count: list.length,
				bytes: packed.byteLength,
			})

			treeCount += list.length
			bytes += packed.byteLength
		}

		if (!batches.length) return

		this.#tiles.set(key, {
			key,
			x,
			y,
			batches,
			treeCount,
			bytes,
			unitMeters: tileUnitMeters(y, TREE_TILE_ZOOM, TREE_TILE_EXTENT),
			lastDrawn: this.#frame,
		})

		this.stats.tilesResident = this.#tiles.size
		this.stats.treesResident += treeCount
		this.stats.gpuBytes += bytes
	}

	#releaseTile(gl: WebGL2RenderingContext, tile: ResidentTreeTile): void {
		for (const batch of tile.batches) {
			gl.deleteVertexArray(batch.lowVAO)
			gl.deleteVertexArray(batch.highVAO)
			gl.deleteBuffer(batch.instanceBuffer)
		}

		this.stats.treesResident -= tile.treeCount
		this.stats.gpuBytes -= tile.bytes
	}

	#clearTiles(gl: WebGL2RenderingContext): void {
		for (const tile of this.#tiles.values()) {
			this.#releaseTile(gl, tile)
		}

		this.#tiles.clear()
		this.stats.tilesResident = 0
		this.stats.treesResident = 0
		this.stats.gpuBytes = 0
	}

	#evict(gl: WebGL2RenderingContext): void {
		if (this.stats.gpuBytes <= TREE_GPU_BUDGET_BYTES) return

		const candidates = [...this.#tiles.values()]
			.filter((tile) => tile.lastDrawn !== this.#frame)
			.toSorted((a, b) => a.lastDrawn - b.lastDrawn)

		for (const tile of candidates) {
			if (this.stats.gpuBytes <= TREE_GPU_BUDGET_BYTES) break
			this.#releaseTile(gl, tile)
			this.#tiles.delete(tile.key)
		}

		this.stats.tilesResident = this.#tiles.size
	}

	render(gl: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput): void {
		if (!(gl instanceof WebGL2RenderingContext) || !this.#map) return

		const zoom = this.#map.getZoom()
		const state = treeRenderState(zoom)
		this.stats.density = state.density
		this.stats.detailLowWeight = state.lowWeight
		this.stats.detailHighWeight = state.highWeight
		this.stats.treesDrawn = 0
		this.stats.trianglesDrawn = 0

		if (!state.visible) return

		this.#frame++
		const hadProgram = this.#program !== null
		this.#ensureProgram(gl, args.shaderData)
		const program = this.#program!

		// If tiles uploaded before the first render created the shader program, rebuild their VAOs now.
		if (!hadProgram && this.#tiles.size) {
			for (const tile of this.#tiles.values()) {
				for (const batch of tile.batches) {
					gl.deleteVertexArray(batch.lowVAO)
					gl.deleteVertexArray(batch.highVAO)
					const mesh = this.#meshes[batch.archetype]!
					batch.lowVAO = this.#createBatchVAO(gl, program, mesh.low, batch.instanceBuffer)
					batch.highVAO = this.#createBatchVAO(gl, program, mesh.high, batch.instanceBuffer)
				}
			}
		}

		const visible = this.#visibleTiles()

		if (!visible.length) return

		const rev = this.#sourceRevision
		let hasMissing = false

		for (const [x, y] of visible) {
			const key = tileNumericKey(x, y)

			if (!this.#tiles.has(key) && this.#emptyAtRev.get(key) !== rev) {
				hasMissing = true

				break
			}
		}

		if (hasMissing) {
			this.#scheduleSync()
		}

		const cam = cameraMercatorPosition(this.#map, args.fov)

		const drawableTiles: Array<{
			readonly tile: ResidentTreeTile
			readonly x: number
			readonly y: number
			readonly wrap: number
			readonly data: ReturnType<CustomRenderMethodInput["getProjectionData"]>
		}> = []

		for (const [x, y, wrap] of visible) {
			const tile = this.#tiles.get(tileNumericKey(x, y))

			if (!tile) continue

			tile.lastDrawn = this.#frame

			const data = args.getProjectionData({
				tileID: { wrap, canonical: { x, y, z: TREE_TILE_ZOOM } },
				applyGlobeMatrix: true,
			})

			if (isTileBehindGlobeHorizon(x, y, TREE_TILE_ZOOM, data.clippingPlane, data.projectionTransition)) {
				continue
			}

			drawableTiles.push({ tile, x, y, wrap, data })
		}

		if (!drawableTiles.length) {
			this.#evict(gl)

			return
		}

		gl.useProgram(program.program)
		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)
		gl.disable(gl.CULL_FACE)

		const uniform = (name: string) => program.uniforms.get(name) ?? null
		const trunkScale = zoomFadeOpacity(this.#map.getPitch(), TRUNK_COLLAPSE_MIN_PITCH, TRUNK_COLLAPSE_FULL_PITCH)
		gl.uniform3fv(uniform("u_palette"), PALETTE_UNIFORM_DATA)
		gl.uniform1f(uniform("u_density"), state.density)
		gl.uniform1f(uniform("u_trunk_scale"), trunkScale)

		let treesDrawn = 0
		let trianglesDrawn = 0

		// Pass 1 renders feathered ground contact shadows with smooth alpha blending and depth write off.
		// Pass 2 renders opaque depth-writing trunks and smooth canopies with IGN screen-door crossfades.
		for (const shadowPass of [1, 0] as const) {
			if (shadowPass) {
				gl.enable(gl.BLEND)
				gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
				gl.depthMask(false)
			} else {
				gl.disable(gl.BLEND)
				gl.depthMask(true)
			}

			gl.uniform1i(uniform("u_shadow_pass"), shadowPass)

			for (const { tile, x, y, wrap, data } of drawableTiles) {
				this.#mainMatrix.set(data.mainMatrix)
				this.#fallbackMatrix.set(data.fallbackMatrix)
				gl.uniformMatrix4fv(uniform("u_projection_matrix"), false, this.#mainMatrix)
				gl.uniform4fv(uniform("u_projection_tile_mercator_coords"), data.tileMercatorCoords)
				gl.uniform4fv(uniform("u_projection_clipping_plane"), data.clippingPlane)
				gl.uniform1f(uniform("u_projection_transition"), data.projectionTransition)
				gl.uniformMatrix4fv(uniform("u_projection_fallback_matrix"), false, this.#fallbackMatrix)
				gl.uniform1f(uniform("u_unit_meters"), tile.unitMeters)
				gl.uniform1f(uniform("u_units_per_meter"), 1 / tile.unitMeters)

				const camTileX = (cam.x * TREE_TILE_SCALE - (x + wrap * TREE_TILE_SCALE)) * TREE_TILE_EXTENT
				const camTileY = (cam.y * TREE_TILE_SCALE - y) * TREE_TILE_EXTENT
				gl.uniform3f(uniform("u_camera_tile"), camTileX, camTileY, cam.altitudeMeters)

				for (const batch of tile.batches) {
					const activeCount = Math.min(batch.count, Math.max(1, Math.ceil(batch.count * state.density)))
					const mesh = this.#meshes[batch.archetype]!
					gl.uniform1f(uniform("u_total_instances"), batch.count)

					if (state.lowWeight > MIN_DRAW_OPACITY) {
						gl.uniform1f(uniform("u_detail_opacity"), state.lowWeight)
						gl.uniform1i(uniform("u_detail_invert"), 0)
						gl.bindVertexArray(batch.lowVAO)
						gl.drawElementsInstanced(gl.TRIANGLES, mesh.low.indexCount, gl.UNSIGNED_SHORT, 0, activeCount)

						if (!shadowPass) {
							trianglesDrawn += activeCount * mesh.low.triangleCount
						}
					}

					if (state.highWeight > MIN_DRAW_OPACITY) {
						gl.uniform1f(uniform("u_detail_opacity"), state.highWeight)
						gl.uniform1i(uniform("u_detail_invert"), 1)
						gl.bindVertexArray(batch.highVAO)
						gl.drawElementsInstanced(gl.TRIANGLES, mesh.high.indexCount, gl.UNSIGNED_SHORT, 0, activeCount)

						if (!shadowPass) {
							trianglesDrawn += activeCount * mesh.high.triangleCount
						}
					}

					if (!shadowPass) {
						treesDrawn += activeCount
					}
				}
			}
		}

		gl.bindVertexArray(null)
		this.stats.treesDrawn = treesDrawn
		this.stats.trianglesDrawn = trianglesDrawn
		this.#evict(gl)
	}
}
