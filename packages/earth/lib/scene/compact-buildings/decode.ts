// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Decodes one compact building tile into the buffers the GPU layer draws.
 *
 *   `packages/hrt/crates/hrt-profile/src/building_buffers.rs` writes the tile
 *   and documents its record layout.
 */

import { BUILDING_MATERIAL_TONES } from "@mailwoman/cartographer/base/buildings"
import { GuideMapPalette } from "@mailwoman/cartographer/base/theme"
import type { LookBuildingsConfig } from "@mailwoman/cartographer/look"
import { hexToByteRGB, type HighKeyToneOptions, remapHighKeyByteRGB } from "@mailwoman/cartographer/styles/color"
import { tileUnitMeters } from "@mailwoman/cartographer/tiles/coords"
import { clamp } from "@mailwoman/sdk/math/numeric"
import blockPalette from "@mailwoman/structures/data/facade/block-palette.json" with { type: "json" }

import {
	createTileOcclusionAccumulator,
	type DecodedTileOcclusion,
} from "../vector-buildings/building-label-occlusion.ts"
import { unifyOverlappingBuildingDistricts } from "./assembly-colors.ts"
import { curvedDrumEdges, recordWallBiasBucket, ringNormalOutwardBit, withoutWallWindows } from "./curved-facets.ts"
import { parseCompactTileRecords } from "./parse.ts"
import {
	applyRecipeColors,
	clampRecipeRGB,
	type FacadeRecipe,
	FLAG_HAS_RECIPE,
	RECIPE_WALL_STRIDE,
	RecipeFlags,
	writeRecipeTail,
} from "./recipe.ts"
import { filterCompactTileRecords, type SpatialSuppressionShape } from "./spatial-suppression.ts"

export {
	type FacadeRecipe,
	FLAG_HAS_RECIPE,
	RECIPE_WALL_STRIDE,
	RecipeFlags,
	RecipePatternKind,
	RECP_ENTRY_BYTES,
} from "./recipe.ts"

/**
 * A style byte the build left unresolved, or a palette slot the style leaves empty.
 */
const UNRESOLVED = 0xff

/**
 * Raw sRGB color of each block, indexed by the palette byte a record's style stores.
 */
const RAW_BLOCK_COLORS: readonly RGB[] = blockPalette.blocks.map(({ rgb }): RGB => [
	rgb[0] ?? 0,
	rgb[1] ?? 0,
	rgb[2] ?? 0,
])

/**
 * High-key cartographic block palettes remapped once per surface role so raw dark materials
 * (slate, asphalt, dark brick, black glass) stay within the map's pastel value hierarchy.
 */
const WALL_BLOCK_COLORS: readonly RGB[] = RAW_BLOCK_COLORS.map((rgb) =>
	remapHighKeyByteRGB(rgb, BUILDING_MATERIAL_TONES.wall)
)

const ROOF_BLOCK_COLORS: readonly RGB[] = RAW_BLOCK_COLORS.map((rgb) =>
	remapHighKeyByteRGB(rgb, BUILDING_MATERIAL_TONES.roof)
)

const GLASS_BLOCK_COLORS: readonly RGB[] = RAW_BLOCK_COLORS.map((rgb) =>
	remapHighKeyByteRGB(rgb, BUILDING_MATERIAL_TONES.glass)
)

const TRIM_BLOCK_COLORS: readonly RGB[] = RAW_BLOCK_COLORS.map((rgb) =>
	remapHighKeyByteRGB(rgb, BUILDING_MATERIAL_TONES.trim)
)

/**
 * Palette color of a style byte for one surface table, or `null` for an unresolved byte.
 */
function blockColor(table: readonly RGB[], index: number): RGB | null {
	return index === UNRESOLVED ? null : (table[index] ?? null)
}

/**
 * Headings whose unit vectors' dot product exceeds this, about 14 degrees apart,
 * continue one straight wall run.
 * Arnis's `RUN_HEADING_COS`.
 */
const RUN_HEADING_COS = 0.97

/**
 * Units per tile side.
 */
export const TILE_EXTENT = 8192

/**
 * The zoom of the tiles.
 */
export const TILE_ZOOM = 14

