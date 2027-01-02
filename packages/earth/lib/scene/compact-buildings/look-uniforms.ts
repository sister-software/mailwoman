// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared Look Dev lighting, glass, AO, edge crease, and material-tone state
 * for {@link CompactBuildingsLayer}.
 */

import {
	DEFAULT_BUILDINGS_LOOK,
	DEFAULT_TRANSITIONS_LOOK,
	type LookBuildingsConfig,
	type PitchAccordionCurve,
	type ResolvedSceneLook,
} from "@mailwoman/cartographer/look"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"

import { filterVisibleSuppressionAreas } from "../landmarks/placement.ts"
import { mercatorWorld } from "../mercator-world.ts"
import type { BuildingTileOcclusionIndex } from "../vector-buildings/building-label-occlusion.ts"
import { decodeBuildingTile, type DecodedBuildingTile, ROOF_STRIDE, WALL_STRIDE } from "./decode.ts"
import { RECIPE_WALL_STRIDE } from "./recipe.ts"
import { type CompactProgramSet, type CompactShaderProgram, MAX_HIDDEN_AREAS } from "./shader.ts"
import {
	type CompactSuppressionState,
	type SpatialSuppressionShape,
	spatialSuppressionKey,
	spatialSuppressionShapeKey,
	tileOverlapsMercatorBounds,
} from "./spatial-suppression.ts"

/**
 * Uploaded GPU tile entry held in `CompactBuildingsLayer`.
 */
export interface ResidentTile {
	readonly z: number
	readonly x: number
	readonly y: number
	readonly key: string
	readonly wallVAO: WebGLVertexArrayObject
	readonly recipeWallVAO: WebGLVertexArrayObject | null
	readonly recipeWallBuffer: WebGLBuffer | null
	readonly roofVAO: WebGLVertexArrayObject
	readonly buffers: WebGLBuffer[]
	wallCount: number
	recipeWallCount: number
	roofIndexCount: number
	bytes: number
	buildings: number
	readonly uploadedAtMs: number
	textureStartMs: number
	lastDrawn: number
	readonly unitMeters: number
	occlusion: BuildingTileOcclusionIndex
	/**
	 * Distinct 52-bit assembly IDs present in this tile before suppression filtering.
	 */
	readonly assemblyIDs: ReadonlySet<number>
	/**
	 * Raw decompressed `MWB2`/`MWB3` bytes retained for Look Dev re-tinting or watched landmark IDs.
	 */
	rawBytes?: ArrayBuffer
}

/**
 * Per-tile draw record prepared once per frame for solid and shadow passes.
 */
export interface PreparedTileDraw {
	readonly tile: ResidentTile
	readonly projection: ReturnType<CustomRenderMethodInput["getProjectionData"]>
	readonly uniformParams: {
		readonly unitMeters: number
		readonly opacity: number
		readonly materialMix: number
		readonly windowMix: number
		readonly lightsMix: number
		readonly shadowAlpha: number
		readonly camM: readonly [number, number, number]
	}
}

/**
 * Shared per-frame scalar uniforms bound across every compact building program.
 */
export interface CompactFrameUniforms {
	readonly heightScale: number
	readonly pitchExpand: number
	readonly horizonDistM: number
	readonly fadeStartM: number
	readonly fogStartM: number
	readonly fogEndM: number
	readonly fogPower: number
	readonly fogStrength: number
}

/**
 * Frame-level look uniforms bound onto every compact building program.
 */
