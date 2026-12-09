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
import type {
	CustomLayerInterface,
	CustomRenderMethodInput,
	DataDrivenPropertyValueSpecification,
	Map as MapLibreMap,
	MapSourceDataEvent,
} from "maplibre-gl"

import { MIN_DRAW_OPACITY, zoomFadeOpacity } from "../dither.ts"
import { cameraMercatorPosition, isTileBehindGlobeHorizon, mercatorWorld, tileUnitMeters } from "../mercator-world.ts"
import {
	type BuildingOcclusionPrism,
	findSightlineOccluderAssembly,
	pitchAccordionFactor,
	pitchLabelOpacity,
} from "./occlusion.ts"
import { type BuildingProgram, linkBuildingProgram } from "./shader.ts"
import { buildingTileKey, buildMissingBuildingTileMeshes, type StagedTileMesh } from "./stage.ts"
import { BUILDING_TILE_EXTENT, BUILDING_VERTEX_FLOATS } from "./triangulate.ts"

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
const MIN_TILE_ZOOM = 11

/**
 * Maximum vector tile zoom bucketed by the layer, matching MapLibre's reparsed tile grid at street zoom.
 */
const MAX_TILE_ZOOM = 18

/**
 * GPU memory budget for resident vector-building tile meshes before off-screen tiles evict LRU.
 */
const BUILDING_GPU_BUDGET_BYTES = 56 * 1024 * 1024

const EARTH_CIRCUMFERENCE_METERS = 40_075_016.686

const VERTEX_STRIDE = BUILDING_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT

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
 * Maximum MapLibre zoom passed to `setLayerZoomRange` when hiding a faded-out symbol layer
 * so zero-opacity labels release collision boxes without altering user visibility toggles.
 */
const MAPLIBRE_MAX_ZOOM = 24

/**
 * Opacity quantization step for pitch-driven symbol fade updates during continuous camera motion.
 */
const LABEL_OPACITY_STEP = 16

/**
 * Maximum horizontal camera distance in meters for a tile to affect the 110 m sightline cutoff.
 */
const SIGHTLINE_TILE_MARGIN_METERS = 180

/**
 * Camera altitude in meters above which no building can come within the 110 m sightline cutoff.
 */
const SIGHTLINE_MAX_CAMERA_ALTITUDE_METERS = 600

interface PitchLabelSpec {
	readonly id: string
	readonly startZoom: number
	readonly endZoom: number
	readonly hasIcon: boolean
}

/**
 * Symbol layers whose zoom floor rises as camera pitch lifts buildings into 3D.
 *
 * Parks and transit landmarks stay visible at neighborhood overview zoom while commercial
 * venue badges and house numbers defer until street-block close-up zoom.
 */
const PITCH_LABEL_SPECS: readonly PitchLabelSpec[] = [
	{ id: "pois_landmarks", startZoom: 16, endZoom: 16.6, hasIcon: true },
	{ id: "pois", startZoom: 18.2, endZoom: 18.8, hasIcon: true },
	{ id: "address_label", startZoom: 18.5, endZoom: 19.1, hasIcon: false },
]