/**
 * Bytes per wall instance, in order:
 *
 * - `i16` x0, y0, x1, y1.
 * - `u16` base and top in decimeters.
 * - `u8` red, green, blue and floors.
 * - `u16` the length of the straight wall run the edge belongs to and the
 *   edge's start along it, in decimeters.
 * - `u8` the edge's flags (bits 0 and 1 its facade class, bit 2 the front edge, bit 3 a street corner)
 *   and the building's flags (bit 0 attached, bit 1 enclosed, bit 2 a street faces a wall).
 * - `u8` the window archetype and ground floor.
 * - `u8` the glass's red, green and blue and the storey height in meters.
 * - `u8` the trim's red, green and blue and the style flags.
 * - `u8` the bay rhythm's window, pier and corner widths in meters and the category.
 * - `u8` flat-mode base red, green, blue and packed outward normal sign (bit 7)
 *   plus 5-bit per-record depth bias (bits 0..4).
 *
 * The style bytes are `0xFF` for a building the build resolved no style for.
 */
export const WALL_STRIDE = 40

/**
 * What a wall edge faces, from bits 0 and 1 of its edge flags.
 *
 * `packages/hrt/crates/hrt-profile/src/facade_plan.rs` classifies the edges.
 */
export const FacadeClass = {
	Street: 0,
	Rear: 1,
	Party: 2,
	Open: 3,
} as const

export type FacadeClass = (typeof FacadeClass)[keyof typeof FacadeClass]

/**
 * The straight wall runs of a ring: for each edge, the run's length and the edge's
 * start along it, in the units the edge lengths are given in.
 *
 * Consecutive edges whose headings stay within {@link RUN_HEADING_COS} form one run,
 * so a vertex part way along a facade doesn't break its bays.
 * A ring whose first vertex lies part way along a wall joins its last run to its first,
 * as Arnis's `lay_out_facade_columns` does.
 * A zero-length edge joins the run it touches.
 */
export function wallRuns(xs: ArrayLike<number>, ys: ArrayLike<number>): { length: number[]; offset: number[] } {
	const count = xs.length

	const heading = (edge: number): [number, number] | null => {
		const next = (edge + 1) % count
		const dx = xs[next]! - xs[edge]!
		const dy = ys[next]! - ys[edge]!
		const length = Math.hypot(dx, dy)

		return length > 0 ? [dx / length, dy / length] : null
	}

	const parallel = (a: [number, number] | null, b: [number, number] | null) =>
		!a || !b || a[0] * b[0] + a[1] * b[1] > RUN_HEADING_COS

	const runs: number[][] = []
	let last: [number, number] | null = null

	for (let edge = 0; edge < count; edge++) {
		const here = heading(edge)

		if (!runs.length || !parallel(last, here)) {
			runs.push([])
		}

		runs.at(-1)!.push(edge)

		if (here) {
			last = here
		}
	}

	if (runs.length > 1) {
		let first: [number, number] | null = null

		for (let edge = 0; edge < count && !first; edge++) {
			first = heading(edge)
		}

		if (parallel(last, first)) {
			const tail = runs.pop()!
			runs[0] = [...tail, ...runs[0]!]
		}
	}

	const length = new Array<number>(count).fill(0)
	const offset = new Array<number>(count).fill(0)

	for (const run of runs) {
		let along = 0

		for (const edge of run) {
			offset[edge] = along
			const next = (edge + 1) % count
			along += Math.hypot(xs[next]! - xs[edge]!, ys[next]! - ys[edge]!)
		}

		for (const edge of run) {
			length[edge] = along
		}
	}

	return { length, offset }
}

/**
 * Bytes per roof vertex: `i16` x, y; `u16` z in decimeters and `i16` deterministic
 * per-record millimeter bias to prevent coplanar roof z-fighting; `u8` textured red, green,
 * blue and shade; `u8` flat-pitch commercial/district red, green, blue and `255`.
 */
export const ROOF_STRIDE = 16

function encodeOctahedralNormal(nx: number, ny: number, nz: number): readonly [octX: number, octY: number] {
	const invL1 = 1 / Math.max(Math.abs(nx) + Math.abs(ny) + Math.abs(nz), 1e-6)
	let ox = nx * invL1
	let oy = ny * invL1

	if (nz < 0) {
		const prevX = ox
		const prevY = oy
		ox = (1 - Math.abs(prevY)) * (prevX >= 0 ? 1 : -1)
		oy = (1 - Math.abs(prevX)) * (prevY >= 0 ? 1 : -1)
	}

	return [clamp(Math.round((ox * 0.5 + 0.5) * 254), 0, 254), clamp(Math.round((oy * 0.5 + 0.5) * 254), 0, 254)]
}

/**
 * Decodes two `[0, 254]` octahedral normal bytes back into a unit 3D normal.
 */
