// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebGL2 shader sources and program linker for compact `MWB2` building walls and roofs.
 *
 * Provides IGN-dithered and discard-free opaque variants sharing pinned attribute locations.
 */

import { ACCORDION_FLAT_GLSL } from "../accordion.ts"
import { IGN_DITHER_GLSL } from "../dither.ts"
import { linkSceneProgram, PROJECTION_UNIFORMS, type SceneProgram } from "../webgl.ts"
import { FacadeClass } from "./decode.ts"

/**
 * Meters the storey grid starts above a building's base, matching Arnis's `GROUND_FLOOR_BONUS`.
 */
const GROUND_FLOOR_BONUS = 2

/**
 * The most hidden areas the shaders test per viewport after camera-bounds culling.
 */
export const MAX_HIDDEN_AREAS = 64

/**
 * A clip-space position outside the view volume.
 * The GPU drops the triangles of a vertex placed there.
 */
const CULLED = "vec4(2.0, 2.0, 2.0, 1.0)"

/**
 * GLSL shared by both vertex shaders: hidden-area exclusion and pitch-accordion height collapse.
 */
const SHARED_VERTEX_GLSL = `
uniform vec4 u_hidden[${MAX_HIDDEN_AREAS}];
uniform int u_hidden_count;
// The tile's mercator offset and scale. MapLibre's prelude declares its own copy only in the globe variant.
uniform vec4 u_tile_mercator;
uniform float u_height_scale;
uniform float u_pitch_expand;

bool hidden(vec2 position) {
	vec2 mercator = u_tile_mercator.xy + position * u_tile_mercator.zw;
	for (int index = 0; index < ${MAX_HIDDEN_AREAS}; index++) {
		if (index >= u_hidden_count) break;
		vec4 area = u_hidden[index];
		if (mercator.x >= area.x && mercator.x <= area.z && mercator.y >= area.y && mercator.y <= area.w) return true;
	}
	return false;
}

${ACCORDION_FLAT_GLSL}

float accordionAltitude(float baseAltM) {
	// Keep the flat-pitch rational+log curve strictly monotonic and continuous across ground level.
	float flatAltM = baseAltM <= 0.001 ? 0.0 : accordionFlatHeightM(baseAltM);
	return mix(flatAltM, baseAltM, u_pitch_expand) * u_height_scale;
}

uniform vec3 u_sun_dir;
uniform vec3 u_shadow_color;
uniform vec3 u_midtone_color;
uniform vec3 u_key_color;
uniform float u_wrap_bias;
uniform float u_wrap_scale;

vec3 directionalWallLight(vec3 normal, vec3 sunDir) {
	float wrapDiffuse = clamp((dot(normal, sunDir) + u_wrap_bias) / max(u_wrap_scale, 0.05), 0.0, 1.0);
	return wrapDiffuse < 0.5
		? mix(u_shadow_color, u_midtone_color, wrapDiffuse * 2.0)
		: mix(u_midtone_color, u_key_color, (wrapDiffuse - 0.5) * 2.0);
}`

