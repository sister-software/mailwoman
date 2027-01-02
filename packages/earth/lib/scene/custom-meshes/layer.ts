// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * MapLibre WebGL2 custom layer rendering `MWC1` `z15` regional custom mesh tiles.
 *
 * Shares solar lighting and pitch accordion while debouncing suppression updates.
 */

import { REQUEST_TOKEN_HEADER } from "@mailwoman/api-kit/admission"
import type { ResolvedSceneLook } from "@mailwoman/cartographer/look"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"

import { TILE_EXTENT } from "../compact-buildings/decode.ts"
import {
	applyResolvedLookToCompactBuildings,
	createDefaultCompactBuildingLook,
} from "../compact-buildings/look-uniforms.ts"
import { tileOverlapsMercatorBounds } from "../compact-buildings/spatial-suppression.ts"
import { computeMapSceneHorizon, mapVerticalFovRadians } from "../horizon-haze/pitch.ts"
import type { EarthRuntimeMWC1Config } from "../landmarks/runtime-catalog.ts"
import { cameraMercatorPosition, isTileBehindGlobeHorizon } from "../mercator-world.ts"
import { pitchAccordionFactor } from "../vector-buildings/occlusion.ts"
import { selectSceneGPUBudgetBytes } from "../webgl.ts"
import { decodeMWC1Tile, type DecodedMWC1Tile, MWC1_VERTEX_STRIDE } from "./decode.ts"
import { type CustomMeshProgram, linkCustomMeshProgram } from "./shader.ts"

/**
 * MapLibre style layer ID for the `MWC1` regional custom mesh layer.
 */
export const CUSTOM_MESH_TILES_LAYER_ID = "custom-mesh-tiles"

const CUSTOM_MESH_MIN_ZOOM = 14
const MAX_CONCURRENT_REQUESTS = 6
const SUPPRESSION_DEBOUNCE_MS = 80
const HTTP_NOT_FOUND = 404
const HTTP_GONE = 410
const HTTP_SERVICE_UNAVAILABLE = 503
const MOBILE_GPU_BUDGET_BYTES = 24 * 1024 * 1024
const DESKTOP_GPU_BUDGET_BYTES = 64 * 1024 * 1024

/**
 * Live residency and geometry telemetry published on `globalThis.__mailwomanCustomMeshes3d`.
 */
export interface CustomMeshTilesStats {
	tilesResident: number
	u16Tiles: number
	u32Tiles: number
	vertices: number
	triangles: number
	gpuBytes: number
	requests: number
	firstDrawMs: number | null
}

interface ResidentMWC1Tile {
	readonly key: string
	readonly z: number
	readonly x: number
	readonly y: number
	readonly vao: WebGLVertexArrayObject
	readonly vertexBuffer: WebGLBuffer
	readonly indexBuffer: WebGLBuffer
	readonly indexCount: number
	readonly indexType: number
	readonly isU32Indices: boolean
	readonly vertexCount: number
	readonly bytes: number
	readonly zScaleM: number
	readonly unitMeters: number
	readonly suppressedAssemblyIDs: readonly number[]
	lastDrawn: number
}

/**
 * Options for {@link CustomMeshTilesLayer}.
 */
export interface CustomMeshTilesLayerOptions {
	readonly config: EarthRuntimeMWC1Config
	readonly runtimeBaseURL: URL
	readonly getPrefixToken?: (prefix: string) => Promise<string | null>
	readonly onSuppressionChange?: (suppressedAssemblyIDs: ReadonlySet<number>) => void
}

function tileKey(z: number, x: number, y: number): string {
	return `${z}/${x}/${y}`
}

function normalizePrefix(basePath: string): string {
	const cleaned = basePath.startsWith("/") ? basePath : `/${basePath}`

	return cleaned.endsWith("/") ? cleaned : `${cleaned}/`
}