export interface CompactBuildingLookState {
	sunDir: readonly [number, number, number]
	shadowDir: readonly [number, number]
	shadowVisibility: number
	hazeRGB: readonly [number, number, number]
	hazeStartRatio: number
	hazeStrength: number
	shadowColor: readonly [number, number, number]
	midtoneColor: readonly [number, number, number]
	keyColor: readonly [number, number, number]
	wrapBias: number
	wrapScale: number
	highlightRolloff: number
	roofShadowColor: readonly [number, number, number]
	roofLitColor: readonly [number, number, number]
	roofContrast: number
	aoStrength: number
	aoHeightM: number
	aoColor: readonly [number, number, number]
	creaseStrength: number
	creaseColor: readonly [number, number, number]
	creaseMaxDistM: number
	glassReflectivity: number
	glassSkyTint: readonly [number, number, number]
	glassSpecStrength: number
	glassSpecPower: number
	glassRecess: number
	glassEmissiveColor: readonly [number, number, number]
	glassEmissiveStrength: number
	groundShadowColor: readonly [number, number, number]
	groundShadowAlpha: number
	popEndZoom: number
	materialMixZoom: readonly [number, number]
	windowMixZoom: readonly [number, number]
	lightsMixZoom: readonly [number, number]
	shadowZoom: readonly [number, number]
	pitchAccordion: PitchAccordionCurve
	materialTones: LookBuildingsConfig["materialTones"] | undefined
	materialTonesSignature: string
}

/**
 * Creates the baseline `guide-day` look state for compact buildings.
 */
export function createDefaultCompactBuildingLook(): CompactBuildingLookState {
	const d = DEFAULT_BUILDINGS_LOOK

	return {
		sunDir: [-0.45, -0.55, 0.7],
		shadowDir: [0.36, 0.44],
		shadowVisibility: 1,
		hazeRGB: [0.965, 0.957, 0.937],
		hazeStartRatio: 0.58,
		hazeStrength: 1,
		shadowColor: [0.64, 0.7, 0.89],
		midtoneColor: hexToLinearRGB(d.lightRamp.midtoneColor),
		keyColor: [1.06, 1.025, 0.96],
		wrapBias: d.lightRamp.wrapBias,
		wrapScale: d.lightRamp.wrapScale,
		highlightRolloff: d.lightRamp.highlightRolloff,
		roofShadowColor: hexToLinearRGB(d.roofLighting.shadowColor),
		roofLitColor: [1.07, 1.04, 0.98],
		roofContrast: d.roofLighting.contrast,
		aoStrength: d.groundAO.strength,
		aoHeightM: d.groundAO.heightMeters,
		aoColor: hexToLinearRGB(d.groundAO.color),
		creaseStrength: d.edgeCrease.strength,
		creaseColor: hexToLinearRGB(d.edgeCrease.color),
		creaseMaxDistM: d.edgeCrease.maxDistanceMeters,
		glassReflectivity: d.glass.skyReflectivity,
		glassSkyTint: hexToLinearRGB(d.glass.skyTintColor),
		glassSpecStrength: d.glass.sunSpecularStrength,
		glassSpecPower: d.glass.sunSpecularPower,
		glassRecess: d.glass.recessShadowStrength,
		glassEmissiveColor: hexToLinearRGB(d.glass.emissiveColor),
		glassEmissiveStrength: d.glass.emissiveStrength,
		groundShadowColor: [0.22, 0.28, 0.48],
		groundShadowAlpha: 0.24,
		popEndZoom: DEFAULT_TRANSITIONS_LOOK.zoom.buildingPop[1],
		materialMixZoom: DEFAULT_TRANSITIONS_LOOK.zoom.buildingMaterialMix,
		windowMixZoom: DEFAULT_TRANSITIONS_LOOK.zoom.buildingWindowMix,
		lightsMixZoom: DEFAULT_TRANSITIONS_LOOK.zoom.buildingLightsFadeIn,
		shadowZoom: DEFAULT_TRANSITIONS_LOOK.zoom.buildingGroundShadow,
		pitchAccordion: DEFAULT_TRANSITIONS_LOOK.pitch.buildingAccordion,
		materialTones: undefined,
		materialTonesSignature: "",
	}
}

function scaleRGB(rgb: readonly [number, number, number], factor: number): readonly [number, number, number] {
	return [rgb[0] * factor, rgb[1] * factor, rgb[2] * factor]
}

/**
 * Copies resolved solar, atmosphere, and building shading parameters from the scene
 * look store into {@link CompactBuildingLookState}.
 *
 * Returns `true` when `materialTones` changed and retained Look Dev tiles should re-decode.
 */
