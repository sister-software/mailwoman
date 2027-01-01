// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared Look Dev lighting, palette, and 24-tree lineup helpers for `InstancedTreesLayer`.
 */

import { DEFAULT_TRANSITIONS_LOOK, type ResolvedSceneLook } from "@mailwoman/cartographer/look"
import { hexToLinearRGB, type LinearRGB } from "@mailwoman/cartographer/styles/color"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import type { CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"

import { PRODUCTION_CONFIG } from "#config"

import type { SceneHorizon } from "../horizon-haze/pitch.ts"
import type { cameraMercatorPosition } from "../mercator-world.ts"
import { mercatorWorld } from "../mercator-world.ts"
import { ARCHETYPE_NATURAL_ASPECT, TREE_FOLIAGE_PALETTE } from "./archetypes.ts"
import {
	type DecodedFoliageArchetype,
	decodeFoliagePack,
	FOLIAGE_ARCHETYPE_COUNT,
	FOLIAGE_VERTEX_STRIDE,
	type FoliageArchetypeID,
	type FoliageMeshGeometry,
	resolveFoliagePackURL,
} from "./foliage-pack.ts"
import { TREE_TILE_EXTENT, TREE_TILE_SCALE, TREE_TILE_ZOOM } from "./stage.ts"

const DEFAULT_GROUND_SHADOW_RGB: LinearRGB = hexToLinearRGB("#4a5c3c")
const DEFAULT_SKY_FILL_LOW: LinearRGB = [0.54, 0.6, 0.66]
const DEFAULT_SKY_FILL_HIGH: LinearRGB = [0.76, 0.8, 0.82]
const DEFAULT_SUN_KEY: LinearRGB = [0.38, 0.36, 0.28]

/**
 * Mutable per-layer look state uploaded as uniforms onto `InstancedTreesLayer`.
 */
export interface TreeLookState {
	sunDir: readonly [number, number, number]
	shadowDir: readonly [number, number]
	shadowVisibility: number
	groundShadowRGB: LinearRGB
	skyFillLow: LinearRGB
	skyFillHigh: LinearRGB
	sunKeyColor: LinearRGB
	hazeRGB: LinearRGB
	hazeStartRatio: number
	hazeStrength: number
	densityScale: number
	fadeInZoom: readonly [number, number]
	densityMidZoom: number
	densityFullZoom: number
	trunkExpandPitch: readonly [number, number]
	readonly paletteData: Float32Array
}

/**
 * Creates the default `guide-day` tree look state matching `TREE_FOLIAGE_PALETTE`.
 */
export function createDefaultTreeLookState(): TreeLookState {
	const paletteData = new Float32Array(TREE_FOLIAGE_PALETTE.length * 3)

	for (let i = 0; i < TREE_FOLIAGE_PALETTE.length; i++) {
		const rgb = TREE_FOLIAGE_PALETTE[i]!
		paletteData[i * 3] = rgb[0]
		paletteData[i * 3 + 1] = rgb[1]
		paletteData[i * 3 + 2] = rgb[2]
	}

	return {
		sunDir: [-0.45, 0.55, 0.7],
		shadowDir: [0.36, 0.44],
		shadowVisibility: 1,
		groundShadowRGB: DEFAULT_GROUND_SHADOW_RGB,
		skyFillLow: DEFAULT_SKY_FILL_LOW,
		skyFillHigh: DEFAULT_SKY_FILL_HIGH,
		sunKeyColor: DEFAULT_SUN_KEY,
		hazeRGB: [0.965, 0.957, 0.937],
		hazeStartRatio: 0.58,
		hazeStrength: 1,
		densityScale: 1,
		fadeInZoom: DEFAULT_TRANSITIONS_LOOK.zoom.treeFadeIn,
		densityMidZoom: DEFAULT_TRANSITIONS_LOOK.zoom.treeDensityMid,
		densityFullZoom: DEFAULT_TRANSITIONS_LOOK.zoom.treeDensityFull,
		trunkExpandPitch: DEFAULT_TRANSITIONS_LOOK.pitch.treeTrunkExpand,
		paletteData,
	}
}

/**
 * Writes up to 12 `#rrggbb` hex swatches into `target.paletteData`.
 */
export function writeTreePaletteHex(target: Float32Array, hexColors: readonly string[]): void {
	const count = Math.min(hexColors.length, target.length / 3)

	for (let i = 0; i < count; i++) {
		const rgb = hexToLinearRGB(hexColors[i]!)
		target[i * 3] = rgb[0]
		target[i * 3 + 1] = rgb[1]
		target[i * 3 + 2] = rgb[2]
	}
}

/**
 * Updates `TreeLookState` from a resolved scene look snapshot.
 */
export function applyResolvedLookToTrees(target: TreeLookState, resolved: ResolvedSceneLook): void {
	target.sunDir = resolved.solar.sunDirTree
	target.shadowDir = resolved.solar.shadowDirMercator
	target.shadowVisibility = resolved.solar.shadowVisibility
	target.hazeRGB = resolved.hazeRGB
	target.hazeStartRatio = resolved.config.atmosphere.hazeStartRatio
	target.hazeStrength = resolved.config.atmosphere.hazeStrength
	target.groundShadowRGB = resolved.config.name === "guide-day" ? DEFAULT_GROUND_SHADOW_RGB : resolved.groundShadowRGB

	const foliage = resolved.config.foliage

	if (foliage?.palette && foliage.palette.length === TREE_FOLIAGE_PALETTE.length) {
		writeTreePaletteHex(target.paletteData, foliage.palette)
	}

	target.densityScale = foliage?.densityScale ?? 1
	target.skyFillLow = foliage?.skyFillLow ? hexToLinearRGB(foliage.skyFillLow) : DEFAULT_SKY_FILL_LOW
	target.skyFillHigh = foliage?.skyFillHigh ? hexToLinearRGB(foliage.skyFillHigh) : DEFAULT_SKY_FILL_HIGH
	target.sunKeyColor = foliage?.sunKeyColor ? hexToLinearRGB(foliage.sunKeyColor) : DEFAULT_SUN_KEY

	const tz = resolved.config.transitions?.zoom
	const tp = resolved.config.transitions?.pitch
	target.fadeInZoom = tz?.treeFadeIn ?? DEFAULT_TRANSITIONS_LOOK.zoom.treeFadeIn
	target.densityMidZoom = tz?.treeDensityMid ?? DEFAULT_TRANSITIONS_LOOK.zoom.treeDensityMid
	target.densityFullZoom = tz?.treeDensityFull ?? DEFAULT_TRANSITIONS_LOOK.zoom.treeDensityFull
	target.trunkExpandPitch = tp?.treeTrunkExpand ?? DEFAULT_TRANSITIONS_LOOK.pitch.treeTrunkExpand
}

/**
 * Uploads all `TreeLookState` uniforms onto the bound tree WebGL2 program.
 */
export function bindTreeLookUniforms(
	gl: WebGL2RenderingContext,
	uniform: (name: string) => WebGLUniformLocation | null,
	look: TreeLookState,
	horizon?: SceneHorizon
): void {
	gl.uniform3fv(uniform("u_palette"), look.paletteData)
	gl.uniform3f(uniform("u_sun_dir"), look.sunDir[0], look.sunDir[1], look.sunDir[2])
	gl.uniform2f(uniform("u_shadow_dir"), look.shadowDir[0], look.shadowDir[1])
	gl.uniform1f(uniform("u_shadow_visibility"), look.shadowVisibility)

	gl.uniform3f(
		uniform("u_ground_shadow_color"),
		look.groundShadowRGB[0],
		look.groundShadowRGB[1],
		look.groundShadowRGB[2]
	)

	gl.uniform3f(uniform("u_sky_fill_low"), look.skyFillLow[0], look.skyFillLow[1], look.skyFillLow[2])
	gl.uniform3f(uniform("u_sky_fill_high"), look.skyFillHigh[0], look.skyFillHigh[1], look.skyFillHigh[2])
	gl.uniform3f(uniform("u_sun_key_color"), look.sunKeyColor[0], look.sunKeyColor[1], look.sunKeyColor[2])
	gl.uniform3f(uniform("u_haze_color"), look.hazeRGB[0], look.hazeRGB[1], look.hazeRGB[2])

	if (horizon) {
		gl.uniform1f(uniform("u_horizon_dist_m"), horizon.treeCullDistM)
		gl.uniform1f(uniform("u_fade_start_m"), horizon.treeFadeStartM)
		gl.uniform1f(uniform("u_fog_start_m"), horizon.fogStartM)
		gl.uniform1f(uniform("u_fog_end_m"), horizon.fogEndM)
		gl.uniform1f(uniform("u_fog_power"), horizon.fogPower)
		gl.uniform1f(uniform("u_fog_strength"), horizon.fogStrength)
	}
}

/**
 * Builds 24 packed single-instance buffers placing one sample of every archetype in a
 * 1:1 scale horizontal row spaced 14 m apart around `(originTileX, originTileY)`.
 */
export function buildArchetypeLineupData(
	originTileX: number,
	originTileY: number,
	unitMeters: number
): readonly Float32Array[] {
	const spacingUnits = 14 / Math.max(unitMeters, 1e-4)
	const startX = originTileX - ((FOLIAGE_ARCHETYPE_COUNT - 1) * spacingUnits) / 2
	const out: Float32Array[] = []

	for (let id = 0; id < FOLIAGE_ARCHETYPE_COUNT; id++) {
		const aspect = ARCHETYPE_NATURAL_ASPECT[id as FoliageArchetypeID] ?? 0.75
		const heightM = 10
		const crownM = heightM * aspect
		const inst = new Float32Array(8)
		inst[0] = startX + id * spacingUnits
		inst[1] = originTileY
		inst[2] = crownM
		inst[3] = heightM
		inst[4] = 0
		inst[5] = id % TREE_FOLIAGE_PALETTE.length
		inst[6] = 1
		inst[7] = 0
		out.push(inst)
	}

	return out
}

/**
 * Holds GPU buffers and VAOs for the optional 24-archetype Look Dev sample lineup row.
 */
export interface TreeLineupState {
	buffers: WebGLBuffer[]
	vaos: WebGLVertexArrayObject[]
}

/**
 * Releases all WebGL buffers and VAOs owned by the 24-tree lineup preview.
 */
export function releaseTreeLineup(gl: WebGL2RenderingContext, lineup: TreeLineupState): void {
	for (const vao of lineup.vaos) {
		gl.deleteVertexArray(vao)
	}

	for (const buf of lineup.buffers) {
		gl.deleteBuffer(buf)
	}

	lineup.vaos = []
	lineup.buffers = []
}

/**
 * Renders one 1:1 scale sample instance of all 24 foliage archetypes in a row near the viewport center.
 */
export function drawTreeLineupPreview(options: {
	readonly gl: WebGL2RenderingContext
	readonly map: MapLibreMap
	readonly lineup: TreeLineupState
	readonly rebuildVAOs: () => void
	readonly meshes: ReadonlyArray<{ readonly bodyIndexCount: number; readonly bodyIndexOffsetBytes: number }>
	readonly uniform: (name: string) => WebGLUniformLocation | null
	readonly mainMatrix: Float32Array
	readonly fallbackMatrix: Float32Array
	readonly args: CustomRenderMethodInput
	readonly cam: ReturnType<typeof cameraMercatorPosition>
}): void {
	const { gl, map, lineup, rebuildVAOs, meshes, uniform, mainMatrix, fallbackMatrix, args, cam } = options
	const center = map.getCenter()
	const [mx, my] = mercatorWorld(center.lng, center.lat)
	const tx = Math.floor(mx * TREE_TILE_SCALE)
	const ty = Math.floor(my * TREE_TILE_SCALE)
	const originTileX = (mx * TREE_TILE_SCALE - tx) * TREE_TILE_EXTENT
	const originTileY = (my * TREE_TILE_SCALE - ty) * TREE_TILE_EXTENT
	const unitMeters = tileUnitMeters(TREE_TILE_ZOOM, ty, TREE_TILE_EXTENT)
	const rows = buildArchetypeLineupData(originTileX, originTileY, unitMeters)

	if (!lineup.buffers.length) {
		lineup.buffers = rows.map((data) => {
			const buf = gl.createBuffer()!
			gl.bindBuffer(gl.ARRAY_BUFFER, buf)
			gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)

			return buf
		})

		rebuildVAOs()
	} else {
		for (let i = 0; i < rows.length; i++) {
			gl.bindBuffer(gl.ARRAY_BUFFER, lineup.buffers[i]!)
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, rows[i]!)
		}
	}

	const data = args.getProjectionData({
		tileID: { wrap: 0, canonical: { x: tx, y: ty, z: TREE_TILE_ZOOM } },
		applyGlobeMatrix: true,
	})

	mainMatrix.set(data.mainMatrix)
	fallbackMatrix.set(data.fallbackMatrix)
	gl.uniformMatrix4fv(uniform("u_projection_matrix"), false, mainMatrix)
	gl.uniform4fv(uniform("u_projection_tile_mercator_coords"), data.tileMercatorCoords)
	gl.uniform4fv(uniform("u_projection_clipping_plane"), data.clippingPlane)
	gl.uniform1f(uniform("u_projection_transition"), data.projectionTransition)
	gl.uniformMatrix4fv(uniform("u_projection_fallback_matrix"), false, fallbackMatrix)
	gl.uniform1f(uniform("u_unit_meters"), unitMeters)
	gl.uniform1f(uniform("u_units_per_meter"), 1 / unitMeters)

	gl.uniform3f(
		uniform("u_camera_tile"),
		(cam.x * TREE_TILE_SCALE - tx) * TREE_TILE_EXTENT,
		(cam.y * TREE_TILE_SCALE - ty) * TREE_TILE_EXTENT,
		cam.altitudeMeters
	)

	gl.uniform1f(uniform("u_detail_opacity"), 1)
	gl.uniform1i(uniform("u_detail_invert"), 0)
	gl.uniform1f(uniform("u_total_instances"), 1)
	gl.uniform1i(uniform("u_shadow_pass"), 0)
	gl.disable(gl.BLEND)
	gl.depthMask(true)

	for (let i = 0; i < lineup.vaos.length; i++) {
		const mesh = meshes[i]!
		gl.bindVertexArray(lineup.vaos[i]!)
		gl.drawElementsInstanced(gl.TRIANGLES, mesh.bodyIndexCount, gl.UNSIGNED_SHORT, mesh.bodyIndexOffsetBytes, 1)
	}
}

