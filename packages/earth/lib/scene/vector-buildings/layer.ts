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

import { MIN_DRAW_OPACITY, zoomFadeOpacity } from "../dither.ts"
import { cameraMercatorPosition, isTileBehindGlobeHorizon, mercatorWorld, tileUnitMeters } from "../mercator-world.ts"
import {
	type BlockColorCandidate,
	type BuildingOcclusionPrism,
	isLabelOccludedByBuildings,
	resolveBlockBuildingColors,
} from "./occlusion.ts"
import { type BuildingProgram, linkBuildingProgram } from "./shader.ts"
import {
	appendExtrudedPolygon,
	BUILDING_TILE_EXTENT,
	BUILDING_VERTEX_FLOATS,
	resolveBuildingColors,
} from "./triangulate.ts"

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
 * GPU memory budget for resident vector-building tile meshes before off-screen tiles evict LRU.
 */
const BUILDING_GPU_BUDGET_BYTES = 36 * 1024 * 1024

const VERTEX_STRIDE = BUILDING_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT

/**
 * Minimum camera pitch in degrees at which foreground buildings begin sightline dithering.
 */
const SIGHTLINE_DITHER_MIN_PITCH = 22

/**
 * Camera pitch in degrees at which sightline dithering reaches full strength.
 */
const SIGHTLINE_DITHER_FULL_PITCH = 38

/**
 * Minimum map zoom at which street-canyon sightline dithering activates so skyline overviews stay solid.
 */
const SIGHTLINE_DITHER_MIN_ZOOM = 17.5

/**
 * Map zoom at which street-canyon sightline dithering reaches full strength.
 */
const SIGHTLINE_DITHER_FULL_ZOOM = 18.2

/**
 * Target elevation in meters above ground for the camera-to-focus sightline ray.
 */
const SIGHTLINE_TARGET_ALTITUDE_METERS = 6

/**
 * Minimum camera pitch in degrees at which 3D buildings can occlude ground-anchored symbols.
 */
const SYMBOL_OCCLUSION_MIN_PITCH = 10

/**
 * Symbol layer identifiers whose features read `feature-state.occluded` for 3D building occlusion.
 */
const OCCLUDABLE_SYMBOL_LAYERS = ["pois", "address_label"] as const

/**
 * Default vertical field of view in radians before the first WebGL frame supplies `args.fov`.
 */
const DEFAULT_FOV_RADIANS = (36.87 * Math.PI) / 180

const LANDMARKS = landmarkList as Landmark[]