export function applyResolvedLookToCompactBuildings(
	target: CompactBuildingLookState,
	resolved: ResolvedSceneLook
): boolean {
	const d = DEFAULT_BUILDINGS_LOOK
	const { lighting } = resolved.config
	const b = resolved.config.buildings
	const ramp = b?.lightRamp ?? d.lightRamp
	const roof = b?.roofLighting ?? d.roofLighting
	const ao = b?.groundAO ?? d.groundAO
	const crease = b?.edgeCrease ?? d.edgeCrease
	const glass = b?.glass ?? d.glass

	target.sunDir = resolved.solar.sunDirMercator
	target.shadowDir = resolved.solar.shadowDirMercator
	target.shadowVisibility = resolved.solar.shadowVisibility
	target.hazeRGB = resolved.hazeRGB
	target.hazeStartRatio = resolved.config.atmosphere.hazeStartRatio
	target.hazeStrength = resolved.config.atmosphere.hazeStrength

	// Scale key channels so keyIntensity = 0.85 yields the 1.06x sunlit multiplier.
	const keyBoost = 0.85 + 0.25 * lighting.keyIntensity
	target.shadowColor = resolved.shadowRGB
	target.midtoneColor = hexToLinearRGB(ramp.midtoneColor)
	target.keyColor = scaleRGB(resolved.keyRGB, keyBoost)
	target.wrapBias = ramp.wrapBias
	target.wrapScale = ramp.wrapScale
	target.highlightRolloff = ramp.highlightRolloff

	target.roofShadowColor = hexToLinearRGB(roof.shadowColor)
	target.roofLitColor = scaleRGB(hexToLinearRGB(roof.litColor), 1.07)
	target.roofContrast = roof.contrast

	target.aoStrength = ao.strength
	target.aoHeightM = ao.heightMeters
	target.aoColor = hexToLinearRGB(ao.color)

	target.creaseStrength = crease.strength
	target.creaseColor = hexToLinearRGB(crease.color)
	target.creaseMaxDistM = crease.maxDistanceMeters

	target.glassReflectivity = glass.skyReflectivity
	target.glassSkyTint = hexToLinearRGB(glass.skyTintColor)
	target.glassSpecStrength = glass.sunSpecularStrength
	target.glassSpecPower = glass.sunSpecularPower
	target.glassRecess = glass.recessShadowStrength
	target.glassEmissiveColor = hexToLinearRGB(glass.emissiveColor)
	target.glassEmissiveStrength = glass.emissiveStrength

	target.groundShadowColor = resolved.groundShadowRGB
	target.groundShadowAlpha = lighting.groundShadowAlpha

	const tz = resolved.config.transitions?.zoom
	const tp = resolved.config.transitions?.pitch
	target.popEndZoom = tz?.buildingPop ? tz.buildingPop[1] : DEFAULT_TRANSITIONS_LOOK.zoom.buildingPop[1]
	target.materialMixZoom = tz?.buildingMaterialMix ?? DEFAULT_TRANSITIONS_LOOK.zoom.buildingMaterialMix
	target.windowMixZoom = tz?.buildingWindowMix ?? DEFAULT_TRANSITIONS_LOOK.zoom.buildingWindowMix
	target.lightsMixZoom = tz?.buildingLightsFadeIn ?? DEFAULT_TRANSITIONS_LOOK.zoom.buildingLightsFadeIn
	target.shadowZoom = tz?.buildingGroundShadow ?? DEFAULT_TRANSITIONS_LOOK.zoom.buildingGroundShadow
	target.pitchAccordion = tp?.buildingAccordion ?? DEFAULT_TRANSITIONS_LOOK.pitch.buildingAccordion

	const nextSig = b?.materialTones ? stringifyJSON(b.materialTones) : ""
	const tonesChanged = nextSig !== target.materialTonesSignature
	target.materialTones = b?.materialTones
	target.materialTonesSignature = nextSig

	return tonesChanged
}

/**
 * Uploads per-frame visibility, height, horizon-fog, and look uniforms onto one compiled program.
 */
