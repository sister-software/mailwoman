// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure TypeScript contracts for Earth's unified Look Dev configuration and resolved lighting.
 */

import type { HighKeyToneOptions, LinearRGB } from "#styles/color"

/**
 * Solar positioning mode for a look configuration.
 */
export const LookTemporalMode = {
	Clock: "clock",
	Manual: "manual",
} as const

export type LookTemporalMode = (typeof LookTemporalMode)[keyof typeof LookTemporalMode]

/**
 * Built-in look preset keys shipped by `@mailwoman/cartographer/look`.
 */
export const LookPresetName = {
	GuideDay: "guide-day",
	GoldenHour: "golden-hour",
	Twilight: "twilight",
	Overcast: "overcast",
} as const

export type LookPresetName = (typeof LookPresetName)[keyof typeof LookPresetName]

/**
 * Solar date/time or manual sun-angle configuration.
 */
export interface LookTemporalConfig {
	readonly mode: LookTemporalMode
	/**
	 * ISO-8601 timestamp evaluated at the viewport center when `mode` is `"clock"`.
	 */
	readonly isoDateTime?: string
	/**
	 * Compass azimuth in degrees clockwise from north (`0` = north, `90` = east, `270` = west)
	 * used when `mode` is `"manual"`.
	 */
	readonly manualAzimuthDeg?: number
	/**
	 * Solar altitude above the horizon in degrees (`-90` to `90`) used when `mode` is `"manual"`.
	 */
	readonly manualElevationDeg?: number
}

/**
 * Shared scene lighting colors and intensities consumed across buildings, trees, and terrain.
 */
export interface LookLightingConfig {
	readonly keyColor: string
	readonly keyIntensity: number
	readonly shadowColor: string
	readonly shadowIntensity: number
	readonly groundShadowColor: string
	readonly groundShadowAlpha: number
}

/**
 * Sky gradient, regional terrain fog, high-pitch horizon haze, and camera FOV settings.
 */
export interface LookAtmosphereConfig {
	readonly skyColor: string
	readonly horizonColor: string
	readonly fogColor: string
	readonly skyHorizonBlend: number
	readonly horizonFogBlend: number
	readonly fogGroundBlend: number
	/**
	 * Optional MapLibre `sky["atmosphere-blend"]` scalar or expression preserved across `map.setSky` updates.
	 */
	readonly atmosphereBlend?: unknown
	readonly hazeColor: string
	readonly hazeStrength: number
	readonly hazeStartRatio: number
	readonly verticalFOVDeg: number
}

/**
 * Building-specific shading parameters consumed by `CompactBuildingsLayer` (#4155).
 */
export interface LookBuildingsConfig {
	readonly lightRamp?: {
		readonly midtoneColor: string
		readonly wrapBias: number
		readonly wrapScale: number
		readonly highlightRolloff: number
	}
	readonly roofLighting?: {
		readonly shadowColor: string
		readonly litColor: string
		readonly contrast: number
	}
	readonly groundAO?: {
		readonly strength: number
		readonly heightMeters: number
		readonly color: string
	}
	readonly edgeCrease?: {
		readonly strength: number
		readonly color: string
		readonly maxDistanceMeters: number
	}
	readonly glass?: {
		readonly skyReflectivity: number
		readonly skyTintColor: string
		readonly sunSpecularStrength: number
		readonly sunSpecularPower: number
		readonly recessShadowStrength: number
		readonly emissiveColor: string
		readonly emissiveStrength: number
	}
	readonly materialTones?: Partial<Record<"wall" | "roof" | "glass" | "trim", HighKeyToneOptions>>
}

/**
 * Foliage palette and shading parameters consumed by `InstancedTreesLayer` (#4156).
 */
export interface LookFoliageConfig {
	readonly palette?: readonly string[]
	readonly densityScale?: number
	readonly skyFillLow?: string
	readonly skyFillHigh?: string
	readonly sunKeyColor?: string
}

/**
 * Guide-map and street-asphalt color pair for one road tier (#4157).
 */
export interface LookRoadColorPair {
	readonly guide: string
	readonly asphalt: string
}

/**
 * Road palette and width multipliers (#4157).
 */
export interface LookRoadsConfig {
	readonly expressway?: LookRoadColorPair
	readonly national?: LookRoadColorPair
	readonly prefectural?: LookRoadColorPair
	readonly local?: LookRoadColorPair
	readonly service?: LookRoadColorPair
	readonly sidewalkApron?: string
	readonly laneMarking?: string
	readonly roadEdge?: string
	readonly bikeLane?: string
	readonly overviewWidthScale?: number
	readonly streetWidthScale?: number
	readonly casingOpacityScale?: number
}

