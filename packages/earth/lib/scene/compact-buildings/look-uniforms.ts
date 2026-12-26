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
import { stringifyJSON } from "@mailwoman/core/values/json"
import type { CustomRenderMethodInput } from "maplibre-gl"

import { decodeBuildingTile, type DecodedBuildingTile, ROOF_STRIDE, WALL_STRIDE } from "./decode.ts"
import type { CompactProgramSet, CompactShaderProgram } from "./shader.ts"

/**
 * Uploaded GPU tile entry held in `CompactBuildingsLayer`.
 */
export interface ResidentTile {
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
	/**
	 * Raw decompressed `MWB2` bytes retained only when Look Dev mode is active (#4155).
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
}

/**
 * Frame-level look uniforms bound onto every compact building program.
 */
export interface CompactBuildingLookState {
	sunDir: readonly [number, number, number]
	shadowDir: readonly [number, number]
	shadowVisibility: number
	hazeRGB: readonly [number, number, number]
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
 * Re-decodes every retained Look Dev tile with updated OKLab `materialTones`
 * and re-uploads its wall and roof vertex buffers in place without rebuilding VAOs.
 */
export function reuploadRetainedCompactTiles(
	gl: WebGL2RenderingContext,
	tiles: Iterable<ResidentTile>,
	materialTones: LookBuildingsConfig["materialTones"] | undefined
): void {
	for (const tile of tiles) {
		if (!tile.rawBytes) continue
		const wallBuffer = tile.buffers[0]
		const roofBuffer = tile.buffers[1]

		if (!wallBuffer || !roofBuffer) continue

		const decoded = decodeBuildingTile(tile.rawBytes, tile.y, tile.z, materialTones)
		gl.bindBuffer(gl.ARRAY_BUFFER, wallBuffer)
		gl.bufferData(gl.ARRAY_BUFFER, decoded.walls, gl.STATIC_DRAW)
		gl.bindBuffer(gl.ARRAY_BUFFER, roofBuffer)
		gl.bufferData(gl.ARRAY_BUFFER, decoded.roofVertices, gl.STATIC_DRAW)
	}
}

/**
 * Allocates wall and roof VAOs and GPU buffers for one decoded `MWB2` tile.
 */
export function uploadCompactBuildingTileBuffers(
	gl: WebGL2RenderingContext,
	programs: CompactProgramSet,
	cornerBuffer: WebGLBuffer | null,
	decoded: DecodedBuildingTile
): {
	readonly wallVAO: WebGLVertexArrayObject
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
	gl.bindVertexArray(null)

	return {
		wallVAO,
		roofVAO,
		buffers,
		bytes: decoded.walls.byteLength + decoded.roofVertices.byteLength + decoded.roofIndices.byteLength,
	}
}
