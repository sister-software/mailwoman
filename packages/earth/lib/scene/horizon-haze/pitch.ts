// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Dynamic zoom-dependent pitch ceiling and unified camera-aware horizon geometry.
 *
 * Aligns ground mist, building culling, and tree culling with MapLibre's Mercator horizon
 * and `farZ` clipping plane across camera pitch, vertical field of view, zoom, and elevation.
 */

import { clamp, smoothstep } from "@mailwoman/core/math/numeric"
import { mercatorMetersPerWorldUnit } from "@mailwoman/spatial/projection/web-mercator"

/**
 * Standard maximum camera pitch in degrees for globe and regional 3D terrain views.
 */
export const BASE_MAX_PITCH_DEGREES = 60

/**
 * Minimum sustained 3D pitch angle in degrees.
 *
 * Pitches settling inside `(0°, 30°)` snap up to `30°` when tilting upward or down to `0°`
 * when dropping below `30°`, avoiding awkward shallow-angle phases.
 */
const MIN_THREE_D_PITCH_DEGREES = 30

/**
 * Expanded maximum camera pitch in degrees unlocked at street zoom (`z >= 16`).
 */
export const STREET_MAX_PITCH_DEGREES = 80

/**
 * Lowest map zoom at which the flat-ground horizon mist pass takes over from terrain fog.
 */
export const HORIZON_HAZE_MIN_ZOOM = 13.5

const PITCH_RAMP_START_ZOOM = 14
const PITCH_RAMP_END_ZOOM = 16
const PITCH_SNAP_LOWER_EPSILON_DEG = 0.5
const PITCH_SNAP_UPPER_EPSILON_DEG = 0.25
const PITCH_SNAP_ENGAGE_DELTA_DEG = 1
const DEG_TO_RAD = Math.PI / 180

/**
 * Matches MapLibre 6's 89.25° Mercator horizon limit and 0.85 tangent factor.
 */
const MAPLIBRE_MAX_HORIZON_ANGLE_DEG = 89.25
const MAPLIBRE_HORIZON_TAN_SCALE = 0.85

const HORIZON_FLAT_PITCH_CUTOFF_DEG = 8
const HORIZON_FOG_FULL_ZOOM = 14.2
const HORIZON_FOG_NDC_CUTOFF = 1.75
const HORIZON_FOG_FULL_NDC = 1.15
const HORIZON_PERF_CAP_START_NDC = 1.45
const HORIZON_PERF_CAP_FULL_NDC = 1
const HORIZON_CLIP_SAFETY_RATIO = 0.9
const HORIZON_START_RATIO_SCALE = 0.45
const MIN_FAR_Z_SIN_PITCH = 1e-3
const MIN_FOG_STRENGTH = 0.004
const FULL_FOG_STRENGTH_THRESHOLD = 0.95
const FOG_COMPLETION_CULL_RATIO = 0.98
const FOG_FADE_START_RATIO = 0.94
const BUILDING_DISSOLVE_START_RATIO = 0.72
const TREE_DISSOLVE_START_RATIO = 0.68
const DEFAULT_VERTICAL_FOV_DEG = 36.87
const STREET_BUILDING_PERF_CAP_METERS = 4500
const STREET_TREE_PERF_CAP_METERS = 3200
const MID_ZOOM_TREE_CULL_ZOOM = 14.8
const MID_ZOOM_TREE_RADIUS_METERS = 4200
const COARSE_SKYLINE_HORIZON_NDC = 1.35

interface SceneHorizonInput {
	readonly zoom: number
	readonly pitchDeg: number
	readonly fovRad: number
	readonly latitudeDeg: number
	readonly viewportHeightPx: number
	readonly centerElevationM?: number
	readonly farZPx?: number
	readonly hazeStartRatio?: number
	readonly hazeStrength?: number
}

interface HorizonCameraMap {
	getCenter(): { readonly lat: number }
	getZoom(): number
	getPitch(): number
	getVerticalFieldOfView?(): number
	getCenterElevation?(): number
	getCanvas(): { readonly clientHeight: number }
}

/**
 * Unified horizon mist and per-layer culling distances derived from camera geometry.
 */
