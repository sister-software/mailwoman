// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared WebGL2 shader compilation, program linking, and GPU-budget helpers for 3D MapLibre scene layers.
 */

/**
 * MapLibre 3D tile projection uniform names injected by `shaderData.vertexShaderPrelude`.
 */
export const PROJECTION_UNIFORMS = [
	"u_projection_matrix",
	"u_projection_tile_mercator_coords",
	"u_projection_clipping_plane",
	"u_projection_transition",
	"u_projection_fallback_matrix",
] as const

/**
 * Compiled WebGL2 program with cached uniform and attribute locations.
 */
export interface SceneProgram {
	readonly program: WebGLProgram
	readonly uniforms: Map<string, WebGLUniformLocation | null>
	readonly attributes: Map<string, number>
}

function compileShaderStage(gl: WebGL2RenderingContext, type: number, source: string, label: string): WebGLShader {
	const shader = gl.createShader(type)!
	gl.shaderSource(shader, source)
	gl.compileShader(shader)

	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		throw new Error(`${label} shader failed to compile: ${gl.getShaderInfoLog(shader)}`)
	}

	return shader
}

/**
 * Compiles and links a WebGL2 program and caches the requested uniform and attribute locations.
 */
export function linkSceneProgram(
	gl: WebGL2RenderingContext,
	options: {
		readonly label: string
		readonly vertex: string
		readonly fragment: string
		readonly uniformNames: readonly string[]
		readonly attributeNames: readonly string[]
		readonly pinAttributes?: boolean
	}
): SceneProgram {
	const { label, vertex, fragment, uniformNames, attributeNames, pinAttributes = false } = options
	const program = gl.createProgram()!

	if (pinAttributes) {
		for (const [location, name] of attributeNames.entries()) {
			gl.bindAttribLocation(program, location, name)
		}
	}

	gl.attachShader(program, compileShaderStage(gl, gl.VERTEX_SHADER, vertex, label))
	gl.attachShader(program, compileShaderStage(gl, gl.FRAGMENT_SHADER, fragment, label))
	gl.linkProgram(program)

	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(`${label} shader failed to link: ${gl.getProgramInfoLog(program)}`)
	}

	const uniforms = new Map<string, WebGLUniformLocation | null>()

	for (const name of uniformNames) {
		uniforms.set(name, gl.getUniformLocation(program, name))
	}

	const attributes = new Map<string, number>()

	if (pinAttributes) {
		for (const [location, name] of attributeNames.entries()) {
			attributes.set(name, location)
		}
	} else {
		for (const name of attributeNames) {
			attributes.set(name, gl.getAttribLocation(program, name))
		}
	}

	return { program, uniforms, attributes }
}

/**
 * Selects a smaller GPU tile buffer budget on coarse-pointer (mobile/touch) devices.
 */
export function selectSceneGPUBudgetBytes(mobileBytes: number, desktopBytes: number): number {
	const coarse = globalThis.matchMedia?.("(pointer: coarse)").matches ?? false

	return coarse ? mobileBytes : desktopBytes
}
