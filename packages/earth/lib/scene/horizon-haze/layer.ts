// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebGL2 horizon-haze pass driven by exact camera-ray ground distance.
 *
 * MapLibre disables `sky.fog-*` ground fog whenever `terrain` is null (all zooms above z13.4).
 * This fullscreen pass reconstructs each ground pixel's horizontal distance from the camera
 * and shares the exact fog ramp used by 3D buildings and instanced trees.
 */

import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"

import { linkSceneProgram, type SceneProgram } from "../webgl.ts"
import { computeMapSceneHorizon, HORIZON_HAZE_MIN_ZOOM } from "./pitch.ts"

/**
 * Style layer ID of the gentle high-pitch horizon mist pass.
 */
export const HORIZON_HAZE_LAYER_ID = "horizon-haze"

const DEG_TO_RAD = Math.PI / 180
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
uniform float u_cam_alt_m;
uniform float u_sin_pitch;
uniform float u_cos_pitch;
uniform float u_tan_half_fov;
uniform float u_aspect;
uniform float u_fog_start_m;
uniform float u_fog_end_m;
uniform float u_fog_power;
uniform float u_fog_strength;
uniform vec3 u_haze_color;

in vec2 v_ndc;
out vec4 fragColor;

void main() {
	float upper = u_horizon_y + 0.04;
	if (v_ndc.y > upper) discard;

	float rx = v_ndc.x * u_tan_half_fov * u_aspect;
	float ry = u_sin_pitch + v_ndc.y * u_tan_half_fov * u_cos_pitch;
	float rz = -u_cos_pitch + v_ndc.y * u_tan_half_fov * u_sin_pitch;

	float belowMask = 1.0;
	if (rz < -1e-5) {
		float horizDistM = length(vec2(rx, ry)) * (u_cam_alt_m / (-rz));
		float invStart = 1.0 / max(u_fog_start_m, 1.0);
		float invEnd = 1.0 / max(u_fog_end_m * 0.94, 1.0);
		float invDist = 1.0 / max(horizDistM, 1.0);
		float fogT = clamp((invStart - invDist) / max(invStart - invEnd, 1e-6), 0.0, 1.0);
		belowMask = pow(smoothstep(0.0, 1.0, fogT), u_fog_power);
	}

	float aboveMask = 1.0 - smoothstep(u_horizon_y, upper, v_ndc.y);
	float alpha = min(belowMask, aboveMask) * u_fog_strength;
	if (alpha <= 0.004) discard;

	fragColor = vec4(u_haze_color * alpha, alpha);
}
`

/**
 * Custom 2D WebGL2 layer drawing camera-aware atmospheric mist along the Mercator ground horizon.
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
	#hazeStartRatio = 0.58

	/**
	 * Updates the horizon mist RGB color, strength multiplier, and onset distance ratio.
	 */
	setHaze(rgb: readonly [number, number, number], strength: number, startRatio?: number): void {
		this.#hazeRGB = rgb
		this.#hazeStrength = strength

		if (typeof startRatio === "number") {
			this.#hazeStartRatio = startRatio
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

		const map = this.#map
		const zoom = map.getZoom()

		if (zoom < HORIZON_HAZE_MIN_ZOOM) return

		const pitch = map.getPitch()
		const canvas = map.getCanvas()
		const width = canvas.clientWidth || 1280
		const height = canvas.clientHeight || 800

		const horizon = computeMapSceneHorizon(map, {
			fovRad: args.fov,
			farZPx: args.farZ,
			hazeStartRatio: this.#hazeStartRatio,
			hazeStrength: this.#hazeStrength,
		})

		if (horizon.fogEndM <= 1 || horizon.fogStrength <= MIN_HAZE_STRENGTH) return

		if (!this.#program) {
			this.#program = linkSceneProgram(gl, {
				label: "horizon-haze",
				vertex: HAZE_VERTEX_SHADER,
				fragment: HAZE_FRAGMENT_SHADER,
				uniformNames: [
					"u_horizon_y",
					"u_cam_alt_m",
					"u_sin_pitch",
					"u_cos_pitch",
					"u_tan_half_fov",
					"u_aspect",
					"u_fog_start_m",
					"u_fog_end_m",
					"u_fog_power",
					"u_fog_strength",
					"u_haze_color",
				],
				attributeNames: [],
			})
		}

		const program = this.#program
		const pitchRad = pitch * DEG_TO_RAD
		const tanHalfFov = Math.tan(Math.max(args.fov, 0.05) * 0.5)

		gl.useProgram(program.program)
		gl.disable(gl.DEPTH_TEST)
		gl.depthMask(false)
		gl.disable(gl.CULL_FACE)
		gl.enable(gl.BLEND)
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

		gl.uniform1f(program.uniforms.get("u_horizon_y") ?? null, horizon.skyHorizonNdcY)
		gl.uniform1f(program.uniforms.get("u_cam_alt_m") ?? null, horizon.camAltM)
		gl.uniform1f(program.uniforms.get("u_sin_pitch") ?? null, Math.sin(pitchRad))
		gl.uniform1f(program.uniforms.get("u_cos_pitch") ?? null, Math.cos(pitchRad))
		gl.uniform1f(program.uniforms.get("u_tan_half_fov") ?? null, tanHalfFov)
		gl.uniform1f(program.uniforms.get("u_aspect") ?? null, width / height)
		gl.uniform1f(program.uniforms.get("u_fog_start_m") ?? null, horizon.fogStartM)
		gl.uniform1f(program.uniforms.get("u_fog_end_m") ?? null, horizon.fogEndM)
		gl.uniform1f(program.uniforms.get("u_fog_power") ?? null, horizon.fogPower)
		gl.uniform1f(program.uniforms.get("u_fog_strength") ?? null, horizon.fogStrength)
		gl.uniform3f(program.uniforms.get("u_haze_color") ?? null, this.#hazeRGB[0], this.#hazeRGB[1], this.#hazeRGB[2])

		gl.bindVertexArray(this.#vao)
		gl.drawArrays(gl.TRIANGLES, 0, 3)
		gl.bindVertexArray(null)
	}
}
