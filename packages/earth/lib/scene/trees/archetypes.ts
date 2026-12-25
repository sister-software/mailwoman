// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Biogeographic foliage classification and palette for Earth's 24 `MWF1` archetypes.
 *
 * Covers 16 tree silhouettes, 4 shrubs/bamboo, and 4 wetland/groundcover forms.
 */

import { TreePalette } from "@mailwoman/cartographer/base/trees"
import { hexToLinearRGB } from "@mailwoman/cartographer/styles/color"

import { FoliageArchetypeID } from "./foliage-pack.ts"

/**
 * Tri-state OSM `leaf_type` value preserved so explicit `broadleaved` trees never turn into conifers.
 */
export type TreeLeafType = "needleleaved" | "broadleaved" | null

/**
 * Non-forest ecological habitats scattered from ESA WorldCover 10 m landcover polygons.
 */
export type FoliageHabitatKind = "mangrove" | "wetland" | "scrub" | "grassland" | "understory"

type Vec3 = readonly [number, number, number]

/**
 * Twelve `#rrggbb` hex strings aligned with {@link TREE_FOLIAGE_PALETTE}.
 */
export const TREE_FOLIAGE_PALETTE_HEX: readonly string[] = [
	TreePalette.crown,
	"#76b25b",
	"#9dcf74",
	"#a8d07c",
	"#b3c96e",
	"#8cb875",
	"#78bc58",
	TreePalette.needleCrown,
	"#53844e",
	"#7aa884",
	"#8da85d",
	"#88b263",
]

/**
 * Human-readable labels for each slot of {@link TREE_FOLIAGE_PALETTE_HEX}.
 */
export const TREE_FOLIAGE_SWATCH_LABELS: readonly string[] = [
	"Temperate 1",
	"Temperate 2",
	"Temperate 3",
	"Temperate 4",
	"Temperate 5",
	"Willow Sage",
	"Tropical Green",
	"Conifer 1",
	"Conifer 2",
	"Eucalyptus Sage",
	"Dryland Olive",
	"Groundcover",
]

/**
 * Twelve high-key botanical foliage tones aligned with {@link TreePalette}.
 *
 * Entries `0..4` cover temperate deciduous greens, `5` willow sage, `6` tropical green,
 * `7..8` conifers, `9` eucalyptus sage, `10` dryland olive, and `11` groundcover.
 */
export const TREE_FOLIAGE_PALETTE: ReadonlyArray<Vec3> = TREE_FOLIAGE_PALETTE_HEX.map((hex) => hexToLinearRGB(hex))

/**
 * Natural horizontal diameter-to-height ratio per archetype baked from the 24 designer GLBs.
 */
export const ARCHETYPE_NATURAL_ASPECT: Readonly<Record<FoliageArchetypeID, number>> = {
	[FoliageArchetypeID.Bamboo]: 0.39,
	[FoliageArchetypeID.Cypress]: 0.24,
	[FoliageArchetypeID.DrylandEvergreen]: 0.54,
	[FoliageArchetypeID.FanPalm]: 0.39,
	[FoliageArchetypeID.FeatherPalm]: 0.95,
	[FoliageArchetypeID.Fern]: 0.95,
	[FoliageArchetypeID.HeathMat]: 2.11,
	[FoliageArchetypeID.Larch]: 0.58,
	[FoliageArchetypeID.Mangrove]: 0.89,
	[FoliageArchetypeID.OpenEucalypt]: 0.7,
	[FoliageArchetypeID.OpenPine]: 0.63,
	[FoliageArchetypeID.RainforestEmergent]: 1,
	[FoliageArchetypeID.ReedClump]: 0.89,
	[FoliageArchetypeID.RoundedBroadleaf]: 1.02,
	[FoliageArchetypeID.RoundedShrub]: 1.3,
	[FoliageArchetypeID.SavannahUmbrella]: 1.9,
	[FoliageArchetypeID.ShortTussock]: 2.51,
	[FoliageArchetypeID.Spruce]: 0.6,
	[FoliageArchetypeID.TallBunchgrass]: 0.73,
	[FoliageArchetypeID.ThornScrub]: 2.15,
	[FoliageArchetypeID.TropicalBroadleaf]: 0.76,
	[FoliageArchetypeID.UprightDeciduous]: 0.34,
	[FoliageArchetypeID.VaseBroadleaf]: 0.74,
	[FoliageArchetypeID.WeepingBroadleaf]: 0.92,
}