export function bindCompactFrameUniforms(
	gl: WebGL2RenderingContext,
	program: CompactShaderProgram,
	params: CompactFrameUniforms,
	hidden: Float32Array,
	hiddenCount: number,
	look: CompactBuildingLookState
): void {
	const u = (name: string) => program.uniforms.get(name) ?? null

	gl.uniform4fv(u("u_hidden"), hidden)
	gl.uniform1i(u("u_hidden_count"), hiddenCount)
	gl.uniform1f(u("u_height_scale"), params.heightScale)
	gl.uniform1f(u("u_pitch_expand"), params.pitchExpand)
	gl.uniform1f(u("u_horizon_dist_m"), params.horizonDistM)
	gl.uniform1f(u("u_fade_start_m"), params.fadeStartM)
	gl.uniform1f(u("u_fog_start_m"), params.fogStartM)
	gl.uniform1f(u("u_fog_end_m"), params.fogEndM)
	gl.uniform1f(u("u_fog_power"), params.fogPower)
	gl.uniform1f(u("u_fog_strength"), params.fogStrength)
	bindCompactLookUniforms(gl, program, look)
}

/**
 * Uploads shared solar, lighting ramp, AO, crease, glass, and haze uniforms onto one compiled program.
 */
export function bindCompactLookUniforms(
	gl: WebGL2RenderingContext,
	program: CompactShaderProgram,
	look: CompactBuildingLookState
): void {
	const u = (name: string) => program.uniforms.get(name) ?? null

	gl.uniform3f(u("u_sun_dir"), look.sunDir[0], look.sunDir[1], look.sunDir[2])
	gl.uniform2f(u("u_shadow_dir"), look.shadowDir[0], look.shadowDir[1])
	gl.uniform3f(u("u_haze_color"), look.hazeRGB[0], look.hazeRGB[1], look.hazeRGB[2])

	gl.uniform3f(u("u_shadow_color"), look.shadowColor[0], look.shadowColor[1], look.shadowColor[2])
	gl.uniform3f(u("u_midtone_color"), look.midtoneColor[0], look.midtoneColor[1], look.midtoneColor[2])
	gl.uniform3f(u("u_key_color"), look.keyColor[0], look.keyColor[1], look.keyColor[2])
	gl.uniform1f(u("u_wrap_bias"), look.wrapBias)
	gl.uniform1f(u("u_wrap_scale"), look.wrapScale)
	gl.uniform1f(u("u_highlight_rolloff"), look.highlightRolloff)

	gl.uniform3f(u("u_roof_shadow_color"), look.roofShadowColor[0], look.roofShadowColor[1], look.roofShadowColor[2])
	gl.uniform3f(u("u_roof_lit_color"), look.roofLitColor[0], look.roofLitColor[1], look.roofLitColor[2])
	gl.uniform1f(u("u_roof_contrast"), look.roofContrast)

	gl.uniform1f(u("u_ao_strength"), look.aoStrength)
	gl.uniform1f(u("u_ao_height_m"), look.aoHeightM)
	gl.uniform3f(u("u_ao_color"), look.aoColor[0], look.aoColor[1], look.aoColor[2])

	gl.uniform1f(u("u_crease_strength"), look.creaseStrength)
	gl.uniform3f(u("u_crease_color"), look.creaseColor[0], look.creaseColor[1], look.creaseColor[2])
	gl.uniform1f(u("u_crease_max_dist_m"), look.creaseMaxDistM)

	gl.uniform1f(u("u_glass_reflectivity"), look.glassReflectivity)
	gl.uniform3f(u("u_glass_sky_tint"), look.glassSkyTint[0], look.glassSkyTint[1], look.glassSkyTint[2])
	gl.uniform1f(u("u_glass_spec_strength"), look.glassSpecStrength)
	gl.uniform1f(u("u_glass_spec_power"), look.glassSpecPower)
	gl.uniform1f(u("u_glass_recess"), look.glassRecess)

	gl.uniform3f(
		u("u_glass_emissive_color"),
		look.glassEmissiveColor[0],
		look.glassEmissiveColor[1],
		look.glassEmissiveColor[2]
	)

	gl.uniform1f(u("u_glass_emissive_strength"), look.glassEmissiveStrength)

	gl.uniform3f(
		u("u_ground_shadow_color"),
		look.groundShadowColor[0],
		look.groundShadowColor[1],
		look.groundShadowColor[2]
	)
}

