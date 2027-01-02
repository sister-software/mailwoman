// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Binary layout, parser, luminance clamping, and GPU tail writer for `MWB3` `RECP` facade recipes.
 */

import { clamp } from "@mailwoman/sdk/math/numeric"

/**
 * The first four bytes of a decompressed tile carrying a trailing `RECP` facade-recipe table.
 */
export const MAGIC_V3 = "MWB3"

/**
 * Header tag preceding the trailing facade-recipe table in `MWB3` tiles.
 */
export const RECP_MAGIC = "RECP"

/**
 * Fixed byte size of one `RECP` table entry.
 */
export const RECP_ENTRY_BYTES = 40

/**
 * Record top-level `flags` bit indicating the building has a matching entry in the `RECP` table.
 */
export const FLAG_HAS_RECIPE = 0x08

/**
 * Bytes per recipe wall instance: the 40-byte standard wall prefix followed by:
 * - `u8` upperWallRGB[3], ribbonEmissive (offset 40..43)
 * - `u8` recipeFlags, patternKind, zoneSplitM, ribbonMinZM (offset 44..47)
 * - `i16` ribbonPitchDm, ribbonWidthDm, ribbonSlopePct, ribbonCycleDm (offset 48..55)
 */
export const RECIPE_WALL_STRIDE = 56

/**
 * Bit flags inside a `RECP` entry's `flags` byte.
 */
export const RecipeFlags = {
	WallRGB: 0x01,
	GlassRGB: 0x02,
	TrimRGB: 0x04,
	RoofRGB: 0x08,
	UpperWallRGB: 0x10,
	Ribbon: 0x20,
} as const

/**
 * Analytical glazed ribbon pattern kinds stored in `RECP.patternKind`.
 */
export const RecipePatternKind = {
	None: 0,
	Diagonal: 1,
	Zigzag: 2,
} as const

type RecipeRGB = readonly [number, number, number]

const SRGB_LINEAR_THRESHOLD = 0.04045
const LINEAR_SRGB_THRESHOLD = 0.0031308
const RECIPE_MAX_LUMA = 0.9
const RECIPE_MIN_LUMA = 0.04
const RECIPE_LUMA_EPSILON = 1e-4
const INT16_MIN = -32_768
const INT16_MAX = 32_767
const RECP_HEADER_BYTES = 6

/**
 * Parsed entry from a trailing `MWB3` `RECP` facade-recipe table.
 */
export interface FacadeRecipe {
	readonly assemblyID: number
	readonly version: number
	readonly flags: number
	readonly wallRGB: RecipeRGB
	readonly glassRGB: RecipeRGB
	readonly trimRGB: RecipeRGB
	readonly roofRGB: RecipeRGB
	readonly upperWallRGB: RecipeRGB
	readonly patternKind: number
	readonly zoneSplitDm: number
	readonly ribbonPitchDm: number
	readonly ribbonWidthDm: number
	readonly ribbonSlopePct: number
	readonly ribbonCycleDm: number
	readonly ribbonEmissive: number
	readonly ribbonMinZM: number
}

