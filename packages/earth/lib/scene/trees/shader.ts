// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebGL2 shader sources and program linker for instanced multi-archetype 3D trees.
 */

import { IGN_DITHER_GLSL } from "../dither.ts"
import { linkSceneProgram, PROJECTION_UNIFORMS, type SceneProgram } from "../webgl.ts"
import { TREE_FOLIAGE_PALETTE } from "./archetypes.ts"

const TREE_UNIFORMS = [
	...PROJECTION_UNIFORMS,
	"u_unit_meters",
	"u_units_per_meter",
	"u_camera_tile",
	"u_palette",
	"u_detail_opacity",
	"u_detail_invert",
	"u_shadow_pass",
	"u_density",
	"u_total_instances",
	"u_trunk_scale",
	"u_horizon_dist_m",
	"u_fade_start_m",
	"u_fog_start_m",
	"u_fog_end_m",
	"u_fog_power",
	"u_fog_strength",
	"u_sun_dir",
	"u_shadow_dir",
	"u_shadow_visibility",
	"u_ground_shadow_color",
	"u_sky_fill_low",
	"u_sky_fill_high",
	"u_sun_key_color",
	"u_haze_color",
] as const

const TREE_ATTRIBUTES = ["a_position", "a_normal", "a_color", "a_inst_pos_scale", "a_inst_style"] as const

/**
 * Vertex shader body for instanced trees.
 *
 * MapLibre's 3D projection prelude is prepended at link time.
 */
export const TREE_VERTEX_SHADER = `
in vec3 a_position;
in vec3 a_normal;
in vec4 a_color;
in vec4 a_inst_pos_scale;
in vec4 a_inst_style;

uniform float u_unit_meters;
uniform float u_units_per_meter;
uniform vec3 u_camera_tile;
uniform vec3 u_palette[${TREE_FOLIAGE_PALETTE.length}];
uniform float u_detail_opacity;
uniform float u_density;
uniform float u_total_instances;
uniform float u_trunk_scale;
uniform float u_horizon_dist_m;
uniform float u_fade_start_m;
uniform float u_fog_start_m;
uniform float u_fog_end_m;
uniform float u_fog_power;
uniform float u_fog_strength;
uniform vec2 u_shadow_dir;
uniform float u_shadow_visibility;

out vec3 v_base_color;
out vec3 v_normal;
out float v_opacity;
out float v_is_shadow;
out float v_haze;

void main() {
	float yaw = a_inst_style.x;
	float c = cos(yaw);
	float s = sin(yaw);
	bool isShadow = a_color.a >= 1.5;

	// Ground contact shadows stay oriented toward the sun direction (south-east) rather than spinning with tree yaw.
	vec2 rotatedXY = isShadow
		? a_position.xy
		: vec2(
			a_position.x * c - a_position.y * s,
			a_position.x * s + a_position.y * c
		);
	vec3 worldNormal = isShadow
		? vec3(0.0, 0.0, 1.0)
		: normalize(vec3(
			a_normal.x * c - a_normal.y * s,
			a_normal.x * s + a_normal.y * c,
			a_normal.z
		));

	float crownM = a_inst_pos_scale.z;
	float heightM = a_inst_pos_scale.w;
	bool isTrunk = !isShadow && a_color.a < 0.35;
	bool isTintedFoliage = !isShadow && a_color.a >= 0.75;
	// Keep rendered canopy diameter aligned with staged building-cleared crown dimensions.
	float canopyCrownM = crownM;
	// Collapse trunks to zero height and radius at flat pitch while lowering canopies intact toward the ground.
	float trunkRadial = isTrunk ? smoothstep(0.0, 0.15, u_trunk_scale) : 1.0;
	float canopyZ = max(0.04, a_position.z - 0.28 * (1.0 - u_trunk_scale));
	float altM = isShadow ? 0.08 : (isTrunk ? a_position.z * heightM * u_trunk_scale : canopyZ * heightM);
	// Slight deterministic trunk lean keeps dense groves from reading as rigid verticals when pitched.
	vec2 leanDir = vec2(cos(yaw * 2.3), sin(yaw * 2.3));
	float horizontalScaleM = isTrunk ? crownM * trunkRadial : canopyCrownM;
	// Ground contact shadows offset opposite the active solar vector (tree local +Y points north).
	vec2 shadowOffsetM = vec2(u_shadow_dir.x, -u_shadow_dir.y) * canopyCrownM * 0.32;
	vec2 worldOffsetM = isShadow
		? rotatedXY * canopyCrownM + shadowOffsetM
		: rotatedXY * horizontalScaleM + leanDir * (a_inst_style.w * altM * u_trunk_scale);
	// Tile y increases southward while local tree y points north.
	vec2 tilePos = a_inst_pos_scale.xy + vec2(worldOffsetM.x, -worldOffsetM.y) * u_units_per_meter;

	gl_Position = projectTileFor3D(tilePos, altM);

	int palIdx = clamp(int(a_inst_style.y + 0.5), 0, ${TREE_FOLIAGE_PALETTE.length - 1});
	float shadeJitter = a_inst_style.z;
	v_base_color = isShadow
		? a_color.rgb
		: (isTintedFoliage
			? a_color.rgb * u_palette[palIdx] * shadeJitter
			: a_color.rgb * mix(1.0, shadeJitter, 0.35));
	v_normal = worldNormal;
	v_is_shadow = isShadow ? 1.0 : 0.0;

	// Importance-sorted frontier dissolve as density grows during zoom-in.
	float rank = float(gl_InstanceID) / max(u_total_instances, 1.0);
	float densityLow = max(u_density - 0.14, 0.0);
	float densityFade = u_density >= 0.999 ? 1.0 : 1.0 - smoothstep(densityLow, max(u_density, densityLow + 1e-4), rank);

	// Camera-proximity screen-door dissolve prevents solid green walls when flying low through canopies.
	vec3 toCamM = vec3((tilePos - u_camera_tile.xy) * u_unit_meters, altM - u_camera_tile.z);
	float camFade = smoothstep(4.0, 18.0, length(toCamM));
	float horizDistM = length(toCamM.xy);
	float horizonFade = u_horizon_dist_m > 1.0
		? 1.0 - smoothstep(u_fade_start_m, max(u_horizon_dist_m, u_fade_start_m + 1.0), horizDistM)
		: 1.0;
	if (u_fog_end_m > 1.0 && u_fog_strength > 0.001) {
		float invStart = 1.0 / max(u_fog_start_m, 1.0);
		float invEnd = 1.0 / max(u_fog_end_m * 0.94, 1.0);
		float invDist = 1.0 / max(horizDistM, 1.0);
		float fogT = clamp((invStart - invDist) / max(invStart - invEnd, 1e-6), 0.0, 1.0);
		v_haze = clamp(pow(smoothstep(0.0, 1.0, fogT), u_fog_power) * u_fog_strength, 0.0, 1.0);
	} else {
		v_haze = 0.0;
	}

	float surfaceAlpha = isShadow ? max(a_color.a - 2.0, 0.0) * u_shadow_visibility * (1.0 - v_haze) : 1.0;
	v_opacity = u_detail_opacity * densityFade * camFade * horizonFade * surfaceAlpha;
}
`

