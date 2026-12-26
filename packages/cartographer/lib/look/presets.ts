// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Built-in Look Dev presets for Mailwoman Earth and standalone MapLibre maps.
 */

import { BUILDING_MATERIAL_TONES } from "#base/buildings"
import { GuideMapPalette, GuideMapSky } from "#base/theme"
import {
	type LookBuildingsConfig,
	type LookConfig,
	LookPresetName,
	type LookRoadsConfig,
	LookTemporalMode,
	type LookTransitionsConfig,
} from "#look/types"

/**
 * MapLibre GL JS default vertical field of view in degrees.
 */
export const DEFAULT_VERTICAL_FOV_DEG = 36.87

/**
 * Baseline NW sun azimuth matching `normalize(vec3(-0.45, -0.55, 0.70))` in Earth's shaders.
 */
export const GUIDE_DAY_SUN_AZIMUTH_DEG = 320.7

/**
 * Baseline sun elevation matching `normalize(vec3(-0.45, -0.55, 0.70))` in Earth's shaders.
 */
export const GUIDE_DAY_SUN_ELEVATION_DEG = 44.6

/**
 * Baseline building shading parameters matching Earth's default `guide-day` look.
 */
export const DEFAULT_BUILDINGS_LOOK: Required<LookBuildingsConfig> = {
	lightRamp: {
		midtoneColor: "#d1d6ea",
		wrapBias: 0.52,
		wrapScale: 1.23,
		highlightRolloff: 0,
	},
	roofLighting: {
		shadowColor: "#a8b8e8",
		litColor: "#fff8ed",
		contrast: 1,
	},
	groundAO: {
		strength: 0.75,
		heightMeters: 6.5,
		color: "#d6ddec",
	},
	edgeCrease: {
		strength: 1,
		color: "#a3b3db",
		maxDistanceMeters: 2200,
	},
	glass: {
		skyReflectivity: 0.16,
		skyTintColor: "#d4e4f7",
		sunSpecularStrength: 0.2,
		sunSpecularPower: 48,
		recessShadowStrength: 0.14,
		emissiveColor: "#ffcf87",
		emissiveStrength: 0,
	},
	materialTones: {
		wall: BUILDING_MATERIAL_TONES.wall,
		roof: BUILDING_MATERIAL_TONES.roof,
		glass: BUILDING_MATERIAL_TONES.glass,
		trim: BUILDING_MATERIAL_TONES.trim,
	},
}

/**
 * Baseline road colors and width multipliers matching Earth's default guide-map and asphalt styles.
 */
export const DEFAULT_ROADS_LOOK: Required<LookRoadsConfig> = {
	expressway: { guide: GuideMapPalette.expressway, asphalt: GuideMapPalette.asphaltMajor },
	national: { guide: GuideMapPalette.nationalRoad, asphalt: GuideMapPalette.asphaltMajor },
	prefectural: { guide: GuideMapPalette.prefecturalRoad, asphalt: GuideMapPalette.asphaltMajor },
	local: { guide: GuideMapPalette.road, asphalt: GuideMapPalette.asphaltMinor },
	service: { guide: GuideMapPalette.road, asphalt: GuideMapPalette.asphaltService },
	sidewalkApron: GuideMapPalette.asphaltSidewalk,
	laneMarking: "#ffffff",
	roadEdge: GuideMapPalette.roadEdge,
	bikeLane: GuideMapPalette.asphaltBikeLane,
	overviewWidthScale: 1,
	streetWidthScale: 1,
	casingOpacityScale: 1,
}

/**
 * Baseline zoom and pitch choreography transition ranges matching Earth's default layer curves.
 */
