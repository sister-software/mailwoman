// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Extrudes compact `MWB2` building tiles across distance-selected `z12`, `z13`, and `z14` tiers.
 *
 * Each tile uploads two buffers once and keeps no CPU copy after upload.
 * Positions go through MapLibre's projectTileFor3D shader function to follow globe and Mercator projections.
 */

import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import { clamp, smoothstep } from "@mailwoman/core/math/numeric"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"

import { FULL_OPACITY_THRESHOLD, MIN_DRAW_OPACITY, zoomFadeOpacity } from "../dither.ts"
import { cameraMercatorPosition, isTileBehindGlobeHorizon, mercatorWorld } from "../mercator-world.ts"
import { pitchAccordionFactor } from "../vector-buildings/occlusion.ts"
import {
	createBuildingStyleOverlayState,
	restoreBuildingStyleOverlays,
	syncPitchLabels,
} from "../vector-buildings/pitch-labels.ts"
import { selectSceneGPUBudgetBytes } from "../webgl.ts"
import { decodeBuildingTile, ROOF_STRIDE, TILE_EXTENT, WALL_STRIDE } from "./decode.ts"
import {
	type CompactProgramSet,
	type CompactShaderProgram,
	HORIZON_FADE_START_RATIO,
	linkCompactPrograms,
	MAX_HIDDEN_AREAS,
} from "./shader.ts"
import {
	COARSE_COVERING_SPLIT_ZOOM,
	COARSE_SKYLINE_ZOOM,
	COMPACT_MIN_ZOOM,
	compactHorizonDistanceMeters,
	compactTileKey,
	type CoveringTileCoord,
	DETAIL_TILE_ZOOM,
	selectCompactBuildingTiles,
} from "./tiers.ts"

/**
 * The lowest map zoom the layer draws at.
 */
export const COMPACT_BUILDINGS_MIN_ZOOM = COMPACT_MIN_ZOOM

const MIN_ZOOM = COMPACT_BUILDINGS_MIN_ZOOM

/**
 * Zoom at which extruded buildings reach full height.
 */
const BUILDING_POP_END_ZOOM = 12.4

/**
 * Zoom at which extruded buildings reach full screen-door opacity.
 */
const BUILDING_FADE_END_ZOOM = 12.6

/**
 * Minimum zoom at which compact buildings render during flat top-down views (`pitch <= 8°`).
 *
 * Below this zoom, flat views display crisp 2D building fills without sub-pixel dither aliasing.
 */
const FLAT_VIEW_MIN_ZOOM = 12.2

/**
 * Fade-in duration in milliseconds for newly uploaded compact building tiles.
 */
const TILE_FADE_IN_MS = 220

/**
 * Fade-in duration in milliseconds for procedural building facade textures after a tile uploads.
 */
const TEXTURE_FADE_IN_MS = 420

/**
 * Transition duration in milliseconds when toggling the building textures layer switch.
 */
const TEXTURE_TOGGLE_MS = 280

/**
 * Zoom range over which stylized wall and roof materials emerge from the monochrome pastel base.
 */
const MATERIAL_MIX_MIN_ZOOM = 14.2
const MATERIAL_MIX_MAX_ZOOM = 16.8
const MATERIAL_MIX_BASE_WEIGHT = 0.12

/**
 * Zoom range over which procedural windows and architectural trim emerge at street level.
 */
const WINDOW_MIX_MIN_ZOOM = 15.8
const WINDOW_MIX_MAX_ZOOM = 17.6

/**
 * Zoom range over which directional building cast shadows fade in on the ground plane.
 */
const SHADOW_MIN_ZOOM = 14.2
const SHADOW_MAX_ZOOM = 15.6
const SHADOW_MAX_ALPHA = 0.24
const SHADOW_STENCIL_BIT = 0x80

/**
 * GPU memory budgets before off-screen tiles evict LRU.
 */
const MOBILE_GPU_BUDGET_BYTES = 56 * 1024 * 1024
const DESKTOP_GPU_BUDGET_BYTES = 128 * 1024 * 1024

/**
 * Minimum camera altitude in meters above which foreground tiles use the discard-free opaque shader.
 */
const LENS_OPAQUE_MIN_ALTITUDE_METERS = 450

/**
 * Minimum horizontal camera distance in meters for a tile to skip near-lens discard.
 */
const LENS_OPAQUE_MIN_DIST_METERS = 22

/**
 * Minimum pitch expansion factor before near-lens clearance dithering activates.
 */
const MIN_LENS_PITCH_EXPAND = 0.01

/**
 * Tile requests the layer keeps in flight at once.
 */
/**
 * Pitch threshold above which street-level covering queries also include coarse z12/z13 skyline tiles.
 */
const DEEP_PITCH_SKYLINE_QUERY_DEGREES = 62

const MAX_REQUESTS = 6

/**
 * The tile worker's answer for a coordinate its archive holds no tile for.
 */
const HTTP_NO_CONTENT = 204

