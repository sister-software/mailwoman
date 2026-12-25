// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared Look Dev lighting and atmosphere uniform state for {@link CompactBuildingsLayer}.
 */

import type { ResolvedSceneLook } from "@mailwoman/cartographer/look"
import type { CustomRenderMethodInput } from "maplibre-gl"

import type { CompactShaderProgram } from "./shader.ts"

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
}

/**
 * Creates the baseline `guide-day` look state for compact buildings.
 */
export function createDefaultCompactBuildingLook(): CompactBuildingLookState {
	return {
		sunDir: [-0.45, -0.55, 0.7],
		shadowDir: [0.36, 0.44],
		shadowVisibility: 1,
		hazeRGB: [0.965, 0.957, 0.937],
	}
}

/**
 * Copies resolved solar and haze parameters from the scene look store into {@link CompactBuildingLookState}.
 */
export function applyResolvedLookToCompactBuildings(
	target: CompactBuildingLookState,
	resolved: ResolvedSceneLook
): void {
	target.sunDir = resolved.solar.sunDirMercator
	target.shadowDir = resolved.solar.shadowDirMercator
	target.shadowVisibility = resolved.solar.shadowVisibility
	target.hazeRGB = resolved.hazeRGB
}

/**
 * Uploads shared solar, shadow-projection, and haze uniforms onto one compiled compact-building program.
 */
export function bindCompactLookUniforms(
	gl: WebGL2RenderingContext,
	program: CompactShaderProgram,
	look: CompactBuildingLookState
): void {
	const uniform = (name: string) => program.uniforms.get(name) ?? null

	gl.uniform3f(uniform("u_sun_dir"), look.sunDir[0], look.sunDir[1], look.sunDir[2])
	gl.uniform2f(uniform("u_shadow_dir"), look.shadowDir[0], look.shadowDir[1])
	gl.uniform3f(uniform("u_haze_color"), look.hazeRGB[0], look.hazeRGB[1], look.hazeRGB[2])
}