function uploadMWC1Tile(
	gl: WebGL2RenderingContext,
	decoded: DecodedMWC1Tile
): {
	readonly vao: WebGLVertexArrayObject
	readonly vertexBuffer: WebGLBuffer
	readonly indexBuffer: WebGLBuffer
	readonly bytes: number
} {
	const vao = gl.createVertexArray()!
	gl.bindVertexArray(vao)

	const vertexBuffer = gl.createBuffer()!
	gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer)
	gl.bufferData(gl.ARRAY_BUFFER, decoded.vertices, gl.STATIC_DRAW)

	gl.enableVertexAttribArray(0)
	gl.vertexAttribPointer(0, 3, gl.SHORT, false, MWC1_VERTEX_STRIDE, 0)

	gl.enableVertexAttribArray(1)
	gl.vertexAttribPointer(1, 2, gl.BYTE, false, MWC1_VERTEX_STRIDE, 6)

	gl.enableVertexAttribArray(2)
	gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, MWC1_VERTEX_STRIDE, 8)

	gl.enableVertexAttribArray(3)
	gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, false, MWC1_VERTEX_STRIDE, 12)

	const indexBuffer = gl.createBuffer()!
	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer)
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, decoded.indices, gl.STATIC_DRAW)

	gl.bindVertexArray(null)

	return {
		vao,
		vertexBuffer,
		indexBuffer,
		bytes: decoded.vertices.byteLength + decoded.indices.byteLength,
	}
}

/**
 * Custom WebGL2 layer streaming and rendering `MWC1` regional custom mesh tiles at `z15`.
 */
export class CustomMeshTilesLayer implements CustomLayerInterface {
	readonly id = CUSTOM_MESH_TILES_LAYER_ID
	readonly type = "custom"
	readonly renderingMode = "3d"

	readonly stats: CustomMeshTilesStats = {
		tilesResident: 0,
		u16Tiles: 0,
		u32Tiles: 0,
		vertices: 0,
		triangles: 0,
		gpuBytes: 0,
		requests: 0,
		firstDrawMs: null,
	}

	#config: EarthRuntimeMWC1Config
	#runtimeBaseURL: URL
	#getPrefixToken: ((prefix: string) => Promise<string | null>) | undefined
	#onSuppressionChange: ((suppressedAssemblyIDs: ReadonlySet<number>) => void) | undefined
	#allowedTiles: ReadonlySet<string> | null
	#look = createDefaultCompactBuildingLook()
	#gpuBudgetBytes = selectSceneGPUBudgetBytes(MOBILE_GPU_BUDGET_BYTES, DESKTOP_GPU_BUDGET_BYTES)
	#map: MapLibreMap | null = null
	#gl: WebGL2RenderingContext | null = null
	#programsByVariant = new Map<string, CustomMeshProgram>()
	#tiles = new Map<string, ResidentMWC1Tile>()
	#unavailable = new Set<string>()
	#pending = new Map<string, AbortController>()
	#suppressionTimer: ReturnType<typeof setTimeout> | null = null
	#lastSuppressionKey = ""
	#frame = 0
	#created = performance.now()
	#disposed = false
	#mainMatrix = new Float32Array(16)
	#fallbackMatrix = new Float32Array(16)

	constructor(options: CustomMeshTilesLayerOptions) {
		this.#config = options.config
		this.#runtimeBaseURL = options.runtimeBaseURL
		this.#getPrefixToken = options.getPrefixToken
		this.#onSuppressionChange = options.onSuppressionChange
		this.#allowedTiles = options.config.tiles?.length ? new Set(options.config.tiles) : null
	}

	/**
	 * Updates solar direction, atmosphere haze, and glass shading from the active scene look.
	 */
	setSceneLook(resolved: ResolvedSceneLook): void {
		applyResolvedLookToCompactBuildings(this.#look, resolved)
		this.#map?.triggerRepaint()
	}

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#map = map
		this.#gl = gl
		this.#disposed = false
		Object.assign(globalThis, { __mailwomanCustomMeshes3d: this.stats })
	}

	onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
		this.#disposed = true

		if (this.#suppressionTimer !== null) {
			clearTimeout(this.#suppressionTimer)
			this.#suppressionTimer = null
		}

		for (const controller of this.#pending.values()) {
			controller.abort()
		}

		this.#pending.clear()

		for (const tile of this.#tiles.values()) {
			this.#releaseTile(gl, tile)
		}

		this.#tiles.clear()
		this.#syncStats()

		for (const program of this.#programsByVariant.values()) {
			gl.deleteProgram(program.program)
		}

		this.#programsByVariant.clear()
		this.#emitSuppressionNow()
		this.#map = null
		this.#gl = null
	}