export function decodeOctahedralNormal(octX: number, octY: number): readonly [number, number, number] {
	const ex = clamp((octX - 127) / 127, -1, 1)
	const ey = clamp((octY - 127) / 127, -1, 1)
	let vx = ex
	let vy = ey
	const vz = 1 - Math.abs(ex) - Math.abs(ey)

	if (vz < 0) {
		const prevX = vx
		const prevY = vy
		vx = (1 - Math.abs(prevY)) * (prevX >= 0 ? 1 : -1)
		vy = (1 - Math.abs(prevX)) * (prevY >= 0 ? 1 : -1)
	}

	return scaledToLengthOne([vx, vy, vz])
}

const FLAT_ROOF_NORMAL = encodeOctahedralNormal(0, 0, 1)
const SOFFIT_NORMAL = encodeOctahedralNormal(0, 0, -1)
const STEEP_ROOF_Z_THRESHOLD = 0.35
const VERTICAL_NORMAL_Z_EPSILON = 1e-4

function roofFaceNormal(
	corners: readonly [number, number, number],
	xs: Int16Array,
	ys: Int16Array,
	zOf: (index: number) => number,
	metersPerUnit: number,
	centroidX: number,
	centroidY: number
): { readonly oct: readonly [number, number]; readonly isSteepWall: boolean } {
	const points = corners.map(
		(index) => [xs[index]! * metersPerUnit, ys[index]! * metersPerUnit, zOf(index) / 10] as const
	)

	const u = [0, 1, 2].map((axis) => points[1]![axis]! - points[0]![axis]!)
	const v = [0, 1, 2].map((axis) => points[2]![axis]! - points[0]![axis]!)

	const rawNormal = scaledToLengthOne([
		u[1]! * v[2]! - u[2]! * v[1]!,
		u[2]! * v[0]! - u[0]! * v[2]!,
		u[0]! * v[1]! - u[1]! * v[0]!,
	])

	let sign = rawNormal[2] < 0 ? -1 : 1

	// True vertical skirt triangles (`nz ≈ 0`) lie on the exterior perimeter, so orient them
	// outward from the centroid while keeping sloped faces (`|nz| > 1e-4`) oriented upward.
	if (Math.abs(rawNormal[2]) <= VERTICAL_NORMAL_Z_EPSILON) {
		const triX = (xs[corners[0]]! + xs[corners[1]]! + xs[corners[2]]!) / 3
		const triY = (ys[corners[0]]! + ys[corners[1]]! + ys[corners[2]]!) / 3
		const dot2D = rawNormal[0] * (triX - centroidX) + rawNormal[1] * (triY - centroidY)
		sign = dot2D < 0 ? -1 : 1
	}

	const nz = rawNormal[2] * sign

	return {
		oct: encodeOctahedralNormal(rawNormal[0] * sign, rawNormal[1] * sign, nz),
		isSteepWall: Math.abs(nz) < STEEP_ROOF_Z_THRESHOLD,
	}
}

interface BlockPalettes {
	readonly wall: readonly RGB[]
	readonly roof: readonly RGB[]
	readonly glass: readonly RGB[]
	readonly trim: readonly RGB[]
	readonly defaultGlass: RGB
	readonly wallTone: HighKeyToneOptions
	readonly roofTone: HighKeyToneOptions
}

const DEFAULT_BLOCK_PALETTES: BlockPalettes = {
	wall: WALL_BLOCK_COLORS,
	roof: ROOF_BLOCK_COLORS,
	glass: GLASS_BLOCK_COLORS,
	trim: TRIM_BLOCK_COLORS,
	defaultGlass: remapHighKeyByteRGB([118, 130, 144], BUILDING_MATERIAL_TONES.glass),
	wallTone: BUILDING_MATERIAL_TONES.wall,
	roofTone: BUILDING_MATERIAL_TONES.roof,
}

