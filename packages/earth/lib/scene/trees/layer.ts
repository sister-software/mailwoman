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
	MailwomanBuildingsTileSetID,
	MailwomanNatureTileSetID,
	MailwomanStreetsTileSetID,
	MailwomanTreesTileSetID,
} from "@mailwoman/cartographer/base/theme"
import { TreeLayers } from "@mailwoman/cartographer/base/trees"
import type { ResolvedSceneLook } from "@mailwoman/cartographer/look"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import { mercatorMetersPerWorldUnit } from "@mailwoman/spatial/projection/web-mercator"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap, MapSourceDataEvent } from "maplibre-gl"

import { MIN_DRAW_OPACITY, TREE_MIN_ZOOM, treeRenderState, zoomFadeOpacity } from "../dither.ts"
import { highPitchTreeHorizonMeters } from "../horizon-haze/pitch.ts"
import { cameraMercatorPosition, isTileBehindGlobeHorizon, mercatorWorld } from "../mercator-world.ts"
import {
	type DecodedFoliageArchetype,
	FOLIAGE_VERTEX_STRIDE,
	type FoliageArchetypeID,
	type FoliageMeshGeometry,
} from "./foliage-pack.ts"
import {
	applyResolvedLookToTrees,
	bindTreeLookUniforms,
	createDefaultTreeLookState,
	drawTreeLineupPreview,
	loadFoliagePack,
	releaseTreeLineup,
	type ResidentTreeTile,
	type TileArchetypeBatch,
	type TreeLineupState,
	type UploadedFoliageMesh,
	uploadStaticFoliageMesh,
	writeTreePaletteHex,
	z15TileOverlaps,
} from "./look-state.ts"
import { linkTreeProgram, TREE_FRAGMENT_SHADER, TREE_VERTEX_SHADER } from "./shader.ts"
import {
	prepareTreeStageSnapshot,
	sourceAdvertisesChmCoverage,
	type StagedTree,
	stageTreeTile,
	tileNumericKey,
	TREE_TILE_EXTENT,
	TREE_TILE_SCALE,
	TREE_TILE_ZOOM,
	type TreeStageSnapshot,
} from "./stage.ts"

type TreeProgram = ReturnType<typeof linkTreeProgram>

/**
 * The layer's id in the MapLibre style.
 */
export const INSTANCED_TREES_LAYER_ID = "instanced-trees"

const MID_ZOOM_TREE_CULL_ZOOM = 14.8
const MID_ZOOM_TREE_RADIUS_METERS = 4200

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

const TILE_FADE_IN_MS = 250

/**
 * Per-frame CPU staging budget in milliseconds for z15 tree tiles.
 *
 * At least one missing tile stages per animation frame so work always advances.
 * Unstaged tiles continue on the next frame while reusing the prepared source snapshot.
 */