export const DEFAULT_TRANSITIONS_LOOK: {
	readonly zoom: Required<NonNullable<LookTransitionsConfig["zoom"]>>
	readonly pitch: Required<NonNullable<LookTransitionsConfig["pitch"]>>
} = {
	zoom: {
		oceanShelfCrossfade: [4.5, 6],
		isobathFadeIn: [4, 5.5],
		isobathFadeOut: [12.5, 14],
		buildingPop: [11, 12.4],
		buildingOpacity: [11, 14.5],
		buildingMaterialMix: [14.2, 16.8],
		buildingWindowMix: [15.8, 17.6],
		buildingLightsFadeIn: [12.5, 14.5],
		buildingGroundShadow: [14.2, 15.6],
		roadAsphaltCrossfade: [15.75, 16],
		railFadeIn: [11, 12.6],
		treeFadeIn: [15, 15.8],
		treeDensityMid: 15.6,
		treeDensityFull: 16.2,
	},
	pitch: {
		buildingAccordion: {
			flatEndDeg: 8,
			stageOneEndDeg: 22,
			stageOneWeight: 0.22,
			fullDeg: 40,
		},
		treeTrunkExpand: [8, 34],
		horizonHaze: [58, 78],
	},
}

/**
 * Built-in look presets.
 * `guide-day` preserves Earth's existing visual baseline.
 */