/**
 * Re-decodes every retained Look Dev or suppression-watched tile with updated OKLab `materialTones`
 * and re-uploads its wall, recipe-wall, and roof GPU buffers in place without rebuilding VAOs.
 */
export function reuploadRetainedCompactTiles(
	gl: WebGL2RenderingContext,
	tiles: Iterable<ResidentTile>,
	materialTones: LookBuildingsConfig["materialTones"] | undefined,
	suppressedAssemblyIDs?: ReadonlySet<number>,
	suppressedShapes?: readonly SpatialSuppressionShape[]
): { readonly deltaBytes: number; readonly deltaBuildings: number } {
	let deltaBytes = 0
	let deltaBuildings = 0

	for (const tile of tiles) {
		if (!tile.rawBytes) continue
		const wallBuffer = tile.buffers[0]
		const roofBuffer = tile.buffers[1]
		const indexBuffer = tile.buffers[2]

		if (!wallBuffer || !roofBuffer || !indexBuffer) continue

		const hasAssembly = Boolean(suppressedAssemblyIDs?.size)
		const hasShapes = Boolean(suppressedShapes?.length)

		const options =
			hasAssembly || hasShapes
				? {
						tileX: tile.x,
						...(hasAssembly ? { suppressedAssemblyIDs } : {}),
						...(hasShapes ? { suppressedShapes } : {}),
					}
				: undefined

		const decoded = decodeBuildingTile(tile.rawBytes, tile.y, tile.z, materialTones, options)

		gl.bindBuffer(gl.ARRAY_BUFFER, wallBuffer)
		gl.bufferData(gl.ARRAY_BUFFER, decoded.walls, gl.STATIC_DRAW)

		if (tile.recipeWallBuffer) {
			gl.bindBuffer(gl.ARRAY_BUFFER, tile.recipeWallBuffer)
			gl.bufferData(gl.ARRAY_BUFFER, decoded.recipeWalls, gl.STATIC_DRAW)
		}

		gl.bindBuffer(gl.ARRAY_BUFFER, roofBuffer)
		gl.bufferData(gl.ARRAY_BUFFER, decoded.roofVertices, gl.STATIC_DRAW)
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, decoded.roofIndices, gl.STATIC_DRAW)

		const nextBytes =
			decoded.walls.byteLength +
			(tile.recipeWallBuffer ? decoded.recipeWalls.byteLength : 0) +
			decoded.roofVertices.byteLength +
			decoded.roofIndices.byteLength

		deltaBytes += nextBytes - tile.bytes
		deltaBuildings += decoded.buildings - tile.buildings
		tile.wallCount = decoded.wallCount
		tile.recipeWallCount = tile.recipeWallBuffer ? decoded.recipeWallCount : 0
		tile.roofIndexCount = decoded.roofIndices.length
		tile.bytes = nextBytes
		tile.buildings = decoded.buildings

		tile.occlusion = {
			...decoded.occlusion,
			key: tile.key,
			z: tile.z,
			x: tile.x,
			y: tile.y,
			unitMeters: tile.unitMeters,
		}
	}

	return { deltaBytes, deltaBuildings }
}

/**
 * Allocates wall, optional recipe-wall, and roof VAOs and GPU buffers for one decoded `MWB2`/`MWB3` tile.
 */