const TREE_STAGE_BUDGET_MS = 6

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

	#meshes: UploadedFoliageMesh[] = []
	#bakedArchetypes: readonly DecodedFoliageArchetype[] = []
	#lineupEnabled = false
	#lineup: TreeLineupState = { buffers: [], vaos: [] }
	#packRequested = false
	#removed = false
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#variant = ""
	#program: TreeProgram | null = null
	#tiles = new Map<number, ResidentTreeTile>()
	#dirtyTiles = new Set<number>()
	#emptyAtRev = new Map<number, number>()
	#sourceRevision = 0
	#settledRevision = -1
	#activeSourceID: string | null = null
	#sourceHasChmCoverage = false
	#frame = 0
	#syncFrame = 0
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)
	#hiddenTreeLayers = new Map<string, "visible" | "none" | undefined>()
	#stagedSnapshot: {
		readonly rev: number
		readonly sourceID: string | null
		readonly camKey: string
		readonly snapshot: TreeStageSnapshot
	} | null = null

	#look = createDefaultTreeLookState()

	/**
	 * Updates solar direction, ground shadows, foliage palette, density,
	 * and haze color from the scene look store.
	 */
	setSceneLook(resolved: ResolvedSceneLook): void {
		applyResolvedLookToTrees(this.#look, resolved)
		this.#map?.triggerRepaint()
	}

	/**
	 * Updates the live 12-swatch foliage palette uploaded to `u_palette`.
	 */
	setFoliagePalette(hexColors: readonly string[]): void {
		writeTreePaletteHex(this.#look.paletteData, hexColors)
		this.#map?.triggerRepaint()
	}

	/**
	 * Updates the live canopy density multiplier.
	 */
	setDensityScale(scale: number): void {
		this.#look.densityScale = scale
		this.#map?.triggerRepaint()
	}

	/**
	 * Replaces the GPU mesh buffers for one foliage archetype and disposes the superseded buffers.
	 */
	replaceArchetypeMesh(archetypeID: FoliageArchetypeID, geometry: FoliageMeshGeometry): void {
		const gl = this.#gl

		if (!gl || !this.#meshes.length) return

		const prev = this.#meshes[archetypeID]

		if (prev) {
			gl.deleteBuffer(prev.vbo)
			gl.deleteBuffer(prev.ibo)
		}

		this.#meshes[archetypeID] = uploadStaticFoliageMesh(gl, geometry)
		this.#rebuildAllVAOs(gl)
		this.#rebuildLineupVAOs(gl)
		this.#map?.triggerRepaint()
	}

	/**
	 * Restores the baked `MWF1` mesh for one archetype and disposes any temporary hot-swapped buffers.
	 */
	resetArchetypeMesh(archetypeID: FoliageArchetypeID): void {
		const baked = this.#bakedArchetypes[archetypeID]

		if (!baked) return

		this.replaceArchetypeMesh(archetypeID, baked.geometry)
	}

	/**
	 * Reports whether the 24-archetype lineup preview is currently enabled.
	 */
	isLineupPreview(): boolean {
		return this.#lineupEnabled
	}

	/**
	 * Toggles the 24-archetype 1:1 scale sample lineup row rendered near viewport center.
	 */
	setLineupPreview(enabled: boolean): void {
		this.#lineupEnabled = enabled

		if (!enabled && this.#gl) {
			releaseTreeLineup(this.#gl, this.#lineup)
		}

		this.#map?.triggerRepaint()
	}

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#map = map
		this.#gl = gl
		this.#removed = false
		this.#packRequested = false

		map.on("sourcedata", this.#onSourceData)
		map.on("styledata", this.#onStyleData)
		map.on("moveend", this.#onMoveEnd)

		map.on("idle", this.#onIdle)
		;(globalThis as { __mailwomanTrees3d?: InstancedTreesStats }).__mailwomanTrees3d = this.stats
		this.#hideExtrudedTreeLayers(map)

		if (map.getZoom() >= TREE_MIN_ZOOM - 0.5) {
			this.#ensureFoliagePack()
		}

		this.#scheduleSync()
	}

	onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#removed = true
		cancelAnimationFrame(this.#syncFrame)
		map.off("sourcedata", this.#onSourceData)
		map.off("styledata", this.#onStyleData)
		map.off("moveend", this.#onMoveEnd)
		map.off("idle", this.#onIdle)

		if (map.getStyle()?.layers?.length) {
			for (const [layerID, visibility] of this.#hiddenTreeLayers) {
				try {
					if (map.getLayer(layerID)) {
						map.setLayoutProperty(layerID, "visibility", visibility ?? "visible")
					}
				} catch {
					// Skip layout restoration when the map style is tearing down after context loss.
				}
			}
		}

		this.#hiddenTreeLayers.clear()
		this.#stagedSnapshot = null
		releaseTreeLineup(gl, this.#lineup)
		this.#clearTiles(gl)

		for (const mesh of this.#meshes) {
			gl.deleteBuffer(mesh.vbo)
			gl.deleteBuffer(mesh.ibo)
		}

		this.#meshes = []

		if (this.#program) {
			gl.deleteProgram(this.#program.program)
			this.#program = null
		}

		this.#map = null
		this.#gl = null
	}

	#ensureFoliagePack(): void {
		if (this.#packRequested || this.#meshes.length) return

		this.#packRequested = true

		void loadFoliagePack()
			.then((archetypes) => {
				if (this.#removed || !this.#gl || !this.#map) return

				this.#bakedArchetypes = archetypes
				this.#meshes = archetypes.map((entry) => uploadStaticFoliageMesh(this.#gl!, entry.geometry))
				this.#rebuildAllVAOs(this.#gl)
				this.#rebuildLineupVAOs(this.#gl)
				this.#map.triggerRepaint()
			})
			.catch(() => {
				this.#packRequested = false
			})
	}

	#rebuildAllVAOs(gl: WebGL2RenderingContext): void {
		const program = this.#program

		if (!program || !this.#meshes.length) return

		for (const tile of this.#tiles.values()) {
			for (const batch of tile.batches) {
				gl.deleteVertexArray(batch.vao)
				const mesh = this.#meshes[batch.archetype]!
				batch.vao = this.#createBatchVAO(gl, program, mesh, batch.instanceBuffer)
				batch.vaoReady = true
			}
		}
	}

	#createBatchVAO(
		gl: WebGL2RenderingContext,
		program: TreeProgram,
		mesh: UploadedFoliageMesh,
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
			gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, FOLIAGE_VERTEX_STRIDE, 0)
		}

		if (norm >= 0) {
			gl.enableVertexAttribArray(norm)
			gl.vertexAttribPointer(norm, 3, gl.FLOAT, false, FOLIAGE_VERTEX_STRIDE, 12)
		}

		if (col >= 0) {
			gl.enableVertexAttribArray(col)
			gl.vertexAttribPointer(col, 4, gl.FLOAT, false, FOLIAGE_VERTEX_STRIDE, 24)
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
		this.#rebuildAllVAOs(gl)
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

			const current = map.getLayoutProperty(layer.id, "visibility") as "visible" | "none" | undefined

			if (current === "none") continue

			if (!this.#hiddenTreeLayers.has(layer.id)) {
				this.#hiddenTreeLayers.set(layer.id, current)
			}

			// Disable extruded tree layers so MapLibre skips earcut while `tree-points` keeps tiles fetching.
			map.setLayoutProperty(layer.id, "visibility", "none")
		}
	}

	#visibleTiles(): Array<[number, number, number]> {
		const map = this.#map

		if (!map || map.getZoom() < TREE_MIN_ZOOM) return []

		const zoom = map.getZoom()
		const pitch = map.getPitch()
		const center = map.getCenter()
		const [centerMX, centerMY] = mercatorWorld(center.lng, center.lat)
		const metersPerMercator = mercatorMetersPerWorldUnit(center.lat)
		const midZoomMeters = zoom < MID_ZOOM_TREE_CULL_ZOOM ? MID_ZOOM_TREE_RADIUS_METERS : Infinity
		const highPitchMeters = highPitchTreeHorizonMeters(pitch)
		const effectiveCullMeters = highPitchMeters > 0 ? Math.min(midZoomMeters, highPitchMeters + 350) : midZoomMeters
		const maxTreeDistMerc = effectiveCullMeters < Infinity ? effectiveCullMeters / metersPerMercator : Infinity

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

		const watched =
			event.sourceId === MailwomanTreesTileSetID ||
			event.sourceId === MailwomanNatureTileSetID ||
			event.sourceId === MailwomanStreetsTileSetID ||
			event.sourceId === MailwomanBuildingsTileSetID ||
			event.sourceId === MailwomanBaseTileSetID

		if (!watched) return

		const canonical = event.tile?.tileID?.canonical

		if (canonical) {
			for (const tile of this.#tiles.values()) {
				if (z15TileOverlaps(tile.x, tile.y, canonical.z, canonical.x, canonical.y)) {
					this.#dirtyTiles.add(tile.key)
				}
			}

			for (const emptyKey of this.#emptyAtRev.keys()) {
				const rx = Math.floor(emptyKey / TREE_TILE_SCALE)
				const ry = emptyKey - rx * TREE_TILE_SCALE

				if (z15TileOverlaps(rx, ry, canonical.z, canonical.x, canonical.y)) {
					this.#emptyAtRev.delete(emptyKey)
				}
			}

			this.#sourceRevision++
			this.#stagedSnapshot = null
			this.#scheduleSync()

			return
		}

		if (event.isSourceLoaded) {
			this.#sourceRevision++
			this.#stagedSnapshot = null
			this.#scheduleSync()
		}
	}

	#onStyleData = (): void => {
		if (this.#map) {
			this.#hideExtrudedTreeLayers(this.#map)
		}
	}

	#onMoveEnd = (): void => {
		this.#stagedSnapshot = null
		this.#scheduleSync()
	}

	#onIdle = (): void => {
		if (this.#settledRevision !== this.#sourceRevision) {
			this.#sourceRevision++
			this.#settledRevision = this.#sourceRevision
			this.#stagedSnapshot = null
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
			this.#dirtyTiles.clear()
			this.#emptyAtRev.clear()
			this.#stagedSnapshot = null

			this.#sourceRevision++
			this.#activeSourceID = sourceID
			this.#sourceHasChmCoverage = sourceAdvertisesChmCoverage(map, sourceID)
		} else if (!this.#sourceHasChmCoverage && sourceAdvertisesChmCoverage(map, sourceID)) {
			this.#sourceHasChmCoverage = true
		}

		if (map.getZoom() < TREE_MIN_ZOOM) return

		// Defer CPU-heavy tile staging while the camera moves; `moveend` triggers the settled pass.
		if (map.isMoving()) return

		// When the active `trees` source ships CHM coverage polygons, wait for its covering tiles
		// to settle before staging so procedural scatter never flashes and pops over CHM clearings.
		if (sourceID && this.#sourceHasChmCoverage && !map.isSourceLoaded(sourceID)) return

		// Wait for the buildings footprint source to finish loading so newly staged trees
		// never materialize inside buildings before their footprint mask arrives.
		const buildingsSource = map.getSource(MailwomanBuildingsTileSetID)
			? MailwomanBuildingsTileSetID
			: map.getSource(MailwomanBaseTileSetID)
				? MailwomanBaseTileSetID
				: null

		if (buildingsSource && !map.isSourceLoaded(buildingsSource)) return

		const rev = this.#sourceRevision
		const visible = this.#visibleTiles()
		const missing: Array<readonly [number, number, number]> = []

		for (const [x, y] of visible) {
			const key = tileNumericKey(x, y)
			const existing = this.#tiles.get(key)

			if (existing) {
				if (this.#dirtyTiles.has(key)) {
					missing.push([key, x, y])
				}

				continue
			}

			if (this.#emptyAtRev.get(key) !== rev) {
				missing.push([key, x, y])
			}
		}

		if (!missing.length) {
			this.#stagedSnapshot = null

			return
		}

		const center = map.getCenter()
		const camKey = `${center.lng.toFixed(6)},${center.lat.toFixed(6)},${map.getZoom().toFixed(3)},${map.getPitch().toFixed(1)},${map.getBearing().toFixed(1)}`
		const startMs = performance.now()
		let snapshot: TreeStageSnapshot

		if (
			this.#stagedSnapshot &&
			this.#stagedSnapshot.rev === rev &&
			this.#stagedSnapshot.sourceID === sourceID &&
			this.#stagedSnapshot.camKey === camKey
		) {
			snapshot = this.#stagedSnapshot.snapshot
		} else {
			snapshot = prepareTreeStageSnapshot(map, sourceID)
			this.#stagedSnapshot = { rev, sourceID, camKey, snapshot }
		}

		if (snapshot.sawChmCoverage) {
			this.#sourceHasChmCoverage = true
		}

		let uploaded = false
		let processed = 0

		for (const [key, x, y] of missing) {
			if (processed > 0 && performance.now() - startMs >= TREE_STAGE_BUDGET_MS) {
				break
			}

			const bucket = stageTreeTile(snapshot, key, x, y)
			const previous = this.#tiles.get(key)
			this.#dirtyTiles.delete(key)

			processed++

			if (!bucket || !bucket.seen.size) {
				if (previous) {
					this.#releaseTile(gl, previous)
					this.#tiles.delete(key)
					this.stats.tilesResident = this.#tiles.size
					uploaded = true
				}

				this.#emptyAtRev.set(key, rev)

				continue
			}

			const preserveUploadTime = previous?.uploadedAtMs

			if (previous) {
				this.#releaseTile(gl, previous)
				this.#tiles.delete(key)
			}

			this.#emptyAtRev.delete(key)
			this.#uploadTile(gl, key, x, y, bucket.archetypes, preserveUploadTime)
			uploaded = true
		}

		if (processed < missing.length) {
			this.#scheduleSync()
		} else {
			this.#stagedSnapshot = null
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
		archetypes: StagedTree[][],
		uploadedAtMs = performance.now()
	): void {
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

			const mesh = this.#meshes[archetype]
			const program = this.#program
			const vaoReady = Boolean(program && mesh)
			const vao = vaoReady ? this.#createBatchVAO(gl, program!, mesh!, instanceBuffer) : gl.createVertexArray()!

			batches.push({
				archetype,
				instanceBuffer,
				vao,
				vaoReady,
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
			unitMeters: tileUnitMeters(TREE_TILE_ZOOM, y, TREE_TILE_EXTENT),
			lastDrawn: this.#frame,
			uploadedAtMs,
		})

		this.stats.tilesResident = this.#tiles.size
		this.stats.treesResident += treeCount
		this.stats.gpuBytes += bytes
	}

	#releaseTile(gl: WebGL2RenderingContext, tile: ResidentTreeTile): void {
		for (const batch of tile.batches) {
			gl.deleteVertexArray(batch.vao)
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
		this.#dirtyTiles.clear()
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

		const state = treeRenderState(zoom, {
			fadeIn: this.#look.fadeInZoom,
			densityMid: this.#look.densityMidZoom,
			densityFull: this.#look.densityFullZoom,
		})

		this.stats.density = state.density
		this.stats.detailLowWeight = state.lowWeight
		this.stats.detailHighWeight = state.highWeight
		this.stats.treesDrawn = 0
		this.stats.trianglesDrawn = 0

		if (!state.visible) return

		this.#ensureFoliagePack()

		if (!this.#meshes.length) return

		this.#frame++
		const hadProgram = this.#program !== null
		this.#ensureProgram(gl, args.shaderData)
		const program = this.#program!

		if (!hadProgram && this.#tiles.size) {
			this.#rebuildAllVAOs(gl)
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
		const pitch = this.#map.getPitch()
		const trunkScale = zoomFadeOpacity(pitch, this.#look.trunkExpandPitch[0], this.#look.trunkExpandPitch[1])
		const horizonDistM = highPitchTreeHorizonMeters(pitch)
		const effectiveDensity = Math.min(1, state.density * this.#look.densityScale)
		bindTreeLookUniforms(gl, uniform, this.#look)
		gl.uniform1f(uniform("u_density"), effectiveDensity)
		gl.uniform1f(uniform("u_trunk_scale"), trunkScale)
		gl.uniform1f(uniform("u_horizon_dist_m"), horizonDistM)

		let treesDrawn = 0
		let trianglesDrawn = 0
		let anyTileFading = false
		const nowMs = performance.now()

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
				const tileFade = Math.min(1, Math.max(0, (nowMs - tile.uploadedAtMs) / TILE_FADE_IN_MS))

				if (tileFade < 1) {
					anyTileFading = true
				}

				const opacity = state.globalOpacity * tileFade

				if (opacity <= MIN_DRAW_OPACITY) continue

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
				gl.uniform1f(uniform("u_detail_opacity"), opacity)
				gl.uniform1i(uniform("u_detail_invert"), 0)

				for (const batch of tile.batches) {
					if (!batch.vaoReady) continue

					const activeCount = Math.min(batch.count, Math.max(1, Math.ceil(batch.count * effectiveDensity)))
					const mesh = this.#meshes[batch.archetype]!
					gl.uniform1f(uniform("u_total_instances"), batch.count)
					gl.bindVertexArray(batch.vao)

					if (shadowPass) {
						if (mesh.shadowIndexCount > 0) {
							gl.drawElementsInstanced(gl.TRIANGLES, mesh.shadowIndexCount, gl.UNSIGNED_SHORT, 0, activeCount)
						}
					} else {
						gl.drawElementsInstanced(
							gl.TRIANGLES,
							mesh.bodyIndexCount,
							gl.UNSIGNED_SHORT,
							mesh.bodyIndexOffsetBytes,
							activeCount
						)

						trianglesDrawn += activeCount * mesh.bodyTriangleCount
						treesDrawn += activeCount
					}
				}
			}
		}

		if (this.#lineupEnabled && this.#program && this.#meshes.length) {
			drawTreeLineupPreview({
				gl,
				map: this.#map,
				lineup: this.#lineup,
				rebuildVAOs: () => this.#rebuildLineupVAOs(gl),
				meshes: this.#meshes,
				uniform,
				mainMatrix: this.#mainMatrix,
				fallbackMatrix: this.#fallbackMatrix,
				args,
				cam,
			})
		}

		gl.bindVertexArray(null)
		this.stats.treesDrawn = treesDrawn
		this.stats.trianglesDrawn = trianglesDrawn
		this.#evict(gl)

		if (anyTileFading) {
			this.#map.triggerRepaint()
		}
	}

	#rebuildLineupVAOs(gl: WebGL2RenderingContext): void {
		if (!this.#lineup.buffers.length || !this.#program || !this.#meshes.length) return

		for (const vao of this.#lineup.vaos) {
			gl.deleteVertexArray(vao)
		}

		this.#lineup.vaos = this.#lineup.buffers.map((buf, id) =>
			this.#createBatchVAO(gl, this.#program!, this.#meshes[id]!, buf)
		)
	}
}