const WALL_VERTEX_SHADER = `
${SHARED_VERTEX_GLSL}
in vec2 a_corner;
in vec4 a_edge;
in vec2 a_height;
in vec4 a_color;
in vec2 a_run;
in vec4 a_flags;
in vec4 a_glass;
in vec4 a_trim;
in vec4 a_bays;
in vec4 a_base_color;
uniform float u_unit_meters;
uniform float u_ao_strength;
uniform float u_ao_height_m;
uniform vec3 u_ao_color;
out vec3 v_color;
out vec3 v_base_color;
out vec2 v_wall;
out vec3 v_world_m;
out vec3 v_light;
out vec3 v_normal;
flat out vec2 v_edge_origin;
flat out float v_floor_height;
flat out float v_wall_height;
flat out float v_run_length;
flat out vec4 v_flags;
flat out vec3 v_glass;
flat out vec4 v_trim;
flat out vec4 v_bays;

void main() {
	int packedNormalBias = int(floor(a_base_color.a * 255.0 + 0.5));
	float normalSign = packedNormalBias >= 128 ? 1.0 : -1.0;
	float wallBias = float(packedNormalBias & 31);
	// Orient every outward wall quad counter-clockwise in screen space so backface culling drops interior party walls.
	float u = normalSign > 0.0 ? 1.0 - a_corner.x : a_corner.x;
	vec2 position = mix(a_edge.xy, a_edge.zw, u);
	float rawBase = a_height.x * 0.1;
	float rawTop = a_height.y * 0.1;
	float base = accordionAltitude(rawBase);
	float top = accordionAltitude(rawTop);
	float altM = mix(base, top, a_corner.y);
	// A whole edge drops when its first corner lies in a hidden area.
	vec4 clipPos = hidden(a_edge.xy) ? ${CULLED} : projectTileFor3D(position, altM);
	if (clipPos.w > 0.0 && wallBias > 0.0) {
		float zShift = wallBias * 8.0e-7 * clipPos.w;
		clipPos.z = min(clipPos.z + zShift, clipPos.w * 0.999999);
	}
	gl_Position = clipPos;
	v_world_m = vec3(position * u_unit_meters, altM);

	vec2 along = a_edge.zw - a_edge.xy;
	float meters = length(along) * u_unit_meters;
	vec2 normal = normalize(vec2(along.y, -along.x) + vec2(1e-6)) * normalSign;
	// Three-stop wrap-diffuse light ramp from the shared solar direction, paired with configurable
	// ground contact AO and a soft curb-to-cornice vertical gradient.
	vec3 sunDir = normalize(u_sun_dir);
	vec3 keyLight = directionalWallLight(vec3(normal, 0.0), sunDir);
	float wallSpan = max(1.0, top - base);
	float groundAO = smoothstep(0.0, min(u_ao_height_m, wallSpan * 0.45), altM - base);
	float aoMix = mix(1.0, groundAO * 0.75 + a_corner.y * 0.25, u_ao_strength);
	vec3 verticalGrad = mix(u_ao_color, vec3(1.025, 1.015, 1.0), aoMix);
	v_light = keyLight * verticalGrad;
	v_normal = vec3(normal, 0.0);
	v_edge_origin = a_edge.xy;
	// Along the wall run rather than the edge, so a vertex part way along a facade does not break its bays.
	v_wall = vec2(a_run.y * 0.1 + u * meters, a_corner.y * max(0.0, top - base));
	v_run_length = a_run.x * 0.1;
	v_flags = a_flags;
	float floors = a_color.w * 255.0;
	v_wall_height = max(0.0, top - base);
	// A resolved style gives the storey height in meters; 255 means the build resolved none.
	v_floor_height = a_glass.w < 255.0 ? max(a_glass.w, 2.0) : (floors > 0.0 ? max(0.1, rawTop - rawBase) / floors : 3.2);
	v_color = a_color.rgb;
	v_base_color = a_base_color.rgb;
	v_glass = a_glass.rgb / 255.0;
	v_trim = vec4(a_trim.rgb / 255.0, a_trim.w);
	v_bays = a_bays;
}`

/**
 * Shared GLSL helper computing perspective-balanced reciprocal-distance horizon mist.
 */
const HORIZON_MIST_GLSL = `
float computeHorizonMist(float horizDistM, float fogStartM, float fogEndM, float fogPower, float fogStrength) {
	if (fogEndM <= 1.0 || fogStrength <= 0.001) return 0.0;
	float invStart = 1.0 / max(fogStartM, 1.0);
	float invEnd = 1.0 / max(fogEndM * 0.94, 1.0);
	float invDist = 1.0 / max(horizDistM, 1.0);
	float fogT = clamp((invStart - invDist) / max(invStart - invEnd, 1e-6), 0.0, 1.0);
	return pow(smoothstep(0.0, 1.0, fogT), fogPower) * fogStrength;
}`