function srgbByteToLinear(byte: number): number {
	const c = byte / 255

	return c <= SRGB_LINEAR_THRESHOLD ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function linearToSrgbByte(linear: number): number {
	const c = clamp(linear, 0, 1)
	const s = c <= LINEAR_SRGB_THRESHOLD ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055

	return clamp(Math.round(s * 255), 0, 255)
}

/**
 * Clamps an exact recipe sRGB color's linear luminance into `[0.04, 0.90]`.
 *
 * Preserves hue while avoiding clipped pure white or crushed black voids against lighting.
 */
export function clampRecipeRGB(rgb: RecipeRGB): RecipeRGB {
	let r = srgbByteToLinear(rgb[0])
	let g = srgbByteToLinear(rgb[1])
	let b = srgbByteToLinear(rgb[2])
	const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b

	if (luma > RECIPE_MAX_LUMA) {
		const scale = RECIPE_MAX_LUMA / luma
		r *= scale
		g *= scale
		b *= scale
	} else if (luma < RECIPE_MIN_LUMA) {
		if (luma > RECIPE_LUMA_EPSILON) {
			const scale = RECIPE_MIN_LUMA / luma
			r = clamp(r * scale, 0, 1)
			g = clamp(g * scale, 0, 1)
			b = clamp(b * scale, 0, 1)
		} else {
			r = RECIPE_MIN_LUMA
			g = RECIPE_MIN_LUMA
			b = RECIPE_MIN_LUMA
		}
	}

	return [linearToSrgbByte(r), linearToSrgbByte(g), linearToSrgbByte(b)]
}

/**
 * Parses a trailing `RECP` table starting at `startOffset` and returns recipes keyed by `assemblyID`.
 */
export function parseRecipeTable(
	view: DataView,
	startOffset: number,
	totalLength: number
): { readonly recipes: Map<number, FacadeRecipe>; readonly endOffset: number } {
	const recipes = new Map<number, FacadeRecipe>()

	if (startOffset + RECP_HEADER_BYTES > totalLength) {
		throw new Error(
			`a compact building tile of ${totalLength} bytes truncated its ${RECP_MAGIC} header at ${startOffset}`
		)
	}

	const tag = String.fromCharCode(
		view.getUint8(startOffset),
		view.getUint8(startOffset + 1),
		view.getUint8(startOffset + 2),
		view.getUint8(startOffset + 3)
	)

	if (tag !== RECP_MAGIC) {
		throw new Error(`expected ${RECP_MAGIC} table at byte ${startOffset}, found ${tag}`)
	}

	const recipeCount = view.getUint16(startOffset + 4, true)
	let at = startOffset + RECP_HEADER_BYTES

	if (at + recipeCount * RECP_ENTRY_BYTES !== totalLength) {
		throw new Error(
			`a compact building tile of ${totalLength} bytes has ${RECP_MAGIC} table ending at ${at + recipeCount * RECP_ENTRY_BYTES}`
		)
	}

	for (let i = 0; i < recipeCount; i++, at += RECP_ENTRY_BYTES) {
		const assemblyID = view.getFloat64(at, true)
		const version = view.getUint8(at + 8)

		if (version !== 1) {
			throw new Error(`unsupported ${RECP_MAGIC} entry version ${version} for assembly ${assemblyID}`)
		}

		recipes.set(assemblyID, {
			assemblyID,
			version,
			flags: view.getUint8(at + 9),
			wallRGB: [view.getUint8(at + 10), view.getUint8(at + 11), view.getUint8(at + 12)],
			glassRGB: [view.getUint8(at + 13), view.getUint8(at + 14), view.getUint8(at + 15)],
			trimRGB: [view.getUint8(at + 16), view.getUint8(at + 17), view.getUint8(at + 18)],
			roofRGB: [view.getUint8(at + 19), view.getUint8(at + 20), view.getUint8(at + 21)],
			upperWallRGB: [view.getUint8(at + 22), view.getUint8(at + 23), view.getUint8(at + 24)],
			patternKind: view.getUint8(at + 25),
			zoneSplitDm: view.getUint16(at + 26, true),
			ribbonPitchDm: view.getUint16(at + 28, true),
			ribbonWidthDm: view.getUint16(at + 30, true),
			ribbonSlopePct: view.getInt16(at + 32, true),
			ribbonCycleDm: view.getUint16(at + 34, true),
			ribbonEmissive: view.getUint8(at + 36),
			ribbonMinZM: view.getUint8(at + 37),
		})
	}

	return { recipes, endOffset: at }
}

/**
 * Applies any enabled exact sRGB color overrides from `recipe` onto resolved surface colors.
 */
export function applyRecipeColors(
	recipe: FacadeRecipe,
	colors: {
		wallColor: RecipeRGB
		glassColor: RecipeRGB
		trimColor: RecipeRGB
		roofColor: RecipeRGB
		flatRoofColor: RecipeRGB
	}
): {
	readonly wallColor: RecipeRGB
	readonly glassColor: RecipeRGB
	readonly trimColor: RecipeRGB
	readonly roofColor: RecipeRGB
	readonly flatRoofColor: RecipeRGB
} {
	let { wallColor, glassColor, trimColor, roofColor, flatRoofColor } = colors

	if (recipe.flags & RecipeFlags.WallRGB) {
		wallColor = clampRecipeRGB(recipe.wallRGB)
	}

	if (recipe.flags & RecipeFlags.GlassRGB) {
		glassColor = clampRecipeRGB(recipe.glassRGB)
	}

	if (recipe.flags & RecipeFlags.TrimRGB) {
		trimColor = clampRecipeRGB(recipe.trimRGB)
	}

	if (recipe.flags & RecipeFlags.RoofRGB) {
		const overrideRoof = clampRecipeRGB(recipe.roofRGB)
		roofColor = overrideRoof
		flatRoofColor = overrideRoof
	}

	return { wallColor, glassColor, trimColor, roofColor, flatRoofColor }
}

/**
 * Writes bytes 40..55 of a {@link RECIPE_WALL_STRIDE} GPU instance record.
 */
export function writeRecipeTail(view: DataView, offset: number, recipe: FacadeRecipe, upperRGB: RecipeRGB): void {
	view.setUint8(offset + 40, upperRGB[0])
	view.setUint8(offset + 41, upperRGB[1])
	view.setUint8(offset + 42, upperRGB[2])
	view.setUint8(offset + 43, recipe.ribbonEmissive)
	view.setUint8(offset + 44, recipe.flags)
	view.setUint8(offset + 45, recipe.patternKind)
	view.setUint8(offset + 46, clamp(Math.round(recipe.zoneSplitDm / 10), 0, 255))
	view.setUint8(offset + 47, recipe.ribbonMinZM)
	view.setInt16(offset + 48, clamp(recipe.ribbonPitchDm, INT16_MIN, INT16_MAX), true)
	view.setInt16(offset + 50, clamp(recipe.ribbonWidthDm, INT16_MIN, INT16_MAX), true)
	view.setInt16(offset + 52, clamp(recipe.ribbonSlopePct, INT16_MIN, INT16_MAX), true)
	view.setInt16(offset + 54, clamp(recipe.ribbonCycleDm, INT16_MIN, INT16_MAX), true)
}