	#ensureProgram(gl: WebGL2RenderingContext, shaderData: CustomRenderMethodInput["shaderData"]): CustomMeshProgram {
		let program = this.#programsByVariant.get(shaderData.variantName)

		if (!program) {
			program = linkCustomMeshProgram(gl, shaderData.vertexShaderPrelude, shaderData.define)
			this.#programsByVariant.set(shaderData.variantName, program)
		}

		return program
	}

	#basePrefix(): string {
		return normalizePrefix(this.#config.basePath ?? `/earth-runtime/v1/mwc1/${this.#config.rev}/`)
	}

	#tileRequestURL(z: number, x: number, y: number): { readonly url: string; readonly prefix: string } {
		const prefix = this.#basePrefix()
		const url = new URL(`${prefix}${z}/${x}/${y}.bin`, this.#runtimeBaseURL).href

		return { url, prefix }
	}

	#scheduleSuppressionSync(): void {
		if (!this.#onSuppressionChange || this.#suppressionTimer !== null) return

		this.#suppressionTimer = setTimeout(() => {
			this.#suppressionTimer = null

			if (this.#disposed) return

			this.#emitSuppressionNow()
		}, SUPPRESSION_DEBOUNCE_MS)
	}

	#emitSuppressionNow(): void {
		if (!this.#onSuppressionChange) return

		const merged = new Set<number>()

		for (const tile of this.#tiles.values()) {
			for (const id of tile.suppressedAssemblyIDs) {
				merged.add(id)
			}
		}

		const nextKey = [...merged].toSorted((a, b) => a - b).join(",")

		if (nextKey === this.#lastSuppressionKey) return

		this.#lastSuppressionKey = nextKey
		this.#onSuppressionChange(merged)
	}

	#syncStats(): void {
		let u16Tiles = 0
		let u32Tiles = 0
		let vertices = 0
		let triangles = 0
		let gpuBytes = 0

		for (const tile of this.#tiles.values()) {
			if (tile.isU32Indices) {
				u32Tiles += 1
			} else {
				u16Tiles += 1
			}

			vertices += tile.vertexCount
			triangles += Math.floor(tile.indexCount / 3)
			gpuBytes += tile.bytes
		}

		this.stats.tilesResident = this.#tiles.size
		this.stats.u16Tiles = u16Tiles
		this.stats.u32Tiles = u32Tiles
		this.stats.vertices = vertices
		this.stats.triangles = triangles
		this.stats.gpuBytes = gpuBytes
	}

	#releaseTile(gl: WebGL2RenderingContext, tile: ResidentMWC1Tile): void {
		gl.deleteVertexArray(tile.vao)
		gl.deleteBuffer(tile.vertexBuffer)
		gl.deleteBuffer(tile.indexBuffer)
	}

	#evict(gl: WebGL2RenderingContext): void {
		if (this.stats.gpuBytes <= this.#gpuBudgetBytes) return

		const candidates = [...this.#tiles.values()]
			.filter((tile) => tile.lastDrawn !== this.#frame)
			.toSorted((a, b) => a.lastDrawn - b.lastDrawn)

		let evicted = false

		for (const tile of candidates) {
			if (this.stats.gpuBytes <= this.#gpuBudgetBytes) break
			this.#releaseTile(gl, tile)
			this.#tiles.delete(tile.key)
			this.stats.gpuBytes -= tile.bytes
			evicted = true
		}

		if (evicted) {
			this.#syncStats()
			this.#scheduleSuppressionSync()
		}
	}

	#shouldRequestTile(z: number, x: number, y: number): boolean {
		const key = tileKey(z, x, y)

		if (this.#tiles.has(key) || this.#pending.has(key) || this.#unavailable.has(key)) {
			return false
		}

		if (this.#allowedTiles) {
			return this.#allowedTiles.has(key)
		}

		return tileOverlapsMercatorBounds(z, x, y, this.#config.bounds)
	}

	#request(z: number, x: number, y: number): void {
		if (this.#pending.size >= MAX_CONCURRENT_REQUESTS) return

		const key = tileKey(z, x, y)
		const controller = new AbortController()
		this.#pending.set(key, controller)
		this.stats.requests += 1

		void (async () => {
			try {
				const { url, prefix } = this.#tileRequestURL(z, x, y)
				const headers: Record<string, string> = {}

				if (this.#getPrefixToken) {
					const token = await this.#getPrefixToken(prefix)

					if (token) {
						headers[REQUEST_TOKEN_HEADER] = token
					}
				}

				const cache: RequestCache = this.#config.cacheMode === "private-bounded" ? "default" : "no-store"

				const response = await fetch(url, {
					signal: controller.signal,
					cache,
					credentials: "omit",
					...(Object.keys(headers).length ? { headers } : {}),
				})

				if (!response.ok || !response.body) {
					// Permanent 404/410 or unavailable 503 leaves base MWB2 buildings intact.
					if (
						response.status === HTTP_NOT_FOUND ||
						response.status === HTTP_GONE ||
						response.status === HTTP_SERVICE_UNAVAILABLE
					) {
						this.#unavailable.add(key)
					}

					return
				}

				const rawBytes = await response.arrayBuffer()
				const probe = new Uint8Array(rawBytes)

				// Browser fetch may transparently gunzip Content-Encoding: gzip. Inspect magic bytes first.
				const bytes =
					probe.byteLength >= 2 && probe[0] === 0x1f && probe[1] === 0x8b
						? await new Response(
								new Blob([rawBytes]).stream().pipeThrough(new DecompressionStream("gzip"))
							).arrayBuffer()
						: rawBytes

				const gl = this.#gl

				if (this.#disposed || !gl || controller.signal.aborted) return

				const decoded = decodeMWC1Tile(bytes)

				if (decoded.indexCount === 0 || decoded.vertexCount === 0) {
					this.#unavailable.add(key)

					return
				}

				const { vao, vertexBuffer, indexBuffer, bytes: gpuBytes } = uploadMWC1Tile(gl, decoded)

				this.#tiles.set(key, {
					key,
					z,
					x,
					y,
					vao,
					vertexBuffer,
					indexBuffer,
					indexCount: decoded.indexCount,
					indexType: decoded.isU32Indices ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
					isU32Indices: decoded.isU32Indices,
					vertexCount: decoded.vertexCount,
					bytes: gpuBytes,
					zScaleM: decoded.zScaleMm * 0.001,
					unitMeters: tileUnitMeters(z, y, TILE_EXTENT),
					suppressedAssemblyIDs: decoded.suppressedAssemblyIDs,
					lastDrawn: this.#frame,
				})

				this.#syncStats()
				this.#scheduleSuppressionSync()
			} catch (error) {
				if (!controller.signal.aborted) {
					console.warn(`[mailwoman earth] mwc1 tile ${key} failed`, error)
				}
			} finally {
				this.#pending.delete(key)
				this.#map?.triggerRepaint()
			}
		})()
	}

	render(gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
		const map = this.#map

		if (!map || this.#disposed) return

		const zoom = map.getZoom()

		if (zoom < CUSTOM_MESH_MIN_ZOOM) return

		this.#frame += 1

		const program = this.#ensureProgram(gl, args.shaderData)
		const targetZoom = this.#config.zoom || 15
		const covering = map.coveringTiles({ tileSize: 256, minzoom: targetZoom, maxzoom: targetZoom })
		const visible: Array<{ readonly tile: ResidentMWC1Tile; readonly wrap: number }> = []

		for (const id of covering) {
			const { x, y, z } = id.canonical

			if (z !== targetZoom) continue

			if (!tileOverlapsMercatorBounds(z, x, y, this.#config.bounds) && !this.#allowedTiles?.has(tileKey(z, x, y))) {
				continue
			}

			if (this.#shouldRequestTile(z, x, y)) {
				this.#request(z, x, y)
			}

			const resident = this.#tiles.get(tileKey(z, x, y))

			if (resident) {
				resident.lastDrawn = this.#frame
				visible.push({ tile: resident, wrap: id.wrap })
			}
		}

		if (!visible.length) {
			this.#evict(gl)

			return
		}

		const look = this.#look
		const fovRad = args.fov ?? mapVerticalFovRadians(map)
		const cam = cameraMercatorPosition(map, fovRad)
		const pitchExpand = pitchAccordionFactor(map.getPitch(), look.pitchAccordion)
		const heightScale = 1

		const horizon = computeMapSceneHorizon(map, {
			fovRad,
			farZPx: args.farZ,
			hazeStartRatio: look.hazeStartRatio,
			hazeStrength: look.hazeStrength,
		})

		const u = (name: string) => program.uniforms.get(name) ?? null

		gl.useProgram(program.program)
		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)
		gl.depthMask(true)
		// Custom MWC1 meshes may contain varied winding or thin parapet/colonnade planes.
		gl.disable(gl.CULL_FACE)
		gl.disable(gl.BLEND)

		gl.uniform1f(u("u_height_scale"), heightScale)
		gl.uniform1f(u("u_pitch_expand"), pitchExpand)
		gl.uniform1f(u("u_opacity"), 1)
		gl.uniform3f(u("u_sun_dir"), look.sunDir[0], look.sunDir[1], look.sunDir[2])
		gl.uniform3f(u("u_shadow_color"), look.shadowColor[0], look.shadowColor[1], look.shadowColor[2])
		gl.uniform3f(u("u_midtone_color"), look.midtoneColor[0], look.midtoneColor[1], look.midtoneColor[2])
		gl.uniform3f(u("u_key_color"), look.keyColor[0], look.keyColor[1], look.keyColor[2])
		gl.uniform1f(u("u_wrap_bias"), look.wrapBias)
		gl.uniform1f(u("u_wrap_scale"), look.wrapScale)
		gl.uniform1f(u("u_glass_spec_strength"), look.glassSpecStrength)
		gl.uniform1f(u("u_glass_spec_power"), look.glassSpecPower)

		gl.uniform3f(
			u("u_glass_emissive_color"),
			look.glassEmissiveColor[0],
			look.glassEmissiveColor[1],
			look.glassEmissiveColor[2]
		)

		gl.uniform1f(u("u_glass_emissive_strength"), look.glassEmissiveStrength)
		gl.uniform1f(u("u_fog_start_m"), horizon.fogStartM)
		gl.uniform1f(u("u_fog_end_m"), horizon.fogEndM)
		gl.uniform1f(u("u_fog_power"), horizon.fogPower)
		gl.uniform1f(u("u_fog_strength"), horizon.fogStrength)
		gl.uniform3f(u("u_haze_color"), look.hazeRGB[0], look.hazeRGB[1], look.hazeRGB[2])

		let drew = false

		for (const { tile, wrap } of visible) {
			const projection = args.getProjectionData({
				tileID: { wrap, canonical: { x: tile.x, y: tile.y, z: tile.z } },
				applyGlobeMatrix: true,
			})

			if (isTileBehindGlobeHorizon(tile.x, tile.y, tile.z, projection.clippingPlane, projection.projectionTransition)) {
				continue
			}

			const tileScale = 2 ** tile.z
			const camTileX = (cam.x * tileScale - (tile.x + wrap * tileScale)) * TILE_EXTENT
			const camTileY = (cam.y * tileScale - tile.y) * TILE_EXTENT

			this.#mainMatrix.set(projection.mainMatrix)
			this.#fallbackMatrix.set(projection.fallbackMatrix)
			gl.uniformMatrix4fv(u("u_projection_matrix"), false, this.#mainMatrix)
			gl.uniformMatrix4fv(u("u_projection_fallback_matrix"), false, this.#fallbackMatrix)
			gl.uniform4fv(u("u_projection_tile_mercator_coords"), projection.tileMercatorCoords)
			gl.uniform4fv(u("u_projection_clipping_plane"), projection.clippingPlane)
			gl.uniform1f(u("u_projection_transition"), projection.projectionTransition)
			gl.uniform1f(u("u_z_scale_m"), tile.zScaleM)
			gl.uniform1f(u("u_unit_meters"), tile.unitMeters)
			gl.uniform3f(u("u_camera_m"), camTileX * tile.unitMeters, camTileY * tile.unitMeters, cam.altitudeMeters)

			gl.bindVertexArray(tile.vao)
			gl.drawElements(gl.TRIANGLES, tile.indexCount, tile.indexType, 0)
			drew = true
		}

		gl.bindVertexArray(null)

		if (drew && this.stats.firstDrawMs === null) {
			this.stats.firstDrawMs = Math.round(performance.now() - this.#created)
		}

		this.#evict(gl)
	}
}