/**
 * The tile worker's answer for a zoom outside the archive when the archive starts at a higher minimum zoom.
 */
const HTTP_BAD_REQUEST = 400

/**
 * The tile worker's answer for a zoom outside the archive.
 */
const HTTP_NOT_FOUND = 404

/**
 * Tile load times kept in {@link CompactBuildingsStats.tileReadyMs}.
 */
const TILE_TIMES_KEPT = 200

/**
 * GPU frame times kept in {@link CompactBuildingsStats.gpuFrameMs}: ten seconds at 60 frames per second.
 */
const FRAME_TIMES_KEPT = 600

/**
 * Timer queries waiting for their results at once.
 * A query's result arrives a few frames after it ends.
 */
const MAX_TIMER_QUERIES = 4

/**
 * Statistics the layer publishes on `globalThis.__mailwomanBuildings3d` for measurement.
 */
export interface CompactBuildingsStats {
	tilesResident: number
	tilesByZoom: Record<number, number>
	gpuBytes: number
	buildings: number
	requests: number
	/**
	 * Milliseconds from the layer's creation to the first frame that drew a building, or `null` before one.
	 */
	firstDrawMs: number | null
	/**
	 * Milliseconds from each tile request to its upload, newest last,
	 * for the time from a camera move to buildings.
	 */
	tileReadyMs: number[]
	/**
	 * GPU milliseconds of the layer's draws in recent frames, from
	 * `EXT_disjoint_timer_query_webgl2` when the context has it.
	 */
	gpuFrameMs: number[]
}

interface ResidentTile {
	readonly z: number
	readonly x: number
	readonly y: number
	readonly key: string
	readonly wallVAO: WebGLVertexArrayObject
	readonly roofVAO: WebGLVertexArrayObject
	readonly buffers: WebGLBuffer[]
	readonly wallCount: number
	readonly roofIndexCount: number
	readonly bytes: number
	readonly buildings: number
	readonly uploadedAtMs: number
	textureStartMs: number
	instantGeometry: boolean
	lastDrawn: number
	readonly unitMeters: number
}

interface PreparedTileDraw {
	readonly tile: ResidentTile
	readonly projection: ReturnType<CustomRenderMethodInput["getProjectionData"]>
	readonly uniformParams: {
		readonly unitMeters: number
		readonly opacity: number
		readonly materialMix: number
		readonly windowMix: number
		readonly shadowAlpha: number
		readonly camM: readonly [number, number, number]
	}
}

interface CompactFrameUniforms {
	readonly heightScale: number
	readonly pitchExpand: number
	readonly horizonDistM: number
}

/**
 * The layer's id in the map style.
 */
export const COMPACT_BUILDINGS_LAYER_ID = "compact-buildings"

/**
 * Style layer id of the companion toggle layer controlling procedural building facade textures.
 */
export const BUILDING_TEXTURES_LAYER_ID = "building-textures"

/**
 * Creates the lightweight custom toggle layer whose MapLibre visibility property controls
 * whether {@link CompactBuildingsLayer} renders procedural facade textures.
 */
export function createBuildingTexturesToggleLayer(): CustomLayerInterface {
	return {
		id: BUILDING_TEXTURES_LAYER_ID,
		type: "custom",
		renderingMode: "2d",
		render: () => {},
	}
}

function easeOutCubic(t: number): number {
	const inv = 1 - clamp(t, 0, 1)

	return 1 - inv * inv * inv
}

export class CompactBuildingsLayer implements CustomLayerInterface {
	readonly id = COMPACT_BUILDINGS_LAYER_ID
	readonly type = "custom"
	readonly renderingMode = "3d"

	readonly stats: CompactBuildingsStats = {
		tilesResident: 0,
		tilesByZoom: {},
		gpuBytes: 0,
		buildings: 0,
		requests: 0,
		firstDrawMs: null,
		tileReadyMs: [],
		gpuFrameMs: [],
	}

