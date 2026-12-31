// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Full-360° WebGL2 Rayleigh atmosphere layer for MapLibre's globe projection.
 *
 * Replaces MapLibre's stock drawAtmosphere pass (whose negated sun-position helper puts
 * the sun behind the planet for viewport-anchored lights and vanishes on ~65% of the limb)
 * with a continuous inner Fresnel scatter + outer exponential space-blue corona.
 */

import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl"

import { linkSceneProgram, type SceneProgram } from "../webgl.ts"
import { extractGlobeViewSphere, type GlobeAtmospherePalette, globeAtmospherePaletteForLook } from "./geometry.ts"

/**
 * Style layer ID of the orbital WebGL2 globe atmosphere pass.
 */
export const GLOBE_ATMOSPHERE_LAYER_ID = "globe-atmosphere"

const MIN_GLOBE_TRANSITION = 0.002

const ATMOSPHERE_VERTEX_SHADER = `#version 300 es
uniform mat4 u_inv_proj;

out vec3 v_view_dir;

void main() {
	vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
	gl_Position = vec4(pos, 0.0, 1.0);
	vec4 viewPos = u_inv_proj * vec4(pos, 0.0, 1.0);
	v_view_dir = viewPos.xyz / viewPos.w;
}
`

const ATMOSPHERE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec3 u_globe_center;
uniform float u_globe_radius;
uniform float u_globe_distance;
uniform float u_proj_scale_y;
uniform float u_viewport_height;
uniform float u_projection_transition;
uniform vec3 u_sun_dir;
uniform vec3 u_rim_sunlit;
uniform vec3 u_rim_shaded;
uniform vec3 u_mid_blue;
uniform vec3 u_outer_cobalt;
uniform float u_intensity;

in vec3 v_view_dir;
out vec4 fragColor;