export interface SceneHorizon {
	readonly camAltM: number
	readonly centerGroundDistM: number
	readonly maplibreHorizonNdcY: number
	readonly skyHorizonNdcY: number
	readonly clipGroundDistM: number
	readonly fogStartM: number
	readonly fogEndM: number
	readonly fogPower: number
	readonly fogStrength: number
	readonly buildingCullDistM: number
	readonly buildingFadeStartM: number
	readonly treeCullDistM: number
	readonly treeFadeStartM: number
}

/**
 * Returns the map's vertical field of view in radians, defaulting to MapLibre's 36.87°.
 */
export function mapVerticalFovRadians(map: Pick<HorizonCameraMap, "getVerticalFieldOfView">): number {
	const fovDeg =
		typeof map.getVerticalFieldOfView === "function" ? map.getVerticalFieldOfView() : DEFAULT_VERTICAL_FOV_DEG

	return fovDeg * DEG_TO_RAD
}

/**
 * Computes the allowed maximum camera pitch in degrees for the active map zoom.
 *
 * Returns `60°` at `z <= 14`, ramps smoothly across `z14..16`, and reaches `80°` at `z >= 16`.
 */
export function maxPitchForZoom(zoom: number): number {
	if (zoom <= PITCH_RAMP_START_ZOOM) return BASE_MAX_PITCH_DEGREES

	if (zoom >= PITCH_RAMP_END_ZOOM) return STREET_MAX_PITCH_DEGREES

	const t = (zoom - PITCH_RAMP_START_ZOOM) / (PITCH_RAMP_END_ZOOM - PITCH_RAMP_START_ZOOM)

	return BASE_MAX_PITCH_DEGREES + (STREET_MAX_PITCH_DEGREES - BASE_MAX_PITCH_DEGREES) * t
}

/**
 * Resolves the resting pitch (`0°` or `30°`) after a gesture ends inside `(0°, 30°)`.
 *
 * Returns `null` when the camera should remain at `endPitch`.
 */
export function resolveSnappedPitch(
	startPitch: number,
	endPitch: number,
	maxPitch = STREET_MAX_PITCH_DEGREES
): number | null {
	if (maxPitch < MIN_THREE_D_PITCH_DEGREES) return null

	if (endPitch <= PITCH_SNAP_LOWER_EPSILON_DEG) {
		return endPitch > 0 ? 0 : null
	}

	if (endPitch >= MIN_THREE_D_PITCH_DEGREES - PITCH_SNAP_UPPER_EPSILON_DEG) {
		return null
	}

	// Pitch started at or above 30° (or moved downward into the dead zone): snap flat to 0°.
	if (startPitch >= MIN_THREE_D_PITCH_DEGREES - PITCH_SNAP_UPPER_EPSILON_DEG || endPitch < startPitch) {
		return 0
	}

	// Pitch moved upward from flat ground: snap up to 30° once the gesture clears jitter.
	if (endPitch - startPitch >= PITCH_SNAP_ENGAGE_DELTA_DEG) {
		return MIN_THREE_D_PITCH_DEGREES
	}

	return 0
}

function maplibreHorizonTan(pitchDegrees: number): number {
	const clampedPitch = clamp(pitchDegrees, 0, 89.2)

	return Math.min(
		Math.tan((90 - clampedPitch) * DEG_TO_RAD) * MAPLIBRE_HORIZON_TAN_SCALE,
		Math.tan((MAPLIBRE_MAX_HORIZON_ANGLE_DEG - clampedPitch) * DEG_TO_RAD)
	)
}

function fadeStartForCull(cullDistM: number, fogEndM: number, fogStrength: number, dissolveStartRatio: number): number {
	if (cullDistM <= 0) return 0

	const fogCompletes =
		fogEndM > 1 && fogStrength >= FULL_FOG_STRENGTH_THRESHOLD && cullDistM >= fogEndM * FOG_COMPLETION_CULL_RATIO

	return cullDistM * (fogCompletes ? FOG_FADE_START_RATIO : dissolveStartRatio)
}