/**
 * Uploaded GPU geometry buffers for one foliage archetype.
 */
export interface UploadedFoliageMesh {
	vbo: WebGLBuffer
	ibo: WebGLBuffer
	shadowIndexCount: number
	bodyIndexOffsetBytes: number
	bodyIndexCount: number
	bodyTriangleCount: number
}

/**
 * Per-archetype GPU instance batch belonging to one staged z15 tree tile.
 */
export interface TileArchetypeBatch {
	archetype: number
	instanceBuffer: WebGLBuffer
	vao: WebGLVertexArrayObject
	vaoReady: boolean
	count: number
	bytes: number
}

/**
 * Resident GPU tile entry managed by `InstancedTreesLayer`.
 */
export interface ResidentTreeTile {
	key: number
	x: number
	y: number
	batches: TileArchetypeBatch[]
	treeCount: number
	bytes: number
	unitMeters: number
	lastDrawn: number
	uploadedAtMs: number
}

let cachedFoliagePackPromise: Promise<readonly DecodedFoliageArchetype[]> | null = null

/**
 * Uploads static vertex and index buffers for one foliage archetype geometry.
 */
export function uploadStaticFoliageMesh(gl: WebGL2RenderingContext, geom: FoliageMeshGeometry): UploadedFoliageMesh {
	const vbo = gl.createBuffer()!
	gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
	gl.bufferData(gl.ARRAY_BUFFER, geom.vertices, gl.STATIC_DRAW)

	const ibo = gl.createBuffer()!
	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geom.indices, gl.STATIC_DRAW)

	return {
		vbo,
		ibo,
		shadowIndexCount: geom.shadowIndexCount,
		bodyIndexOffsetBytes: geom.bodyIndexOffset * Uint16Array.BYTES_PER_ELEMENT,
		bodyIndexCount: geom.bodyIndexCount,
		bodyTriangleCount: geom.bodyIndexCount / 3,
	}
}