export function uploadCompactBuildingTileBuffers(
	gl: WebGL2RenderingContext,
	programs: CompactProgramSet,
	cornerBuffer: WebGLBuffer | null,
	decoded: DecodedBuildingTile
): {
	readonly wallVAO: WebGLVertexArrayObject
	readonly recipeWallVAO: WebGLVertexArrayObject | null
	readonly recipeWallBuffer: WebGLBuffer | null
	readonly roofVAO: WebGLVertexArrayObject
	readonly buffers: WebGLBuffer[]
	readonly bytes: number
} {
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

	const bindAttributes = (
		program: CompactShaderProgram,
		stride: number,
		divisor: number,
		specs: ReadonlyArray<readonly [name: string, size: number, type: number, normalized: boolean, offset: number]>
	) => {
		for (const [name, size, type, normalized, offset] of specs) {
			const location = program.attributes.get(name) ?? -1
			gl.enableVertexAttribArray(location)
			gl.vertexAttribPointer(location, size, type, normalized, stride, offset)

			if (divisor) {
				gl.vertexAttribDivisor(location, divisor)
			}
		}
	}

	const wallVAO = gl.createVertexArray()!
	gl.bindVertexArray(wallVAO)
	gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer)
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

	let recipeWallVAO: WebGLVertexArrayObject | null = null
	let recipeWallBuffer: WebGLBuffer | null = null

	if (decoded.recipeWallCount > 0) {
		recipeWallVAO = gl.createVertexArray()!
		gl.bindVertexArray(recipeWallVAO)
		gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer)
		bindAttributes(programs.recipeWall, 0, 0, [["a_corner", 2, gl.FLOAT, false, 0]])
		recipeWallBuffer = gl.createBuffer()!
		gl.bindBuffer(gl.ARRAY_BUFFER, recipeWallBuffer)
		gl.bufferData(gl.ARRAY_BUFFER, decoded.recipeWalls, gl.STATIC_DRAW)

		bindAttributes(programs.recipeWall, RECIPE_WALL_STRIDE, 1, [
			["a_edge", 4, gl.SHORT, false, 0],
			["a_height", 2, gl.UNSIGNED_SHORT, false, 8],
			["a_color", 4, gl.UNSIGNED_BYTE, true, 12],
			["a_run", 2, gl.UNSIGNED_SHORT, false, 16],
			["a_flags", 4, gl.UNSIGNED_BYTE, false, 20],
			["a_glass", 4, gl.UNSIGNED_BYTE, false, 24],
			["a_trim", 4, gl.UNSIGNED_BYTE, false, 28],
			["a_bays", 4, gl.UNSIGNED_BYTE, false, 32],
			["a_base_color", 4, gl.UNSIGNED_BYTE, true, 36],
			["a_recipe_upper", 4, gl.UNSIGNED_BYTE, true, 40],
			["a_recipe_params", 4, gl.UNSIGNED_BYTE, false, 44],
			["a_recipe_ribbon", 4, gl.SHORT, false, 48],
		])
	}

	gl.bindVertexArray(null)

	return {
		wallVAO,
		recipeWallVAO,
		recipeWallBuffer,
		roofVAO,
		buffers,
		bytes:
			decoded.walls.byteLength +
			(recipeWallBuffer ? decoded.recipeWalls.byteLength : 0) +
			decoded.roofVertices.byteLength +
			decoded.roofIndices.byteLength,
	}
}

/**
 * Binds per-tile projection matrices and rendering scalar uniforms onto a compact building program.
 */
export function bindCompactTileUniforms(
	gl: WebGL2RenderingContext,
	program: CompactShaderProgram,
	projection: ReturnType<CustomRenderMethodInput["getProjectionData"]>,
	params: PreparedTileDraw["uniformParams"],
	mainMatrix: Float32Array,
	fallbackMatrix: Float32Array
): void {
	const uniform = (name: string) => program.uniforms.get(name) ?? null

	mainMatrix.set(projection.mainMatrix)
	fallbackMatrix.set(projection.fallbackMatrix)
	gl.uniformMatrix4fv(uniform("u_projection_matrix"), false, mainMatrix)
	gl.uniform4fv(uniform("u_projection_tile_mercator_coords"), projection.tileMercatorCoords)
	gl.uniform4fv(uniform("u_projection_clipping_plane"), projection.clippingPlane)
	gl.uniform1f(uniform("u_projection_transition"), projection.projectionTransition)
	gl.uniformMatrix4fv(uniform("u_projection_fallback_matrix"), false, fallbackMatrix)
	gl.uniform4fv(uniform("u_tile_mercator"), projection.tileMercatorCoords)
	gl.uniform1f(uniform("u_unit_meters"), params.unitMeters)
	gl.uniform1f(uniform("u_opacity"), params.opacity)
	gl.uniform1f(uniform("u_material_mix"), params.materialMix)
	gl.uniform1f(uniform("u_window_mix"), params.windowMix)
	gl.uniform1f(uniform("u_lights_mix"), params.lightsMix)
	gl.uniform1f(uniform("u_shadow_alpha"), params.shadowAlpha)
	gl.uniform3f(uniform("u_camera_m"), params.camM[0], params.camM[1], params.camM[2])
}