interface PitchLabelBaseline {
	readonly minzoom: number
	readonly maxzoom: number
	readonly hasIcon: boolean
	readonly iconOpacity: DataDrivenPropertyValueSpecification<number> | undefined
	readonly textOpacity: DataDrivenPropertyValueSpecification<number> | undefined
	lastOpacity: number
	lastActive: boolean
}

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
	buildingCount: number
	bytes: number
	unitMeters: number
	prisms: readonly BuildingOcclusionPrism[]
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
	#tiles = new Map<number, ResidentBuildingTile>()
	#emptyAtRev = new Map<number, number>()
	#sourceRevision = 0
	#settledRevision = -1
	#activeSourceID: string | null = null
	#frame = 0
	#syncFrame = 0
	#mutatingStyle = false
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)
	#hiddenLayers = new Map<string, DataDrivenPropertyValueSpecification<number> | undefined>()
	#pitchLabels = new Map<string, PitchLabelBaseline>()

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#map = map
		this.#gl = gl
		map.on("sourcedata", this.#onSourceData)
		map.on("styledata", this.#onStyleData)
		map.on("move", this.#onMove)
		map.on("moveend", this.#onMoveEnd)

		map.on("idle", this.#onIdle)
		;(globalThis as { __mailwomanVectorBuildings?: VectorBuildingsStats }).__mailwomanVectorBuildings = this.stats
		this.#muteExtrudedBuildingLayers(map)
		this.#syncPitchLabels(map)
		this.#scheduleSync()
	}

	onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		cancelAnimationFrame(this.#syncFrame)
		map.off("sourcedata", this.#onSourceData)
		map.off("styledata", this.#onStyleData)
		map.off("move", this.#onMove)
		map.off("moveend", this.#onMoveEnd)
		map.off("idle", this.#onIdle)

		for (const [layerID, opacity] of this.#hiddenLayers) {
			if (map.getLayer(layerID)) {
				map.setPaintProperty(layerID, "fill-extrusion-opacity", opacity)
			}
		}

		this.#hiddenLayers.clear()

		for (const [layerID, baseline] of this.#pitchLabels) {
			if (map.getLayer(layerID)) {
				map.setLayerZoomRange(layerID, baseline.minzoom, baseline.maxzoom)
				map.setPaintProperty(layerID, "text-opacity", baseline.textOpacity)

				if (baseline.hasIcon) {
					map.setPaintProperty(layerID, "icon-opacity", baseline.iconOpacity)
				}
			}
		}

		this.#pitchLabels.clear()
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
		const grp = program.attributes.get("a_group") ?? -1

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

		if (grp >= 0) {
			gl.enableVertexAttribArray(grp)
			gl.vertexAttribPointer(grp, 1, gl.FLOAT, false, VERTEX_STRIDE, 36)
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

		const program = linkBuildingProgram(gl, shaderData.vertexShaderPrelude, shaderData.define)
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
		const style = map.getStyle()

		if (!style?.layers?.length) return

		for (const styleLayer of style.layers) {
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

	#syncPitchLabels(map: MapLibreMap): void {
		const style = map.getStyle()

		if (!style?.layers?.length) return

		const zoom = map.getZoom()
		let buildingsHidden = false

		try {
			buildingsHidden = map.getLayoutProperty(this.id, "visibility") === "none"
		} catch {
			// Treat buildings as visible when the layer layout lookup is unavailable.
		}

		const pitch = buildingsHidden ? 0 : map.getPitch()
		this.#mutatingStyle = true

		try {
			for (const spec of PITCH_LABEL_SPECS) {
				const layer = map.getLayer(spec.id)

				if (!layer) continue

				let baseline = this.#pitchLabels.get(spec.id)

				if (!baseline) {
					baseline = {
						minzoom: layer.minzoom ?? 0,
						maxzoom: layer.maxzoom ?? MAPLIBRE_MAX_ZOOM,
						hasIcon: spec.hasIcon,
						iconOpacity: spec.hasIcon
							? (map.getPaintProperty(spec.id, "icon-opacity") as
									| DataDrivenPropertyValueSpecification<number>
									| undefined)
							: undefined,
						textOpacity: map.getPaintProperty(spec.id, "text-opacity") as
							| DataDrivenPropertyValueSpecification<number>
							| undefined,
						lastOpacity: -1,
						lastActive: true,
					}

					this.#pitchLabels.set(spec.id, baseline)
				}

				const rawOpacity = pitchLabelOpacity(zoom, pitch, spec.startZoom, spec.endZoom)
				const quantized = Math.round(rawOpacity * LABEL_OPACITY_STEP) / LABEL_OPACITY_STEP
				const active = quantized > MIN_DRAW_OPACITY

				if (active !== baseline.lastActive) {
					map.setLayerZoomRange(
						spec.id,
						active ? baseline.minzoom : MAPLIBRE_MAX_ZOOM,
						active ? baseline.maxzoom : MAPLIBRE_MAX_ZOOM
					)

					baseline.lastActive = active
				}

				if (quantized !== baseline.lastOpacity) {
					map.setPaintProperty(spec.id, "text-opacity", quantized)

					if (spec.hasIcon) {
						map.setPaintProperty(spec.id, "icon-opacity", quantized)
					}

					baseline.lastOpacity = quantized
				}
			}
		} finally {
			this.#mutatingStyle = false
		}
	}

	#visibleTiles(): VisibleBuildingTile[] {
		const map = this.#map

		if (!map || map.getZoom() < BUILDING_MIN_ZOOM) return []

		const seen = new Set<string>()
		const tiles: VisibleBuildingTile[] = []

		for (const id of map.coveringTiles({ tileSize: 512, minzoom: MIN_TILE_ZOOM, maxzoom: MAX_TILE_ZOOM })) {
			const { x, y, z } = id.canonical

			if (z < MIN_TILE_ZOOM || z > MAX_TILE_ZOOM) continue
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

	#onStyleData = (): void => {
		if (this.#mutatingStyle || !this.#map) return
		this.#syncPitchLabels(this.#map)
	}

	#onMove = (): void => {
		if (this.#map) {
			this.#syncPitchLabels(this.#map)
		}
	}

	#onMoveEnd = (): void => {
		if (this.#map) {
			this.#syncPitchLabels(this.#map)
		}

		this.#scheduleSync()
	}

	#onIdle = (): void => {
		if (this.#map) {
			this.#syncPitchLabels(this.#map)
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

	#syncMissingTiles(): void {
		const map = this.#map
		const gl = this.#gl

		if (!map || !gl || !map.getStyle()?.layers?.length) return

		try {
			if (map.getLayoutProperty(this.id, "visibility") === "none") return
		} catch {
			// Continue when layer layout lookup is unavailable during teardown.
		}

		this.#muteExtrudedBuildingLayers(map)

		const sourceID = this.#resolveSourceID(map)
		const zoom = map.getZoom()

		if (!sourceID || zoom < BUILDING_MIN_ZOOM || !map.isSourceLoaded(sourceID)) return

		if (sourceID !== this.#activeSourceID) {
			this.#clearTiles(gl)
			this.#emptyAtRev.clear()

			this.#sourceRevision++
			this.#activeSourceID = sourceID
		}

		const rev = this.#sourceRevision
		const visible = this.#visibleTiles()
		const missing = new Map<number, readonly [number, number, number]>()
		let maxVisibleZ = 0

		for (const { x, y, z } of visible) {
			if (z > maxVisibleZ) {
				maxVisibleZ = z
			}

			const key = buildingTileKey(x, y, z)

			if (!this.#tiles.has(key) && this.#emptyAtRev.get(key) !== rev) {
				missing.set(key, [x, y, z])
			}
		}

		this.stats.tileZoom = maxVisibleZ

		if (!missing.size) return

		const stagedMeshes = buildMissingBuildingTileMeshes(map, sourceID, missing)
		let uploaded = false

		for (const [key, [x, y, z]] of missing) {
			const staged = stagedMeshes.get(key)

			if (!staged) {
				this.#emptyAtRev.set(key, rev)

				continue
			}

			this.#emptyAtRev.delete(key)
			this.#uploadTile(gl, key, x, y, z, staged)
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
			prisms: bucket.prisms,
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
		const metersPerMercator = EARTH_CIRCUMFERENCE_METERS * Math.cos((center.lat * Math.PI) / 180)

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

		gl.useProgram(program.program)
		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)
		gl.depthMask(true)
		gl.enable(gl.CULL_FACE)
		gl.cullFace(gl.BACK)
		gl.frontFace(gl.CCW)
		gl.disable(gl.BLEND)

		const uniform = (name: string) => program.uniforms.get(name) ?? null
		gl.uniform1f(uniform("u_height_scale"), heightScale)
		gl.uniform1f(uniform("u_pitch_expand"), pitchExpand)
		gl.uniform1f(uniform("u_opacity"), opacity)

		gl.uniform4f(
			uniform("u_occluder_groups"),
			occluderGroups[0],
			occluderGroups[1],
			occluderGroups[2],
			occluderGroups[3]
		)

		gl.uniform1f(uniform("u_occluder_alpha"), occluderAlpha)

		let trianglesDrawn = 0
		let culledHorizon = 0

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
			gl.drawElements(gl.TRIANGLES, tile.indexCount, gl.UNSIGNED_INT, 0)
			trianglesDrawn += tile.indexCount / 3
		}

		gl.bindVertexArray(null)
		this.stats.trianglesDrawn = trianglesDrawn
		this.stats.tilesCulledHorizon = culledHorizon
		this.#evict(gl)
	}
}
