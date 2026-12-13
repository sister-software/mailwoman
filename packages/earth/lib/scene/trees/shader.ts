// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebGL2 shader sources and program linker for instanced multi-archetype 3D trees.
 */

import { IGN_DITHER_GLSL } from "../dither.ts"
import { TREE_FOLIAGE_PALETTE } from "./archetypes.ts"

const PROJECTION_UNIFORMS = [
	"u_projection_matrix",
	"u_projection_tile_mercator_coords",
	"u_projection_clipping_plane",
	"u_projection_transition",
	"u_projection_fallback_matrix",
] as const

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

out vec3 v_base_color;
out vec3 v_normal;
out float v_opacity;
out float v_is_shadow;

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
	bool isTrunk = !isShadow && a_color.a < 0.5;
	// Collapse trunks to zero height and radius at flat pitch while lowering canopies intact toward the ground.
	float trunkRadial = isTrunk ? smoothstep(0.0, 0.15, u_trunk_scale) : 1.0;
	float canopyZ = max(0.04, a_position.z - 0.28 * (1.0 - u_trunk_scale));
	float altM = isShadow ? 0.08 : (isTrunk ? a_position.z * heightM * u_trunk_scale : canopyZ * heightM);
	// Slight deterministic trunk lean keeps dense groves from reading as rigid verticals when pitched.
	vec2 leanDir = vec2(cos(yaw * 2.3), sin(yaw * 2.3));
	vec2 worldOffsetM = isShadow
		? rotatedXY * crownM
		: rotatedXY * (crownM * trunkRadial) + leanDir * (a_inst_style.w * altM * u_trunk_scale);
	// Tile y increases southward while local tree y points north.
	vec2 tilePos = a_inst_pos_scale.xy + vec2(worldOffsetM.x, -worldOffsetM.y) * u_units_per_meter;

	gl_Position = projectTileFor3D(tilePos, altM);

	int palIdx = clamp(int(a_inst_style.y + 0.5), 0, ${TREE_FOLIAGE_PALETTE.length - 1});
	float shadeJitter = a_inst_style.z;
	v_base_color = isShadow
		? a_color.rgb
		: (a_color.a > 0.5
			? a_color.rgb * u_palette[palIdx] * shadeJitter
			: a_color.rgb * mix(1.0, shadeJitter, 0.35));
	v_normal = worldNormal;
	v_is_shadow = isShadow ? 1.0 : 0.0;

	// Importance-sorted frontier dissolve as density grows during zoom-in.
	float rank = float(gl_InstanceID) / max(u_total_instances, 1.0);
	float densityFade = u_density >= 0.999 ? 1.0 : smoothstep(u_density, max(u_density - 0.14, 0.0), rank);

	// Camera-proximity screen-door dissolve prevents solid green walls when flying low through canopies.
	vec3 toCamM = vec3((tilePos - u_camera_tile.xy) * u_unit_meters, altM - u_camera_tile.z);
	float camFade = smoothstep(4.0, 18.0, length(toCamM));

	float surfaceAlpha = isShadow ? max(a_color.a - 2.0, 0.0) : 1.0;
	v_opacity = u_detail_opacity * densityFade * camFade * surfaceAlpha;
}
`

/**
 * Fragment shader for instanced trees with IGN screen-door dithering and soft wrap-diffuse lighting.
 */
export const TREE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform int u_detail_invert;
uniform int u_shadow_pass;

in vec3 v_base_color;
in vec3 v_normal;
in float v_opacity;
in float v_is_shadow;
out vec4 fragColor;

${IGN_DITHER_GLSL}

void main() {
	if (u_shadow_pass != 0) {
		if (v_is_shadow < 0.5 || v_opacity <= 0.005) discard;
		fragColor = vec4(v_base_color, v_opacity);
		return;
	}
	if (v_is_shadow > 0.5) discard;
	screenDoorCrossfade(v_opacity, u_detail_invert != 0);
	vec3 n = normalize(v_normal);
	// Soft matte wrap-diffuse sunlight from north-west plus sky-to-ground hemisphere bounce.
	vec3 sunDir = normalize(vec3(-0.45, 0.55, 0.70));
	float wrapDiffuse = max((dot(n, sunDir) + 0.35) / 1.35, 0.0);
	float hemi = 0.5 + 0.5 * n.z;
	float lighting = 0.48 + 0.22 * hemi + 0.38 * wrapDiffuse;
	fragColor = vec4(min(v_base_color * lighting, vec3(1.0)), 1.0);
}
`

/**
 * Linked WebGL2 tree shader program and cached uniform and attribute locations.
 */
interface TreeProgram {
	readonly program: WebGLProgram
	readonly uniforms: Map<string, WebGLUniformLocation | null>
	readonly attributes: Map<string, number>
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type)!
	gl.shaderSource(shader, source)
	gl.compileShader(shader)

	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		throw new Error(`tree shader failed to compile: ${gl.getShaderInfoLog(shader)}`)
	}

	return shader
}

/**
 * Compiles and links a WebGL2 program for instanced trees with MapLibre's projection prelude.
 */
export function linkTreeProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): TreeProgram {
	const program = gl.createProgram()!
	gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, vertex))
	gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, fragment))
	gl.linkProgram(program)

	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(`tree shader failed to link: ${gl.getProgramInfoLog(program)}`)
	}

	return {
		program,
		uniforms: new Map(TREE_UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])),
		attributes: new Map(TREE_ATTRIBUTES.map((name) => [name, gl.getAttribLocation(program, name)])),
	}
}