const SLENDER_ARCHETYPE_IDS: ReadonlySet<FoliageArchetypeID> = new Set([
	FoliageArchetypeID.Bamboo,
	FoliageArchetypeID.Cypress,
	FoliageArchetypeID.FanPalm,
	FoliageArchetypeID.UprightDeciduous,
])

type BiomeRegion =
	| "boreal"
	| "cool-temperate"
	| "temperate-deciduous"
	| "mediterranean"
	| "australia"
	| "east-asia"
	| "tropical-savanna"
	| "humid-tropics"

interface GeoBox {
	readonly minLon: number
	readonly maxLon: number
	readonly minLat: number
	readonly maxLat: number
}

interface BiomeBox extends GeoBox {
	readonly region: BiomeRegion
}

interface WeightedPick {
	readonly threshold: number
	readonly archetype: FoliageArchetypeID
	readonly paletteIndex: number
	readonly altPaletteIndex?: number
}

const BIOME_BOXES: readonly BiomeBox[] = [
	// Australia & Tasmania.
	{ region: "australia", minLon: 112, maxLon: 155, minLat: -44, maxLat: -10 },
	// Mediterranean basin, California/Baja, central Chile, and southwestern South Africa.
	{ region: "mediterranean", minLon: -10, maxLon: 40, minLat: 30, maxLat: 44.5 },
	{ region: "mediterranean", minLon: -124.5, maxLon: -114, minLat: 31, maxLat: 40.5 },
	{ region: "mediterranean", minLon: -74, maxLon: -69.5, minLat: -39, maxLat: -30 },
	{ region: "mediterranean", minLon: 17.5, maxLon: 26, minLat: -35, maxLat: -31 },
	// Humid East Asia (Japan, Korea, eastern China, Taiwan).
	{ region: "east-asia", minLon: 100, maxLon: 146, minLat: 21, maxLat: 41 },
]

const SAVANNA_BOXES: readonly GeoBox[] = [
	{ minLon: -18, maxLon: 52, minLat: 6, maxLat: 20 },
	{ minLon: 12, maxLon: 52, minLat: -26, maxLat: -4 },
	{ minLon: -56, maxLon: -38, minLat: -22, maxLat: -6 },
]

const COOL_MARITIME_HEATH_BOX: GeoBox = { minLon: -12, maxLon: 28, minLat: 48, maxLat: 90 }

const BOREAL_MIN_LATITUDE = 55
const COOL_TEMPERATE_MIN_LATITUDE = 44
const SUBTROPICAL_MAX_LATITUDE = 30
const CONIFER_CYPRESS_ASPECT = 2.7
const BOREAL_CONIFER_SHARE = 0.78
const COOL_TEMPERATE_CONIFER_SHARE = 0.28
const COOL_TEMPERATE_FOREST_CONIFER_SHARE = 0.62
const TROPICAL_PALM_SHARE = 0.24
const FOREST_TROPICAL_PALM_SHARE = 0.06
const WATER_WILLOW_TEMPERATE_SHARE = 0.42
const WATER_WILLOW_TROPICAL_SHARE = 0.34
const EAST_ASIA_BAMBOO_SHARE = 0.14
const PACIFIC_BAMBOO_SHARE = 0.12
const PACIFIC_ASIA_EAST_LON = 90
const PACIFIC_ASIA_WEST_LON = -145
const EMERGENT_MIN_HEIGHT_METERS = 20
const EMERGENT_SHARE = 0.48
const FEATHER_PALM_SHARE = 0.58
const HEATH_BOREAL_SHARE = 0.65
const HEATH_MARITIME_SHARE = 0.65
const THORN_SCRUB_SHARE = 0.58
const SHORT_TUSSOCK_SHARE = 0.45
const ALT_PALETTE_SPLIT = 0.5
const DEFAULT_SIZE_EPSILON = 0.25
const MAX_ASPECT_STRETCH = 1.45
const MIN_ASPECT_SQUASH = 0.65
const DEFAULT_OSM_HEIGHT_METERS = 8
const DEFAULT_OSM_CROWN_METERS = 5

