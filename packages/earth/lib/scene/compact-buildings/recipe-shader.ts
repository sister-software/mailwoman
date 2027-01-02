// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * GLSL snippet constants for `MWB3` `RECP` recipe walls, ground shadows, and roof outlines.
 */

/**
 * Vertex shader attribute declarations enabled when compiling `RECIPE_WALL` programs.
 */
export const RECIPE_WALL_VERTEX_DECLS = `
#ifdef RECIPE_WALL
in vec4 a_recipe_upper;
in vec4 a_recipe_params;
in vec4 a_recipe_ribbon;
#endif`

/**
 * Vertex shader flat varying declarations enabled when compiling `RECIPE_WALL` programs.
 */
export const RECIPE_WALL_VARYING_DECLS = `
#ifdef RECIPE_WALL
flat out vec4 v_recipe_upper;
flat out vec4 v_recipe_params;
flat out vec4 v_recipe_ribbon;
#endif`

/**
 * Fragment shader flat varying inputs enabled when compiling `RECIPE_WALL` programs.
 */
export const RECIPE_WALL_FRAGMENT_DECLS = `
#ifdef RECIPE_WALL
flat in vec4 v_recipe_upper;
flat in vec4 v_recipe_params;
flat in vec4 v_recipe_ribbon;
#endif`

/**
 * Fragment shading snippet applying two-zone wall color splits and antialiased ribbon bands.
 */
export const RECIPE_WALL_SHADING_SNIPPET = `
#ifdef RECIPE_WALL
	int recipeFlags = int(floor(v_recipe_params.x + 0.5));
	int patternKind = int(floor(v_recipe_params.y + 0.5));
	float zoneSplitM = v_recipe_params.z;
	float ribbonMinZM = v_recipe_params.w;
	if ((recipeFlags & 16) != 0 && zoneSplitM > 0.0) {
		float zoneBand = max(0.18, fwidth(v_wall.y) * 1.1);
		float zoneMix = smoothstep(zoneSplitM - zoneBand, zoneSplitM + zoneBand, v_wall.y);
		wall = mix(wall, mix(v_base_color, v_recipe_upper.rgb, u_material_mix), zoneMix);
	}
	if ((recipeFlags & 32) != 0 && patternKind > 0 && !party) {
		useRecipeRibbon = true;
		float pitchM = max(0.5, v_recipe_ribbon.x * 0.1);
		float widthM = clamp(v_recipe_ribbon.y * 0.1, 0.2, pitchM * 0.95);
		float slope = v_recipe_ribbon.z * 0.01;
		float cycleM = max(1.0, v_recipe_ribbon.w * 0.1);
		float zRef = max(0.0, v_wall.y - ribbonMinZM);
		float coord = patternKind == 2
			? v_wall.x + abs(mod(zRef, cycleM) - cycleM * 0.5) * slope
			: v_wall.x + zRef * slope;
		float dCoord = max(0.06, fwidth(coord) * 1.1);
		float uPhase = fract(coord / pitchM);
		float dBand = abs(uPhase - 0.5) * pitchM;
		float rawBand = 1.0 - smoothstep(widthM * 0.5 - dCoord, widthM * 0.5 + dCoord, dBand);
		float freqFade = 1.0 - smoothstep(0.22, 0.5, dCoord / pitchM);
		float aboveBase = smoothstep(ribbonMinZM, ribbonMinZM + 0.35, v_wall.y);
		recipeRibbonMask = mix(widthM / pitchM, rawBand, freqFade) * aboveBase;
		recipeRibbonEmissive = v_recipe_upper.a;
	}
#endif`

/**
 * Shared GLSL helper computing perspective-balanced reciprocal-distance horizon mist.
 */
export const HORIZON_MIST_GLSL = `
float computeHorizonMist(float horizDistM, float fogStartM, float fogEndM, float fogPower, float fogStrength) {
	if (fogEndM <= 1.0 || fogStrength <= 0.001) return 0.0;
	float invStart = 1.0 / max(fogStartM, 1.0);
	float invEnd = 1.0 / max(fogEndM * 0.94, 1.0);
	float invDist = 1.0 / max(horizDistM, 1.0);
	float fogT = clamp((invStart - invDist) / max(invStart - invEnd, 1e-6), 0.0, 1.0);
	return pow(smoothstep(0.0, 1.0, fogT), fogPower) * fogStrength;
}`

const SHARED_SHADOW_SHIFT_GLSL = `
uniform vec2 u_shadow_dir;
vec2 shadowShift(float altM, float unitMeters) {
	float softAlt = altM / (1.0 + altM / 34.0);
	return (u_shadow_dir * softAlt) / max(unitMeters, 1e-4);
}`