const WALL_SHADING_BODY = `
${HORIZON_MIST_GLSL}
// Whether column i of a straight wall run len columns long is glass, as Arnis's BayLayout::plan and slot lay a run
// out: as many windows as fit between corner piers, the spare columns split between the two ends, and an odd spare
// column widening the middle pier (an even count) or the middle window (an odd count). A run of single windows with
// five or more drops one window for a wider middle pier instead.
bool bayWindow(int len, int i, int window, int pier, int cornerWidth) {
	int corner = len < 3 * (window + pier) ? 1 : max(cornerWidth, 1);
	int count = len - 2 * corner >= window ? (len - 2 * corner + pier) / (window + pier) : 0;
	if (count == 0) return false;
	int spare = len - count * window - (count - 1) * pier;
	bool wideWindow = false;
	bool widePier = false;
	if (spare % 2 == 1) {
		if (count % 2 == 0) {
			widePier = true;
		} else if (window == 1 && count >= 5) {
			// Arnis plans again with one window fewer; the count is then even, so an odd spare widens the middle pier.
			count -= 1;
			spare += window + pier;
			widePier = spare % 2 == 1;
		} else {
			wideWindow = true;
		}
	}
	int lead = spare / 2;
	if (i < lead || i >= len - lead) return false;
	int period = window + pier;
	int mid = count / 2;
	int x = i - lead;
	// Bays before the middle one, with the pier after the last of them widened.
	int before = mid * period + (widePier ? 1 : 0);
	if (x < before) return x < mid * period && x % period < window;
	int y = x - before;
	int middle = window + (wideWindow ? 1 : 0);
	if (y < middle) return true;
	return (y - middle) % period >= pier;
}

// Whether row \`row\` (meters above the storey's floor, 0 the band between storeys) of a storey \`cycle\` rows tall is
// glass under a window archetype, as Arnis's archetype_allows_window decides. The archetype indexes follow
// hrt_facade's WindowArchetype: 2 Spaced and 0 Sash keep two-row sashes, 4 Ribbon keeps a two-row spandrel and
// 9 DecoPiers keeps a spandrel under its windows on storeys of four rows or more.
bool archetypeRow(int archetype, int row, int cycle) {
	if (archetype == 4 && cycle >= 4) return row >= 2;
	if (archetype == 9 && cycle >= 4) return row >= 1 && row < cycle - 1;
	if (archetype == 2 || archetype == 0) return row >= 1 && row <= 2;
	return row >= 1;
}

vec3 computeWallColor() {
	int edgeClass = int(v_flags.x) % 4;
	int archetype = int(v_flags.z);
	int ground = int(v_flags.w);
	int styleFlags = int(v_trim.w);
	bool resolved = styleFlags != 255;
	bool hasWindows = !resolved || (styleFlags & 1) != 0;
	bool parapet = resolved && (styleFlags & 2) != 0;
	bool ribbon = resolved && (styleFlags & 4) != 0;
	bool floorLines = resolved && (styleFlags & 8) != 0;
	bool roofLine = resolved && (styleFlags & 16) != 0;
	// Bay widths in meters; a building without a resolved style takes 2 m windows, 1 m piers and 1 m corners.
	int bayWindowWidth = resolved ? int(v_bays.x) : 2;
	int bayPier = resolved ? int(v_bays.y) : 1;
	int bayCorner = resolved ? int(v_bays.z) : 1;

	// Storeys as Arnis's floor_row counts them: the grid starts ${GROUND_FLOOR_BONUS} m up, so the ground storey is
	// that much taller, and row 0 of each storey is the band between storeys.
	float cycle = v_floor_height;
	float anchored = v_wall.y - ${GROUND_FLOOR_BONUS}.0;
	float storey = floor(anchored / cycle);
	int row = int(floor(anchored - storey * cycle));
	int column = int(floor(v_wall.x));
	int len = int(v_run_length);
	float groundTop = min(${GROUND_FLOOR_BONUS}.0 + cycle, v_wall_height);
	bool groundStorey = v_wall.y < groundTop;
	// Arnis builds a wall to a whole number of storeys, so its top storey ends at the roof. An Overture height ends
	// anywhere, so a window row glazes only where it ends half a meter or more below the wall top, rather than
	// running up into the roof.
	bool wholeStorey = ${GROUND_FLOOR_BONUS}.0 + storey * cycle + float(row) + 1.0 <= v_wall_height - 0.5;
	bool street = edgeClass == ${FacadeClass.Street};
	bool party = edgeClass == ${FacadeClass.Party};

	float glassAmount = 0.0;
	if (hasWindows && !party && v_wall_height >= 2.0) {
		if (groundStorey) {
			// A shopfront (1) or lobby (2) on a street wall: display glass from the pavement up between piers, under a
			// sign band, on Arnis's shop rhythm of 3 m windows and 1 m piers.
			if (street && (ground == 1 || ground == 2)) {
				bool display = bayWindow(len, column, 3, 1, 1);
				glassAmount = display && v_wall.y < groundTop - 1.0 ? 1.0 : 0.0;
			} else if (resolved) {
				// A plain ground floor glazes like the floors above it, from the second row of the anchored grid up.
				bool glazed = v_wall.y >= ${GROUND_FLOOR_BONUS}.0 && archetypeRow(archetype, row, int(cycle));
				glassAmount = glazed && wholeStorey && bayWindow(len, column, bayWindowWidth, bayPier, bayCorner) ? 1.0 : 0.0;
			}
		} else if (wholeStorey) {
			bool inRow = archetypeRow(archetype, row, int(cycle));
			bool inBay = ribbon ? (column >= bayCorner && column < len - bayCorner) : bayWindow(len, column, bayWindowWidth, bayPier, bayCorner);
			glassAmount = inRow && inBay ? 1.0 : 0.0;
		}
	}
	// Where a storey or bay shrinks toward a pixel, the pattern would alias into noise, so it fades to its average.
	vec2 cell = vec2(v_wall.x / float(bayWindowWidth + bayPier), v_wall.y / cycle);
	vec2 cellsPerPixel = fwidth(cell);
	float detail = 1.0 - smoothstep(0.25, 0.6, max(cellsPerPixel.x, cellsPerPixel.y));
	float average = hasWindows && !party ? float(bayWindowWidth) / float(bayWindowWidth + bayPier) * 0.6 : 0.0;

	vec3 wall = mix(v_base_color, v_color, u_material_mix);
	// Trim: a band at each floor line when the style draws accent lines, and a cornice along the top of a wall with a
	// parapet or an accent roof line.
	float trim = 0.0;
	// Arnis lays the accent band on row 0 of each storey, a whole meter.
	if (floorLines && !groundStorey && row == 0) trim = 1.0;
	if ((parapet || roofLine) && v_wall.y > v_wall_height - 0.6) trim = 1.0;
	if (street && (ground == 1 || ground == 2) && groundStorey && v_wall.y >= groundTop - 1.0) trim = 1.0;
	wall = mix(wall, v_trim.rgb, trim * detail * u_window_mix);
	vec3 glass = resolved ? v_glass : vec3(0.36, 0.45, 0.60);
	float windowWeight = mix(average * 0.45, glassAmount, detail) * u_window_mix;
	vec3 surface = mix(wall, glass, windowWeight);

	// Screen-space antialiased edge shading along rooflines, vertical wall corners, and sidewalk bases
	// so pale flat-roofed stone blocks retain crisp architectural volume without harsh dark outlines.
	float horizDistM = length(v_world_m.xy - u_camera_m.xy);
	float creaseNearM = min(320.0, u_crease_max_dist_m * 0.25);
	float edgeRange = 1.0 - smoothstep(creaseNearM, max(u_crease_max_dist_m, creaseNearM + 1.0), horizDistM);
	vec2 wallPx = max(fwidth(v_wall), vec2(0.04));
	float distTop = max(0.0, v_wall_height - v_wall.y);
	float eaveBand = max(0.24, wallPx.y * 1.25);
	float eaveLine = (1.0 - smoothstep(eaveBand * 0.35, eaveBand, distTop)) * smoothstep(0.8, 2.0, v_wall_height);
	float eaveShade = (1.0 - smoothstep(0.0, max(0.95, wallPx.y * 3.0), distTop)) * smoothstep(2.0, 5.0, v_wall_height);
	float distCorner = min(v_wall.x, max(0.0, v_run_length - v_wall.x));
	float cornerBand = max(0.20, wallPx.x * 1.15);
	float cornerLine = (1.0 - smoothstep(cornerBand * 0.35, cornerBand, distCorner)) * smoothstep(1.5, 3.5, v_run_length);
	float baseBand = max(0.22, wallPx.y * 1.15);
	float baseLine = (1.0 - smoothstep(baseBand * 0.35, baseBand, max(0.0, v_wall.y))) * smoothstep(0.8, 2.0, v_wall_height);
	float crease = max(max(eaveLine * 0.78, cornerLine * 0.62), max(baseLine * 0.52, eaveShade * 0.28)) * edgeRange;
	vec3 edgeTint = mix(vec3(1.0), u_crease_color, clamp(crease * u_crease_strength, 0.0, 1.0));

	vec3 rawLit = surface * v_light * edgeTint;
	if (windowWeight > 0.01) {
		vec3 viewDir = normalize(u_camera_m - v_world_m);
		vec3 wallNormal = normalize(v_normal);
		vec3 sunDir = normalize(u_sun_dir);
		float ndv = clamp(abs(dot(wallNormal, viewDir)), 0.0, 1.0);
		float fresnel = pow(1.0 - ndv, 3.0) * u_glass_reflectivity;
		vec3 halfVec = normalize(sunDir + viewDir);
		float sunFace = smoothstep(-0.05, 0.25, dot(wallNormal, sunDir));
		float spec = pow(max(dot(wallNormal, halfVec), 0.0), max(u_glass_spec_power, 1.0)) * u_glass_spec_strength * sunFace;
		float rowFrac = fract(anchored - storey * cycle);
		float recess = 1.0 - u_glass_recess * smoothstep(0.55, 1.0, rowFrac) * detail;
		vec3 glassLit = mix(rawLit * recess, u_glass_sky_tint, fresnel) + u_key_color * spec;
		rawLit = mix(rawLit, glassLit, windowWeight);
	}

	vec3 skylineEmissive = vec3(0.0);
	if (u_glass_emissive_strength > 0.001 && u_lights_mix > 0.001 && hasWindows && !party && v_wall_height >= 2.0) {
		// Near-field per-pane hash active at street zooms (detail -> 1).
		vec2 paneSeed = v_edge_origin * 0.017 + vec2(float(column) * 1.37, storey * 2.71);
		float paneHash = fract(sin(dot(paneSeed, vec2(12.9898, 78.233))) * 43758.5453);
		float litPane = smoothstep(0.42, 0.58, paneHash) * (0.65 + 0.35 * fract(paneHash * 17.3));
		float nearGlow = litPane * glassAmount;

		// Band-limited far-field floor-strip and tower glow (detail -> 0) prevents pan aliasing.
		float edgeSeed = fract(sin(dot(v_edge_origin * 0.013, vec2(12.9898, 78.233))) * 43758.5453);
		float bandIndex = floor(max(0.0, anchored) / max(cycle * 2.0, 6.0));
		float bandHash = fract(sin(dot(vec2(edgeSeed * 91.7, bandIndex * 3.17), vec2(12.9898, 78.233))) * 43758.5453);
		float bandLit = smoothstep(0.32, 0.68, bandHash) * (0.45 + 0.55 * edgeSeed);
		float bandFreqFade = 1.0 - smoothstep(0.35, 0.9, cellsPerPixel.y);
		float rowWave = mix(0.55, 0.5 + 0.5 * sin(anchored / max(cycle, 2.0) * 6.2831853), bandFreqFade);
		float farGlow = mix(0.28 + 0.32 * edgeSeed, bandLit * rowWave, bandFreqFade) * max(average, 0.25);

		float facadeGlow = mix(farGlow, nearGlow, detail) * u_lights_mix;
		skylineEmissive = u_glass_emissive_color * (u_glass_emissive_strength * facadeGlow);
		rawLit += skylineEmissive;
	}

	vec3 lit = rawLit;
	if (u_highlight_rolloff <= 0.001) {
		lit = min(rawLit, vec3(1.0));
	} else {
		float peak = max(rawLit.r, max(rawLit.g, rawLit.b));
		if (peak > 0.75) {
			float excess = peak - 0.75;
			float mapped = 0.75 + excess / (1.0 + excess * u_highlight_rolloff * 2.5);
			lit = min(rawLit * (mapped / max(peak, 1e-4)), vec3(1.0));
		}
	}
	float baseAtmo = smoothstep(1000.0, 4800.0, horizDistM) * 0.14;
	float horizonMist = computeHorizonMist(horizDistM, u_fog_start_m, u_fog_end_m, u_fog_power, u_fog_strength);
	float atmo = clamp(max(baseAtmo, horizonMist), 0.0, 1.0);
	return min(mix(lit, u_haze_color, atmo) + skylineEmissive * (baseAtmo * 0.45 * (1.0 - horizonMist)), vec3(1.0));
}`

