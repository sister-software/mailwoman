// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   WebGL2 shaders and program linker for opaque extruded vector buildings with
 *   pitch-accordion height scaling and per-fragment IGN screen-door dithering.
 */

import { ACCORDION_FLAT_GLSL } from "../accordion.ts"
import { IGN_DITHER_GLSL } from "../dither.ts"
import { linkSceneProgram, PROJECTION_UNIFORMS, type SceneProgram } from "../webgl.ts"

const BUILDING_UNIFORMS = [
	...PROJECTION_UNIFORMS,
	"u_unit_meters",
	"u_camera_m",
	"u_occluder_groups",
	"u_occluder_alpha",
	"u_height_scale",
	"u_pitch_expand",
	"u_opacity",
	"u_horizon_dist_m",
	"u_fade_start_m",
	"u_fog_start_m",
	"u_fog_end_m",
	"u_fog_power",
	"u_fog_strength",
	"u_haze_color",
	"u_sun_dir",
] as const

const BUILDING_ATTRIBUTES = ["a_xy", "a_alt", "a_group", "a_normal", "a_color"] as const

const BUILDING_VERTEX_SHADER = `
layout(location = 0) in vec2 a_xy;
layout(location = 1) in float a_alt;
layout(location = 2) in float a_group;
layout(location = 3) in vec4 a_normal;
layout(location = 4) in vec4 a_color;

uniform float u_unit_meters;
uniform float u_height_scale;
uniform float u_pitch_expand;
uniform vec4 u_occluder_groups;
uniform float u_occluder_alpha;
uniform vec3 u_sun_dir;

out vec3 v_color;
out vec3 v_world_m;
out float v_occluder_alpha;

${ACCORDION_FLAT_GLSL}

void main() {
	vec2 tileXY = a_xy * 0.25;
	float baseAltM = a_alt * 0.015625;
	// Compact flat-angle relief keeps buildings shorter than street trees at top-down pitch
	// while clearing the 0.04 m shadow plane and avoiding a discontinuity at Z = 0.
	float flatAltM = baseAltM <= 0.001 ? 0.0 : accordionFlatHeightM(baseAltM);
	float altM = mix(flatAltM, baseAltM, u_pitch_expand) * u_height_scale;
	gl_Position = projectTileFor3D(tileXY, altM);

	vec3 rgb = a_color.rgb;
	if (a_normal.z > 0.5) {
		float roofSun = mix(0.86, 1.01, clamp(u_sun_dir.z * 0.9 + 0.25, 0.0, 1.0));
		v_color = min(rgb * mix(0.985, roofSun, u_pitch_expand), vec3(1.0));
	} else {
		vec2 wallN = normalize(a_normal.xy + vec2(1e-6));
		vec2 sunXY = normalize(u_sun_dir.xy + vec2(1e-6));
		float sun = 0.78 + 0.22 * abs(dot(wallN, sunXY));
		float groundAO = mix(0.88, 1.0, smoothstep(0.0, 24.0, altM));
		v_color = rgb * sun * groundAO;
	}

	// Uniform per-assembly dither opacity ensures deterministic IGN keeps the frontmost exterior shell
	// in the depth buffer and hides internal building_part walls across the entire obstructing building.
	vec4 groupDiff = abs(vec4(a_group) - u_occluder_groups);
	float matchesOccluder = a_group > 0.5 && min(min(groupDiff.x, groupDiff.y), min(groupDiff.z, groupDiff.w)) < 0.5
		? 1.0
		: 0.0;
	v_occluder_alpha = mix(1.0, u_occluder_alpha, matchesOccluder);
	v_world_m = vec3(tileXY * u_unit_meters, altM);
}
`

const BUILDING_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec3 u_camera_m;
uniform float u_pitch_expand;
uniform float u_opacity;
uniform float u_horizon_dist_m;
uniform float u_fade_start_m;
uniform float u_fog_start_m;
uniform float u_fog_end_m;
uniform float u_fog_power;
uniform float u_fog_strength;
uniform vec3 u_haze_color;

in vec3 v_color;
in vec3 v_world_m;
in float v_occluder_alpha;
out vec4 fragColor;

${IGN_DITHER_GLSL}

