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

import { MailwomanBaseTileSetID, MailwomanBuildingsTileSetID } from "@mailwoman/cartographer/base/theme"
import type { ResolvedSceneLook } from "@mailwoman/cartographer/look"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import { mercatorMetersPerWorldUnit } from "@mailwoman/spatial/projection/web-mercator"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap, MapSourceDataEvent } from "maplibre-gl"

import { FULL_OPACITY_THRESHOLD, MIN_DRAW_OPACITY, zoomFadeOpacity } from "../dither.ts"
import { computeMapSceneHorizon, mapVerticalFovRadians } from "../horizon-haze/pitch.ts"
import { cameraMercatorPosition, isTileBehindGlobeHorizon, mercatorWorld } from "../mercator-world.ts"
import { selectSceneGPUBudgetBytes } from "../webgl.ts"
import { type BuildingTileOcclusionIndex, buildTileOcclusionFromPrisms } from "./building-label-occlusion.ts"
import { type BuildingOcclusionPrism, findSightlineOccluderAssembly, pitchAccordionFactor } from "./occlusion.ts"
import { BUILDING_VERTEX_BYTES } from "./packed-mesh.ts"
import {
	createBuildingStyleOverlayState,
	muteExtrudedBuildingLayers,
	resetBuildingStyleOverlayForStyleReload,
	restoreBuildingStyleOverlays,
	syncPitchedBuildingTiles,
	syncPitchLabels,
	syncPitchLabelsOnMove,
	syncPitchLabelsOnStyleData,
} from "./pitch-labels.ts"
import { type BuildingProgram, linkBuildingProgram, linkOpaqueBuildingProgram } from "./shader.ts"
import { buildingTileKey, collectMissingBuildingBuckets, type TileStageBucket } from "./stage.ts"
import { BUILDING_TILE_EXTENT } from "./triangulate.ts"
import { BuildingExtrudeWorkerPool } from "./worker/pool.ts"
import { type ExtrudeTileResponse, packBucketForWorker } from "./worker/protocol.ts"

/**
 * The layer's id in the MapLibre style.
 */
export const VECTOR_BUILDINGS_LAYER_ID = "vector-buildings"

/**
 * Lowest map zoom at which extruded vector buildings begin rising and dissolving in.
 */
export const VECTOR_BUILDINGS_MIN_ZOOM = 11

const BUILDING_MIN_ZOOM = VECTOR_BUILDINGS_MIN_ZOOM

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
const MIN_TILE_ZOOM = 11

/**
 * Maximum vector tile zoom bucketed by the layer, matching MapLibre's reparsed tile grid at street zoom.
 */
const MAX_TILE_ZOOM = 18

/**
 * GPU memory budget for resident vector-building tile meshes before off-screen tiles evict LRU.
 */
const MOBILE_BUILDING_GPU_BUDGET_BYTES = 56 * 1024 * 1024
const DESKTOP_BUILDING_GPU_BUDGET_BYTES = 128 * 1024 * 1024

/**
 * Per-frame CPU budget in milliseconds for extruding and uploading queued building tiles.
 */
const SYNC_FRAME_BUDGET_MS = 6

/**
 * Maximum building tiles dispatched concurrently to background extrusion workers.
 */
const MAX_WORKER_IN_FLIGHT = 4

/**
 * Minimum camera altitude in meters above which foreground tiles can use the discard-free opaque shader.
 */
const LENS_OPAQUE_MIN_ALTITUDE_METERS = 20

const VERTEX_STRIDE = BUILDING_VERTEX_BYTES

/**
 * Minimum camera pitch in degrees at which sightline dithering begins within 110 m.
 */
const SIGHTLINE_DITHER_MIN_PITCH = 22

/**
 * Camera pitch in degrees at which sightline dithering reaches full strength within 110 m.
 */
const SIGHTLINE_DITHER_FULL_PITCH = 38

/**
 * Minimum sightline weight required to run the first-occluder ray test.
 */
const MIN_SIGHTLINE_WEIGHT = 0.01

/**
 * Target elevation in meters above ground for the camera-to-focus sightline ray.
 */
const SIGHTLINE_TARGET_ALTITUDE_METERS = 6

/**
 * Maximum horizontal camera distance in meters for a tile to affect the 110 m sightline cutoff.
 */
const SIGHTLINE_TILE_MARGIN_METERS = 180