/**
 * Fragment shader for instanced trees with IGN screen-door dithering and soft wrap-diffuse lighting.
 */
export const TREE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform int u_detail_invert;
uniform int u_shadow_pass;
uniform vec3 u_sun_dir;
uniform vec3 u_ground_shadow_color;
uniform vec3 u_sky_fill_low;
uniform vec3 u_sky_fill_high;
uniform vec3 u_sun_key_color;
uniform vec3 u_haze_color;

in vec3 v_base_color;
in vec3 v_normal;
in float v_opacity;
in float v_is_shadow;
in float v_haze;
out vec4 fragColor;

${IGN_DITHER_GLSL}

void main() {
	if (u_shadow_pass != 0) {
		if (v_is_shadow < 0.5 || v_opacity <= 0.005) discard;
		fragColor = vec4(u_ground_shadow_color, v_opacity);
		return;
	}
	if (v_is_shadow > 0.5) discard;
	screenDoorCrossfade(v_opacity, u_detail_invert != 0);
	vec3 n = normalize(gl_FrontFacing ? v_normal : -v_normal);
	// Warm sunlight from the shared solar vector paired with cool sky hemisphere fill.
	vec3 sunDir = normalize(u_sun_dir);
	float wrapDiffuse = max((dot(n, sunDir) + 0.5) / 1.5, 0.0);
	float hemi = 0.5 + 0.5 * n.z;
	vec3 skyFill = mix(u_sky_fill_low, u_sky_fill_high, hemi);
	vec3 sunKey = u_sun_key_color * wrapDiffuse;
	vec3 lit = min(v_base_color * (skyFill + sunKey), vec3(1.0));
	fragColor = vec4(mix(lit, u_haze_color, v_haze), 1.0);
}
`

/**
 * Linked WebGL2 tree shader program and cached uniform and attribute locations.
 */
/**
 * Compiles and links a WebGL2 program for instanced trees with MapLibre's projection prelude.
 */
export function linkTreeProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): SceneProgram {
	return linkSceneProgram(gl, {
		label: "tree",
		vertex,
		fragment,
		uniformNames: TREE_UNIFORMS,
		attributeNames: TREE_ATTRIBUTES,
	})
}