const MED_CONIFER_PICKS: readonly WeightedPick[] = [
	{ threshold: 0.36, archetype: FoliageArchetypeID.Cypress, paletteIndex: 8 },
	{ threshold: 0.72, archetype: FoliageArchetypeID.DrylandEvergreen, paletteIndex: 10 },
	{ threshold: 1.01, archetype: FoliageArchetypeID.OpenPine, paletteIndex: 7 },
]

const BOREAL_CONIFER_PICKS: readonly WeightedPick[] = [
	{ threshold: 0.48, archetype: FoliageArchetypeID.Spruce, paletteIndex: 7 },
	{ threshold: 0.78, archetype: FoliageArchetypeID.Larch, paletteIndex: 4 },
	{ threshold: 1.01, archetype: FoliageArchetypeID.OpenPine, paletteIndex: 8 },
]

const TEMPERATE_CONIFER_PICKS: readonly WeightedPick[] = [
	{ threshold: 0.44, archetype: FoliageArchetypeID.Spruce, paletteIndex: 7 },
	{ threshold: 0.76, archetype: FoliageArchetypeID.OpenPine, paletteIndex: 8 },
	{ threshold: 0.9, archetype: FoliageArchetypeID.Larch, paletteIndex: 7 },
	{ threshold: 1.01, archetype: FoliageArchetypeID.Cypress, paletteIndex: 8 },
]

const MED_BROADLEAF_PICKS: readonly WeightedPick[] = [
	{ threshold: 0.32, archetype: FoliageArchetypeID.DrylandEvergreen, paletteIndex: 10 },
	{ threshold: 0.52, archetype: FoliageArchetypeID.OpenEucalypt, paletteIndex: 9 },
	{ threshold: 0.74, archetype: FoliageArchetypeID.RoundedBroadleaf, paletteIndex: 1 },
	{ threshold: 0.9, archetype: FoliageArchetypeID.VaseBroadleaf, paletteIndex: 2 },
	{ threshold: 1.01, archetype: FoliageArchetypeID.FanPalm, paletteIndex: 6 },
]

const AUSTRALIA_BROADLEAF_PICKS: readonly WeightedPick[] = [
	{ threshold: 0.56, archetype: FoliageArchetypeID.OpenEucalypt, paletteIndex: 9 },
	{ threshold: 0.78, archetype: FoliageArchetypeID.DrylandEvergreen, paletteIndex: 10 },
	{ threshold: 0.9, archetype: FoliageArchetypeID.RoundedBroadleaf, paletteIndex: 1 },
	{ threshold: 1.01, archetype: FoliageArchetypeID.VaseBroadleaf, paletteIndex: 2 },
]

const TEMPERATE_BROADLEAF_PICKS: readonly WeightedPick[] = [
	{ threshold: 0.38, archetype: FoliageArchetypeID.RoundedBroadleaf, paletteIndex: 0, altPaletteIndex: 2 },
	{ threshold: 0.72, archetype: FoliageArchetypeID.VaseBroadleaf, paletteIndex: 1, altPaletteIndex: 3 },
	{ threshold: 0.9, archetype: FoliageArchetypeID.UprightDeciduous, paletteIndex: 4, altPaletteIndex: 3 },
	{ threshold: 1.01, archetype: FoliageArchetypeID.WeepingBroadleaf, paletteIndex: 5 },
]

const SAVANNA_TREE_PICKS: readonly WeightedPick[] = [
	{ threshold: 0.55, archetype: FoliageArchetypeID.SavannahUmbrella, paletteIndex: 10 },
	{ threshold: 0.8, archetype: FoliageArchetypeID.DrylandEvergreen, paletteIndex: 10 },
	{ threshold: 1.01, archetype: FoliageArchetypeID.TropicalBroadleaf, paletteIndex: 1 },
]

const HUMID_TROPICAL_PICKS: readonly WeightedPick[] = [
	{ threshold: 0.64, archetype: FoliageArchetypeID.TropicalBroadleaf, paletteIndex: 6, altPaletteIndex: 0 },
	{ threshold: 0.86, archetype: FoliageArchetypeID.RoundedBroadleaf, paletteIndex: 2 },
	{ threshold: 1.01, archetype: FoliageArchetypeID.VaseBroadleaf, paletteIndex: 1 },
]

function inGeoBox(longitude: number, latitude: number, box: GeoBox): boolean {
	return longitude >= box.minLon && longitude <= box.maxLon && latitude >= box.minLat && latitude <= box.maxLat
}