const WALL_FRAGMENT_SHADER = `#version 300 es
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
uniform float u_material_mix;
uniform float u_window_mix;
uniform float u_lights_mix;
uniform vec3 u_haze_color;
uniform vec3 u_sun_dir;
uniform vec3 u_key_color;
uniform float u_highlight_rolloff;
uniform float u_crease_strength;
uniform vec3 u_crease_color;
uniform float u_crease_max_dist_m;
uniform float u_glass_reflectivity;
uniform vec3 u_glass_sky_tint;
uniform float u_glass_spec_strength;
uniform float u_glass_spec_power;
uniform float u_glass_recess;
uniform vec3 u_glass_emissive_color;
uniform float u_glass_emissive_strength;
in vec3 v_color;
in vec3 v_base_color;
in vec2 v_wall;
in vec3 v_world_m;
in vec3 v_light;
in vec3 v_normal;
flat in vec2 v_edge_origin;
flat in float v_floor_height;
flat in float v_wall_height;
flat in float v_run_length;
flat in vec4 v_flags;
flat in vec3 v_glass;
flat in vec4 v_trim;
flat in vec4 v_bays;
out vec4 fragColor;
${IGN_DITHER_GLSL}
${WALL_SHADING_BODY}

void main() {
	vec3 shaded = computeWallColor();
	vec3 delta = v_world_m - u_camera_m;
	float camDistM = length(delta);
	float lensWeight = smoothstep(0.0, 0.22, u_pitch_expand);
	float camFade = mix(1.0, smoothstep(4.0, 14.0, camDistM), lensWeight);
	float horizonFade = 1.0;
	if (u_horizon_dist_m > 1.0) {
		horizonFade = 1.0 - smoothstep(u_fade_start_m, max(u_horizon_dist_m, u_fade_start_m + 1.0), length(delta.xy));
	}
	// Run screen-door discard after fwidth(cell) so discarded pixels cannot corrupt 2x2 derivatives.
	screenDoorDiscard(u_opacity * camFade * horizonFade);
	fragColor = vec4(shaded, 1.0);
}`