function resolveBlockPalettes(overrides?: LookBuildingsConfig["materialTones"]): BlockPalettes {
	if (!overrides || (!overrides.wall && !overrides.roof && !overrides.glass && !overrides.trim)) {
		return DEFAULT_BLOCK_PALETTES
	}

	const wallTone = overrides.wall ?? BUILDING_MATERIAL_TONES.wall
	const roofTone = overrides.roof ?? BUILDING_MATERIAL_TONES.roof
	const glassTone = overrides.glass ?? BUILDING_MATERIAL_TONES.glass
	const trimTone = overrides.trim ?? BUILDING_MATERIAL_TONES.trim

	return {
		wall: overrides.wall ? RAW_BLOCK_COLORS.map((rgb) => remapHighKeyByteRGB(rgb, wallTone)) : WALL_BLOCK_COLORS,
		roof: overrides.roof ? RAW_BLOCK_COLORS.map((rgb) => remapHighKeyByteRGB(rgb, roofTone)) : ROOF_BLOCK_COLORS,
		glass: overrides.glass ? RAW_BLOCK_COLORS.map((rgb) => remapHighKeyByteRGB(rgb, glassTone)) : GLASS_BLOCK_COLORS,
		trim: overrides.trim ? RAW_BLOCK_COLORS.map((rgb) => remapHighKeyByteRGB(rgb, trimTone)) : TRIM_BLOCK_COLORS,
		defaultGlass: overrides.glass
			? remapHighKeyByteRGB([118, 130, 144], glassTone)
			: DEFAULT_BLOCK_PALETTES.defaultGlass,
		wallTone,
		roofTone,
	}
}

/**
 * Subtle architectural pastel accents blended into residential flat rooftops per building assembly
 * so attached rowhouses read as distinct parcels without competing with warm commercial districts.
 */
const RESIDENTIAL_ROOF_PASTELS: readonly RGB[] = [
	[232, 224, 212],
	[216, 224, 228],
	[222, 228, 214],
	[234, 222, 215],
	[220, 220, 228],
	[228, 226, 216],
]

const RESIDENTIAL_PASTEL_WEIGHT = 0.42

function assemblyHash(assemblyID: number): number {
	const seed = (assemblyID | 0) ^ Math.trunc(assemblyID / 0x1_00_00_00_00)

	return Math.imul(seed, 2_654_435_761) >>> 0
}

function residentialPastelRoof(districtColor: RGB, assemblyID: number): RGB {
	const pastel = RESIDENTIAL_ROOF_PASTELS[assemblyHash(assemblyID) % RESIDENTIAL_ROOF_PASTELS.length]!
	const keep = 1 - RESIDENTIAL_PASTEL_WEIGHT

	return [
		Math.round(districtColor[0] * keep + pastel[0] * RESIDENTIAL_PASTEL_WEIGHT),
		Math.round(districtColor[1] * keep + pastel[1] * RESIDENTIAL_PASTEL_WEIGHT),
		Math.round(districtColor[2] * keep + pastel[2] * RESIDENTIAL_PASTEL_WEIGHT),
	]
}

function resolveRecordColors(
	assemblyID: number,
	district: number,
	wallTag: number,
	roofTag: number,
	style: Uint8Array,
	palettes: BlockPalettes,
	recipe?: FacadeRecipe
): {
	readonly baseColor: RGB
	readonly flatRoofColor: RGB
	readonly wallColor: RGB
	readonly roofColor: RGB
	readonly wallStyle: Uint8Array
} {
	const isCommercial = district !== UNKNOWN_DISTRICT && (district & COMMERCIAL_TINT_BIT) !== 0
	const districtColor = isCommercial ? COMMERCIAL_COLORS[district & 0x7f] : DISTRICT_COLORS[district]

	const baseColor = districtColor ?? BASE_COLOR

	let flatRoofColor = isCommercial
		? (districtColor ?? BASE_COLOR)
		: districtColor
			? residentialPastelRoof(districtColor, assemblyID)
			: (COMMERCIAL_COLORS[assemblyHash(assemblyID) % COMMERCIAL_COLORS.length] ?? BASE_COLOR)

	const taggedRoof = taggedColor(roofTag, palettes.roofTone)

	let wallColor =
		blockColor(palettes.wall, style[0]!) ??
		taggedColor(wallTag, palettes.wallTone) ??
		taggedColor(roofTag, palettes.wallTone) ??
		baseColor

	let roofColor = taggedRoof ?? blockColor(palettes.roof, style[7]!) ?? scaledColor(wallColor, UNTAGGED_ROOF_SHADE)

	let glassColor = blockColor(palettes.glass, style[3]!) ?? palettes.defaultGlass
	let trimColor = blockColor(palettes.trim, style[1]!) ?? wallColor

	if (recipe) {
		;({ wallColor, glassColor, trimColor, roofColor, flatRoofColor } = applyRecipeColors(recipe, {
			wallColor,
			glassColor,
			trimColor,
			roofColor,
			flatRoofColor,
		}))
	}

	return { baseColor, flatRoofColor, wallColor, roofColor, wallStyle: wallStyleBytes(style, glassColor, trimColor) }
}

/**
 * How far a tagged facade or roof color moves from the base building color, as in the vector-tile style.
 */