function pickWeighted(
	table: readonly WeightedPick[],
	u: number,
	uAlt: number
): { readonly archetype: FoliageArchetypeID; readonly paletteIndex: number } {
	for (const entry of table) {
		if (u < entry.threshold) {
			const paletteIndex =
				entry.altPaletteIndex != null && uAlt >= ALT_PALETTE_SPLIT ? entry.altPaletteIndex : entry.paletteIndex

			return { archetype: entry.archetype, paletteIndex }
		}
	}

	const fallback = table.at(-1)!

	return { archetype: fallback.archetype, paletteIndex: fallback.paletteIndex }
}

/**
 * Maps WGS84 coordinates into a broad biogeographic foliage zone for species routing.
 */
function resolveBiomeRegion(longitude: number, latitude: number): BiomeRegion {
	const absLat = Math.abs(latitude)

	if (absLat >= BOREAL_MIN_LATITUDE) return "boreal"

	for (const box of BIOME_BOXES) {
		if (inGeoBox(longitude, latitude, box)) return box.region
	}

	if (absLat < SUBTROPICAL_MAX_LATITUDE) {
		for (const box of SAVANNA_BOXES) {
			if (inGeoBox(longitude, latitude, box)) return "tropical-savanna"
		}

		return "humid-tropics"
	}

	if (absLat >= COOL_TEMPERATE_MIN_LATITUDE) return "cool-temperate"

	return "temperate-deciduous"
}

/**
 * Fast deterministic 32-bit hash for a quantized geographic coordinate.
 */
function hashTreePosition(longitude: number, latitude: number): number {
	let h = Math.imul(Math.round(longitude * 1e6), 0x27_d4_eb_2d) ^ Math.imul(Math.round(latitude * 1e6), 0x16_56_67_b1)
	h ^= h >>> 15
	h = Math.imul(h, 0x85_eb_ca_6b)
	h ^= h >>> 13
	h = Math.imul(h, 0xc2_b2_ae_35)

	return (h ^ (h >>> 16)) >>> 0
}

function pickConifer(
	region: BiomeRegion,
	aspect: number,
	u1: number,
	u0: number
): { readonly archetype: FoliageArchetypeID; readonly paletteIndex: number } {
	if (aspect >= CONIFER_CYPRESS_ASPECT) {
		return { archetype: FoliageArchetypeID.Cypress, paletteIndex: 8 }
	}

	if (region === "mediterranean") return pickWeighted(MED_CONIFER_PICKS, u1, u0)

	if (region === "boreal") return pickWeighted(BOREAL_CONIFER_PICKS, u1, u0)

	return pickWeighted(TEMPERATE_CONIFER_PICKS, u1, u0)
}

function pickTemperateBroadleaf(
	region: BiomeRegion,
	nearWater: boolean,
	u0: number,
	u1: number
): { readonly archetype: FoliageArchetypeID; readonly paletteIndex: number } {
	if (nearWater && u0 < WATER_WILLOW_TEMPERATE_SHARE) {
		return { archetype: FoliageArchetypeID.WeepingBroadleaf, paletteIndex: 5 }
	}

	if (region === "east-asia" && u0 < EAST_ASIA_BAMBOO_SHARE) {
		return { archetype: FoliageArchetypeID.Bamboo, paletteIndex: 6 }
	}

	if (region === "mediterranean") return pickWeighted(MED_BROADLEAF_PICKS, u1, u0)

	if (region === "australia") return pickWeighted(AUSTRALIA_BROADLEAF_PICKS, u1, u0)

	return pickWeighted(TEMPERATE_BROADLEAF_PICKS, u1, u0)
}