// Discard-free wall shader so Vulkan/Metal/D3D hardware Early-Z depth rejection stays active on solid foreground tiles.
const WALL_OPAQUE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec3 u_camera_m;
uniform float u_horizon_dist_m;
uniform float u_fog_start_m;
uniform float u_fog_end_m;
uniform float u_fog_power;
uniform float u_fog_strength;
uniform float u_material_mix;
uniform float u_window_mix;
uniform float u_lights_mix;
uniform vec3 u_haze_color;
uniform vec3 u_sun_dir;
uniform vec3 u_key_color;
uniform float u_highlight_rolloff;
uniform float u_crease_strength;
uniform vec3 u_crease_color;
uniform float u_crease_max_dist_m;
uniform float u_glass_reflectivity;
uniform vec3 u_glass_sky_tint;
uniform float u_glass_spec_strength;
uniform float u_glass_spec_power;
uniform float u_glass_recess;
uniform vec3 u_glass_emissive_color;
uniform float u_glass_emissive_strength;
in vec3 v_color;
in vec3 v_base_color;
in vec2 v_wall;
in vec3 v_world_m;
in vec3 v_light;
in vec3 v_normal;
flat in vec2 v_edge_origin;
flat in float v_floor_height;
flat in float v_wall_height;
flat in float v_run_length;
flat in vec4 v_flags;
flat in vec3 v_glass;
flat in vec4 v_trim;
flat in vec4 v_bays;
out vec4 fragColor;
${WALL_SHADING_BODY}