/**
 * Binds static foliage mesh buffers and per-instance attributes onto one WebGL2 VAO.
 */
export function createTreeBatchVAO(
	gl: WebGL2RenderingContext,
	attributes: ReadonlyMap<string, number>,
	mesh: UploadedFoliageMesh,
	instanceBuffer: WebGLBuffer,
	instanceStride: number
): WebGLVertexArrayObject {
	const vao = gl.createVertexArray()!
	gl.bindVertexArray(vao)

	gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo)
	const pos = attributes.get("a_position") ?? -1
	const norm = attributes.get("a_normal") ?? -1
	const col = attributes.get("a_color") ?? -1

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
	const instPosScale = attributes.get("a_inst_pos_scale") ?? -1
	const instStyle = attributes.get("a_inst_style") ?? -1

	if (instPosScale >= 0) {
		gl.enableVertexAttribArray(instPosScale)
		gl.vertexAttribPointer(instPosScale, 4, gl.FLOAT, false, instanceStride, 0)
		gl.vertexAttribDivisor(instPosScale, 1)
	}

	if (instStyle >= 0) {
		gl.enableVertexAttribArray(instStyle)
		gl.vertexAttribPointer(instStyle, 4, gl.FLOAT, false, instanceStride, 16)
		gl.vertexAttribDivisor(instStyle, 1)
	}

	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo)
	gl.bindVertexArray(null)

	return vao
}

/**
 * Fetches and decodes the content-addressed `MWF1` foliage pack from the tile
 * Worker once per browser session.
 */
export function loadFoliagePack(): Promise<readonly DecodedFoliageArchetype[]> {
	if (!cachedFoliagePackPromise) {
		cachedFoliagePackPromise = fetch(resolveFoliagePackURL(PRODUCTION_CONFIG.tileWorkerURL))
			.then(async (response) => {
				if (!response.ok) {
					throw new Error(`Failed to fetch foliage pack (${response.status})`)
				}

				return decodeFoliagePack(await response.arrayBuffer())
			})
			.catch((error: unknown) => {
				cachedFoliagePackPromise = null

				throw error
			})
	}

	return cachedFoliagePackPromise
}

/**
 * Reports whether an incoming vector tile `(rx, ry, tz)` overlaps z15 tree tile `(tx, ty)`.
 */
export function z15TileOverlaps(rx: number, ry: number, tz: number, tx: number, ty: number): boolean {
	if (tz <= TREE_TILE_ZOOM) {
		const shift = TREE_TILE_ZOOM - tz

		return rx >> shift === tx && ry >> shift === ty
	}

	const shift = tz - TREE_TILE_ZOOM

	return tx >> shift === rx && ty >> shift === ry
}
