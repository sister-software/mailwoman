// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Built-in Look Dev presets for Mailwoman Earth and standalone MapLibre maps.
 */

import { GuideMapPalette, GuideMapSky } from "#base/theme"
import { type LookConfig, LookPresetName, LookTemporalMode } from "#look/types"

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
	},
}

/**
 * Returns whether a string is a built-in {@link LookPresetName}.
 */
export function isLookPresetName(value: string): value is LookPresetName {
	return Object.values(LookPresetName).includes(value as LookPresetName)
}