void main() {
	fragColor = vec4(computeWallColor(), 1.0);
}`

const ROOF_VERTEX_SHADER = `
${SHARED_VERTEX_GLSL}
in vec2 a_position;
in float a_z;
in float a_z_bias;
in vec4 a_color;
in vec4 a_base_color;
uniform float u_unit_meters;
uniform float u_material_mix;
uniform vec3 u_roof_shadow_color;
uniform vec3 u_roof_lit_color;
uniform float u_roof_contrast;
out vec3 v_color;
out vec3 v_world_m;

vec3 decodeOctahedralNormal(float rawX, float rawY) {
	vec2 e = clamp((vec2(rawX, rawY) * 255.0 - 127.0) / 127.0, -1.0, 1.0);
	vec3 v = vec3(e.x, e.y, 1.0 - abs(e.x) - abs(e.y));
	if (v.z < 0.0) {
		vec2 s = vec2(v.x >= 0.0 ? 1.0 : -1.0, v.y >= 0.0 ? 1.0 : -1.0);
		v.xy = (1.0 - abs(v.yx)) * s;
	}
	return normalize(v);
}

void main() {
	float baseAltM = a_z * 0.1;
	// Apply the per-record bias after accordion scaling so flat-pitch compression never erases roof separation.
	float altM = accordionAltitude(baseAltM) + a_z_bias * 0.001;
	gl_Position = hidden(a_position) ? ${CULLED} : projectTileFor3D(a_position, altM);
	// Decode the octahedral roof normal stored in bytes 11 and 15 so roof shading rotates with solar time.
	vec3 roofNormal = decodeOctahedralNormal(a_color.a, a_base_color.a);
	vec3 sunDir = normalize(u_sun_dir);
	float skyLift = 0.12 + 0.13 * clamp(sunDir.z, 0.0, 1.0);
	float rawRoofLit = roofNormal.z < -0.5
		? 0.25
		: clamp(dot(roofNormal, sunDir) * 0.90 + skyLift * max(roofNormal.z, 0.0), 0.0, 1.0);
	float roofLit = clamp((rawRoofLit - 0.5) * u_roof_contrast + 0.5, 0.0, 1.0);
	// Flat top-down views and texture-off mode show the warm commercial/district building color on rooftops.
	float pitchWeight = smoothstep(0.0, 0.25, u_pitch_expand);
	float roofTexWeight = u_material_mix * pitchWeight;
	vec3 gentleFlatLight = mix(vec3(0.985), mix(vec3(0.92, 0.935, 0.97), vec3(1.01, 1.005, 0.99), roofLit), pitchWeight);
	vec3 flatRoof = min(a_base_color.rgb * gentleFlatLight, vec3(1.0));
	vec3 roofLight = mix(u_roof_shadow_color, u_roof_lit_color, roofLit);
	vec3 texturedRoof = min(a_color.rgb * roofLight, vec3(1.0));
	vec3 roofShaded = mix(flatRoof, texturedRoof, roofTexWeight);

	// Steep shaped-roof facets (tapered skillion facades and skirts) adopt wall directional lighting.
	float steepWallWeight = roofNormal.z < -0.5 ? 0.0 : 1.0 - smoothstep(0.25, 0.55, max(roofNormal.z, 0.0));
	vec3 steepWallShaded = min(mix(a_base_color.rgb, a_color.rgb, u_material_mix) * directionalWallLight(roofNormal, sunDir), vec3(1.0));

	v_color = mix(roofShaded, steepWallShaded, steepWallWeight);
	v_world_m = vec3(a_position * u_unit_meters, altM);
}`

const ROOF_FRAGMENT_SHADER = `#version 300 es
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
out vec4 fragColor;
${IGN_DITHER_GLSL}
${HORIZON_MIST_GLSL}