export function makeAuxiliaryShaders(sharedVertexGLSL: string, culled: string) {
	return {
		wallShadowVertex: `
${sharedVertexGLSL}
${SHARED_SHADOW_SHIFT_GLSL}
in vec2 a_corner;
in vec4 a_edge;
in vec2 a_height;
uniform float u_unit_meters;
out vec2 v_world_xy_m;

void main() {
	vec2 basePos = mix(a_edge.xy, a_edge.zw, a_corner.x);
	float base = accordionAltitude(a_height.x * 0.1);
	float top = accordionAltitude(a_height.y * 0.1);
	float castAlt = mix(base, top, a_corner.y);
	vec2 shadowPos = basePos + shadowShift(castAlt, u_unit_meters);
	gl_Position = hidden(a_edge.xy) ? ${culled} : projectTileFor3D(shadowPos, 0.04);
	v_world_xy_m = shadowPos * u_unit_meters;
}`,
		roofShadowVertex: `
${sharedVertexGLSL}
${SHARED_SHADOW_SHIFT_GLSL}
in vec2 a_position;
in float a_z;
uniform float u_unit_meters;
out vec2 v_world_xy_m;

void main() {
	float castAlt = accordionAltitude(a_z * 0.1);
	vec2 shadowPos = a_position + shadowShift(castAlt, u_unit_meters);
	gl_Position = hidden(a_position) ? ${culled} : projectTileFor3D(shadowPos, 0.04);
	v_world_xy_m = shadowPos * u_unit_meters;
}`,
		shadowFragment: `#version 300 es
precision highp float;
uniform vec3 u_camera_m;
uniform float u_horizon_dist_m;
uniform float u_fade_start_m;
uniform float u_fog_start_m;
uniform float u_fog_end_m;
uniform float u_fog_power;
uniform float u_fog_strength;
uniform float u_shadow_alpha;
uniform vec3 u_ground_shadow_color;
in vec2 v_world_xy_m;
out vec4 fragColor;
${HORIZON_MIST_GLSL}

void main() {
	float horizDistM = length(v_world_xy_m - u_camera_m.xy);
	float horizonFade = 1.0;
	if (u_horizon_dist_m > 1.0) {
		horizonFade = 1.0 - smoothstep(u_fade_start_m, max(u_horizon_dist_m, u_fade_start_m + 1.0), horizDistM);
	}
	float fogFade = 1.0 - computeHorizonMist(horizDistM, u_fog_start_m, u_fog_end_m, u_fog_power, u_fog_strength);
	float alpha = u_shadow_alpha * horizonFade * fogFade;
	if (alpha <= 0.004) discard;
	fragColor = vec4(u_ground_shadow_color, alpha);
}`,
		roofOutlineVertex: `
${sharedVertexGLSL}
in vec2 a_corner;
in vec4 a_edge;
in vec2 a_height;
uniform float u_unit_meters;
out vec3 v_world_m;

void main() {
	vec2 position = mix(a_edge.xy, a_edge.zw, a_corner.x);
	float top = accordionAltitude(a_height.y * 0.1) + 0.04;
	gl_Position = hidden(a_edge.xy) ? ${culled} : projectTileFor3D(position, top);
	v_world_m = vec3(position * u_unit_meters, top);
}`,
		roofOutlineFragment: `#version 300 es
precision highp float;
uniform vec3 u_camera_m;
uniform float u_opacity;
uniform float u_pitch_expand;
uniform float u_horizon_dist_m;
uniform float u_fade_start_m;
uniform float u_fog_start_m;
uniform float u_fog_end_m;
uniform float u_fog_power;
uniform float u_fog_strength;
uniform vec3 u_outline_color;
uniform float u_outline_alpha;
in vec3 v_world_m;
out vec4 fragColor;
${HORIZON_MIST_GLSL}

void main() {
	float horizDistM = length(v_world_m.xy - u_camera_m.xy);
	float horizonFade = 1.0;
	if (u_horizon_dist_m > 1.0) {
		horizonFade = 1.0 - smoothstep(u_fade_start_m, max(u_horizon_dist_m, u_fade_start_m + 1.0), horizDistM);
	}
	float fogFade = 1.0 - computeHorizonMist(horizDistM, u_fog_start_m, u_fog_end_m, u_fog_power, u_fog_strength);
	float pitchFade = mix(1.0, 0.42, smoothstep(0.0, 0.45, u_pitch_expand));
	float alpha = u_opacity * u_outline_alpha * pitchFade * horizonFade * fogFade;
	if (alpha <= 0.004) discard;
	fragColor = vec4(u_outline_color, alpha);
}`,
	}
}