export const LOOK_PRESETS: Readonly<Record<LookPresetName, LookConfig>> = {
	[LookPresetName.GuideDay]: {
		version: 1,
		name: LookPresetName.GuideDay,
		temporal: {
			mode: LookTemporalMode.Manual,
			manualAzimuthDeg: GUIDE_DAY_SUN_AZIMUTH_DEG,
			manualElevationDeg: GUIDE_DAY_SUN_ELEVATION_DEG,
		},
		lighting: {
			keyColor: "#fff8f0",
			keyIntensity: 0.85,
			shadowColor: "#a3b3e3",
			shadowIntensity: 0.65,
			groundShadowColor: "#38477a",
			groundShadowAlpha: 0.24,
		},
		atmosphere: {
			skyColor: "#eef1f3",
			horizonColor: "#f6f4ef",
			fogColor: GuideMapPalette.ground,
			skyHorizonBlend: 0.75,
			horizonFogBlend: 0.75,
			fogGroundBlend: 0.1,
			atmosphereBlend: GuideMapSky["atmosphere-blend"],
			hazeColor: "#f6f4ef",
			hazeStrength: 1,
			hazeStartRatio: 0.58,
			verticalFOVDeg: DEFAULT_VERTICAL_FOV_DEG,
		},
		buildings: DEFAULT_BUILDINGS_LOOK,
	},
	[LookPresetName.GoldenHour]: {
		version: 1,
		name: LookPresetName.GoldenHour,
		temporal: {
			mode: LookTemporalMode.Manual,
			manualAzimuthDeg: 288,
			manualElevationDeg: 9.5,
		},
		lighting: {
			keyColor: "#ffbe7a",
			keyIntensity: 1,
			shadowColor: "#5b6d9e",
			shadowIntensity: 0.55,
			groundShadowColor: "#2c3154",
			groundShadowAlpha: 0.34,
		},
		atmosphere: {
			skyColor: "#3a4f7a",
			horizonColor: "#f2a96b",
			fogColor: "#e6b88a",
			skyHorizonBlend: 0.7,
			horizonFogBlend: 0.65,
			fogGroundBlend: 0.18,
			atmosphereBlend: GuideMapSky["atmosphere-blend"],
			hazeColor: "#f2c191",
			hazeStrength: 1.1,
			hazeStartRatio: 0.52,
			verticalFOVDeg: DEFAULT_VERTICAL_FOV_DEG,
		},
		buildings: {
			...DEFAULT_BUILDINGS_LOOK,
			lightRamp: {
				midtoneColor: "#c4968c",
				wrapBias: 0.4,
				wrapScale: 1.15,
				highlightRolloff: 0.45,
			},
			roofLighting: {
				shadowColor: "#6372a3",
				litColor: "#ffd6a3",
				contrast: 1.15,
			},
			glass: {
				...DEFAULT_BUILDINGS_LOOK.glass,
				skyReflectivity: 0.32,
				skyTintColor: "#f5b887",
				sunSpecularStrength: 0.55,
				emissiveStrength: 0.25,
			},
		},
	},
	[LookPresetName.Twilight]: {
		version: 1,
		name: LookPresetName.Twilight,
		temporal: {
			mode: LookTemporalMode.Manual,
			manualAzimuthDeg: 295,
			manualElevationDeg: -4,
		},
		lighting: {
			keyColor: "#8fb6ff",
			keyIntensity: 0.45,
			shadowColor: "#24345c",
			shadowIntensity: 0.4,
			groundShadowColor: "#0e1730",
			groundShadowAlpha: 0.12,
		},
		atmosphere: {
			skyColor: "#101e4a",
			horizonColor: "#385ea8",
			fogColor: "#14244d",
			skyHorizonBlend: 0.85,
			horizonFogBlend: 0.4,
			fogGroundBlend: 0.04,
			atmosphereBlend: GuideMapSky["atmosphere-blend"],
			hazeColor: "#243d78",
			hazeStrength: 0.55,
			hazeStartRatio: 0.65,
			verticalFOVDeg: DEFAULT_VERTICAL_FOV_DEG,
		},
		buildings: {
			...DEFAULT_BUILDINGS_LOOK,
			lightRamp: {
				midtoneColor: "#3c5488",
				wrapBias: 0.35,
				wrapScale: 1.2,
				highlightRolloff: 0.35,
			},
			roofLighting: {
				shadowColor: "#263763",
				litColor: "#698bc9",
				contrast: 1.2,
			},
			groundAO: {
				strength: 0.85,
				heightMeters: 8,
				color: "#1a274a",
			},
			edgeCrease: {
				strength: 0.85,
				color: "#1b2847",
				maxDistanceMeters: 2200,
			},
			glass: {
				...DEFAULT_BUILDINGS_LOOK.glass,
				skyReflectivity: 0.38,
				skyTintColor: "#466db3",
				sunSpecularStrength: 0.1,
				emissiveColor: "#ffd28a",
				emissiveStrength: 0.85,
			},
		},
	},
	[LookPresetName.Overcast]: {
		version: 1,
		name: LookPresetName.Overcast,
		temporal: {
			mode: LookTemporalMode.Manual,
			manualAzimuthDeg: 320,
			manualElevationDeg: 62,
		},
		lighting: {
			keyColor: "#e8edf2",
			keyIntensity: 0.65,
			shadowColor: "#b8c2cf",
			shadowIntensity: 0.78,
			groundShadowColor: "#5b6475",
			groundShadowAlpha: 0.12,
		},
		atmosphere: {
			skyColor: "#cfd7e0",
			horizonColor: "#e2e6ea",
			fogColor: "#dce1e6",
			skyHorizonBlend: 0.65,
			horizonFogBlend: 0.8,
			fogGroundBlend: 0.2,
			atmosphereBlend: GuideMapSky["atmosphere-blend"],
			hazeColor: "#e2e6ea",
			hazeStrength: 1.2,
			hazeStartRatio: 0.5,
			verticalFOVDeg: DEFAULT_VERTICAL_FOV_DEG,
		},
		buildings: {
			...DEFAULT_BUILDINGS_LOOK,
			lightRamp: {
				midtoneColor: "#d4dce6",
				wrapBias: 0.7,
				wrapScale: 1.5,
				highlightRolloff: 0.15,
			},
			roofLighting: {
				shadowColor: "#bcc5d1",
				litColor: "#ebeef2",
				contrast: 0.7,
			},
			glass: {
				...DEFAULT_BUILDINGS_LOOK.glass,
				skyReflectivity: 0.24,
				skyTintColor: "#d8e0ea",
				sunSpecularStrength: 0.05,
				emissiveStrength: 0.05,
			},
		},
	},
}

/**
 * Returns whether a string is a built-in {@link LookPresetName}.
 */
export function isLookPresetName(value: string): value is LookPresetName {
	return Object.values(LookPresetName).includes(value as LookPresetName)
}
