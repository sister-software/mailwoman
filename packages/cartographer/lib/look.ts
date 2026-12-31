// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Public entry point for `@mailwoman/cartographer/look`.
 *
 * Keeps `zod` validation isolated in `@mailwoman/cartographer/look/schema`
 * so browser apps can load `SceneLookStore` and presets without bundling `zod`.
 */

export {
	DEFAULT_BUILDINGS_LOOK,
	DEFAULT_ROADS_LOOK,
	DEFAULT_TRANSITIONS_LOOK,
	DEFAULT_VERTICAL_FOV_DEG,
	GUIDE_DAY_SUN_AZIMUTH_DEG,
	GUIDE_DAY_SUN_ELEVATION_DEG,
	isLookPresetName,
	LOOK_PRESETS,
} from "#look/presets"

export { computeSolarPosition, solarStateFromAngles } from "#look/solar"
export { type SceneLookListener, SceneLookStore } from "#look/store"

export {
	type LookAtmosphereConfig,
	type LookBuildingsConfig,
	type LookConfig,
	type LookConfigPatch,
	type LookFoliageConfig,
	type LookLightingConfig,
	LookPresetName,
	type LookRoadColorPair,
	type LookRoadsConfig,
	type LookTemporalConfig,
	LookTemporalMode,
	type LookTransitionsConfig,
	type PitchAccordionCurve,
	type ResolvedSceneLook,
	type SolarState,
} from "#look/types"
