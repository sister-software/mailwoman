// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebGL2 shader sources and program linker for compact `MWB2` building walls and roofs.
 *
 * Provides IGN-dithered and discard-free opaque variants sharing pinned attribute locations.
 */

import { IGN_DITHER_GLSL } from "../dither.ts"
import { FacadeClass } from "./decode.ts"

/**
 * Meters the storey grid starts above a building's base, matching Arnis's `GROUND_FLOOR_BONUS`.
 */
const GROUND_FLOOR_BONUS = 2

/**
 * The most hidden areas the shaders test, one per city model drawn in place of these buildings.
 */
export const MAX_HIDDEN_AREAS = 32

/**
 * Fraction of `horizonDistM` at which horizon screen-door fade begins.
 */
export const HORIZON_FADE_START_RATIO = 0.72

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

float accordionAltitude(float baseAltM) {
	// Keep the flat-pitch log curve strictly monotonic (no hard cap) so tall towers and spires never collapse to equal Z.
	float flatAltM = baseAltM <= 0.001
		? 0.0
		: 1.8 + log2(1.0 + baseAltM * 0.12) * 0.72;
	return mix(flatAltM, baseAltM, u_pitch_expand) * u_height_scale;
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
out vec3 v_color;
out vec3 v_base_color;
out vec2 v_wall;
out vec3 v_world_m;
out float v_shade;
flat out float v_floor_height;
flat out float v_wall_height;
flat out float v_run_length;
flat out vec4 v_flags;
flat out vec3 v_glass;
flat out vec4 v_trim;
flat out vec4 v_bays;

void main() {
	vec2 position = mix(a_edge.xy, a_edge.zw, a_corner.x);
	float rawBase = a_height.x * 0.1;
	float rawTop = a_height.y * 0.1;
	float base = accordionAltitude(rawBase);
	float top = accordionAltitude(rawTop);
	float altM = mix(base, top, a_corner.y);
	// A whole edge drops when its first corner lies in a hidden area.
	gl_Position = hidden(a_edge.xy) ? ${CULLED} : projectTileFor3D(position, altM);
	v_world_m = vec3(position * u_unit_meters, altM);

	vec2 along = a_edge.zw - a_edge.xy;
	float meters = length(along) * u_unit_meters;
	vec2 normal = normalize(vec2(along.y, -along.x) + vec2(1e-6));
	// Light from the north-west plus gentle ground-level ambient darkening.
	float sun = 0.72 + 0.28 * abs(dot(normal, normalize(vec2(-0.6, -0.8))));
	float groundAO = mix(0.88, 1.0, smoothstep(0.0, 24.0, altM));
	v_shade = sun * groundAO;
	// Along the wall run rather than the edge, so a vertex part way along a facade does not break its bays.
	v_wall = vec2(a_run.y * 0.1 + a_corner.x * meters, a_corner.y * max(0.0, top - base));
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

const WALL_SHADING_BODY = `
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
	float window = mix(average, glassAmount, detail);

	vec3 wall = v_color;
	// Trim: a band at each floor line when the style draws accent lines, and a cornice along the top of a wall with a
	// parapet or an accent roof line.
	float trim = 0.0;
	// Arnis lays the accent band on row 0 of each storey, a whole meter.
	if (floorLines && !groundStorey && row == 0) trim = 1.0;
	if ((parapet || roofLine) && v_wall.y > v_wall_height - 0.6) trim = 1.0;
	if (street && (ground == 1 || ground == 2) && groundStorey && v_wall.y >= groundTop - 1.0) trim = 1.0;
	wall = mix(wall, v_trim.rgb, trim * detail);
	vec3 glass = resolved ? v_glass : vec3(0.62);
	vec3 textured = mix(wall, glass, window);
	return mix(v_base_color, textured, u_texture_mix) * v_shade;
}`

const WALL_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec3 u_camera_m;
uniform float u_pitch_expand;
uniform float u_opacity;
uniform float u_horizon_dist_m;
uniform float u_texture_mix;
in vec3 v_color;
in vec3 v_base_color;
in vec2 v_wall;
in vec3 v_world_m;
in float v_shade;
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
		horizonFade = smoothstep(u_horizon_dist_m, u_horizon_dist_m * ${HORIZON_FADE_START_RATIO}, length(delta.xy));
	}
	// Run screen-door discard after fwidth(cell) so discarded pixels cannot corrupt 2x2 derivatives.
	screenDoorDiscard(u_opacity * camFade * horizonFade);
	fragColor = vec4(shaded, 1.0);
}`

// Discard-free wall shader so Vulkan/Metal/D3D hardware Early-Z depth rejection stays active on solid foreground tiles.
const WALL_OPAQUE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform float u_texture_mix;
in vec3 v_color;
in vec3 v_base_color;
in vec2 v_wall;
in vec3 v_world_m;
in float v_shade;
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
uniform float u_texture_mix;
out vec3 v_color;
out vec3 v_world_m;

void main() {
	float baseAltM = a_z * 0.1;
	// Apply the per-record bias after accordion scaling so flat-pitch compression never erases roof separation.
	float altM = accordionAltitude(baseAltM) + a_z_bias * 0.001;
	gl_Position = hidden(a_position) ? ${CULLED} : projectTileFor3D(a_position, altM);
	// Flat top-down views and texture-off mode show the warm commercial/district building color on rooftops.
	float roofTexWeight = u_texture_mix * smoothstep(0.0, 0.25, u_pitch_expand);
	vec3 flatRoof = min(a_base_color.rgb * 1.02, vec3(1.0));
	vec3 texturedRoof = a_color.rgb * a_color.a;
	v_color = mix(flatRoof, texturedRoof, roofTexWeight);
	v_world_m = vec3(a_position * u_unit_meters, altM);
}`