/**
 * Camera altitude in meters above which no building can come within the 110 m sightline cutoff.
 */
const SIGHTLINE_MAX_CAMERA_ALTITUDE_METERS = 600

interface VectorBuildingsStats {
	tilesResident: number
	buildingsResident: number
	trianglesDrawn: number
	gpuBytes: number
	tileZoom: number
	opacity: number
	tilesCulledHorizon: number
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
	indexGLType: number
	buildingCount: number
	bytes: number
	unitMeters: number
	prisms: readonly BuildingOcclusionPrism[]
	occlusion: BuildingTileOcclusionIndex
	lastDrawn: number
}

interface VisibleBuildingTile {
	readonly x: number
	readonly y: number
	readonly z: number
	readonly wrap: number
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
		tilesCulledHorizon: 0,
	}

	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#variant = ""
	#program: BuildingProgram | null = null
	#opaqueProgram: BuildingProgram | null = null
	#gpuBudgetBytes = selectSceneGPUBudgetBytes(MOBILE_BUILDING_GPU_BUDGET_BYTES, DESKTOP_BUILDING_GPU_BUDGET_BYTES)
	#tiles = new Map<number, ResidentBuildingTile>()
	#emptyAtRev = new Map<number, number>()
	#pendingBuckets = new Map<
		number,
		{ readonly x: number; readonly y: number; readonly z: number; readonly bucket: TileStageBucket }
	>()
	#inFlightKeys = new Set<number>()
	#readyTiles: ExtrudeTileResponse[] = []
	#workerPool: BuildingExtrudeWorkerPool | null = null
	#sourceEpoch = 0
	#sourceRevision = 0
	#settledRevision = -1
	#activeSourceID: string | null = null
	#styleOverlay = createBuildingStyleOverlayState()
	#frame = 0
	#syncFrame = 0
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)
	#sunDir: readonly [number, number, number] = [-0.45, -0.55, 0.7]
	#hazeRGB: readonly [number, number, number] = [0.965, 0.957, 0.937]
	#hazeStartRatio = 0.58
	#hazeStrength = 1

	/**
	 * Updates solar direction and atmospheric haze settings from the scene look store.
	 */
	setSceneLook(resolved: ResolvedSceneLook): void {
		this.#sunDir = resolved.solar.sunDirMercator
		this.#hazeRGB = resolved.hazeRGB
		this.#hazeStartRatio = resolved.config.atmosphere.hazeStartRatio
		this.#hazeStrength = resolved.config.atmosphere.hazeStrength
		this.#map?.triggerRepaint()
	}

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#map = map
		this.#gl = gl
		this.#workerPool = new BuildingExtrudeWorkerPool(this.#onWorkerTileReady)
		map.on("sourcedata", this.#onSourceData)
		map.on("style.load", this.#onStyleLoad)
		map.on("styledata", this.#onStyleData)
		map.on("move", this.#onMove)
		map.on("moveend", this.#onMoveEnd)

		map.on("idle", this.#onIdle)
		;(globalThis as { __mailwomanVectorBuildings?: VectorBuildingsStats }).__mailwomanVectorBuildings = this.stats
		muteExtrudedBuildingLayers(map, this.#styleOverlay)
		syncPitchLabels(map, this.id, this.#styleOverlay)
		this.#scheduleSync()
	}

	onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		cancelAnimationFrame(this.#syncFrame)
		map.off("sourcedata", this.#onSourceData)
		map.off("style.load", this.#onStyleLoad)
		map.off("styledata", this.#onStyleData)
		map.off("move", this.#onMove)
		map.off("moveend", this.#onMoveEnd)
		map.off("idle", this.#onIdle)

		restoreBuildingStyleOverlays(map, this.#styleOverlay)
		this.#clearTiles(gl)

		if (this.#program) {
			gl.deleteProgram(this.#program.program)
			this.#program = null
		}

		if (this.#opaqueProgram) {
			gl.deleteProgram(this.#opaqueProgram.program)
			this.#opaqueProgram = null
		}

		this.#workerPool?.[Symbol.dispose]()
		this.#workerPool = null
		this.#pendingBuckets.clear()
		this.#inFlightKeys.clear()
		this.#readyTiles.length = 0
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

		const xy = program.attributes.get("a_xy") ?? -1
		const alt = program.attributes.get("a_alt") ?? -1
		const grp = program.attributes.get("a_group") ?? -1
		const norm = program.attributes.get("a_normal") ?? -1
		const col = program.attributes.get("a_color") ?? -1

		if (xy >= 0) {
			gl.enableVertexAttribArray(xy)
			gl.vertexAttribPointer(xy, 2, gl.UNSIGNED_SHORT, false, VERTEX_STRIDE, 0)
		}

		if (alt >= 0) {
			gl.enableVertexAttribArray(alt)
			gl.vertexAttribPointer(alt, 1, gl.UNSIGNED_SHORT, false, VERTEX_STRIDE, 4)
		}

		if (grp >= 0) {
			gl.enableVertexAttribArray(grp)
			gl.vertexAttribPointer(grp, 1, gl.UNSIGNED_SHORT, false, VERTEX_STRIDE, 6)
		}

		if (norm >= 0) {
			gl.enableVertexAttribArray(norm)
			gl.vertexAttribPointer(norm, 4, gl.BYTE, true, VERTEX_STRIDE, 8)
		}

		if (col >= 0) {
			gl.enableVertexAttribArray(col)
			gl.vertexAttribPointer(col, 4, gl.UNSIGNED_BYTE, true, VERTEX_STRIDE, 12)
		}

		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bindVertexArray(null)

		return vao
	}

	#ensureProgram(gl: WebGL2RenderingContext, shaderData: CustomRenderMethodInput["shaderData"]): void {
		if (this.#variant === shaderData.variantName && this.#program && this.#opaqueProgram) return

		if (this.#program) {
			gl.deleteProgram(this.#program.program)
		}

		if (this.#opaqueProgram) {
			gl.deleteProgram(this.#opaqueProgram.program)
		}

		const program = linkBuildingProgram(gl, shaderData.vertexShaderPrelude, shaderData.define)
		this.#program = program
		this.#opaqueProgram = linkOpaqueBuildingProgram(gl, shaderData.vertexShaderPrelude, shaderData.define)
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

	#visibleTiles(): VisibleBuildingTile[] {
		const map = this.#map

		if (!map) return []
		const zoom = map.getZoom()

		if (zoom < BUILDING_MIN_ZOOM) return []

		const center = map.getCenter()
		const fovRad = mapVerticalFovRadians(map)

		const horizon = computeMapSceneHorizon(map, {
			fovRad,
			hazeStartRatio: this.#hazeStartRatio,
			hazeStrength: this.#hazeStrength,
		})

		const horizonDistM = horizon.buildingCullDistM
		const metersPerMercator = mercatorMetersPerWorldUnit(center.lat)
		const cam = horizonDistM > 0 ? cameraMercatorPosition(map, fovRad) : null

		const seen = new Set<string>()
		const tiles: VisibleBuildingTile[] = []

		for (const id of map.coveringTiles({ tileSize: 512, minzoom: MIN_TILE_ZOOM, maxzoom: MAX_TILE_ZOOM })) {
			const { x, y, z } = id.canonical

			if (z < MIN_TILE_ZOOM || z > MAX_TILE_ZOOM) continue

			if (cam && horizonDistM > 0) {
				const scale = 2 ** z
				const dxM = Math.max(0, x / scale - cam.x, cam.x - (x + 1) / scale) * metersPerMercator
				const dyM = Math.max(0, y / scale - cam.y, cam.y - (y + 1) / scale) * metersPerMercator

				if (Math.hypot(dxM, dyM) > horizonDistM) continue
			}

			const key = `${z}/${x}/${y}/${id.wrap}`

			if (seen.has(key)) continue
			seen.add(key)
			tiles.push({ x, y, z, wrap: id.wrap })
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

	#onStyleLoad = (): void => {
		resetBuildingStyleOverlayForStyleReload(this.#styleOverlay)
	}

	#onStyleData = (): void => {
		if (!this.#map) return

		syncPitchLabelsOnStyleData(this.#map, this.id, this.#styleOverlay)
	}

	#onMove = (): void => {
		if (!this.#map) return

		syncPitchLabelsOnMove(this.#map, this.id, this.#styleOverlay)
	}

	#onMoveEnd = (): void => {
		if (this.#map) {
			syncPitchLabels(this.#map, this.id, this.#styleOverlay)
		}

		this.#scheduleSync()
	}

	#onIdle = (): void => {
		if (this.#map) {
			syncPitchLabels(this.#map, this.id, this.#styleOverlay)
		}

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

	#onWorkerTileReady = (response: ExtrudeTileResponse): void => {
		this.#inFlightKeys.delete(response.key)

		if (response.rev !== this.#sourceEpoch || this.#tiles.has(response.key)) return

		this.#readyTiles.push(response)
		this.#scheduleSync()
	}

	#syncMissingTiles(): void {
		const map = this.#map
		const gl = this.#gl

		if (!map || !gl) return

		try {
			if (map.getLayoutProperty(this.id, "visibility") === "none") return
		} catch {
			// Continue when layer layout lookup is unavailable during teardown.
		}

		muteExtrudedBuildingLayers(map, this.#styleOverlay)

		const sourceID = this.#resolveSourceID(map)
		const zoom = map.getZoom()

		if (!sourceID || zoom < BUILDING_MIN_ZOOM || !map.isSourceLoaded(sourceID)) return

		if (sourceID !== this.#activeSourceID) {
			this.#clearTiles(gl)
			this.#emptyAtRev.clear()
			this.#pendingBuckets.clear()
			this.#inFlightKeys.clear()
			this.#readyTiles.length = 0

			this.#sourceEpoch++

			this.#sourceRevision++
			this.#activeSourceID = sourceID
		}

		const rev = this.#sourceRevision
		const visible = this.#visibleTiles()
		const missing = new Map<number, readonly [number, number, number]>()
		const visibleKeys = new Set<number>()
		let maxVisibleZ = 0

		for (const { x, y, z } of visible) {
			if (z > maxVisibleZ) {
				maxVisibleZ = z
			}

			const key = buildingTileKey(x, y, z)
			visibleKeys.add(key)

			if (!this.#tiles.has(key) && this.#emptyAtRev.get(key) !== rev) {
				missing.set(key, [x, y, z])
			}
		}

		this.stats.tileZoom = maxVisibleZ

		const epoch = this.#sourceEpoch
		const deadline = performance.now() + SYNC_FRAME_BUDGET_MS
		let uploaded = false

		// Upload completed worker tiles first (each WebGL2 buffer upload takes < 0.5 ms).
		while (this.#readyTiles.length && performance.now() < deadline) {
			const ready = this.#readyTiles.shift()!

			if (ready.rev !== epoch || this.#tiles.has(ready.key)) continue

			if (ready.indexCount) {
				this.#emptyAtRev.delete(ready.key)
				this.#uploadTile(gl, ready)
				uploaded = true
			} else {
				this.#emptyAtRev.set(ready.key, rev)
			}
		}

		if (uploaded) {
			this.#evict(gl)
			map.triggerRepaint()
		}

		if (!missing.size) {
			this.#pendingBuckets.clear()

			return
		}

		// Drop queued buckets that moved out of view or were already uploaded.
		for (const key of this.#pendingBuckets.keys()) {
			if (!visibleKeys.has(key) || this.#tiles.has(key)) {
				this.#pendingBuckets.delete(key)
			}
		}

		const uncollected = new Map<number, readonly [number, number, number]>()

		for (const [key, coords] of missing) {
			if (!this.#pendingBuckets.has(key) && !this.#inFlightKeys.has(key)) {
				uncollected.set(key, coords)
			}
		}

		if (uncollected.size && performance.now() < deadline) {
			const collected = collectMissingBuildingBuckets(map, sourceID, uncollected)

			for (const [key, [x, y, z]] of uncollected) {
				const bucket = collected.get(key)

				if (!bucket || !bucket.pending.length) {
					this.#emptyAtRev.set(key, rev)

					continue
				}

				this.#pendingBuckets.set(key, { x, y, z, bucket })
			}
		}

		// Dispatch nearest foreground tiles to the worker pool within the frame budget.
		const pool = this.#workerPool

		if (pool && this.#pendingBuckets.size && this.#inFlightKeys.size < MAX_WORKER_IN_FLIGHT) {
			const cam = cameraMercatorPosition(map, mapVerticalFovRadians(map))

			const ordered = [...this.#pendingBuckets.entries()].toSorted(([, a], [, b]) => {
				const sa = 2 ** a.z
				const sb = 2 ** b.z
				const da = ((a.x + 0.5) / sa - cam.x) ** 2 + ((a.y + 0.5) / sa - cam.y) ** 2
				const db = ((b.x + 0.5) / sb - cam.x) ** 2 + ((b.y + 0.5) / sb - cam.y) ** 2

				return da - db
			})

			for (const [key, entry] of ordered) {
				if (this.#inFlightKeys.size >= MAX_WORKER_IN_FLIGHT) break
				this.#pendingBuckets.delete(key)

				const unitMeters = tileUnitMeters(entry.z, entry.y, BUILDING_TILE_EXTENT)
				const packed = packBucketForWorker(key, entry.x, entry.y, entry.z, epoch, unitMeters, entry.bucket)

				if (!packed) {
					this.#emptyAtRev.set(key, rev)

					continue
				}

				this.#inFlightKeys.add(key)
				pool.dispatch(packed.request, packed.transfer)

				if (performance.now() >= deadline) break
			}
		}

		if (this.#readyTiles.length || (this.#pendingBuckets.size && this.#inFlightKeys.size < MAX_WORKER_IN_FLIGHT)) {
			this.#scheduleSync()
		}
	}

	#uploadTile(gl: WebGL2RenderingContext, ready: ExtrudeTileResponse): void {
		const { key, x, y, z: zoom } = ready

		const vbo = gl.createBuffer()!
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
		gl.bufferData(gl.ARRAY_BUFFER, ready.vertices, gl.STATIC_DRAW)

		const ibo = gl.createBuffer()!
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ready.indices, gl.STATIC_DRAW)

		const vao = this.#program ? this.#createTileVAO(gl, this.#program, vbo, ibo) : gl.createVertexArray()!
		const bytes = ready.vertices.byteLength + ready.indices.byteLength

		const unitMeters = tileUnitMeters(zoom, y, BUILDING_TILE_EXTENT)

		this.#tiles.set(key, {
			key,
			x,
			y,
			zoom,
			vbo,
			ibo,
			vao,
			indexCount: ready.indexCount,
			indexGLType: ready.usesUint16Indices ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT,
			buildingCount: ready.buildingCount,
			bytes,
			unitMeters,
			prisms: ready.prisms,
			occlusion: buildTileOcclusionFromPrisms(zoom, x, y, BUILDING_TILE_EXTENT, unitMeters, ready.prisms),
			lastDrawn: this.#frame,
		})

		this.stats.tilesResident = this.#tiles.size
		this.stats.buildingsResident += ready.buildingCount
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
		if (this.stats.gpuBytes <= this.#gpuBudgetBytes) return

		const candidates = [...this.#tiles.values()]
			.filter((tile) => tile.lastDrawn !== this.#frame)
			.toSorted((a, b) => a.lastDrawn - b.lastDrawn)

		for (const tile of candidates) {
			if (this.stats.gpuBytes <= this.#gpuBudgetBytes) break
			this.#releaseTile(gl, tile)
			this.#tiles.delete(tile.key)
		}

		this.stats.tilesResident = this.#tiles.size
	}

	#resolveDrawableTiles(visible: readonly VisibleBuildingTile[]): Array<{
		readonly tile: ResidentBuildingTile
		readonly wrap: number
	}> {
		const drawable: Array<{ readonly tile: ResidentBuildingTile; readonly wrap: number }> = []
		const added = new Set<string>()

		const pushTile = (tile: ResidentBuildingTile, wrap: number): void => {
			const drawKey = `${tile.key}/${wrap}`

			if (added.has(drawKey)) return
			added.add(drawKey)
			drawable.push({ tile, wrap })
		}

		for (const { x, y, z, wrap } of visible) {
			const exact = this.#tiles.get(buildingTileKey(x, y, z))

			if (exact) {
				pushTile(exact, wrap)

				continue
			}

			// When zooming out across any number of integer zoom boundaries, keep resident descendant
			// tiles visible at their shallowest available zoom until the new parent tile finishes syncing.
			let shallowestChildZ = Infinity
			const descendants: ResidentBuildingTile[] = []

			for (const candidate of this.#tiles.values()) {
				if (candidate.zoom <= z) continue
				const shift = candidate.zoom - z

				if (candidate.x >> shift !== x || candidate.y >> shift !== y) continue

				if (candidate.zoom < shallowestChildZ) {
					shallowestChildZ = candidate.zoom
					descendants.length = 0
					descendants.push(candidate)
				} else if (candidate.zoom === shallowestChildZ) {
					descendants.push(candidate)
				}
			}

			if (descendants.length) {
				for (const child of descendants) {
					pushTile(child, wrap)
				}

				continue
			}

			// When zooming in across an integer zoom boundary, keep the nearest resident
			// ancestor visible until the finer child tiles finish syncing.
			for (let ancestorZ = z - 1; ancestorZ >= MIN_TILE_ZOOM; ancestorZ--) {
				const shift = z - ancestorZ
				const ancestor = this.#tiles.get(buildingTileKey(x >> shift, y >> shift, ancestorZ))

				if (ancestor) {
					pushTile(ancestor, wrap)

					break
				}
			}
		}

		return drawable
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

		const visible = this.#visibleTiles()

		if (!visible.length) return

		const rev = this.#sourceRevision
		let hasMissing = false

		for (const { x, y, z } of visible) {
			const key = buildingTileKey(x, y, z)

			if (!this.#tiles.has(key) && this.#emptyAtRev.get(key) !== rev) {
				hasMissing = true

				break
			}
		}

		if (hasMissing) {
			this.#scheduleSync()
		}

		const drawable = this.#resolveDrawableTiles(visible)
		const cam = cameraMercatorPosition(this.#map, args.fov)
		const center = this.#map.getCenter()
		const [targetMX, targetMY] = mercatorWorld(center.lng, center.lat)
		const metersPerMercator = mercatorMetersPerWorldUnit(center.lat)

		const pitch = this.#map.getPitch()
		const pitchExpand = pitchAccordionFactor(pitch)
		const sightlineWeight = zoomFadeOpacity(pitch, SIGHTLINE_DITHER_MIN_PITCH, SIGHTLINE_DITHER_FULL_PITCH)

		let occluderGroups: readonly [number, number, number, number] = [0, 0, 0, 0]
		let occluderAlpha = 1

		if (
			(sightlineWeight > MIN_SIGHTLINE_WEIGHT || pitchExpand > MIN_SIGHTLINE_WEIGHT) &&
			cam.altitudeMeters < SIGHTLINE_MAX_CAMERA_ALTITUDE_METERS
		) {
			const visiblePrisms: BuildingOcclusionPrism[] = []

			for (const { tile } of drawable) {
				// Skip tiles farther than 180 m horizontally from the camera since sightline dithering fades out at 110 m.
				const tileScale = 2 ** tile.zoom
				const tileMeters = tile.unitMeters * BUILDING_TILE_EXTENT
				const dxTiles = Math.max(0, tile.x / tileScale - cam.x, cam.x - (tile.x + 1) / tileScale) * tileScale
				const dyTiles = Math.max(0, tile.y / tileScale - cam.y, cam.y - (tile.y + 1) / tileScale) * tileScale

				if (Math.hypot(dxTiles, dyTiles) * tileMeters > SIGHTLINE_TILE_MARGIN_METERS) continue

				for (const prism of tile.prisms) {
					visiblePrisms.push(prism)
				}
			}

			if (visiblePrisms.length) {
				const resolved = findSightlineOccluderAssembly({
					camX: cam.x,
					camY: cam.y,
					camAltM: cam.altitudeMeters,
					targetX: targetMX,
					targetY: targetMY,
					targetAltM: SIGHTLINE_TARGET_ALTITUDE_METERS,
					prisms: visiblePrisms,
					metersPerMercator,
					sightlineWeight,
					pitchExpand,
				})

				occluderGroups = resolved.groupIDs
				occluderAlpha = resolved.alpha
			}
		}

		const horizon = computeMapSceneHorizon(this.#map, {
			fovRad: args.fov,
			farZPx: args.farZ,
			hazeStartRatio: this.#hazeStartRatio,
			hazeStrength: this.#hazeStrength,
		})

		const horizonDistM = horizon.buildingCullDistM
		const fadeStartM = horizon.buildingFadeStartM
		const opaqueProgram = this.#opaqueProgram!

		const canUseOpaqueProgram =
			opacity >= FULL_OPACITY_THRESHOLD &&
			occluderAlpha >= FULL_OPACITY_THRESHOLD &&
			cam.altitudeMeters > LENS_OPAQUE_MIN_ALTITUDE_METERS

		const bindProgramUniforms = (prog: BuildingProgram): void => {
			gl.useProgram(prog.program)
			const u = (name: string) => prog.uniforms.get(name) ?? null
			gl.uniform1f(u("u_height_scale"), heightScale)
			gl.uniform1f(u("u_pitch_expand"), pitchExpand)
			gl.uniform1f(u("u_opacity"), opacity)
			gl.uniform1f(u("u_horizon_dist_m"), horizonDistM)
			gl.uniform1f(u("u_fade_start_m"), fadeStartM)
			gl.uniform1f(u("u_fog_start_m"), horizon.fogStartM)
			gl.uniform1f(u("u_fog_end_m"), horizon.fogEndM)
			gl.uniform1f(u("u_fog_power"), horizon.fogPower)
			gl.uniform1f(u("u_fog_strength"), horizon.fogStrength)
			gl.uniform3f(u("u_haze_color"), this.#hazeRGB[0], this.#hazeRGB[1], this.#hazeRGB[2])
			gl.uniform4f(u("u_occluder_groups"), occluderGroups[0], occluderGroups[1], occluderGroups[2], occluderGroups[3])
			gl.uniform1f(u("u_occluder_alpha"), occluderAlpha)
			gl.uniform3f(u("u_sun_dir"), this.#sunDir[0], this.#sunDir[1], this.#sunDir[2])
		}

		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)
		gl.depthMask(true)
		gl.enable(gl.CULL_FACE)
		gl.cullFace(gl.BACK)
		gl.frontFace(gl.CCW)
		gl.disable(gl.BLEND)

		let activeProgram: BuildingProgram | null = null
		let trianglesDrawn = 0
		let culledHorizon = 0
		const opaqueSafeRadiusM = horizonDistM > 0 ? fadeStartM : Infinity

		for (const { tile, wrap } of drawable) {
			const { x, y, zoom: z } = tile
			tile.lastDrawn = this.#frame

			const data = args.getProjectionData({
				tileID: { wrap, canonical: { x, y, z } },
				applyGlobeMatrix: true,
			})

			if (isTileBehindGlobeHorizon(x, y, z, data.clippingPlane, data.projectionTransition)) {
				culledHorizon++

				continue
			}

			const scale = 2 ** z
			let useOpaque = canUseOpaqueProgram

			if (useOpaque && horizonDistM > 0) {
				const maxDX = Math.max(Math.abs(x / scale - cam.x), Math.abs((x + 1) / scale - cam.x))
				const maxDY = Math.max(Math.abs(y / scale - cam.y), Math.abs((y + 1) / scale - cam.y))

				if (Math.hypot(maxDX, maxDY) * metersPerMercator >= opaqueSafeRadiusM) {
					useOpaque = false
				}
			}

			const targetProgram = useOpaque ? opaqueProgram : program

			if (activeProgram !== targetProgram) {
				bindProgramUniforms(targetProgram)
				activeProgram = targetProgram
			}

			const uniform = (name: string) => targetProgram.uniforms.get(name) ?? null
			this.#mainMatrix.set(data.mainMatrix)
			this.#fallbackMatrix.set(data.fallbackMatrix)
			gl.uniformMatrix4fv(uniform("u_projection_matrix"), false, this.#mainMatrix)
			gl.uniform4fv(uniform("u_projection_tile_mercator_coords"), data.tileMercatorCoords)
			gl.uniform4fv(uniform("u_projection_clipping_plane"), data.clippingPlane)
			gl.uniform1f(uniform("u_projection_transition"), data.projectionTransition)
			gl.uniformMatrix4fv(uniform("u_projection_fallback_matrix"), false, this.#fallbackMatrix)
			gl.uniform1f(uniform("u_unit_meters"), tile.unitMeters)

			const camTileX = (cam.x * scale - (x + wrap * scale)) * BUILDING_TILE_EXTENT
			const camTileY = (cam.y * scale - y) * BUILDING_TILE_EXTENT
			gl.uniform3f(uniform("u_camera_m"), camTileX * tile.unitMeters, camTileY * tile.unitMeters, cam.altitudeMeters)

			gl.bindVertexArray(tile.vao)
			gl.drawElements(gl.TRIANGLES, tile.indexCount, tile.indexGLType, 0)
			trianglesDrawn += tile.indexCount / 3
		}

		gl.bindVertexArray(null)
		this.stats.trianglesDrawn = trianglesDrawn
		this.stats.tilesCulledHorizon = culledHorizon

		syncPitchedBuildingTiles(
			this.#map,
			this.#styleOverlay,
			drawable.map(({ tile }) => tile.occlusion),
			cam,
			pitchExpand,
			heightScale
		)

		this.#evict(gl)
	}
}
