// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   WebGL2 shaders and program linker for opaque extruded vector buildings with
 *   pitch-accordion height scaling and per-fragment IGN screen-door dithering.
 */

import { IGN_DITHER_GLSL } from "../dither.ts"

const PROJECTION_UNIFORMS = [
	"u_projection_matrix",
	"u_projection_tile_mercator_coords",
	"u_projection_clipping_plane",
	"u_projection_transition",
	"u_projection_fallback_matrix",
] as const

const BUILDING_UNIFORMS = [
	...PROJECTION_UNIFORMS,
	"u_unit_meters",
	"u_camera_m",
	"u_target_m",
	"u_sightline_weight",
	"u_sightline_max_t",
	"u_height_scale",
	"u_pitch_expand",
	"u_opacity",
] as const

const BUILDING_ATTRIBUTES = ["a_pos", "a_normal", "a_color"] as const

const BUILDING_VERTEX_SHADER = `
in vec3 a_pos;
in vec3 a_normal;
in vec3 a_color;

uniform float u_unit_meters;
uniform float u_height_scale;
uniform float u_pitch_expand;

out vec3 v_color;
out vec3 v_world_m;

void main() {
	// Compact flat-angle relief keeps buildings shorter than street trees at top-down pitch
	// while preserving subtle height separation for stacked building_part setbacks.
	float flatAltM = a_pos.z <= 0.001
		? 0.0
		: min(6.2, 1.8 + log2(1.0 + a_pos.z * 0.12) * 0.82);
	float altM = mix(flatAltM, a_pos.z, u_pitch_expand) * u_height_scale;
	gl_Position = projectTileFor3D(a_pos.xy, altM);

	if (a_normal.z > 0.5) {
		v_color = min(a_color * 1.03, vec3(1.0));
	} else {
		vec2 wallN = normalize(a_normal.xy + vec2(1e-6));
		// Soft north-west directional light plus gentle ground-level ambient darkening.
		float sun = 0.78 + 0.22 * abs(dot(wallN, normalize(vec2(-0.55, -0.83))));
		float groundAO = mix(0.88, 1.0, smoothstep(0.0, 24.0, altM));
		v_color = a_color * sun * groundAO;
	}

	v_world_m = vec3(a_pos.xy * u_unit_meters, altM);
}
`

const BUILDING_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec3 u_camera_m;
uniform vec3 u_target_m;
uniform float u_pitch_expand;
uniform float u_sightline_weight;
uniform float u_sightline_max_t;
uniform float u_opacity;

in vec3 v_color;
in vec3 v_world_m;
out vec4 fragColor;

${IGN_DITHER_GLSL}

void main() {
	// Direct camera lens clearance in pitched views: dissolve facades or roofs within 48 m of the camera.
	float camDistM = length(v_world_m - u_camera_m);
	float lensWeight = smoothstep(0.0, 0.22, u_pitch_expand);
	float camFade = mix(1.0, smoothstep(14.0, 48.0, camDistM), lensWeight);

	// Distance-bounded first-occluder sightline dissolve: only foreground buildings within 110 m of the
	// camera open along the sightline ray, terminating before u_sightline_max_t so the next building stays solid.
	float sightFade = 1.0;
	float nearCamera = smoothstep(110.0, 42.0, camDistM);
	if (u_sightline_weight > 0.01 && u_sightline_max_t > 0.04 && nearCamera > 0.01) {
		vec3 ray = u_target_m - u_camera_m;
		float rayLen2 = dot(ray, ray);
		if (rayLen2 > 1.0) {
			float t = dot(v_world_m - u_camera_m, ray) / rayLen2;
			if (t > 0.04 && t < u_sightline_max_t) {
				vec3 closest = u_camera_m + ray * t;
				float perpDistM = length(v_world_m - closest);
				float endFade = smoothstep(u_sightline_max_t, max(0.04, u_sightline_max_t - 0.03), t);
				float corridor = mix(0.18, 1.0, smoothstep(6.0, 22.0, perpDistM));
				sightFade = mix(1.0, corridor, u_sightline_weight * nearCamera * endFade);
			}
		}
	}

	screenDoorDiscard(u_opacity * camFade * sightFade);
	fragColor = vec4(v_color, 1.0);
}
`

/**
 * Compiled WebGL2 building shader program with cached uniform and attribute locations.
 */
export interface BuildingProgram {
	readonly program: WebGLProgram
	readonly uniforms: Map<string, WebGLUniformLocation | null>
	readonly attributes: Map<string, number>
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type)!
	gl.shaderSource(shader, source)
	gl.compileShader(shader)

	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		throw new Error(`vector building shader failed to compile: ${gl.getShaderInfoLog(shader)}`)
	}

	return shader
}

/**
 * Compiles and links the WebGL2 vector-building shader program with MapLibre's projection prelude.
 */
export function linkBuildingProgram(
	gl: WebGL2RenderingContext,
	vertexPrelude: string,
	define: string
): BuildingProgram {
	const prelude = `#version 300 es\n${vertexPrelude}\n${define}\n`
	const program = gl.createProgram()!
	gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, prelude + BUILDING_VERTEX_SHADER))
	gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, BUILDING_FRAGMENT_SHADER))
	gl.linkProgram(program)

	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(`vector building shader failed to link: ${gl.getProgramInfoLog(program)}`)
	}

	return {
		program,
		uniforms: new Map(BUILDING_UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])),
		attributes: new Map(BUILDING_ATTRIBUTES.map((name) => [name, gl.getAttribLocation(program, name)])),
	}
}