function pickTropicalOrSavanna(
	region: BiomeRegion,
	height: number,
	isForest: boolean,
	nearWater: boolean,
	longitude: number,
	u0: number,
	u1: number
): { readonly archetype: FoliageArchetypeID; readonly paletteIndex: number } {
	const palmShare = isForest ? FOREST_TROPICAL_PALM_SHARE : TROPICAL_PALM_SHARE

	if (u0 < palmShare) {
		return {
			archetype: u1 < FEATHER_PALM_SHARE ? FoliageArchetypeID.FeatherPalm : FoliageArchetypeID.FanPalm,
			paletteIndex: 6,
		}
	}

	if (region === "tropical-savanna") return pickWeighted(SAVANNA_TREE_PICKS, u1, u0)

	if (nearWater && u0 < WATER_WILLOW_TROPICAL_SHARE) {
		return { archetype: FoliageArchetypeID.WeepingBroadleaf, paletteIndex: 5 }
	}

	const inPacificOrAsia = longitude >= PACIFIC_ASIA_EAST_LON || longitude <= PACIFIC_ASIA_WEST_LON

	if (inPacificOrAsia && u1 < PACIFIC_BAMBOO_SHARE) {
		return { archetype: FoliageArchetypeID.Bamboo, paletteIndex: 6 }
	}

	if (height >= EMERGENT_MIN_HEIGHT_METERS && u1 < EMERGENT_SHARE) {
		return { archetype: FoliageArchetypeID.RainforestEmergent, paletteIndex: u0 < ALT_PALETTE_SPLIT ? 6 : 1 }
	}

	return pickWeighted(HUMID_TROPICAL_PICKS, u1, u0)
}

/**
 * Assigns a foliage archetype, palette tone, and scale adjustment to one tree instance.
 *
 * Uses coordinates, measured dimensions, OSM `leaf_type`, and proximity to water.
 */
export function classifyTreeInstance(
	longitude: number,
	latitude: number,
	height: number,
	crownDiameter: number,
	leafType: TreeLeafType,
	isForest = false,
	preserveMeasuredSize = false,
	nearWater = false
): {
	readonly archetype: FoliageArchetypeID
	readonly paletteIndex: number
	readonly yawRadians: number
	readonly shadeJitter: number
	readonly heightScale: number
	readonly crownScale: number
} {
	const hash = hashTreePosition(longitude, latitude)
	const region = resolveBiomeRegion(longitude, latitude)
	const aspect = height / Math.max(crownDiameter, 0.5)
	const u0 = (hash & 0xff) / 255
	const u1 = ((hash >>> 8) & 0xff) / 255
	const u2 = ((hash >>> 16) & 0xff) / 255
	const u3 = ((hash >>> 24) & 0xff) / 255

	const explicitConifer = leafType === "needleleaved"
	const untagged = leafType === null

	const coolConiferShare = isForest ? COOL_TEMPERATE_FOREST_CONIFER_SHARE : COOL_TEMPERATE_CONIFER_SHARE

	const climateConifer =
		untagged &&
		((region === "boreal" && u0 < BOREAL_CONIFER_SHARE) || (region === "cool-temperate" && u0 < coolConiferShare))

	let picked: { readonly archetype: FoliageArchetypeID; readonly paletteIndex: number }

	if (explicitConifer || climateConifer) {
		picked = pickConifer(region, aspect, u1, u0)
	} else if (region === "humid-tropics" || region === "tropical-savanna") {
		picked = pickTropicalOrSavanna(region, height, isForest, nearWater, longitude, u0, u1)
	} else {
		picked = pickTemperateBroadleaf(region, nearWater, u0, u1)
	}

	// OSM trees without explicit height/crown tags arrive at exact 8 m × 5 m defaults.
	const isDefaultSize =
		!isForest &&
		!preserveMeasuredSize &&
		Math.abs(height - DEFAULT_OSM_HEIGHT_METERS) < DEFAULT_SIZE_EPSILON &&
		Math.abs(crownDiameter - DEFAULT_OSM_CROWN_METERS) < DEFAULT_SIZE_EPSILON

	const heightScale = isDefaultSize ? 1.05 + u1 * 0.55 : 1
	let crownScale = isDefaultSize ? 1.08 + u2 * 0.48 : 1

	// Respect slender archetypes' natural proportions inside dense forest scatter grids.
	const naturalAspect = ARCHETYPE_NATURAL_ASPECT[picked.archetype]
	const targetCrown = height * heightScale * naturalAspect

	if (SLENDER_ARCHETYPE_IDS.has(picked.archetype)) {
		const maxNaturalCrown = targetCrown * MAX_ASPECT_STRETCH
		const rawCrown = crownDiameter * crownScale

		if (rawCrown > maxNaturalCrown && crownDiameter > 0) {
			crownScale = maxNaturalCrown / crownDiameter
		}
	} else if (isForest && !preserveMeasuredSize) {
		const rawCrown = crownDiameter * crownScale
		const clamped = Math.max(targetCrown * MIN_ASPECT_SQUASH, Math.min(targetCrown * MAX_ASPECT_STRETCH, rawCrown))
		crownScale = clamped / Math.max(crownDiameter, 0.5)
	}

	return {
		archetype: picked.archetype,
		paletteIndex: picked.paletteIndex,
		yawRadians: u2 * Math.PI * 2,
		shadeJitter: 0.91 + u3 * 0.18,
		heightScale,
		crownScale,
	}
}

