// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Lightweight WebGL2 screen-space horizon-haze band for deep street pitches (`pitch > 58°`).
 *
 * MapLibre disables `sky.fog-*` ground fog whenever `terrain` is null (all zooms above z13.4).
 * This single-triangle pass blends the far horizon edge into `GuideMapSky`'s horizon color.
 */

import { smoothstep } from "@mailwoman/core/math/numeric"
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"

import { linkSceneProgram, type SceneProgram } from "../webgl.ts"
import { horizonNdcYForCamera } from "./pitch.ts"

/**
 * Style layer ID of the gentle high-pitch horizon mist pass.
 */
export const HORIZON_HAZE_LAYER_ID = "horizon-haze"

const HAZE_MIN_ZOOM = 13.5
const HAZE_START_PITCH = 58
const HAZE_FULL_PITCH = 78
const MIN_HAZE_STRENGTH = 0.004

const HAZE_VERTEX_SHADER = `#version 300 es
out vec2 v_ndc;

void main() {
	vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
	gl_Position = vec4(pos, 0.0, 1.0);
	v_ndc = pos;
}
`

const HAZE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float u_horizon_y;
uniform float u_band_height;
uniform float u_strength;
uniform vec3 u_haze_color;

in vec2 v_ndc;
out vec4 fragColor;

void main() {
	float y = v_ndc.y;
	float lower = u_horizon_y - u_band_height;
	float upper = u_horizon_y + 0.05;
	if (y < lower || y > upper) discard;

	float below = smoothstep(lower, u_horizon_y, y);
	// Steep power curve keeps foreground streets crisp while softening the far tile horizon.
	float belowMask = pow(below, 2.5);
	float aboveMask = 1.0 - smoothstep(u_horizon_y, upper, y);
	float alpha = min(belowMask, aboveMask) * u_strength;
	if (alpha <= 0.004) discard;

	fragColor = vec4(u_haze_color * alpha, alpha);
}
`

/**
 * Custom 2D WebGL2 layer drawing a gentle atmospheric mist along the high-pitch horizon.
 */
export class HorizonHazeLayer implements CustomLayerInterface {
	readonly id = HORIZON_HAZE_LAYER_ID
	readonly type = "custom" as const
	readonly renderingMode = "2d" as const

	#map: MapLibreMap | null = null
	#program: SceneProgram | null = null
	#vao: WebGLVertexArrayObject | null = null
	#hazeRGB: readonly [number, number, number] = [0.965, 0.957, 0.937]
	#hazeStrength = 1
	#startPitch = HAZE_START_PITCH
	#fullPitch = HAZE_FULL_PITCH

	/**
	 * Updates the horizon mist RGB color, strength multiplier, and pitch transition range.
	 */
	setHaze(rgb: readonly [number, number, number], strength: number, pitchRange?: readonly [number, number]): void {
		this.#hazeRGB = rgb
		this.#hazeStrength = strength

		if (pitchRange) {
			this.#startPitch = pitchRange[0]
			this.#fullPitch = Math.max(pitchRange[0] + 1, pitchRange[1])
		} else {
			this.#startPitch = HAZE_START_PITCH
			this.#fullPitch = HAZE_FULL_PITCH
		}

		this.#map?.triggerRepaint()
	}

	onAdd(map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		if (!(gl instanceof WebGL2RenderingContext)) return

		this.#map = map
		this.#vao = gl.createVertexArray()
	}

	onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext | WebGLRenderingContext): void {
		if (gl instanceof WebGL2RenderingContext) {
			if (this.#vao) {
				gl.deleteVertexArray(this.#vao)
				this.#vao = null
			}

			if (this.#program) {
				gl.deleteProgram(this.#program.program)
				this.#program = null
			}
		}

		this.#map = null
	}

	render(gl: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput): void {
		if (!(gl instanceof WebGL2RenderingContext) || !this.#map) return

		const zoom = this.#map.getZoom()
		const pitch = this.#map.getPitch()

		if (zoom < HAZE_MIN_ZOOM || pitch <= this.#startPitch) return

		const horizonY = horizonNdcYForCamera(pitch, args.fov)
		const pitchWeight = smoothstep(this.#startPitch, this.#fullPitch, pitch)
		const bandHeight = 0.14 + 0.22 * pitchWeight

		if (horizonY - bandHeight >= 1) return

		if (!this.#program) {
			this.#program = linkSceneProgram(gl, {
				label: "horizon-haze",
				vertex: HAZE_VERTEX_SHADER,
				fragment: HAZE_FRAGMENT_SHADER,
				uniformNames: ["u_horizon_y", "u_band_height", "u_strength", "u_haze_color"],
				attributeNames: [],
			})
		}

		const program = this.#program
		const strengthEndPitch = this.#startPitch + (this.#fullPitch - this.#startPitch) * 0.7
		const strength = 0.86 * smoothstep(this.#startPitch, strengthEndPitch, pitch) * this.#hazeStrength

		if (strength <= MIN_HAZE_STRENGTH) return

		gl.useProgram(program.program)
		gl.disable(gl.DEPTH_TEST)
		gl.depthMask(false)
		gl.disable(gl.CULL_FACE)
		gl.enable(gl.BLEND)
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

		gl.uniform1f(program.uniforms.get("u_horizon_y") ?? null, horizonY)
		gl.uniform1f(program.uniforms.get("u_band_height") ?? null, bandHeight)
		gl.uniform1f(program.uniforms.get("u_strength") ?? null, strength)
		gl.uniform3f(program.uniforms.get("u_haze_color") ?? null, this.#hazeRGB[0], this.#hazeRGB[1], this.#hazeRGB[2])

		gl.bindVertexArray(this.#vao)
		gl.drawArrays(gl.TRIANGLES, 0, 3)
		gl.bindVertexArray(null)
	}
}