/**
 * Deletes every compiled WebGL program belonging to a compact building program set.
 */
export function deleteCompactProgramSet(gl: WebGL2RenderingContext, set: CompactProgramSet): void {
	gl.deleteProgram(set.wall.program)
	gl.deleteProgram(set.wallOpaque.program)
	gl.deleteProgram(set.recipeWall.program)
	gl.deleteProgram(set.recipeWallOpaque.program)
	gl.deleteProgram(set.roof.program)
	gl.deleteProgram(set.roofOpaque.program)
	gl.deleteProgram(set.roofOutline.program)
	gl.deleteProgram(set.wallShadow.program)
	gl.deleteProgram(set.roofShadow.program)
}

/**
 * View-culls fallback areas to `map` bounds and writes Mercator boxes into `out`.
 */
export function packVisibleHiddenAreas(
	map: MapLibreMap | null,
	allAreas: ReadonlyArray<readonly [number, number, number, number]>,
	out: Float32Array
): number {
	let visible = allAreas

	if (map && visible.length) {
		const bounds = map.getBounds()

		visible = filterVisibleSuppressionAreas(
			allAreas,
			{
				minLon: bounds.getWest(),
				maxLon: bounds.getEast(),
				minLat: bounds.getSouth(),
				maxLat: bounds.getNorth(),
			},
			MAX_HIDDEN_AREAS
		)
	}

	out.fill(0)
	const count = Math.min(visible.length, MAX_HIDDEN_AREAS)

	visible.slice(0, MAX_HIDDEN_AREAS).forEach(([west, south, east, north], index) => {
		// The area's north-west corner has the smaller mercator y.
		out.set([...mercatorWorld(west, north), ...mercatorWorld(east, south)], index * 4)
	})

	return count
}

/**
 * Returns retained resident tiles whose `assemblyIDs` intersect the symmetric difference
 * between `previous` and `next`, or `null` when both sets are equal.
 */
export function findSuppressionAffectedTiles(
	tiles: Iterable<ResidentTile>,
	previous: ReadonlySet<number>,
	next: ReadonlySet<number>
): ResidentTile[] | null {
	const changedIDs = new Set<number>()

	for (const id of previous) {
		if (!next.has(id)) {
			changedIDs.add(id)
		}
	}

	for (const id of next) {
		if (!previous.has(id)) {
			changedIDs.add(id)
		}
	}

	if (!changedIDs.size) return null

	const affected: ResidentTile[] = []

	for (const tile of tiles) {
		if (!tile.rawBytes) continue

		for (const id of changedIDs) {
			if (tile.assemblyIDs.has(id)) {
				affected.push(tile)

				break
			}
		}
	}

	return affected
}

/**
 * Applies batched assembly-ID and spatial-shape suppression updates in one decode pass.
 */