const ROOF_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform vec3 u_camera_m;
uniform float u_pitch_expand;
uniform float u_opacity;
uniform float u_horizon_dist_m;
in vec3 v_color;
in vec3 v_world_m;
out vec4 fragColor;
${IGN_DITHER_GLSL}

void main() {
	vec3 delta = v_world_m - u_camera_m;
	float camDistM = length(delta);
	float lensWeight = smoothstep(0.0, 0.22, u_pitch_expand);
	float camFade = mix(1.0, smoothstep(4.0, 14.0, camDistM), lensWeight);
	float horizonFade = 1.0;
	if (u_horizon_dist_m > 1.0) {
		horizonFade = smoothstep(u_horizon_dist_m, u_horizon_dist_m * ${HORIZON_FADE_START_RATIO}, length(delta.xy));
	}
	screenDoorDiscard(u_opacity * camFade * horizonFade);
	fragColor = vec4(v_color, 1.0);
}`

// Discard-free roof shader for solid foreground tiles.
const ROOF_OPAQUE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 v_color;
in vec3 v_world_m;
out vec4 fragColor;

void main() {
	fragColor = vec4(v_color, 1.0);
}`

const PROJECTION_UNIFORMS = [
	"u_projection_matrix",
	"u_projection_tile_mercator_coords",
	"u_projection_clipping_plane",
	"u_projection_transition",
	"u_projection_fallback_matrix",
] as const

const SHARED_UNIFORMS = [
	"u_unit_meters",
	"u_height_scale",
	"u_pitch_expand",
	"u_opacity",
	"u_texture_mix",
	"u_camera_m",
	"u_horizon_dist_m",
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

const ROOF_ATTRIBUTES = ["a_position", "a_z", "a_z_bias", "a_color", "a_base_color"] as const

/**
 * Compiled WebGL2 program with cached uniform and pinned attribute locations.
 */
export interface CompactShaderProgram {
	readonly program: WebGLProgram
	readonly uniforms: Map<string, WebGLUniformLocation | null>
	readonly attributes: Map<string, number>
}

/**
 * Dithered and discard-free opaque wall and roof programs for one projection variant.
 */
export interface CompactProgramSet {
	readonly wall: CompactShaderProgram
	readonly wallOpaque: CompactShaderProgram
	readonly roof: CompactShaderProgram
	readonly roofOpaque: CompactShaderProgram
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type)!

	gl.shaderSource(shader, source)
	gl.compileShader(shader)

	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		throw new Error(`building shader failed to compile: ${gl.getShaderInfoLog(shader)}`)
	}

	return shader
}

function link(
	gl: WebGL2RenderingContext,
	vertex: string,
	fragment: string,
	attributes: readonly string[],
	uniforms: readonly string[]
): CompactShaderProgram {
	const program = gl.createProgram()!

	// Pin attribute locations so dithered and opaque program variants share the same VAOs.
	for (const [location, name] of attributes.entries()) {
		gl.bindAttribLocation(program, location, name)
	}

	gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertex))
	gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment))
	gl.linkProgram(program)

	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(`building shader failed to link: ${gl.getProgramInfoLog(program)}`)
	}

	return {
		program,
		uniforms: new Map(
			[...PROJECTION_UNIFORMS, ...uniforms].map((name) => [name, gl.getUniformLocation(program, name)])
		),
		attributes: new Map(attributes.map((name, location) => [name, location])),
	}
}

/**
 * Compiles and links the dithered and opaque wall and roof programs for one shader prelude.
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
	}
}