void main() {
	vec3 delta = v_world_m - u_camera_m;
	float camDistM = length(delta);
	float horizDistM = length(delta.xy);
	float lensWeight = smoothstep(0.0, 0.22, u_pitch_expand);
	float camFade = mix(1.0, smoothstep(4.0, 14.0, camDistM), lensWeight);
	float horizonFade = 1.0;
	if (u_horizon_dist_m > 1.0) {
		horizonFade = 1.0 - smoothstep(u_fade_start_m, max(u_horizon_dist_m, u_fade_start_m + 1.0), horizDistM);
	}
	screenDoorDiscard(u_opacity * camFade * horizonFade);
	float baseAtmo = smoothstep(1000.0, 4800.0, horizDistM) * 0.14;
	float horizonMist = computeHorizonMist(horizDistM, u_fog_start_m, u_fog_end_m, u_fog_power, u_fog_strength);
	float atmo = clamp(max(baseAtmo, horizonMist), 0.0, 1.0);
	fragColor = vec4(mix(v_color, u_haze_color, atmo), 1.0);
}`

// Discard-free roof shader for solid foreground tiles.
const ROOF_OPAQUE_FRAGMENT_SHADER = `#version 300 es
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
${HORIZON_MIST_GLSL}

void main() {
	float horizDistM = length(v_world_m.xy - u_camera_m.xy);
	float baseAtmo = smoothstep(1000.0, 4800.0, horizDistM) * 0.14;
	float horizonMist = computeHorizonMist(horizDistM, u_fog_start_m, u_fog_end_m, u_fog_power, u_fog_strength);
	float atmo = clamp(max(baseAtmo, horizonMist), 0.0, 1.0);
	fragColor = vec4(mix(v_color, u_haze_color, atmo), 1.0);
}`

// Projects wall and roof geometry onto the ground plane opposite the shared solar ray.
const SHARED_SHADOW_SHIFT_GLSL = `
uniform vec2 u_shadow_dir;
vec2 shadowShift(float altM, float unitMeters) {
	float softAlt = altM / (1.0 + altM / 34.0);
	return (u_shadow_dir * softAlt) / max(unitMeters, 1e-4);
}`

const WALL_SHADOW_VERTEX_SHADER = `
${SHARED_VERTEX_GLSL}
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
	gl_Position = hidden(a_edge.xy) ? ${CULLED} : projectTileFor3D(shadowPos, 0.04);
	v_world_xy_m = shadowPos * u_unit_meters;
}`

const ROOF_SHADOW_VERTEX_SHADER = `
${SHARED_VERTEX_GLSL}
${SHARED_SHADOW_SHIFT_GLSL}
in vec2 a_position;
in float a_z;
uniform float u_unit_meters;
out vec2 v_world_xy_m;

void main() {
	float castAlt = accordionAltitude(a_z * 0.1);
	vec2 shadowPos = a_position + shadowShift(castAlt, u_unit_meters);
	gl_Position = hidden(a_position) ? ${CULLED} : projectTileFor3D(shadowPos, 0.04);
	v_world_xy_m = shadowPos * u_unit_meters;
}`

const SHADOW_FRAGMENT_SHADER = `#version 300 es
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
}`

const ROOF_OUTLINE_VERTEX_SHADER = `
${SHARED_VERTEX_GLSL}
in vec2 a_corner;
in vec4 a_edge;
in vec2 a_height;
uniform float u_unit_meters;
out vec3 v_world_m;