export function applySuppressionsUpdate(
	gl: WebGL2RenderingContext | null,
	tiles: Iterable<ResidentTile>,
	state: CompactSuppressionState,
	materialTones: LookBuildingsConfig["materialTones"] | undefined,
	update: {
		readonly assemblyIDs?: ReadonlySet<number>
		readonly shapes?: readonly SpatialSuppressionShape[]
	}
): { readonly changed: boolean; readonly deltaBytes: number; readonly deltaBuildings: number } {
	const tileList = tiles instanceof Array ? tiles : [...tiles]
	let idAffected: ResidentTile[] | null = null

	if (update.assemblyIDs !== undefined) {
		idAffected = findSuppressionAffectedTiles(tileList, state.suppressedAssemblyIDs, update.assemblyIDs)

		if (idAffected !== null) {
			state.suppressedAssemblyIDs = new Set(update.assemblyIDs)
		}
	}

	let shapeAffected: ResidentTile[] | null = null

	if (update.shapes !== undefined) {
		const nextKey = spatialSuppressionKey(update.shapes)

		if (nextKey !== state.shapesKey) {
			const previous = state.suppressedShapes
			state.suppressedShapes = update.shapes
			state.shapesKey = nextKey
			shapeAffected = gl ? findSpatialSuppressionAffectedTiles(tileList, previous, update.shapes) : []
		}
	}

	if (!idAffected && !shapeAffected) {
		return { changed: false, deltaBytes: 0, deltaBuildings: 0 }
	}

	if (!gl) {
		return { changed: false, deltaBytes: 0, deltaBuildings: 0 }
	}

	const affected = new Set<ResidentTile>()

	if (idAffected) {
		for (const tile of idAffected) {
			affected.add(tile)
		}
	}

	if (shapeAffected) {
		for (const tile of shapeAffected) {
			affected.add(tile)
		}
	}

	if (!affected.size) {
		return { changed: false, deltaBytes: 0, deltaBuildings: 0 }
	}

	const { deltaBytes, deltaBuildings } = reuploadRetainedCompactTiles(
		gl,
		affected,
		materialTones,
		state.suppressedAssemblyIDs,
		state.suppressedShapes
	)

	return { changed: true, deltaBytes, deltaBuildings }
}

/**
 * Drains completed GPU timer queries into `gpuFrameMs`, bounded to `maxKept` samples.
 */
export function drainCompactGPUTimerQueries(
	gl: WebGL2RenderingContext,
	timer: { extension: { GPU_DISJOINT_EXT: number }; queries: WebGLQuery[] } | null,
	gpuFrameMs: number[],
	maxKept: number
): void {
	if (!timer) return

	while (timer.queries.length) {
		const query = timer.queries[0]!

		if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break
		timer.queries.shift()
		const disjoint = gl.getParameter(timer.extension.GPU_DISJOINT_EXT) as boolean

		if (!disjoint) {
			gpuFrameMs.push((gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6)

			if (gpuFrameMs.length > maxKept) {
				gpuFrameMs.shift()
			}
		}

		gl.deleteQuery(query)
	}
}

/**
 * Returns retained resident tiles whose Mercator bounds overlap any shape added or removed.
 */
export function findSpatialSuppressionAffectedTiles(
	tiles: Iterable<ResidentTile>,
	previous: readonly SpatialSuppressionShape[],
	next: readonly SpatialSuppressionShape[]
): ResidentTile[] {
	const prevCounts = new Map<string, number>()
	const nextCounts = new Map<string, number>()

	for (const shape of previous) {
		const key = spatialSuppressionShapeKey(shape)
		prevCounts.set(key, (prevCounts.get(key) ?? 0) + 1)
	}

	for (const shape of next) {
		const key = spatialSuppressionShapeKey(shape)
		nextCounts.set(key, (nextCounts.get(key) ?? 0) + 1)
	}

	const changedBounds: Array<readonly [number, number, number, number]> = []

	for (const shape of previous) {
		const key = spatialSuppressionShapeKey(shape)

		if (prevCounts.get(key) !== nextCounts.get(key)) {
			changedBounds.push(shape.bounds)
		}
	}

	for (const shape of next) {
		const key = spatialSuppressionShapeKey(shape)

		if (prevCounts.get(key) !== nextCounts.get(key)) {
			changedBounds.push(shape.bounds)
		}
	}

	if (!changedBounds.length) return []
	const affected: ResidentTile[] = []

	for (const tile of tiles) {
		if (tile.rawBytes && tileOverlapsMercatorBounds(tile.z, tile.x, tile.y, changedBounds)) {
			affected.push(tile)
		}
	}

	return affected
}