const TAGGED_COLOR_WEIGHT = 0.5

/**
 * How much darker than its walls an untagged roof is drawn, so a roof reads apart from the walls below it.
 */
const UNTAGGED_ROOF_SHADE = 0.93

/**
 * Per-building geometry index range emitted when `decodeBuildingTile` runs with `includeBuildingSlices`.
 */
export interface BuildingGeometrySlice {
	readonly wallStart: number
	readonly wallCount: number
	readonly roofIndexStart: number
	readonly roofIndexCount: number
	readonly centroidX: number
	readonly centroidY: number
}

export interface DecodedBuildingTile {
	/**
	 * One instance per standard footprint edge, {@link WALL_STRIDE} bytes each.
	 */
	walls: ArrayBuffer
	wallCount: number
	/**
	 * One instance per recipe-matched edge, {@link RECIPE_WALL_STRIDE} bytes each.
	 *
	 * Drawn instead of standard `walls` for `FLAG_HAS_RECIPE` buildings.
	 */
	recipeWalls: ArrayBuffer
	recipeWallCount: number
	/**
	 * Roof vertices, {@link ROOF_STRIDE} bytes each.
	 */
	roofVertices: ArrayBuffer
	roofVertexCount: number
	roofIndices: Uint32Array
	buildings: number
	/**
	 * Compact per-tile footprint and elevation index used for pitched label rooftop lifting and occlusion.
	 */
	readonly occlusion: DecodedTileOcclusion
	/**
	 * Distinct 52-bit assembly IDs present in this tile before suppression filtering.
	 */
	readonly assemblyIDs: ReadonlySet<number>
	/**
	 * Optional per-building geometry ranges populated only when `options.includeBuildingSlices` is true.
	 */
	readonly buildingSlices?: readonly BuildingGeometrySlice[]
}

/**
 * A color as 0–255 channels.
 */
type RGB = readonly [number, number, number]

function scaledToLengthOne([x, y, z]: readonly [number, number, number]): [number, number, number] {
	const length = Math.hypot(x, y, z) || 1

	return [x / length, y / length, z / length]
}

const BASE_COLOR = hexToByteRGB(GuideMapPalette.building)
const DISTRICT_COLORS = GuideMapPalette.buildingDistricts.map(hexToByteRGB)
const COMMERCIAL_COLORS = GuideMapPalette.buildingCommercial.map(hexToByteRGB)
const COMMERCIAL_TINT_BIT = 0x80
const UNKNOWN_DISTRICT = 0xff

/**
 * Where a wall instance's style bytes start.
 */
const WALL_STYLE_OFFSET = 22

/**
 * The 14 style bytes every wall of a building shares, in the wall instance's order from
 * byte 22: window archetype, ground floor, glass color, storey height, trim color,
 * style flags, bay window, pier and corner widths, and category.
 */
function wallStyleBytes(style: Uint8Array, glass: RGB, trim: RGB): Uint8Array {
	return Uint8Array.of(
		style[9]!,
		style[10]!,
		...glass,
		style[14]!,
		...trim,
		style[15]!,
		style[11]!,
		style[12]!,
		style[13]!,
		style[8]!
	)
}

/**
 * A tagged color (bit 31 set) mixed toward the base building color and lifted into the
 * target surface role's high-key OKLab envelope, or `null` when the bit is clear.
 */
function taggedColor(packed: number, tone: HighKeyToneOptions): RGB | null {
	if (!(packed & 0x80_00_00_00)) return null

	const mix = (base: number, tagged: number) => Math.round(base + (tagged - base) * TAGGED_COLOR_WEIGHT)

	const blended: RGB = [
		mix(BASE_COLOR[0], (packed >> 16) & 0xff),
		mix(BASE_COLOR[1], (packed >> 8) & 0xff),
		mix(BASE_COLOR[2], packed & 0xff),
	]

	return remapHighKeyByteRGB(blended, tone)
}

/**
 * A color scaled by `factor`, such as a roof drawn a shade darker than its walls.
 */
function scaledColor([red, green, blue]: RGB, factor: number): RGB {
	return [Math.round(red * factor), Math.round(green * factor), Math.round(blue * factor)]
}

function buildGeometrySlice(
	xs: Int16Array,
	ys: Int16Array,
	exterior: number,
	wallStart: number,
	wallEnd: number,
	roofIndexStart: number,
	roofIndexEnd: number
): BuildingGeometrySlice {
	let sumX = 0
	let sumY = 0

	for (let i = 0; i < exterior; i++) {
		sumX += xs[i]!
		sumY += ys[i]!
	}

	return {
		wallStart,
		wallCount: wallEnd - wallStart,
		roofIndexStart,
		roofIndexCount: roofIndexEnd - roofIndexStart,
		centroidX: exterior > 0 ? sumX / exterior : 0,
		centroidY: exterior > 0 ? sumY / exterior : 0,
	}
}