interface VectorBuildingsStats {
	tilesResident: number
	buildingsResident: number
	trianglesDrawn: number
	gpuBytes: number
	tileZoom: number
	opacity: number
	occludedLabels: number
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

interface PendingTileBuilding {
	readonly rings: ReadonlyArray<ReadonlyArray<readonly number[]>>
	readonly tx: number
	readonly ty: number
	readonly scale: number
	readonly baseM: number
	readonly topM: number
	readonly candidate: BlockColorCandidate
	readonly prism: BuildingOcclusionPrism
}

interface StagedTileMesh {
	seen: Set<string>
	pending: PendingTileBuilding[]
	vertices: number[]
	indices: number[]
	prisms: BuildingOcclusionPrism[]
	buildingCount: number
}

function activeTileZoomFor(zoom: number): number {
	return Math.min(MAX_TILE_ZOOM, Math.max(MIN_TILE_ZOOM, Math.floor(zoom)))
}

function tileKey(x: number, y: number, zoom: number): number {
	return x * 2 ** zoom + y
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
		occludedLabels: 0,
		tilesCulledHorizon: 0,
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
	#occlusionFrame = 0
	#lastFov = DEFAULT_FOV_RADIANS
	#hiddenLayers = new Map<string, DataDrivenPropertyValueSpecification<number> | undefined>()
	#occludedSymbols = new Map<
		string,
		{ readonly source: string; readonly sourceLayer: string; readonly id: string | number }
	>()

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#map = map
		this.#gl = gl
		map.on("sourcedata", this.#onSourceData)
		map.on("styledata", this.#onStyleData)
		map.on("move", this.#onMove)
		map.on("moveend", this.#onMoveEnd)

		map.on("idle", this.#onIdle)
		;(globalThis as { __mailwomanVectorBuildings?: VectorBuildingsStats }).__mailwomanVectorBuildings = this.stats
		this.#scheduleSync(false)
	}

	onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		cancelAnimationFrame(this.#syncFrame)
		cancelAnimationFrame(this.#occlusionFrame)
		map.off("sourcedata", this.#onSourceData)
		map.off("styledata", this.#onStyleData)
		map.off("move", this.#onMove)
		map.off("moveend", this.#onMoveEnd)
		map.off("idle", this.#onIdle)
		this.#clearOccludedSymbols(map)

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

	#onMove = (): void => {
		this.#scheduleOcclusionSync()
	}

	#onMoveEnd = (): void => {
		this.#scheduleSync(false)
		this.#scheduleOcclusionSync()
	}

	#onIdle = (): void => {
		this.#scheduleSync(true)
		this.#scheduleOcclusionSync()
	}

	#scheduleSync(settled: boolean): void {
		if (this.#syncFrame) return

		this.#syncFrame = requestAnimationFrame(() => {
			this.#syncFrame = 0
			this.#syncMissingTiles(settled)
		})
	}

	#scheduleOcclusionSync(): void {
		if (this.#occlusionFrame) return

		this.#occlusionFrame = requestAnimationFrame(() => {
			this.#occlusionFrame = 0
			this.#syncSymbolOcclusion()
		})
	}

	#clearOccludedSymbols(map: MapLibreMap): void {
		if (!this.#occludedSymbols.size) return

		for (const ref of this.#occludedSymbols.values()) {
			if (map.getSource(ref.source)) {
				map.setFeatureState({ source: ref.source, sourceLayer: ref.sourceLayer, id: ref.id }, { occluded: false })
			}
		}

		this.#occludedSymbols.clear()
		this.stats.occludedLabels = 0
	}

	#syncSymbolOcclusion(): void {
		const map = this.#map

		if (!map || !map.isStyleLoaded()) return

		const zoom = map.getZoom()
		const pitch = map.getPitch()

		if (zoom < BUILDING_MIN_ZOOM || pitch < SYMBOL_OCCLUSION_MIN_PITCH || !this.#tiles.size) {
			this.#clearOccludedSymbols(map)

			return
		}

		const activeLayers = OCCLUDABLE_SYMBOL_LAYERS.filter((layerID) => Boolean(map.getLayer(layerID)))

		if (!activeLayers.length) {
			this.#clearOccludedSymbols(map)

			return
		}

		const drawZoom = this.#activeTileZoom || activeTileZoomFor(zoom)
		const visible = this.#visibleTiles(drawZoom)
		const prisms: BuildingOcclusionPrism[] = []

		for (const [x, y] of visible) {
			const tile = this.#tiles.get(tileKey(x, y, drawZoom))

			if (tile) {
				for (const prism of tile.prisms) {
					prisms.push(prism)
				}
			}
		}

		if (!prisms.length) {
			this.#clearOccludedSymbols(map)

			return
		}

		const cam = cameraMercatorPosition(map, this.#lastFov)
		const features = map.queryRenderedFeatures({ layers: activeLayers })

		const nextOccluded = new Map<
			string,
			{ readonly source: string; readonly sourceLayer: string; readonly id: string | number }
		>()

		for (const feature of features) {
			if (feature.id == null || !feature.sourceLayer || feature.geometry.type !== "Point") continue
			const coords = feature.geometry.coordinates
			const lon = coords[0]
			const lat = coords[1]

			if (lon == null || lat == null) continue
			const [fx, fy] = mercatorWorld(lon, lat)

			if (isLabelOccludedByBuildings(cam.x, cam.y, cam.altitudeMeters, fx, fy, prisms)) {
				const stateKey = `${feature.source}:${feature.sourceLayer}:${String(feature.id)}`
				nextOccluded.set(stateKey, { source: feature.source, sourceLayer: feature.sourceLayer, id: feature.id })
			}
		}

		for (const [stateKey, ref] of this.#occludedSymbols) {
			if (!nextOccluded.has(stateKey) && map.getSource(ref.source)) {
				map.setFeatureState({ source: ref.source, sourceLayer: ref.sourceLayer, id: ref.id }, { occluded: false })
			}
		}

		for (const [stateKey, ref] of nextOccluded) {
			if (!this.#occludedSymbols.has(stateKey) && map.getSource(ref.source)) {
				map.setFeatureState({ source: ref.source, sourceLayer: ref.sourceLayer, id: ref.id }, { occluded: true })
			}
		}

		this.#occludedSymbols = nextOccluded
		this.stats.occludedLabels = nextOccluded.size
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
			const facadeRaw = typeof props["facade_color"] === "string" ? props["facade_color"].trim() : ""
			const roofRaw = typeof props["roof_color"] === "string" ? props["roof_color"].trim() : ""
			const hasExplicitColor = facadeRaw.startsWith("#") || roofRaw.startsWith("#")
			const commercialRaw = Number(props["commercial_tint"])
			const commercialTint = Number.isInteger(commercialRaw) && commercialRaw >= 0 ? commercialRaw : null
			const districtRaw = Number(props["district"])
			const districtTint = Number.isInteger(districtRaw) && districtRaw >= 0 ? districtRaw : null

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
					bucket = { seen: new Set<string>(), pending: [], vertices: [], indices: [], prisms: [], buildingCount: 0 }
					staged.set(key, bucket)
				}

				const dedup = `${String(feature.id ?? "")}:${Math.round(cLon * 1e6)}:${Math.round(cLat * 1e6)}:${Math.round(baseM * 10)}:${Math.round(topM * 10)}`

				if (bucket.seen.has(dedup)) continue
				bucket.seen.add(dedup)

				const ringMercator = new Float64Array(n * 2)
				let minMX = Infinity
				let minMY = Infinity
				let maxMX = -Infinity
				let maxMY = -Infinity
				let minTX = Infinity
				let minTY = Infinity
				let maxTX = -Infinity
				let maxTY = -Infinity

				for (let i = 0; i < n; i++) {
					const [pmx, pmy] = mercatorWorld(outer[i]![0]!, outer[i]![1]!)
					ringMercator[i * 2] = pmx
					ringMercator[i * 2 + 1] = pmy
					minMX = Math.min(minMX, pmx)
					minMY = Math.min(minMY, pmy)
					maxMX = Math.max(maxMX, pmx)
					maxMY = Math.max(maxMY, pmy)
					const ptx = (pmx * scale - tx) * BUILDING_TILE_EXTENT
					const pty = (pmy * scale - ty) * BUILDING_TILE_EXTENT
					minTX = Math.min(minTX, ptx)
					minTY = Math.min(minTY, pty)
					maxTX = Math.max(maxTX, ptx)
					maxTY = Math.max(maxTY, pty)
				}

				bucket.pending.push({
					rings: poly,
					tx,
					ty,
					scale,
					baseM,
					topM,
					candidate: {
						minX: minTX,
						minY: minTY,
						maxX: maxTX,
						maxY: maxTY,
						hasExplicitColor,
						commercialTint,
						districtTint,
						wall,
						roof,
					},
					prism: {
						minX: minMX,
						minY: minMY,
						maxX: maxMX,
						maxY: maxMY,
						baseM,
						topM,
						ring: ringMercator,
					},
				})
			}
		}

		let uploaded = false

		for (const [key, [x, y]] of missing) {
			const bucket = staged.get(key)

			if (!bucket || !bucket.pending.length) {
				if (settled && map.areTilesLoaded()) {
					this.#empty.add(key)
				}

				continue
			}

			const unitMeters = tileUnitMeters(y, tileZoom, BUILDING_TILE_EXTENT)

			const resolvedColors = resolveBlockBuildingColors(
				bucket.pending.map((item) => item.candidate),
				unitMeters
			)

			for (let i = 0; i < bucket.pending.length; i++) {
				const item = bucket.pending[i]!
				const colors = resolvedColors[i]!

				bucket.buildingCount++
				bucket.prisms.push(item.prism)

				appendExtrudedPolygon(bucket, {
					rings: item.rings,
					tx: item.tx,
					ty: item.ty,
					scale: item.scale,
					baseM: item.baseM,
					topM: item.topM,
					wallRGB: colors.wall,
					roofRGB: colors.roof,
				})
			}

			if (!bucket.indices.length) continue

			this.#uploadTile(gl, key, x, y, tileZoom, bucket)
			uploaded = true
		}

		if (uploaded) {
			this.#evict(gl)
			this.#scheduleOcclusionSync()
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

		this.#lastFov = args.fov
		const cam = cameraMercatorPosition(this.#map, args.fov)
		const center = this.#map.getCenter()
		const [targetMX, targetMY] = mercatorWorld(center.lng, center.lat)

		const sightlineWeight =
			zoomFadeOpacity(this.#map.getPitch(), SIGHTLINE_DITHER_MIN_PITCH, SIGHTLINE_DITHER_FULL_PITCH) *
			zoomFadeOpacity(zoom, SIGHTLINE_DITHER_MIN_ZOOM, SIGHTLINE_DITHER_FULL_ZOOM)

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
		gl.uniform1f(uniform("u_sightline_weight"), sightlineWeight)

		let trianglesDrawn = 0
		let culledHorizon = 0

		for (const [x, y, wrap] of visible) {
			const tile = this.#tiles.get(tileKey(x, y, drawZoom))

			if (!tile) continue

			tile.lastDrawn = this.#frame

			const data = args.getProjectionData({
				tileID: { wrap, canonical: { x, y, z: drawZoom } },
				applyGlobeMatrix: true,
			})

			if (isTileBehindGlobeHorizon(x, y, drawZoom, data.clippingPlane, data.projectionTransition)) {
				culledHorizon++

				continue
			}

			gl.uniformMatrix4fv(uniform("u_projection_matrix"), false, Float32Array.from(data.mainMatrix))
			gl.uniform4fv(uniform("u_projection_tile_mercator_coords"), data.tileMercatorCoords)
			gl.uniform4fv(uniform("u_projection_clipping_plane"), data.clippingPlane)
			gl.uniform1f(uniform("u_projection_transition"), data.projectionTransition)
			gl.uniformMatrix4fv(uniform("u_projection_fallback_matrix"), false, Float32Array.from(data.fallbackMatrix))
			gl.uniform1f(uniform("u_unit_meters"), tile.unitMeters)

			const camTileX = (cam.x * scale - (x + wrap * scale)) * BUILDING_TILE_EXTENT
			const camTileY = (cam.y * scale - y) * BUILDING_TILE_EXTENT
			gl.uniform3f(uniform("u_camera_m"), camTileX * tile.unitMeters, camTileY * tile.unitMeters, cam.altitudeMeters)

			const targetTileX = (targetMX * scale - (x + wrap * scale)) * BUILDING_TILE_EXTENT
			const targetTileY = (targetMY * scale - y) * BUILDING_TILE_EXTENT

			gl.uniform3f(
				uniform("u_target_m"),
				targetTileX * tile.unitMeters,
				targetTileY * tile.unitMeters,
				SIGHTLINE_TARGET_ALTITUDE_METERS
			)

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
