// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebGL2 shader program for {@link CustomMeshTilesLayer}, projecting signed `MWC1` tile-local
 * coordinates through MapLibre's `projectTileFor3D` with unified solar lighting, horizon mist,
 * and continuous pitch-accordion elevation matching `CompactBuildingsLayer` and `LandmarksLayer`.
 */

import { ACCORDION_FLAT_GLSL } from "../accordion.ts"
import { linkSceneProgram, PROJECTION_UNIFORMS, type SceneProgram } from "../webgl.ts"
import { MWC1_TO_MAPLIBRE_SCALE } from "./decode.ts"

const MWC1_UNIFORMS = [
	...PROJECTION_UNIFORMS,
	"u_z_scale_m",
	"u_unit_meters",
	"u_height_scale",
	"u_pitch_expand",
	"u_opacity",
	"u_camera_m",
	"u_sun_dir",
	"u_shadow_color",
	"u_midtone_color",
	"u_key_color",
	"u_wrap_bias",
	"u_wrap_scale",
	"u_glass_spec_strength",
	"u_glass_spec_power",
	"u_glass_emissive_color",
	"u_glass_emissive_strength",
	"u_fog_start_m",
	"u_fog_end_m",
	"u_fog_power",
	"u_fog_strength",
	"u_haze_color",
] as const

const MWC1_ATTRIBUTES = ["a_pos", "a_oct", "a_color", "a_meta"] as const

const MWC1_VERTEX_SHADER = `
in vec3 a_pos;
in vec2 a_oct;
in vec4 a_color;
in vec4 a_meta;

uniform float u_z_scale_m;
uniform float u_unit_meters;
uniform float u_height_scale;
uniform float u_pitch_expand;

out vec3 v_normal;
out vec4 v_color;
out vec4 v_meta;
out vec3 v_world_m;

${ACCORDION_FLAT_GLSL}

float accordionHeight(float localZ) {
	if (localZ <= 0.0) return localZ;
	float flatZ = accordionFlatHeightM(localZ);
	return mix(flatZ, localZ, u_pitch_expand) * u_height_scale;
}

vec3 decodeOctNormal(vec2 octI8) {
	vec2 v = clamp(octI8 / 127.0, -1.0, 1.0);
	float z = 1.0 - abs(v.x) - abs(v.y);
	if (z < 0.0) {
		vec2 prev = v;
		v = vec2(
			(1.0 - abs(prev.y)) * (prev.x >= 0.0 ? 1.0 : -1.0),
			(1.0 - abs(prev.x)) * (prev.y >= 0.0 ? 1.0 : -1.0)
		);
	}
	return normalize(vec3(v, z));
}

void main() {
	vec2 tilePos = a_pos.xy * ${MWC1_TO_MAPLIBRE_SCALE.toFixed(1)};
	float rawZ = a_pos.z * u_z_scale_m;
	float altM = accordionHeight(rawZ);
	vec4 clipPos = projectTileFor3D(tilePos, altM);
	float bias = a_meta.z;
	if (clipPos.w > 0.0 && bias > 0.0) {
		clipPos.z = min(clipPos.z + bias * 8.0e-7 * clipPos.w, clipPos.w * 0.999999);
	}
	gl_Position = clipPos;
	v_world_m = vec3(tilePos * u_unit_meters, altM);
	v_normal = decodeOctNormal(a_oct);
	v_color = a_color;
	v_meta = a_meta;
}
`

const MWC1_FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float u_opacity;
uniform vec3 u_camera_m;
uniform vec3 u_sun_dir;
uniform vec3 u_shadow_color;
uniform vec3 u_midtone_color;
uniform vec3 u_key_color;
uniform float u_wrap_bias;
uniform float u_wrap_scale;
uniform float u_glass_spec_strength;
uniform float u_glass_spec_power;
uniform vec3 u_glass_emissive_color;
uniform float u_glass_emissive_strength;
uniform float u_fog_start_m;
uniform float u_fog_end_m;
uniform float u_fog_power;
uniform float u_fog_strength;
uniform vec3 u_haze_color;

in vec3 v_normal;
in vec4 v_color;
in vec4 v_meta;
in vec3 v_world_m;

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
		: normalize(cross(dFdx(v_world_m), dFdy(v_world_m)));
	vec3 sunDir = normalize(u_sun_dir);
	vec3 viewDir = normalize(u_camera_m - v_world_m);
	float ao = mix(0.72, 1.0, v_meta.y / 255.0);
	int matClass = int(floor(v_meta.x + 0.5));
	vec3 baseRGB = v_color.rgb;
	vec3 lit = min(baseRGB * directionalLight(normal, sunDir) * ao, vec3(1.0));

	if (matClass == 1 || matClass == 4) {
		vec3 halfVec = normalize(sunDir + viewDir);
		float spec = pow(max(dot(normal, halfVec), 0.0), max(u_glass_spec_power, 4.0)) * u_glass_spec_strength;
		lit += vec3(spec) * 0.35;
		float emissiveMask = v_color.a;
		if (emissiveMask > 0.01 && u_glass_emissive_strength > 0.001) {
			lit += u_glass_emissive_color * (emissiveMask * u_glass_emissive_strength * 0.45);
		}
	}

	float horizDistM = length(v_world_m.xy - u_camera_m.xy);
	float baseAtmo = smoothstep(1000.0, 4800.0, horizDistM) * 0.14;
	float atmo = clamp(max(baseAtmo, computeHorizonMist(horizDistM)), 0.0, 1.0);
	fragColor = vec4(mix(lit, u_haze_color, atmo), u_opacity);
}
`

export type CustomMeshProgram = SceneProgram

/**
 * Compiles and links the MapLibre-projected WebGL2 program for `MWC1` regional mesh tiles.
 */
export function linkCustomMeshProgram(
	gl: WebGL2RenderingContext,
	vertexShaderPrelude: string,
	define: string
): CustomMeshProgram {
	return linkSceneProgram(gl, {
		label: "earth custom mesh mwc1",
		vertex: `#version 300 es\n${vertexShaderPrelude}\n${define}\n${MWC1_VERTEX_SHADER}`,
		fragment: MWC1_FRAGMENT_SHADER,
		uniformNames: MWC1_UNIFORMS,
		attributeNames: MWC1_ATTRIBUTES,
		pinAttributes: true,
	})
}