/**
 * Classifies one non-forest WorldCover habitat point into a designer foliage archetype and size.
 */
export function classifyHabitatFoliage(
	habitat: FoliageHabitatKind,
	longitude: number,
	latitude: number
): {
	readonly archetype: FoliageArchetypeID
	readonly paletteIndex: number
	readonly height: number
	readonly crown: number
	readonly yawRadians: number
	readonly shadeJitter: number
} {
	const hash = hashTreePosition(longitude, latitude)
	const region = resolveBiomeRegion(longitude, latitude)
	const u0 = (hash & 0xff) / 255
	const u1 = ((hash >>> 8) & 0xff) / 255
	const u2 = ((hash >>> 16) & 0xff) / 255
	const u3 = ((hash >>> 24) & 0xff) / 255

	let archetype: FoliageArchetypeID
	let paletteIndex: number
	let height: number

	if (habitat === "mangrove") {
		archetype = FoliageArchetypeID.Mangrove
		paletteIndex = u0 < ALT_PALETTE_SPLIT ? 6 : 7
		height = 8.5 + u1 * 6
	} else if (habitat === "wetland") {
		archetype = u0 < SHORT_TUSSOCK_SHARE ? FoliageArchetypeID.TallBunchgrass : FoliageArchetypeID.ReedClump
		paletteIndex = 11
		height = 2.2 + u1 * 1.8
	} else if (habitat === "understory") {
		archetype = FoliageArchetypeID.Fern
		paletteIndex = u0 < ALT_PALETTE_SPLIT ? 1 : 6
		height = 2.1 + u1 * 1.5
	} else if (habitat === "grassland") {
		const coolOrDry = region === "boreal" || region === "cool-temperate" || region === "mediterranean"

		archetype =
			coolOrDry || u0 < SHORT_TUSSOCK_SHARE ? FoliageArchetypeID.ShortTussock : FoliageArchetypeID.TallBunchgrass

		paletteIndex = coolOrDry ? 10 : 11
		height = 1.8 + u1 * 1.3
	} else {
		// Assign heather in cool maritime/boreal zones, thorn scrub in dry zones, and rounded shrubs elsewhere.
		const coolMaritime = inGeoBox(longitude, Math.abs(latitude), COOL_MARITIME_HEATH_BOX)

		if (coolMaritime || (region === "boreal" && u0 < HEATH_BOREAL_SHARE)) {
			archetype =
				u1 < HEATH_MARITIME_SHARE
					? FoliageArchetypeID.HeathMat
					: u0 < SHORT_TUSSOCK_SHARE
						? FoliageArchetypeID.ShortTussock
						: FoliageArchetypeID.RoundedShrub

			paletteIndex = 11
			height = archetype === FoliageArchetypeID.RoundedShrub ? 2.2 + u1 * 1.8 : 1.6 + u1 * 1.2
		} else if (region === "mediterranean" || region === "tropical-savanna" || region === "australia") {
			archetype =
				u0 < THORN_SCRUB_SHARE
					? FoliageArchetypeID.ThornScrub
					: u1 < SHORT_TUSSOCK_SHARE
						? FoliageArchetypeID.TallBunchgrass
						: FoliageArchetypeID.RoundedShrub

			paletteIndex = 10
			height = 1.9 + u1 * 1.9
		} else {
			archetype = FoliageArchetypeID.RoundedShrub
			paletteIndex = u0 < ALT_PALETTE_SPLIT ? 11 : 1
			height = 2 + u1 * 1.8
		}
	}

	const crownScale = habitat === "mangrove" ? 1.15 : 1
	const crown = height * ARCHETYPE_NATURAL_ASPECT[archetype] * crownScale * (0.88 + u2 * 0.24)

	return {
		archetype,
		paletteIndex,
		height,
		crown,
		yawRadians: u2 * Math.PI * 2,
		shadeJitter: 0.91 + u3 * 0.18,
	}
}