	#tileURL: (z: number, x: number, y: number) => string
	#gpuBudgetBytes = selectSceneGPUBudgetBytes(MOBILE_GPU_BUDGET_BYTES, DESKTOP_GPU_BUDGET_BYTES)
	#styleOverlay = createBuildingStyleOverlayState()
	#hidden = new Float32Array(MAX_HIDDEN_AREAS * 4)
	#hiddenCount = 0
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#programsByVariant = new Map<string, CompactProgramSet>()
	#programs: CompactProgramSet | null = null
	#cornerBuffer: WebGLBuffer | null = null
	#tiles = new Map<string, ResidentTile>()
	#residentKeys = new Set<string>()
	#empty = new Set<string>()
	#unavailableZooms = new Set<number>()
	#pending = new Map<string, AbortController>()
	#fetching = true
	#frame = 0
	#created = performance.now()
	#texturesTarget = true
	#texturesFrom = 1
	#texturesTransitionAtMs = 0
	#gpuTimerEnabled: boolean
	#staging: boolean
	#onViewportCovered: (() => void) | null
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)
	#timer: { extension: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }; queries: WebGLQuery[] } | null = null

	/**
	 * @param tileURL The URL of tile `(z, x, y)`, such as `<tileset>/<z>/<x>/<y>.bin`.
	 * @param options Optional profiling and initial-handoff switches.
	 * GPU timer queries stay off unless requested.
	 */
	constructor(
		tileURL: (z: number, x: number, y: number) => string,
		options?: {
			readonly gpuTimer?: boolean
			readonly deferDrawUntilCovered?: boolean
			readonly onViewportCovered?: () => void
		}
	) {
		this.#tileURL = tileURL
		this.#gpuTimerEnabled = options?.gpuTimer ?? false
		this.#staging = options?.deferDrawUntilCovered ?? false
		this.#onViewportCovered = options?.onViewportCovered ?? null
	}

	#onStyleData = (): void => {
		if (!this.#map || this.#styleOverlay.mutatingStyle) return

		syncPitchLabels(this.#map, this.id, this.#styleOverlay)
	}

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#map = map
		this.#gl = gl
		this.#cornerBuffer = gl.createBuffer()
		gl.bindBuffer(gl.ARRAY_BUFFER, this.#cornerBuffer)
		// The four corners of a wall quad as (along the edge, up the wall), drawn as a triangle strip.
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)

		if (this.#gpuTimerEnabled) {
			const extension = gl.getExtension("EXT_disjoint_timer_query_webgl2") as {
				TIME_ELAPSED_EXT: number
				GPU_DISJOINT_EXT: number
			} | null

			if (extension) {
				this.#timer = { extension, queries: [] }
			}
		}

		map.on("styledata", this.#onStyleData)
		;(globalThis as { __mailwomanBuildings3d?: CompactBuildingsStats }).__mailwomanBuildings3d = this.stats
	}

	onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		map.off("styledata", this.#onStyleData)
		restoreBuildingStyleOverlays(map, this.#styleOverlay)

		for (const controller of this.#pending.values()) {
			controller.abort()
		}

		for (const tile of this.#tiles.values()) {
			this.#release(gl, tile)
		}

		this.#tiles.clear()
		this.#residentKeys.clear()
		this.#syncZoomStats()

		if (this.#cornerBuffer) {
			gl.deleteBuffer(this.#cornerBuffer)
		}

		this.#deletePrograms(gl)
		this.#map = null
		this.#gl = null
	}

	#deletePrograms(gl: WebGL2RenderingContext): void {
		for (const set of this.#programsByVariant.values()) {
			gl.deleteProgram(set.wall.program)
			gl.deleteProgram(set.wallOpaque.program)
			gl.deleteProgram(set.roof.program)
			gl.deleteProgram(set.roofOpaque.program)
			gl.deleteProgram(set.wallShadow.program)
			gl.deleteProgram(set.roofShadow.program)
		}

		this.#programsByVariant.clear()
		this.#programs = null
	}

	#ensurePrograms(gl: WebGL2RenderingContext, shaderData: CustomRenderMethodInput["shaderData"]): CompactProgramSet {
		let set = this.#programsByVariant.get(shaderData.variantName)

		if (!set) {
			// Pinned attribute locations let globe and Mercator program variants share every resident
			// VAO without discarding uploaded tiles across the globe-to-Mercator zoom transition.
			set = linkCompactPrograms(gl, shaderData.vertexShaderPrelude, shaderData.define)
			this.#programsByVariant.set(shaderData.variantName, set)
		}

		this.#programs = set

		return set
	}

	#coveringTiles(zoom: number, pitch: number): CoveringTileCoord[] {
		const map = this.#map!

		if (zoom < MIN_ZOOM) return []

		const deepPitch = pitch > DEEP_PITCH_SKYLINE_QUERY_DEGREES && zoom >= COARSE_COVERING_SPLIT_ZOOM
		const minQueryZoom = zoom < COARSE_COVERING_SPLIT_ZOOM || deepPitch ? COARSE_SKYLINE_ZOOM : DETAIL_TILE_ZOOM
		const maxQueryZoom = zoom < COARSE_COVERING_SPLIT_ZOOM ? COARSE_SKYLINE_ZOOM : DETAIL_TILE_ZOOM
		const seen = new Set<string>()
		const tiles: CoveringTileCoord[] = []

		for (const id of map.coveringTiles({ tileSize: 256, minzoom: minQueryZoom, maxzoom: maxQueryZoom })) {
			const { x, y, z } = id.canonical

			if (z < minQueryZoom || z > maxQueryZoom) continue
			const key = `${z}/${x}/${y}/${id.wrap}`

			if (seen.has(key)) continue
			seen.add(key)
			tiles.push({ z, x, y, wrap: id.wrap })
		}

		return tiles
	}

	#request(z: number, x: number, y: number): void {
		const key = compactTileKey(z, x, y)

		if (this.#pending.has(key) || this.#pending.size >= MAX_REQUESTS) return

		const controller = new AbortController()
		this.#pending.set(key, controller)

		this.stats.requests++

		const started = performance.now()

		void (async () => {
			try {
				const response = await fetch(this.#tileURL(z, x, y), { signal: controller.signal })

				if (response.status === HTTP_NOT_FOUND || (z < DETAIL_TILE_ZOOM && response.status === HTTP_BAD_REQUEST)) {
					if (z < DETAIL_TILE_ZOOM) {
						// Legacy z14-only archives answer 400 or 404 below their min zoom, so subdivide to finer tiers.
						this.#unavailableZooms.add(z)
					} else {
						this.#empty.add(key)
					}

					return
				}

				if (response.status === HTTP_NO_CONTENT) {
					this.#empty.add(key)

					return
				}

				if (!response.ok || !response.body) throw new Error(`building tile ${key} answered ${response.status}`)

				const bytes = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
				const decoded = decodeBuildingTile(bytes, y, z)
				this.#upload(z, x, y, key, decoded)
				this.stats.tileReadyMs.push(Math.round(performance.now() - started))

				if (this.stats.tileReadyMs.length > TILE_TIMES_KEPT) {
					this.stats.tileReadyMs.shift()
				}
			} catch (error) {
				if (!controller.signal.aborted) {
					console.warn(`[mailwoman earth] building tile ${key} failed`, error)
				}
			} finally {
				this.#pending.delete(key)
				this.#map?.triggerRepaint()
			}
		})()
	}

	#upload(z: number, x: number, y: number, key: string, decoded: ReturnType<typeof decodeBuildingTile>): void {
		const gl = this.#gl
		const programs = this.#programs

		if (!gl || !programs) return

		if (decoded.buildings === 0) {
			this.#empty.add(key)

			return
		}

		const walls = programs.wall
		const roofs = programs.roof
		const buffers: WebGLBuffer[] = []

		const buffer = (target: number, data: AllowSharedBufferSource) => {
			const created = gl.createBuffer()!
			gl.bindBuffer(target, created)
			gl.bufferData(target, data, gl.STATIC_DRAW)
			buffers.push(created)

			return created
		}

		const attribute = (program: CompactShaderProgram, name: string) => program.attributes.get(name) ?? -1

		const bindAttributes = (
			program: CompactShaderProgram,
			stride: number,
			divisor: number,
			specs: ReadonlyArray<readonly [name: string, size: number, type: number, normalized: boolean, offset: number]>
		) => {
			for (const [name, size, type, normalized, offset] of specs) {
				const location = attribute(program, name)
				gl.enableVertexAttribArray(location)
				gl.vertexAttribPointer(location, size, type, normalized, stride, offset)

				if (divisor) {
					gl.vertexAttribDivisor(location, divisor)
				}
			}
		}

		const wallVAO = gl.createVertexArray()!
		gl.bindVertexArray(wallVAO)
		gl.bindBuffer(gl.ARRAY_BUFFER, this.#cornerBuffer)
		bindAttributes(walls, 0, 0, [["a_corner", 2, gl.FLOAT, false, 0]])
		buffer(gl.ARRAY_BUFFER, decoded.walls)

		bindAttributes(walls, WALL_STRIDE, 1, [
			["a_edge", 4, gl.SHORT, false, 0],
			["a_height", 2, gl.UNSIGNED_SHORT, false, 8],
			["a_color", 4, gl.UNSIGNED_BYTE, true, 12],
			["a_run", 2, gl.UNSIGNED_SHORT, false, 16],
			["a_flags", 4, gl.UNSIGNED_BYTE, false, 20],
			["a_glass", 4, gl.UNSIGNED_BYTE, false, 24],
			["a_trim", 4, gl.UNSIGNED_BYTE, false, 28],
			["a_bays", 4, gl.UNSIGNED_BYTE, false, 32],
			["a_base_color", 4, gl.UNSIGNED_BYTE, true, 36],
		])

		const roofVAO = gl.createVertexArray()!
		gl.bindVertexArray(roofVAO)
		buffer(gl.ARRAY_BUFFER, decoded.roofVertices)

		bindAttributes(roofs, ROOF_STRIDE, 0, [
			["a_position", 2, gl.SHORT, false, 0],
			["a_z", 1, gl.UNSIGNED_SHORT, false, 4],
			["a_z_bias", 1, gl.SHORT, false, 6],
			["a_color", 4, gl.UNSIGNED_BYTE, true, 8],
			["a_base_color", 4, gl.UNSIGNED_BYTE, true, 12],
		])

		buffer(gl.ELEMENT_ARRAY_BUFFER, decoded.roofIndices)
		gl.bindVertexArray(null)

		const bytes = decoded.walls.byteLength + decoded.roofVertices.byteLength + decoded.roofIndices.byteLength
		const uploadedAtMs = performance.now()

		this.#tiles.set(key, {
			z,
			x,
			y,
			key,
			wallVAO,
			roofVAO,
			buffers,
			wallCount: decoded.wallCount,
			roofIndexCount: decoded.roofIndices.length,
			bytes,
			buildings: decoded.buildings,
			uploadedAtMs,
			textureStartMs: uploadedAtMs,
			instantGeometry: false,
			lastDrawn: this.#frame,
			unitMeters: tileUnitMeters(z, y, TILE_EXTENT),
		})

		this.#residentKeys.add(key)

		this.stats.gpuBytes += bytes
		this.stats.buildings += decoded.buildings
		this.#syncZoomStats()
	}

	#syncZoomStats(): void {
		const byZoom: Record<number, number> = {}

		for (const tile of this.#tiles.values()) {
			byZoom[tile.z] = (byZoom[tile.z] ?? 0) + 1
		}

		this.stats.tilesResident = this.#tiles.size
		this.stats.tilesByZoom = byZoom
	}

	#release(gl: WebGL2RenderingContext, tile: ResidentTile): void {
		gl.deleteVertexArray(tile.wallVAO)
		gl.deleteVertexArray(tile.roofVAO)

		for (const buffer of tile.buffers) {
			gl.deleteBuffer(buffer)
		}

		this.stats.gpuBytes -= tile.bytes
		this.stats.buildings -= tile.buildings
	}

	/**
	 * Evicts the least recently drawn tiles that the current frame didn't draw,
	 * until the layer is within its budget.
	 */
	#evict(gl: WebGL2RenderingContext): void {
		if (this.stats.gpuBytes <= this.#gpuBudgetBytes) return

		const candidates = [...this.#tiles.values()]
			.filter((tile) => tile.lastDrawn !== this.#frame)
			.toSorted((a, b) => a.lastDrawn - b.lastDrawn)

		for (const tile of candidates) {
			if (this.stats.gpuBytes <= this.#gpuBudgetBytes) break
			this.#release(gl, tile)
			this.#tiles.delete(tile.key)
			this.#residentKeys.delete(tile.key)
		}

		this.#syncZoomStats()
	}

	#bindFrameUniforms(gl: WebGL2RenderingContext, program: CompactShaderProgram, params: CompactFrameUniforms): void {
		const uniform = (name: string) => program.uniforms.get(name) ?? null

		gl.uniform4fv(uniform("u_hidden"), this.#hidden)
		gl.uniform1i(uniform("u_hidden_count"), this.#hiddenCount)
		gl.uniform1f(uniform("u_height_scale"), params.heightScale)
		gl.uniform1f(uniform("u_pitch_expand"), params.pitchExpand)
		gl.uniform1f(uniform("u_horizon_dist_m"), params.horizonDistM)
	}

	#bindTileUniforms(
		gl: WebGL2RenderingContext,
		program: CompactShaderProgram,
		projection: ReturnType<CustomRenderMethodInput["getProjectionData"]>,
		params: {
			readonly unitMeters: number
			readonly opacity: number
			readonly materialMix: number
			readonly windowMix: number
			readonly shadowAlpha: number
			readonly camM: readonly [number, number, number]
		}
	): void {
		const uniform = (name: string) => program.uniforms.get(name) ?? null

		this.#mainMatrix.set(projection.mainMatrix)
		this.#fallbackMatrix.set(projection.fallbackMatrix)
		gl.uniformMatrix4fv(uniform("u_projection_matrix"), false, this.#mainMatrix)
		gl.uniform4fv(uniform("u_projection_tile_mercator_coords"), projection.tileMercatorCoords)
		gl.uniform4fv(uniform("u_projection_clipping_plane"), projection.clippingPlane)
		gl.uniform1f(uniform("u_projection_transition"), projection.projectionTransition)
		gl.uniformMatrix4fv(uniform("u_projection_fallback_matrix"), false, this.#fallbackMatrix)
		gl.uniform4fv(uniform("u_tile_mercator"), projection.tileMercatorCoords)
		gl.uniform1f(uniform("u_unit_meters"), params.unitMeters)
		gl.uniform1f(uniform("u_opacity"), params.opacity)
		gl.uniform1f(uniform("u_material_mix"), params.materialMix)
		gl.uniform1f(uniform("u_window_mix"), params.windowMix)
		gl.uniform1f(uniform("u_shadow_alpha"), params.shadowAlpha)
		gl.uniform3f(uniform("u_camera_m"), params.camM[0], params.camM[1], params.camM[2])
	}

	#readGlobalTextureMix(map: MapLibreMap, nowMs: number): { readonly mix: number; readonly animating: boolean } {
		let enabled = true

		try {
			if (map.getLayer(BUILDING_TEXTURES_LAYER_ID)) {
				enabled = map.getLayoutProperty(BUILDING_TEXTURES_LAYER_ID, "visibility") !== "none"
			}
		} catch {
			// Default to textures enabled when the companion toggle layer is absent.
		}

		const targetValue = enabled ? 1 : 0

		if (enabled !== this.#texturesTarget) {
			const elapsed = nowMs - this.#texturesTransitionAtMs

			const current =
				this.#texturesTransitionAtMs > 0
					? this.#texturesFrom +
						((this.#texturesTarget ? 1 : 0) - this.#texturesFrom) * easeOutCubic(elapsed / TEXTURE_TOGGLE_MS)
					: this.#texturesTarget
						? 1
						: 0

			this.#texturesFrom = current
			this.#texturesTarget = enabled
			this.#texturesTransitionAtMs = nowMs
		}

		if (this.#texturesTransitionAtMs === 0) {
			return { mix: targetValue, animating: false }
		}

		const progress = (nowMs - this.#texturesTransitionAtMs) / TEXTURE_TOGGLE_MS

		if (progress >= 1) {
			this.#texturesTransitionAtMs = 0

			return { mix: targetValue, animating: false }
		}

		return {
			mix: this.#texturesFrom + (targetValue - this.#texturesFrom) * easeOutCubic(progress),
			animating: true,
		}
	}

	/**
	 * Pauses or resumes fetching tiles the view is missing.
	 *
	 * A resume repaints the map, so the next frame requests what the view needs.
	 */
	setFetching(fetching: boolean): void {
		if (fetching === this.#fetching) return

		this.#fetching = fetching

		if (fetching) {
			this.#map?.triggerRepaint()
		}
	}

	/**
	 * Stops drawing the buildings inside each `[west, south, east, north]` area,
	 * where another layer draws a city model in their place.
	 * At most {@link MAX_HIDDEN_AREAS} areas count.
	 */
	setHiddenAreas(areas: ReadonlyArray<readonly [number, number, number, number]>): void {
		this.#hidden.fill(0)
		this.#hiddenCount = Math.min(areas.length, MAX_HIDDEN_AREAS)

		areas.slice(0, MAX_HIDDEN_AREAS).forEach(([west, south, east, north], index) => {
			// The area's north-west corner has the smaller mercator y.
			this.#hidden.set([...mercatorWorld(west, north), ...mercatorWorld(east, south)], index * 4)
		})

		this.#map?.triggerRepaint()
	}

	#readTimer(gl: WebGL2RenderingContext): void {
		const timer = this.#timer

		if (!timer) return

		while (timer.queries.length) {
			const query = timer.queries[0]!

			if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break
			timer.queries.shift()
			const disjoint = gl.getParameter(timer.extension.GPU_DISJOINT_EXT) as boolean

			if (!disjoint) {
				this.stats.gpuFrameMs.push((gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6)

				if (this.stats.gpuFrameMs.length > FRAME_TIMES_KEPT) {
					this.stats.gpuFrameMs.shift()
				}
			}

			gl.deleteQuery(query)
		}
	}

	#drawSolidPasses(
		gl: WebGL2RenderingContext,
		programs: CompactProgramSet,
		frameUniforms: CompactFrameUniforms,
		opaqueTiles: readonly PreparedTileDraw[],
		fadeTiles: readonly PreparedTileDraw[]
	): void {
		// Batch passes by program so shader switches stay constant per frame regardless of tile count.
		// Offset walls slightly back in depth so coplanar roof decks and overlapping party walls never z-fight.
		gl.enable(gl.POLYGON_OFFSET_FILL)
		gl.polygonOffset(1, 1)

		if (opaqueTiles.length) {
			gl.useProgram(programs.wallOpaque.program)
			this.#bindFrameUniforms(gl, programs.wallOpaque, frameUniforms)

			for (const entry of opaqueTiles) {
				this.#bindTileUniforms(gl, programs.wallOpaque, entry.projection, entry.uniformParams)
				gl.bindVertexArray(entry.tile.wallVAO)
				gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, entry.tile.wallCount)
			}
		}

		if (fadeTiles.length) {
			gl.useProgram(programs.wall.program)
			this.#bindFrameUniforms(gl, programs.wall, frameUniforms)

			for (const entry of fadeTiles) {
				this.#bindTileUniforms(gl, programs.wall, entry.projection, entry.uniformParams)
				gl.bindVertexArray(entry.tile.wallVAO)
				gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, entry.tile.wallCount)
			}
		}

		gl.disable(gl.POLYGON_OFFSET_FILL)

		if (opaqueTiles.length) {
			gl.useProgram(programs.roofOpaque.program)
			this.#bindFrameUniforms(gl, programs.roofOpaque, frameUniforms)

			for (const entry of opaqueTiles) {
				this.#bindTileUniforms(gl, programs.roofOpaque, entry.projection, entry.uniformParams)
				gl.bindVertexArray(entry.tile.roofVAO)
				gl.drawElements(gl.TRIANGLES, entry.tile.roofIndexCount, gl.UNSIGNED_INT, 0)
			}
		}

		if (fadeTiles.length) {
			gl.useProgram(programs.roof.program)
			this.#bindFrameUniforms(gl, programs.roof, frameUniforms)

			for (const entry of fadeTiles) {
				this.#bindTileUniforms(gl, programs.roof, entry.projection, entry.uniformParams)
				gl.bindVertexArray(entry.tile.roofVAO)
				gl.drawElements(gl.TRIANGLES, entry.tile.roofIndexCount, gl.UNSIGNED_INT, 0)
			}
		}
	}

	#drawShadowPasses(
		gl: WebGL2RenderingContext,
		programs: CompactProgramSet,
		frameUniforms: CompactFrameUniforms,
		shadowPassTiles: readonly PreparedTileDraw[]
	): void {
		// Cast directional ground shadows after solid buildings so buildings occlude shadows via depth.
		// Stencil bit 7 prevents overlapping walls or neighboring buildings from double-darkening.
		gl.enable(gl.BLEND)
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
		gl.depthMask(false)
		gl.enable(gl.STENCIL_TEST)
		gl.stencilMask(SHADOW_STENCIL_BIT)
		gl.clearStencil(0)
		gl.clear(gl.STENCIL_BUFFER_BIT)
		gl.stencilFunc(gl.NOTEQUAL, SHADOW_STENCIL_BIT, SHADOW_STENCIL_BIT)
		gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)

		gl.useProgram(programs.wallShadow.program)
		this.#bindFrameUniforms(gl, programs.wallShadow, frameUniforms)

		for (const entry of shadowPassTiles) {
			this.#bindTileUniforms(gl, programs.wallShadow, entry.projection, entry.uniformParams)
			gl.bindVertexArray(entry.tile.wallVAO)
			gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, entry.tile.wallCount)
		}

		gl.useProgram(programs.roofShadow.program)
		this.#bindFrameUniforms(gl, programs.roofShadow, frameUniforms)

		for (const entry of shadowPassTiles) {
			this.#bindTileUniforms(gl, programs.roofShadow, entry.projection, entry.uniformParams)
			gl.bindVertexArray(entry.tile.roofVAO)
			gl.drawElements(gl.TRIANGLES, entry.tile.roofIndexCount, gl.UNSIGNED_INT, 0)
		}

		gl.stencilMask(0xff)
		gl.disable(gl.STENCIL_TEST)
		gl.disable(gl.BLEND)
		gl.depthMask(true)
	}

	render(gl: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput): void {
		if (!(gl instanceof WebGL2RenderingContext) || !this.#map) return

		const map = this.#map
		syncPitchLabels(map, this.id, this.#styleOverlay)

		const zoom = map.getZoom()
		const pitch = map.getPitch()
		const pitchExpand = pitchAccordionFactor(pitch)
		const effectiveMinZoom = pitchExpand < MIN_LENS_PITCH_EXPAND ? FLAT_VIEW_MIN_ZOOM : MIN_ZOOM
		const zoomOpacity = zoomFadeOpacity(zoom, effectiveMinZoom, BUILDING_FADE_END_ZOOM)

		if (zoom < effectiveMinZoom || zoomOpacity < MIN_DRAW_OPACITY) return

		this.#frame++
		const programs = this.#ensurePrograms(gl, args.shaderData)
		const covering = this.#coveringTiles(zoom, pitch)

		if (!covering.length) return

		const cam = cameraMercatorPosition(map, args.fov)
		const horizonDistM = compactHorizonDistanceMeters(zoom, pitch)

		const { draw, missing } = selectCompactBuildingTiles({
			mapZoom: zoom,
			camX: cam.x,
			camY: cam.y,
			coveringTiles: covering,
			horizonDistM,
			residentKeys: this.#residentKeys,
			emptyKeys: this.#empty,
			unavailableZooms: this.#unavailableZooms,
		})

		if (this.#staging) {
			for (const item of this.#fetching ? missing : []) {
				this.#request(item.z, item.x, item.y)
			}

			if (!draw.length || missing.length) {
				this.#evict(gl)

				return
			}

			// Every visible tile for the initial pitched viewport is now uploaded to GPU memory.
			// Hand off on the next frame so stock fill-extrusion clamps before compact geometry draws,
			// keeping extruded volumes solid while procedural facade textures fade in over TEXTURE_FADE_IN_MS.
			const handoffMs = performance.now()
			this.#staging = false

			for (const selected of draw) {
				const tile = this.#tiles.get(selected.key)

				if (tile) {
					tile.instantGeometry = true
					tile.textureStartMs = handoffMs
				}
			}

			this.#onViewportCovered?.()
			map.triggerRepaint()

			return
		}

		this.#readTimer(gl)
		const query = this.#timer && this.#timer.queries.length < MAX_TIMER_QUERIES ? gl.createQuery() : null

		if (query) {
			gl.beginQuery(this.#timer!.extension.TIME_ELAPSED_EXT, query)
		}

		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)
		gl.depthMask(true)
		gl.disable(gl.CULL_FACE)
		gl.disable(gl.BLEND)

		const heightScale = zoomFadeOpacity(zoom, MIN_ZOOM, BUILDING_POP_END_ZOOM)

		const zoomMaterialMix =
			MATERIAL_MIX_BASE_WEIGHT +
			(1 - MATERIAL_MIX_BASE_WEIGHT) * smoothstep(MATERIAL_MIX_MIN_ZOOM, MATERIAL_MIX_MAX_ZOOM, zoom)

		const zoomWindowMix = smoothstep(WINDOW_MIX_MIN_ZOOM, WINDOW_MIX_MAX_ZOOM, zoom)

		const globalShadowAlpha =
			SHADOW_MAX_ALPHA * smoothstep(SHADOW_MIN_ZOOM, SHADOW_MAX_ZOOM, zoom) * smoothstep(0.05, 0.3, pitchExpand)

		const horizonFadeStart = horizonDistM * HORIZON_FADE_START_RATIO
		const nowMs = performance.now()
		const globalTextures = this.#readGlobalTextureMix(map, nowMs)

		const frameUniforms: CompactFrameUniforms = { heightScale, pitchExpand, horizonDistM }
		let animatingFade = globalTextures.animating

		const opaqueTiles: PreparedTileDraw[] = []
		const fadeTiles: PreparedTileDraw[] = []
		const shadowPassTiles: PreparedTileDraw[] = []

		for (const selected of draw) {
			const tile = this.#tiles.get(selected.key)

			if (!tile) continue

			tile.lastDrawn = this.#frame

			const projection = args.getProjectionData({
				tileID: { wrap: selected.wrap, canonical: { x: tile.x, y: tile.y, z: tile.z } },
				applyGlobeMatrix: true,
			})

			if (isTileBehindGlobeHorizon(tile.x, tile.y, tile.z, projection.clippingPlane, projection.projectionTransition)) {
				continue
			}

			const tileScale = 2 ** tile.z
			const camTileX = (cam.x * tileScale - (tile.x + selected.wrap * tileScale)) * TILE_EXTENT
			const camTileY = (cam.y * tileScale - tile.y) * TILE_EXTENT

			const camM: readonly [number, number, number] = [
				camTileX * tile.unitMeters,
				camTileY * tile.unitMeters,
				cam.altitudeMeters,
			]

			const tileAgeMs = Math.max(0, nowMs - tile.uploadedAtMs)

			const tileFade =
				tile.instantGeometry || tileAgeMs >= TILE_FADE_IN_MS ? 1 : easeOutCubic(tileAgeMs / TILE_FADE_IN_MS)

			const textureAgeMs = Math.max(0, nowMs - tile.textureStartMs)
			const textureFade = textureAgeMs >= TEXTURE_FADE_IN_MS ? 1 : easeOutCubic(textureAgeMs / TEXTURE_FADE_IN_MS)

			if (tileFade < 1 || (globalTextures.mix > 0 && textureFade < 1)) {
				animatingFade = true
			}

			const tileOpacity = zoomOpacity * tileFade
			const solidOpacity = tileOpacity >= FULL_OPACITY_THRESHOLD
			const needsHorizonFade = horizonDistM > 0 && selected.maxDistM >= horizonFadeStart

			const needsLensFade =
				pitchExpand > MIN_LENS_PITCH_EXPAND &&
				cam.altitudeMeters < LENS_OPAQUE_MIN_ALTITUDE_METERS &&
				selected.minDistM < LENS_OPAQUE_MIN_DIST_METERS

			const useOpaque = solidOpacity && !needsHorizonFade && !needsLensFade
			const textureScale = globalTextures.mix * textureFade
			const tileShadowAlpha = globalShadowAlpha * tileOpacity

			const entry: PreparedTileDraw = {
				tile,
				projection,
				uniformParams: {
					unitMeters: tile.unitMeters,
					opacity: tileOpacity,
					materialMix: zoomMaterialMix * textureScale,
					windowMix: zoomWindowMix * textureScale,
					shadowAlpha: tileShadowAlpha,
					camM,
				},
			}

			if (useOpaque) {
				opaqueTiles.push(entry)
			} else {
				fadeTiles.push(entry)
			}

			if (tileShadowAlpha > MIN_DRAW_OPACITY) {
				shadowPassTiles.push(entry)
			}
		}

		const drew = opaqueTiles.length > 0 || fadeTiles.length > 0

		if (drew) {
			this.#drawSolidPasses(gl, programs, frameUniforms, opaqueTiles, fadeTiles)
		}

		if (shadowPassTiles.length) {
			this.#drawShadowPasses(gl, programs, frameUniforms, shadowPassTiles)
		}

		gl.bindVertexArray(null)

		if (query) {
			gl.endQuery(this.#timer!.extension.TIME_ELAPSED_EXT)
			this.#timer!.queries.push(query)
		}

		if (drew && this.stats.firstDrawMs === null) {
			this.stats.firstDrawMs = Math.round(performance.now() - this.#created)
			performance.mark("buildings3d:first-draw")
		}

		for (const item of this.#fetching ? missing : []) {
			this.#request(item.z, item.x, item.y)
		}

		if (animatingFade) {
			map.triggerRepaint()
		}

		this.#evict(gl)
	}
}