function computeSceneHorizon(input: SceneHorizonInput): SceneHorizon {
	const clampedPitch = clamp(input.pitchDeg, 0, 89.2)
	const pitchRad = clampedPitch * DEG_TO_RAD
	const halfFov = Math.max(input.fovRad, 0.05) * 0.5
	const tanHalfFov = Math.tan(halfFov)
	const heightPx = input.viewportHeightPx > 0 ? input.viewportHeightPx : 800
	const metersPerWorld = mercatorMetersPerWorldUnit(input.latitudeDeg)
	const metersPerPixel = metersPerWorld / (512 * 2 ** input.zoom)
	const cameraToCenterPx = (0.5 * heightPx) / tanHalfFov
	const centerElevationM = Math.max(0, input.centerElevationM ?? 0)
	const cosPitch = Math.cos(pitchRad)
	const sinPitch = Math.sin(pitchRad)
	const camAltM = cameraToCenterPx * metersPerPixel * cosPitch + centerElevationM
	const centerGroundDistM = camAltM * Math.tan(pitchRad)
	const horizonTan = maplibreHorizonTan(clampedPitch)
	const maplibreHorizonNdcY = horizonTan / tanHalfFov
	const cameraHeightPx = cameraToCenterPx * cosPitch + centerElevationM / metersPerPixel

	// Match MapLibre's getMercatorSkyHorizon: at high pitch farZ extends past getMercatorHorizon,
	// so the ground plane meets the sky at farHorizon rather than maplibreHorizonNdcY.
	const farHorizonNdcY =
		input.farZPx != null && input.farZPx > 0 && sinPitch > MIN_FAR_Z_SIN_PITCH && cameraHeightPx > 0
			? (cosPitch - cameraHeightPx / input.farZPx) / (sinPitch * tanHalfFov)
			: -Infinity

	const skyHorizonNdcY = Math.max(maplibreHorizonNdcY, farHorizonNdcY)

	if (clampedPitch <= HORIZON_FLAT_PITCH_CUTOFF_DEG) {
		const midZoomTree = input.zoom < MID_ZOOM_TREE_CULL_ZOOM ? MID_ZOOM_TREE_RADIUS_METERS : 0

		return {
			camAltM,
			centerGroundDistM,
			maplibreHorizonNdcY,
			skyHorizonNdcY,
			clipGroundDistM: Infinity,
			fogStartM: 0,
			fogEndM: 0,
			fogPower: 1.6,
			fogStrength: 0,
			buildingCullDistM: 0,
			buildingFadeStartM: 0,
			treeCullDistM: midZoomTree,
			treeFadeStartM: midZoomTree * TREE_DISSOLVE_START_RATIO,
		}
	}

	const horizonAngleRad = Math.atan(Math.max(0, horizonTan))
	const clipPitchRad = Math.min(pitchRad + horizonAngleRad, 89.4 * DEG_TO_RAD)
	const rayClipDistM = camAltM * Math.tan(clipPitchRad)

	const farZGroundDistM =
		input.farZPx != null && input.farZPx > 0 && sinPitch > MIN_FAR_Z_SIN_PITCH
			? Math.max(0, (input.farZPx * metersPerPixel - camAltM * cosPitch) / sinPitch)
			: Infinity

	const clipGroundDistM = Math.min(rayClipDistM, farZGroundDistM)
	const clipSafeEndM = clipGroundDistM * HORIZON_CLIP_SAFETY_RATIO

	const hazeStrength = input.hazeStrength ?? 1
	const hazeStartRatio = clamp(input.hazeStartRatio ?? 0.58, 0.25, 0.85)
	const zoomWeight = smoothstep(HORIZON_HAZE_MIN_ZOOM, HORIZON_FOG_FULL_ZOOM, input.zoom)
	const horizonPresence = smoothstep(HORIZON_FOG_NDC_CUTOFF, HORIZON_FOG_FULL_NDC, maplibreHorizonNdcY)
	const fogStrength = hazeStrength > MIN_FOG_STRENGTH ? zoomWeight * horizonPresence : 0
	const fogPower = 1.6 / Math.max(hazeStrength, 0.35)

	let fogStartM = 0
	let fogEndM = 0

	if (fogStrength > MIN_FOG_STRENGTH) {
		const perfCapWeight = smoothstep(HORIZON_PERF_CAP_START_NDC, HORIZON_PERF_CAP_FULL_NDC, maplibreHorizonNdcY)
		const streetPerfCapM = Math.max(STREET_BUILDING_PERF_CAP_METERS, centerGroundDistM * 2.4)
		const blendedCapM = clipSafeEndM + (Math.min(clipSafeEndM, streetPerfCapM) - clipSafeEndM) * perfCapWeight
		fogEndM = Math.max(120, blendedCapM)
		const scaledStartRatio = clamp(hazeStartRatio * HORIZON_START_RATIO_SCALE, 0.12, 0.55)
		fogStartM = Math.min(fogEndM * 0.78, Math.max(fogEndM * scaledStartRatio, centerGroundDistM * 1.25))
	}

	let buildingCullDistM = 0

	// Cull buildings at the fog limit only once ground mist reaches full opacity.
	// Partial-fog pitches render buildings to the top edge of the viewport so no empty ground pocket appears.
	if (fogEndM > 0 && fogStrength >= FULL_FOG_STRENGTH_THRESHOLD) {
		buildingCullDistM = fogEndM
	} else if (fogEndM <= 0 && maplibreHorizonNdcY < COARSE_SKYLINE_HORIZON_NDC) {
		buildingCullDistM = clipSafeEndM
	}

	const midZoomTree = input.zoom < MID_ZOOM_TREE_CULL_ZOOM ? MID_ZOOM_TREE_RADIUS_METERS : 0
	let treeCullDistM = midZoomTree

	if (fogEndM > 0) {
		const treePerfCapM = Math.max(STREET_TREE_PERF_CAP_METERS, centerGroundDistM * 2)
		const horizonTreeCap = Math.min(fogEndM, treePerfCapM)
		treeCullDistM = treeCullDistM > 0 ? Math.min(treeCullDistM, horizonTreeCap) : horizonTreeCap
	} else if (maplibreHorizonNdcY < COARSE_SKYLINE_HORIZON_NDC) {
		const treePerfCapM = Math.max(STREET_TREE_PERF_CAP_METERS, centerGroundDistM * 2)
		const horizonTreeCap = Math.min(clipSafeEndM, treePerfCapM)
		treeCullDistM = treeCullDistM > 0 ? Math.min(treeCullDistM, horizonTreeCap) : horizonTreeCap
	}

	return {
		camAltM,
		centerGroundDistM,
		maplibreHorizonNdcY,
		skyHorizonNdcY,
		clipGroundDistM,
		fogStartM,
		fogEndM,
		fogPower,
		fogStrength,
		buildingCullDistM,
		buildingFadeStartM: fadeStartForCull(buildingCullDistM, fogEndM, fogStrength, BUILDING_DISSOLVE_START_RATIO),
		treeCullDistM,
		treeFadeStartM: fadeStartForCull(treeCullDistM, fogEndM, fogStrength, TREE_DISSOLVE_START_RATIO),
	}
}

/**
 * Computes {@link SceneHorizon} directly from a live MapLibre map instance and optional render frame state.
 */
export function computeMapSceneHorizon(
	map: HorizonCameraMap,
	options?: {
		readonly fovRad?: number
		readonly farZPx?: number
		readonly hazeStartRatio?: number
		readonly hazeStrength?: number
	}
): SceneHorizon {
	const centerElevationM = typeof map.getCenterElevation === "function" ? map.getCenterElevation() : 0

	return computeSceneHorizon({
		zoom: map.getZoom(),
		pitchDeg: map.getPitch(),
		fovRad: options?.fovRad ?? mapVerticalFovRadians(map),
		latitudeDeg: map.getCenter().lat,
		viewportHeightPx: map.getCanvas().clientHeight || 800,
		centerElevationM,
		...(options?.farZPx != null ? { farZPx: options.farZPx } : {}),
		...(options?.hazeStartRatio != null ? { hazeStartRatio: options.hazeStartRatio } : {}),
		...(options?.hazeStrength != null ? { hazeStrength: options.hazeStrength } : {}),
	})
}