void main() {
	// Near-lens clip clearance only within 14 m of the camera so distant roofs and domes stay solid.
	vec3 delta = v_world_m - u_camera_m;
	float camDistM = length(delta);
	float horizDistM = length(delta.xy);
	float lensWeight = smoothstep(0.0, 0.22, u_pitch_expand);
	float camFade = mix(1.0, smoothstep(4.0, 14.0, camDistM), lensWeight);

	float horizonFade = 1.0;
	if (u_horizon_dist_m > 1.0) {
		horizonFade = 1.0 - smoothstep(u_fade_start_m, max(u_horizon_dist_m, u_fade_start_m + 1.0), horizDistM);
	}

	screenDoorDiscard(u_opacity * camFade * v_occluder_alpha * horizonFade);
	float baseAtmo = smoothstep(1000.0, 4800.0, horizDistM) * 0.14;
	float horizonMist = 0.0;
	if (u_fog_end_m > 1.0 && u_fog_strength > 0.001) {
		float invStart = 1.0 / max(u_fog_start_m, 1.0);
		float invEnd = 1.0 / max(u_fog_end_m * 0.94, 1.0);
		float invDist = 1.0 / max(horizDistM, 1.0);
		float fogT = clamp((invStart - invDist) / max(invStart - invEnd, 1e-6), 0.0, 1.0);
		horizonMist = pow(smoothstep(0.0, 1.0, fogT), u_fog_power) * u_fog_strength;
	}
	float atmo = clamp(max(baseAtmo, horizonMist), 0.0, 1.0);
	fragColor = vec4(mix(v_color, u_haze_color, atmo), 1.0);
}
`

// Fast opaque variant without `discard` so Vulkan/Metal/D3D hardware Early-Z depth rejection
// stays active on solid foreground tiles when no screen-door fade or horizon dissolve is needed.
const BUILDING_OPAQUE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec3 u_camera_m;
uniform float u_horizon_dist_m;
uniform float u_fog_start_m;
uniform float u_fog_end_m;
uniform float u_fog_power;
uniform float u_fog_strength;
uniform vec3 u_haze_color;

in vec3 v_color;
in vec3 v_world_m;
out vec4 fragColor;

void main() {
	float horizDistM = length(v_world_m.xy - u_camera_m.xy);
	float baseAtmo = smoothstep(1000.0, 4800.0, horizDistM) * 0.14;
	float horizonMist = 0.0;
	if (u_fog_end_m > 1.0 && u_fog_strength > 0.001) {
		float invStart = 1.0 / max(u_fog_start_m, 1.0);
		float invEnd = 1.0 / max(u_fog_end_m * 0.94, 1.0);
		float invDist = 1.0 / max(horizDistM, 1.0);
		float fogT = clamp((invStart - invDist) / max(invStart - invEnd, 1e-6), 0.0, 1.0);
		horizonMist = pow(smoothstep(0.0, 1.0, fogT), u_fog_power) * u_fog_strength;
	}
	float atmo = clamp(max(baseAtmo, horizonMist), 0.0, 1.0);
	fragColor = vec4(mix(v_color, u_haze_color, atmo), 1.0);
}
`

/**
 * Compiled WebGL2 building shader program with cached uniform and attribute locations.
 */
export type BuildingProgram = SceneProgram

function linkProgramVariant(
	gl: WebGL2RenderingContext,
	vertexPrelude: string,
	define: string,
	fragmentSource: string
): BuildingProgram {
	const prelude = `#version 300 es\n${vertexPrelude}\n${define}\n`

	return linkSceneProgram(gl, {
		label: "vector building",
		vertex: prelude + BUILDING_VERTEX_SHADER,
		fragment: fragmentSource,
		uniformNames: BUILDING_UNIFORMS,
		attributeNames: BUILDING_ATTRIBUTES,
	})
}

/**
 * Compiles and links the WebGL2 dithered vector-building shader program with MapLibre's projection prelude.
 */
export function linkBuildingProgram(
	gl: WebGL2RenderingContext,
	vertexPrelude: string,
	define: string
): BuildingProgram {
	return linkProgramVariant(gl, vertexPrelude, define, BUILDING_FRAGMENT_SHADER)
}

/**
 * Compiles and links the discard-free opaque building shader program for hardware Early-Z rejection.
 */
export function linkOpaqueBuildingProgram(
	gl: WebGL2RenderingContext,
	vertexPrelude: string,
	define: string
): BuildingProgram {
	return linkProgramVariant(gl, vertexPrelude, define, BUILDING_OPAQUE_FRAGMENT_SHADER)
}