function writeWallRecord(
	walls: DataView,
	wallBytes: Uint8Array,
	offset: number,
	params: {
		readonly x0: number
		readonly y0: number
		readonly x1: number
		readonly y1: number
		readonly base: number
		readonly wallTop: number
		readonly wallColor: RGB
		readonly baseColor: RGB
		readonly floors: number
		readonly runLengthDm: number
		readonly runOffsetDm: number
		readonly facadeClass: number
		readonly buildingFlags: number
		readonly wallStyle: Uint8Array
		readonly normalBiasByte: number
	}
): void {
	walls.setInt16(offset, params.x0, true)
	walls.setInt16(offset + 2, params.y0, true)
	walls.setInt16(offset + 4, params.x1, true)
	walls.setInt16(offset + 6, params.y1, true)
	walls.setUint16(offset + 8, params.base, true)
	walls.setUint16(offset + 10, params.wallTop, true)
	walls.setUint8(offset + 12, params.wallColor[0])
	walls.setUint8(offset + 13, params.wallColor[1])
	walls.setUint8(offset + 14, params.wallColor[2])
	walls.setUint8(offset + 15, params.floors)
	walls.setUint16(offset + 16, params.runLengthDm, true)
	walls.setUint16(offset + 18, params.runOffsetDm, true)
	walls.setUint8(offset + 20, params.facadeClass)
	walls.setUint8(offset + 21, params.buildingFlags)
	wallBytes.set(params.wallStyle, offset + WALL_STYLE_OFFSET)
	walls.setUint8(offset + 36, params.baseColor[0])
	walls.setUint8(offset + 37, params.baseColor[1])
	walls.setUint8(offset + 38, params.baseColor[2])
	walls.setUint8(offset + 39, params.normalBiasByte)
}

/**
 * Decodes a decompressed `MWB2` or `MWB3` tile body for row `tileY` at `zoom`.
 *
 * Supports optional OKLab `materialTones` overrides and whole-assembly suppression.
 *
 * @throws On unknown magic, a malformed `RECP` table, or a truncated record.
 */