void main() {
	vec3 ray = normalize(v_view_dir);
	float b = dot(ray, u_globe_center);
	if (b <= 0.0) discard;

	// Cross product avoids catastrophic float32 cancellation when distance >> radius.
	float rMin = length(cross(ray, u_globe_center));
	float R = u_globe_radius;
	float d = u_globe_distance;
	float altRatio = max((d - R) / R, 0.0);

	// Apparent sphere radius in CSS pixels for graceful outer halo sizing at low space zooms.
	float tangentDist = sqrt(max(d * d - R * R, 1e-6));
	float apparentRadiusPx = (R / tangentDist) * u_proj_scale_y * 0.5 * u_viewport_height;

	// Blend physical Rayleigh scale (~2.8% of Earth radius) with a 20-26 px orbital corona floor
	// so the planetary glow remains legible when zoomed out to a full-Earth space view.
	float floorPx = mix(19.0, 25.0, clamp((apparentRadiusPx - 120.0) / 320.0, 0.0, 1.0));
	float outerThick = max(R * 0.028, R * (floorPx / max(apparentRadiusPx, 1.0)));

	// Smooth handoff as the camera descends from space into GuideMapSky's pale regional horizon.
	float innerAltWeight = smoothstep(0.022, 0.16, altRatio);
	float outerAltWeight = mix(0.42, 1.0, smoothstep(0.03, 0.18, altRatio));
	float transWeight = u_projection_transition * u_intensity;

	if (rMin < R) {
		float hitDist = b - sqrt(max(R * R - rMin * rMin, 0.0));
		vec3 hitNormal = normalize(ray * hitDist - u_globe_center);
		float ndotv = max(dot(hitNormal, -ray), 0.0);
		float fresnel = 1.0 - ndotv;

		// Keep nadir land and oceans untouched; lift grazing limb optical path with Rayleigh blue.
		float broadScatter = pow(fresnel, 3.6) * 0.30;
		float edgeScatter = pow(fresnel, 11.0) * 0.52;

		float sunWrap = clamp(dot(hitNormal, u_sun_dir) * 0.5 + 0.5, 0.0, 1.0);
		float lightFactor = mix(0.66, 1.08, pow(sunWrap, 0.85));

		float alpha = clamp((broadScatter + edgeScatter) * lightFactor * innerAltWeight * transWeight, 0.0, 0.86);
		if (alpha <= 0.002) discard;

		vec3 rimColor = mix(u_rim_shaded, u_rim_sunlit, sunWrap);
		vec3 color = mix(u_mid_blue, rimColor, pow(fresnel, 4.5));
		fragColor = vec4(color * alpha, alpha);
		return;
	}

	float h = (rMin - R) / outerThick;
	if (h > 3.6) discard;

	vec3 radialDir = normalize(ray * b - u_globe_center);
	float sunWrap = clamp(dot(radialDir, u_sun_dir) * 0.5 + 0.5, 0.0, 1.0);
	float lightFactor = mix(0.66, 1.08, pow(sunWrap, 0.85));

	// Two-scale exponential Rayleigh falloff: dense luminous limb + soft cobalt space corona.
	float denseBand = exp(-h * 5.0) * 0.58;
	float coronaBand = exp(-h * 1.65) * 0.30;
	float outerCutoff = 1.0 - smoothstep(2.2, 3.6, h);

	float alpha = clamp((denseBand + coronaBand) * outerCutoff * lightFactor * outerAltWeight * transWeight, 0.0, 0.90);
	if (alpha <= 0.002) discard;

	vec3 rimColor = mix(u_rim_shaded, u_rim_sunlit, sunWrap);
	vec3 color = mix(rimColor, u_mid_blue, smoothstep(0.0, 0.45, h));
	color = mix(color, u_outer_cobalt, smoothstep(0.35, 1.55, h));

	fragColor = vec4(color * alpha, alpha);
}
`

const UNIFORM_NAMES = [
	"u_inv_proj",
	"u_globe_center",
	"u_globe_radius",
	"u_globe_distance",
	"u_proj_scale_y",
	"u_viewport_height",
	"u_projection_transition",
	"u_sun_dir",
	"u_rim_sunlit",
	"u_rim_shaded",
	"u_mid_blue",
	"u_outer_cobalt",
	"u_intensity",
] as const

/**
 * Custom 2D WebGL2 layer drawing Earth's orbital Rayleigh atmosphere limb and space halo.
 */
export class GlobeAtmosphereLayer implements CustomLayerInterface {
	readonly id = GLOBE_ATMOSPHERE_LAYER_ID
	readonly type = "custom" as const
	readonly renderingMode = "2d" as const

	#map: MapLibreMap | null = null
	#program: SceneProgram | null = null
	#vao: WebGLVertexArrayObject | null = null
	#palette: GlobeAtmospherePalette = globeAtmospherePaletteForLook()

	/**
	 * Updates the scattering palette when the active look preset or solar elevation changes.
	 */
	setPalette(palette: GlobeAtmospherePalette): void {
		this.#palette = palette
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

		const projectionTransition = args.defaultProjectionData?.projectionTransition ?? 0

		if (projectionTransition <= MIN_GLOBE_TRANSITION) return

		const mainMatrix = args.defaultProjectionData?.mainMatrix

		if (!mainMatrix) return

		const sphere = extractGlobeViewSphere(args.projectionMatrix, mainMatrix)

		if (!sphere) return

		if (!this.#program) {
			this.#program = linkSceneProgram(gl, {
				label: "globe-atmosphere",
				vertex: ATMOSPHERE_VERTEX_SHADER,
				fragment: ATMOSPHERE_FRAGMENT_SHADER,
				uniformNames: UNIFORM_NAMES,
				attributeNames: [],
			})
		}

		const program = this.#program
		const canvas = this.#map.getCanvas()
		const viewportHeight = canvas.clientHeight || canvas.height || 800
		const palette = this.#palette

		gl.useProgram(program.program)
		gl.disable(gl.DEPTH_TEST)
		gl.depthMask(false)
		gl.disable(gl.CULL_FACE)
		gl.enable(gl.BLEND)
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

		gl.uniformMatrix4fv(program.uniforms.get("u_inv_proj") ?? null, false, sphere.invProjectionMatrix)

		gl.uniform3f(program.uniforms.get("u_globe_center") ?? null, sphere.center[0], sphere.center[1], sphere.center[2])

		gl.uniform1f(program.uniforms.get("u_globe_radius") ?? null, sphere.radius)
		gl.uniform1f(program.uniforms.get("u_globe_distance") ?? null, sphere.distance)
		gl.uniform1f(program.uniforms.get("u_proj_scale_y") ?? null, sphere.projScaleY)
		gl.uniform1f(program.uniforms.get("u_viewport_height") ?? null, viewportHeight)
		gl.uniform1f(program.uniforms.get("u_projection_transition") ?? null, projectionTransition)

		gl.uniform3f(program.uniforms.get("u_sun_dir") ?? null, palette.sunDir[0], palette.sunDir[1], palette.sunDir[2])

		gl.uniform3f(
			program.uniforms.get("u_rim_sunlit") ?? null,
			palette.rimSunlit[0],
			palette.rimSunlit[1],
			palette.rimSunlit[2]
		)

		gl.uniform3f(
			program.uniforms.get("u_rim_shaded") ?? null,
			palette.rimShaded[0],
			palette.rimShaded[1],
			palette.rimShaded[2]
		)

		gl.uniform3f(program.uniforms.get("u_mid_blue") ?? null, palette.midBlue[0], palette.midBlue[1], palette.midBlue[2])

		gl.uniform3f(
			program.uniforms.get("u_outer_cobalt") ?? null,
			palette.outerCobalt[0],
			palette.outerCobalt[1],
			palette.outerCobalt[2]
		)

		gl.uniform1f(program.uniforms.get("u_intensity") ?? null, palette.intensity)

		gl.bindVertexArray(this.#vao)
		gl.drawArrays(gl.TRIANGLES, 0, 3)
		gl.bindVertexArray(null)
	}
}