/**
 * Two-stage pitch-accordion curve matching `packages/earth/lib/scene/vector-buildings/occlusion.ts`.
 */
export interface PitchAccordionCurve {
	readonly flatEndDeg: number
	readonly stageOneEndDeg: number
	readonly stageOneWeight: number
	readonly fullDeg: number
}

/**
 * Zoom and pitch choreography transition stops (#4157).
 */
export interface LookTransitionsConfig {
	readonly zoom?: {
		readonly oceanShelfCrossfade?: readonly [number, number]
		readonly isobathFadeIn?: readonly [number, number]
		readonly isobathFadeOut?: readonly [number, number]
		readonly buildingPop?: readonly [number, number]
		readonly buildingOpacity?: readonly [number, number]
		readonly buildingMaterialMix?: readonly [number, number]
		readonly buildingWindowMix?: readonly [number, number]
		readonly buildingLightsFadeIn?: readonly [number, number]
		readonly buildingGroundShadow?: readonly [number, number]
		readonly roadAsphaltCrossfade?: readonly [number, number]
		readonly railFadeIn?: readonly [number, number]
		readonly treeFadeIn?: readonly [number, number]
		readonly treeDensityMid?: number
		readonly treeDensityFull?: number
	}
	readonly pitch?: {
		readonly buildingAccordion?: PitchAccordionCurve
		readonly treeTrunkExpand?: readonly [number, number]
		readonly horizonHaze?: readonly [number, number]
	}
}

/**
 * Serializable version 1 Look Dev configuration shared by MapLibre controls,
 * Earth WebGL2 shaders, and Blender scene exports.
 */
export interface LookConfig {
	readonly version: 1
	readonly name: string
	readonly temporal: LookTemporalConfig
	readonly lighting: LookLightingConfig
	readonly atmosphere: LookAtmosphereConfig
	readonly buildings?: LookBuildingsConfig
	readonly foliage?: LookFoliageConfig
	readonly roads?: LookRoadsConfig
	readonly transitions?: LookTransitionsConfig
}

/**
 * Partial update patch accepted by `SceneLookStore.update`.
 */
export interface LookConfigPatch {
	readonly name?: string
	readonly temporal?: Partial<LookTemporalConfig>
	readonly lighting?: Partial<LookLightingConfig>
	readonly atmosphere?: Partial<LookAtmosphereConfig>
	readonly buildings?: LookBuildingsConfig
	readonly foliage?: LookFoliageConfig
	readonly roads?: LookRoadsConfig
	readonly transitions?: LookTransitionsConfig
}

/**
 * Computed solar angles and coordinate-space vectors for one instant and location.
 */
export interface SolarState {
	/**
	 * Solar azimuth in degrees clockwise from north (`[0, 360)`).
	 */
	readonly azimuthDeg: number
	/**
	 * Solar elevation angle above the horizon in degrees (`[-90, 90]`).
	 */
	readonly elevationDeg: number
	/**
	 * Unit vector pointing toward the sun in Web Mercator tile space (`+x` east, `+y` south, `+z` up).
	 */
	readonly sunDirMercator: readonly [number, number, number]
	/**
	 * Unit vector pointing toward the sun in local tree space (`+x` east, `+y` north, `+z` up).
	 */
	readonly sunDirTree: readonly [number, number, number]
	/**
	 * Horizontal shadow projection vector in Mercator tile space (`+x` east, `+y` south),
	 * scaled so default NW daylight matches `vec2(0.36, 0.44)`.
	 */
	readonly shadowDirMercator: readonly [number, number]
	/**
	 * Smooth shadow visibility factor in `[0, 1]` that fades to zero as the sun drops below the horizon.
	 */
	readonly shadowVisibility: number
	/**
	 * Clamped MapLibre hillshade illumination altitude in `[0, 90]`.
	 */
	readonly hillshadeAltitudeDeg: number
	/**
	 * Smooth hillshade illumination weight in `[0, 1]` fading to zero below the horizon.
	 */
	readonly hillshadeWeight: number
	/**
	 * MapLibre directional light position tuple `[radial, azimuthal, polar]` for `anchor: "map"`.
	 */
	readonly mapLibreLightPosition: readonly [number, number, number]
}

/**
 * Resolved frame-ready lighting and atmosphere values derived from the active `LookConfig`.
 */
export interface ResolvedSceneLook {
	readonly config: LookConfig
	readonly center: { readonly lat: number; readonly lon: number }
	readonly solar: SolarState
	readonly hazeRGB: LinearRGB
	readonly keyRGB: LinearRGB
	readonly shadowRGB: LinearRGB
	readonly groundShadowRGB: LinearRGB
}