export function decodeBuildingTile(
	bytes: ArrayBuffer,
	tileY: number,
	zoom = TILE_ZOOM,
	materialTones?: LookBuildingsConfig["materialTones"],
	options?: {
		readonly tileX?: number
		readonly includeBuildingSlices?: boolean
		readonly suppressedAssemblyIDs?: ReadonlySet<number>
		readonly suppressedShapes?: readonly SpatialSuppressionShape[]
	}
): DecodedBuildingTile {
	const metersPerUnit = tileUnitMeters(zoom, tileY, TILE_EXTENT)
	const { records: allRecords, recipes } = parseCompactTileRecords(bytes, metersPerUnit)
	const assemblyIDs = new Set(allRecords.map((rec) => rec.assemblyID))
	const records = filterCompactTileRecords(allRecords, zoom, tileY, TILE_EXTENT, options)

	const count = records.length
	const palettes = resolveBlockPalettes(materialTones)
	const slices: BuildingGeometrySlice[] | null = options?.includeBuildingSlices ? [] : null

	unifyOverlappingBuildingDistricts(records, TILE_EXTENT, metersPerUnit)

	// Sized for the common case and grown as needed.
	let walls = new DataView(new ArrayBuffer(Math.max(64, count * 8 * WALL_STRIDE)))
	let recipeWalls = new DataView(new ArrayBuffer(0))
	let roof = new DataView(new ArrayBuffer(Math.max(64, count * 8 * ROOF_STRIDE)))
	let indices = new Uint32Array(Math.max(16, count * 18))
	let wallCount = 0
	let recipeWallCount = 0
	let roofVertexCount = 0
	let indexCount = 0
	const occlusionAcc = createTileOcclusionAccumulator(count, TILE_EXTENT)

	const growWalls = (needed: number) => {
		if ((wallCount + needed) * WALL_STRIDE <= walls.byteLength) return
		const next = new DataView(new ArrayBuffer(Math.max(walls.byteLength * 2, (wallCount + needed) * WALL_STRIDE)))
		new Uint8Array(next.buffer).set(new Uint8Array(walls.buffer))
		walls = next
	}

	const growRecipeWalls = (needed: number) => {
		if ((recipeWallCount + needed) * RECIPE_WALL_STRIDE <= recipeWalls.byteLength) return

		const next = new DataView(
			new ArrayBuffer(Math.max(recipeWalls.byteLength * 2, (recipeWallCount + needed) * RECIPE_WALL_STRIDE, 256))
		)

		if (recipeWalls.byteLength > 0) {
			new Uint8Array(next.buffer).set(new Uint8Array(recipeWalls.buffer))
		}

		recipeWalls = next
	}

	const growRoof = (vertices: number, newIndices: number) => {
		if ((roofVertexCount + vertices) * ROOF_STRIDE > roof.byteLength) {
			const next = new DataView(
				new ArrayBuffer(Math.max(roof.byteLength * 2, (roofVertexCount + vertices) * ROOF_STRIDE))
			)

			new Uint8Array(next.buffer).set(new Uint8Array(roof.buffer))
			roof = next
		}

		if (indexCount + newIndices > indices.length) {
			const next = new Uint32Array(Math.max(indices.length * 2, indexCount + newIndices))
			next.set(indices)
			indices = next
		}
	}

	const writeRoofVertex = (
		x: number,
		y: number,
		z: number,
		biasMm: number,
		color: RGB,
		normalOct: readonly [number, number],
		flatColor: RGB
	) => {
		const at = roofVertexCount * ROOF_STRIDE
		roof.setInt16(at, x, true)
		roof.setInt16(at + 2, y, true)
		roof.setUint16(at + 4, z, true)
		roof.setInt16(at + 6, biasMm, true)
		roof.setUint8(at + 8, color[0])
		roof.setUint8(at + 9, color[1])
		roof.setUint8(at + 10, color[2])
		roof.setUint8(at + 11, normalOct[0])
		roof.setUint8(at + 12, flatColor[0])
		roof.setUint8(at + 13, flatColor[1])
		roof.setUint8(at + 14, flatColor[2])
		roof.setUint8(at + 15, normalOct[1])

		roofVertexCount++
	}

	const emitFlatCap = (cap: {
		readonly xs: Int16Array
		readonly ys: Int16Array
		readonly vertexCount: number
		readonly triangles: Uint16Array
		readonly zDm: number
		readonly biasMm: number
		readonly color: RGB
		readonly normalOct: readonly [number, number]
		readonly flatColor: RGB
	}) => {
		growRoof(cap.vertexCount, cap.triangles.length)
		const first = roofVertexCount

		for (let vertex = 0; vertex < cap.vertexCount; vertex++) {
			writeRoofVertex(cap.xs[vertex]!, cap.ys[vertex]!, cap.zDm, cap.biasMm, cap.color, cap.normalOct, cap.flatColor)
		}

		for (const index of cap.triangles) {
			indices[indexCount++] = first + index
		}
	}

	for (const rec of records) {
		const sliceWallStart = wallCount
		const sliceRoofIndexStart = indexCount

		occlusionAcc.addBuilding(rec.xs, rec.ys, rec.exterior, rec.base, Math.max(rec.top, rec.wallTop))

		const recipe = (rec.buildingFlags & FLAG_HAS_RECIPE) !== 0 ? recipes.get(rec.assemblyID) : undefined

		const { baseColor, flatRoofColor, wallColor, roofColor, wallStyle } = resolveRecordColors(
			rec.colorSeedID,
			rec.district,
			rec.wallTag,
			rec.roofTag,
			rec.style,
			palettes,
			recipe
		)

		const wallBiasBucket = recordWallBiasBucket(rec.assemblyID, rec.recordIndex)
		const windowlessWallStyle = withoutWallWindows(wallStyle)

		const upperRGB = recipe && recipe.flags & RecipeFlags.UpperWallRGB ? clampRecipeRGB(recipe.upperWallRGB) : wallColor

		const useRecipe = Boolean(recipe)
		const stride = useRecipe ? RECIPE_WALL_STRIDE : WALL_STRIDE

		if (useRecipe) {
			growRecipeWalls(rec.vertexCount)
		} else {
			growWalls(rec.vertexCount)
		}

		const targetView = useRecipe ? recipeWalls : walls
		const targetBytes = new Uint8Array(targetView.buffer)
		let ringStart = 0

		for (const [ring, size] of rec.ringSizes.entries()) {
			const ringXs = rec.xs.subarray(ringStart, ringStart + size)
			const ringYs = rec.ys.subarray(ringStart, ringStart + size)
			const normalBiasByte = ringNormalOutwardBit(ringXs, ringYs, ring === 0) | wallBiasBucket
			const runs = wallRuns(ringXs, ringYs)
			const curvedEdges = ring === 0 ? curvedDrumEdges(ringXs, ringYs, metersPerUnit) : null

			for (let edge = 0; edge < size; edge++) {
				const from = ringStart + edge
				const to = ringStart + ((edge + 1) % size)
				const offset = (useRecipe ? recipeWallCount : wallCount) * stride

				writeWallRecord(targetView, targetBytes, offset, {
					x0: rec.xs[from]!,
					y0: rec.ys[from]!,
					x1: rec.xs[to]!,
					y1: rec.ys[to]!,
					base: rec.base,
					wallTop: rec.wallTop,
					wallColor,
					baseColor,
					floors: rec.floors,
					runLengthDm: Math.min(0xff_ff, Math.round(runs.length[edge]! * metersPerUnit * 10)),
					runOffsetDm: Math.min(0xff_ff, Math.round(runs.offset[edge]! * metersPerUnit * 10)),
					facadeClass: ring === 0 ? rec.edgeFlags[edge]! : FacadeClass.Open,
					buildingFlags: rec.buildingFlags,
					wallStyle: curvedEdges?.[edge] ? windowlessWallStyle : wallStyle,
					normalBiasByte,
				})

				if (useRecipe && recipe) {
					writeRecipeTail(targetView, offset, recipe, upperRGB)

					recipeWallCount++
				} else {
					wallCount++
				}
			}

			ringStart += size
		}

		if (rec.roofCount === 0) {
			// A flat roof shares its footprint vertices across triangles.
			emitFlatCap({
				xs: rec.xs,
				ys: rec.ys,
				vertexCount: rec.vertexCount,
				triangles: rec.triangles,
				zDm: rec.wallTop,
				biasMm: rec.roofBiasMm,
				color: roofColor,
				normalOct: FLAT_ROOF_NORMAL,
				flatColor: flatRoofColor,
			})

			// Elevated skybridges and cantilevered parts emit an underside soffit cap at `base`.
			if (rec.base > 0) {
				emitFlatCap({
					xs: rec.xs,
					ys: rec.ys,
					vertexCount: rec.vertexCount,
					triangles: rec.triangles,
					zDm: rec.base,
					biasMm: -rec.roofBiasMm,
					color: wallColor,
					normalOct: SOFFIT_NORMAL,
					flatColor: baseColor,
				})
			}
		} else {
			// A shaped roof's faces each take their own vertices, so each face stores its own slope normal.
			const triangleCount = rec.triangles.length / 3
			growRoof(rec.triangles.length, rec.triangles.length)
			const z = (index: number) => (index >= rec.vertexCount ? rec.roofZ[index - rec.vertexCount]! : rec.wallTop)

			for (let triangle = 0; triangle < triangleCount; triangle++) {
				const corners: readonly [number, number, number] = [
					rec.triangles[triangle * 3]!,
					rec.triangles[triangle * 3 + 1]!,
					rec.triangles[triangle * 3 + 2]!,
				]

				const { oct: normalOct, isSteepWall } = roofFaceNormal(
					corners,
					rec.xs,
					rec.ys,
					z,
					metersPerUnit,
					rec.centroidX,
					rec.centroidY
				)

				const faceColor = isSteepWall ? wallColor : roofColor
				const faceFlatColor = isSteepWall ? baseColor : flatRoofColor

				for (const index of corners) {
					indices[indexCount++] = roofVertexCount
					writeRoofVertex(rec.xs[index]!, rec.ys[index]!, z(index), rec.roofBiasMm, faceColor, normalOct, faceFlatColor)
				}
			}
		}

		if (slices) {
			slices.push(
				buildGeometrySlice(rec.xs, rec.ys, rec.exterior, sliceWallStart, wallCount, sliceRoofIndexStart, indexCount)
			)
		}
	}

	return {
		walls: walls.buffer.slice(0, wallCount * WALL_STRIDE),
		wallCount,
		recipeWalls: recipeWalls.buffer.slice(0, recipeWallCount * RECIPE_WALL_STRIDE),
		recipeWallCount,
		roofVertices: roof.buffer.slice(0, roofVertexCount * ROOF_STRIDE),
		roofVertexCount,
		roofIndices: indices.slice(0, indexCount),
		buildings: records.length,
		occlusion: occlusionAcc.finish(),
		assemblyIDs,
		...(slices ? { buildingSlices: slices } : {}),
	}
}