void main() {
	vec2 position = mix(a_edge.xy, a_edge.zw, a_corner.x);
	// Lift slightly above per-record roof z-bias so roof edges stay crisp without z-fighting,
	// while taller neighboring buildings still occlude lower roof outlines via depth testing.
	float top = accordionAltitude(a_height.y * 0.1) + 0.04;
	gl_Position = hidden(a_edge.xy) ? ${CULLED} : projectTileFor3D(position, top);
	v_world_m = vec3(position * u_unit_meters, top);
}`

const ROOF_OUTLINE_FRAGMENT_SHADER = `#version 300 es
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
}`

const SHARED_UNIFORMS = [
	"u_unit_meters",
	"u_height_scale",
	"u_pitch_expand",
	"u_opacity",
	"u_material_mix",
	"u_window_mix",
	"u_lights_mix",
	"u_shadow_alpha",
	"u_camera_m",
	"u_horizon_dist_m",
	"u_fade_start_m",
	"u_fog_start_m",
	"u_fog_end_m",
	"u_fog_power",
	"u_fog_strength",
	"u_sun_dir",
	"u_shadow_dir",
	"u_haze_color",
	"u_shadow_color",
	"u_midtone_color",
	"u_key_color",
	"u_wrap_bias",
	"u_wrap_scale",
	"u_highlight_rolloff",
	"u_roof_shadow_color",
	"u_roof_lit_color",
	"u_roof_contrast",
	"u_ao_strength",
	"u_ao_height_m",
	"u_ao_color",
	"u_crease_strength",
	"u_crease_color",
	"u_crease_max_dist_m",
	"u_glass_reflectivity",
	"u_glass_sky_tint",
	"u_glass_spec_strength",
	"u_glass_spec_power",
	"u_glass_recess",
	"u_glass_emissive_color",
	"u_glass_emissive_strength",
	"u_ground_shadow_color",
	"u_outline_color",
	"u_outline_alpha",
	"u_hidden",
	"u_hidden_count",
	"u_tile_mercator",
] as const

const WALL_ATTRIBUTES = [
	"a_corner",
	"a_edge",
	"a_height",
	"a_color",
	"a_run",
	"a_flags",
	"a_glass",
	"a_trim",
	"a_bays",
	"a_base_color",
] as const

const WALL_SHADOW_ATTRIBUTES = ["a_corner", "a_edge", "a_height"] as const
const ROOF_ATTRIBUTES = ["a_position", "a_z", "a_z_bias", "a_color", "a_base_color"] as const
const ROOF_SHADOW_ATTRIBUTES = ["a_position", "a_z"] as const

/**
 * Compiled WebGL2 program with cached uniform and pinned attribute locations.
 */
export type CompactShaderProgram = SceneProgram

/**
 * Dithered, opaque, and ground-shadow wall and roof programs for one projection variant.
 */
export interface CompactProgramSet {
	readonly wall: CompactShaderProgram
	readonly wallOpaque: CompactShaderProgram
	readonly roof: CompactShaderProgram
	readonly roofOpaque: CompactShaderProgram
	readonly roofOutline: CompactShaderProgram
	readonly wallShadow: CompactShaderProgram
	readonly roofShadow: CompactShaderProgram
}

function link(
	gl: WebGL2RenderingContext,
	vertex: string,
	fragment: string,
	attributes: readonly string[],
	uniforms: readonly string[]
): CompactShaderProgram {
	return linkSceneProgram(gl, {
		label: "building",
		vertex,
		fragment,
		attributeNames: attributes,
		uniformNames: [...PROJECTION_UNIFORMS, ...uniforms],
		pinAttributes: true,
	})
}

/**
 * Compiles and links the dithered, opaque, and ground-shadow wall and roof programs for one shader prelude.
 */
export function linkCompactPrograms(
	gl: WebGL2RenderingContext,
	vertexShaderPrelude: string,
	define: string
): CompactProgramSet {
	const prelude = `#version 300 es\n${vertexShaderPrelude}\n${define}\n`

	return {
		wall: link(gl, prelude + WALL_VERTEX_SHADER, WALL_FRAGMENT_SHADER, WALL_ATTRIBUTES, SHARED_UNIFORMS),
		wallOpaque: link(gl, prelude + WALL_VERTEX_SHADER, WALL_OPAQUE_FRAGMENT_SHADER, WALL_ATTRIBUTES, SHARED_UNIFORMS),
		roof: link(gl, prelude + ROOF_VERTEX_SHADER, ROOF_FRAGMENT_SHADER, ROOF_ATTRIBUTES, SHARED_UNIFORMS),
		roofOpaque: link(gl, prelude + ROOF_VERTEX_SHADER, ROOF_OPAQUE_FRAGMENT_SHADER, ROOF_ATTRIBUTES, SHARED_UNIFORMS),
		roofOutline: link(
			gl,
			prelude + ROOF_OUTLINE_VERTEX_SHADER,
			ROOF_OUTLINE_FRAGMENT_SHADER,
			WALL_SHADOW_ATTRIBUTES,
			SHARED_UNIFORMS
		),
		wallShadow: link(
			gl,
			prelude + WALL_SHADOW_VERTEX_SHADER,
			SHADOW_FRAGMENT_SHADER,
			WALL_SHADOW_ATTRIBUTES,
			SHARED_UNIFORMS
		),
		roofShadow: link(
			gl,
			prelude + ROOF_SHADOW_VERTEX_SHADER,
			SHADOW_FRAGMENT_SHADER,
			ROOF_SHADOW_ATTRIBUTES,
			SHARED_UNIFORMS
		),
	}
}
