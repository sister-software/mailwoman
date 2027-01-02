// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebGL2 shader program for {@link LandmarksLayer}, matching {@link CompactBuildingsLayer}'s
 * directional solar ramp, reciprocal horizon mist, and flat-pitch accordion transition.
 */

import { ACCORDION_FLAT_GLSL } from "../accordion.ts"
import { linkSceneProgram, type SceneProgram } from "../webgl.ts"

const LANDMARK_UNIFORMS = [
	"u_mvp",
	"u_yaw_sin_cos",
	"u_pitch_expand",
	"u_height_scale",
	"u_fallback_color",
	"u_use_vertex_color",
	"u_camera_rel_m",
	"u_sun_dir",
	"u_shadow_color",
	"u_midtone_color",
	"u_key_color",
	"u_wrap_bias",
	"u_wrap_scale",
	"u_fog_start_m",
	"u_fog_end_m",
	"u_fog_power",
	"u_fog_strength",
	"u_haze_color",
] as const

const LANDMARK_ATTRIBUTES = ["a_position", "a_normal", "a_color"] as const

const LANDMARK_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec4 a_color;

// Float64-composed matrix from local ENU meters (centered at anchor + base elevation) to clip space.
uniform mat4 u_mvp;
uniform vec2 u_yaw_sin_cos;
uniform float u_pitch_expand;
uniform float u_height_scale;

out vec3 v_normal;
out vec4 v_color;
out vec3 v_local_m;

${ACCORDION_FLAT_GLSL}

float accordionHeight(float localZ) {
	if (localZ <= 0.0) return localZ;
	float flatZ = accordionFlatHeightM(localZ);
	return mix(flatZ, localZ, u_pitch_expand) * u_height_scale;
}

void main() {
	float s = u_yaw_sin_cos.x;
	float c = u_yaw_sin_cos.y;
	// Clockwise rotation around +Z (up) in local ENU meters: east = x*c + y*s, north = -x*s + y*c.
	float eastM = a_position.x * c + a_position.y * s;
	float northM = -a_position.x * s + a_position.y * c;
	float upM = accordionHeight(a_position.z);

	vec3 localENU = vec3(eastM, northM, upM);
	gl_Position = u_mvp * vec4(localENU, 1.0);

	float nEast = a_normal.x * c + a_normal.y * s;
	float nNorth = -a_normal.x * s + a_normal.y * c;
	v_normal = vec3(nEast, nNorth, a_normal.z);
	v_color = a_color;
	v_local_m = localENU;
}
`

const LANDMARK_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec3 u_fallback_color;
uniform float u_use_vertex_color;
uniform vec3 u_camera_rel_m;
uniform vec3 u_sun_dir;
uniform vec3 u_shadow_color;
uniform vec3 u_midtone_color;
uniform vec3 u_key_color;
uniform float u_wrap_bias;
uniform float u_wrap_scale;
uniform float u_fog_start_m;
uniform float u_fog_end_m;
uniform float u_fog_power;
uniform float u_fog_strength;
uniform vec3 u_haze_color;

in vec3 v_normal;
in vec4 v_color;
in vec3 v_local_m;

out vec4 fragColor;

vec3 directionalLight(vec3 normal, vec3 sunDir) {
	float wrapDiffuse = clamp((dot(normal, sunDir) + u_wrap_bias) / max(u_wrap_scale, 0.05), 0.0, 1.0);
	return wrapDiffuse < 0.5
		? mix(u_shadow_color, u_midtone_color, wrapDiffuse * 2.0)
		: mix(u_midtone_color, u_key_color, (wrapDiffuse - 0.5) * 2.0);
}

float computeHorizonMist(float horizDistM) {
	if (u_fog_end_m <= 1.0 || u_fog_strength <= 0.001) return 0.0;
	float invStart = 1.0 / max(u_fog_start_m, 1.0);
	float invEnd = 1.0 / max(u_fog_end_m * 0.94, 1.0);
	float invDist = 1.0 / max(horizDistM, 1.0);
	float fogT = clamp((invStart - invDist) / max(invStart - invEnd, 1e-6), 0.0, 1.0);
	return pow(smoothstep(0.0, 1.0, fogT), u_fog_power) * u_fog_strength;
}

void main() {
	vec3 normal = length(v_normal) > 0.25
		? normalize(v_normal)
		: normalize(cross(dFdx(v_local_m), dFdy(v_local_m)));
	// Convert ENU normal (+Y north) into CompactBuildings' sun frame (+Y south).
	vec3 sunSpaceNormal = vec3(normal.x, -normal.y, normal.z);
	vec3 sunDir = normalize(u_sun_dir);
	vec3 baseRGB = mix(u_fallback_color, v_color.rgb, u_use_vertex_color);
	vec3 lit = min(baseRGB * directionalLight(sunSpaceNormal, sunDir), vec3(1.0));

	float horizDistM = length(v_local_m.xy - u_camera_rel_m.xy);
	float baseAtmo = smoothstep(1000.0, 4800.0, horizDistM) * 0.14;
	float atmo = clamp(max(baseAtmo, computeHorizonMist(horizDistM)), 0.0, 1.0);
	fragColor = vec4(mix(lit, u_haze_color, atmo), 1.0);
}
`

export type LandmarkProgram = SceneProgram

/**
 * Compiles and links the WebGL2 shader program shared across procedural and GLB landmarks.
 */
export function linkLandmarkProgram(gl: WebGL2RenderingContext): LandmarkProgram {
	return linkSceneProgram(gl, {
		label: "earth landmark",
		vertex: LANDMARK_VERTEX_SHADER,
		fragment: LANDMARK_FRAGMENT_SHADER,
		uniformNames: LANDMARK_UNIFORMS,
		attributeNames: LANDMARK_ATTRIBUTES,
		pinAttributes: true,
	})
}
