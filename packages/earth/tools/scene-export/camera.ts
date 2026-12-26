// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Earth camera geometry conversion into glTF 2.0 camera transforms and `scene.meta.json` sidecars.
 */

import type { LookConfig } from "@mailwoman/cartographer/look"

import { enuToGLTF } from "./enu.ts"
import type { GLBCameraSpec } from "./glb-writer.ts"

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI
const EARTH_CIRCUMFERENCE_METERS = 40_075_016.686
const REFERENCE_VIEWPORT_HEIGHT_PX = 900
const MIN_DEFAULT_EXPORT_RADIUS_METERS = 450
const MAX_DEFAULT_EXPORT_RADIUS_METERS = 1800

/**
 * Earth camera parameters parsed from a `.scene-request.json`, permalink URL, or CLI flags.
 */
export interface EarthCameraInput {
	readonly lat: number
	readonly lon: number
	readonly zoom: number
	readonly pitchDeg: number
	readonly bearingDeg: number
	readonly verticalFOVDeg: number
	readonly aspectRatio: number
	readonly elevationM?: number
	readonly originElevationM?: number
	readonly viewportHeightPx?: number
	readonly cropHeightPx?: number
}

/**
 * Structured data-source attribution entry recorded in `scene.meta.json`.
 */
export interface SceneAttributionEntry {
	readonly layer: string
	readonly source: string
	readonly license: string
	readonly creditText: string
}

/**
 * Version 1 sidecar metadata file (`<name>.scene.meta.json`) emitted beside `<name>.glb`.
 */
export interface SceneMetaDocument {
	readonly schemaVersion: 1
	readonly origin: {
		readonly lat: number
		readonly lon: number
		readonly elevationM: number
		readonly frame: "ENU_Z_UP_METERS"
		readonly body: "earth"
	}
	readonly camera: {
		readonly positionENU: readonly [number, number, number]
		readonly targetENU: readonly [number, number, number]
		readonly pitchDeg: number
		readonly bearingDeg: number
		readonly verticalFOVDeg: number
		readonly aspectRatio: number
	}
	readonly look: LookConfig
	readonly attributions: readonly SceneAttributionEntry[]
}

/**
 * Parses an Earth permalink path or URL containing `/@<lat>,<lon>,<zoom>z`.
 */
export function parseEarthPermalink(input: string): {
	readonly lat: number
	readonly lon: number
	readonly zoom: number
} | null {
	const match = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(\d+(?:\.\d+)?)z/u.exec(input)

	if (!match) return null

	const lat = Number(match[1])
	const lon = Number(match[2])
	const zoom = Number(match[3])

	if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(zoom)) return null

	return { lat, lon, zoom }
}

function normalizeVec3(v: readonly [number, number, number]): readonly [number, number, number] {
	const len = Math.hypot(v[0], v[1], v[2]) || 1

	return [v[0] / len, v[1] / len, v[2] / len]
}

function crossVec3(
	a: readonly [number, number, number],
	b: readonly [number, number, number]
): readonly [number, number, number] {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/**
 * Converts a 3×3 orthonormal basis `(right, up, back)` into a unit glTF `[x, y, z, w]` quaternion.
 */
function basisToQuaternion(
	right: readonly [number, number, number],
	up: readonly [number, number, number],
	back: readonly [number, number, number]
): readonly [number, number, number, number] {
	const m00 = right[0]
	const m01 = up[0]
	const m02 = back[0]
	const m10 = right[1]
	const m11 = up[1]
	const m12 = back[1]
	const m20 = right[2]
	const m21 = up[2]
	const m22 = back[2]

	const trace = m00 + m11 + m22

	if (trace > 0) {
		const s = Math.sqrt(trace + 1) * 2

		return [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]
	}

	if (m00 > m11 && m00 > m22) {
		const s = Math.sqrt(1 + m00 - m11 - m22) * 2

		return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]
	}

	if (m11 > m22) {
		const s = Math.sqrt(1 + m11 - m00 - m22) * 2

		return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]
	}

	const s = Math.sqrt(1 + m22 - m00 - m11) * 2

	return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]
}

/**
 * Computes the local ENU camera position, glTF Y-up node transform, and cropped perspective camera
 * matching Earth's viewport `{ lat, lon, zoom, pitchDeg, bearingDeg, verticalFOVDeg, aspectRatio }`
 * and optional target/origin elevation and crop dimensions.
 */
export function computeEarthCameraGLTF(input: EarthCameraInput): {
	readonly positionENU: readonly [number, number, number]
	readonly targetENU: readonly [number, number, number]
	readonly translation: readonly [number, number, number]
	readonly rotation: readonly [number, number, number, number]
	readonly distanceM: number
	readonly effectiveVerticalFOVDeg: number
	readonly camera: GLBCameraSpec
} {
	const viewportHeightPx =
		typeof input.viewportHeightPx === "number" && input.viewportHeightPx > 0
			? input.viewportHeightPx
			: REFERENCE_VIEWPORT_HEIGHT_PX

	const cropHeightPx =
		typeof input.cropHeightPx === "number" && input.cropHeightPx > 0
			? Math.min(viewportHeightPx, input.cropHeightPx)
			: viewportHeightPx

	const canvasFovRad = input.verticalFOVDeg * DEG_TO_RAD
	const yfovRad = 2 * Math.atan(Math.tan(canvasFovRad * 0.5) * (cropHeightPx / viewportHeightPx))
	const metersPerPx = (EARTH_CIRCUMFERENCE_METERS * Math.cos(input.lat * DEG_TO_RAD)) / (512 * 2 ** input.zoom)
	const groundSpanM = metersPerPx * viewportHeightPx
	const distanceM = groundSpanM / (2 * Math.tan(canvasFovRad * 0.5))

	const originElevationM = input.originElevationM ?? 0
	const targetElevationM = input.elevationM ?? 0
	const targetZ = targetElevationM - originElevationM

	const pitchRad = input.pitchDeg * DEG_TO_RAD
	const bearingRad = input.bearingDeg * DEG_TO_RAD
	// Camera sits opposite the compass heading vector looking toward `targetENU = (0, 0, targetZ)`.
	const horizDist = distanceM * Math.sin(pitchRad)
	const east = -Math.sin(bearingRad) * horizDist
	const north = -Math.cos(bearingRad) * horizDist
	const up = targetZ + Math.max(1, distanceM * Math.cos(pitchRad))

	const positionENU: readonly [number, number, number] = [east, north, up]
	const targetENU: readonly [number, number, number] = [0, 0, targetZ]
	const translation = enuToGLTF(east, north, up)
	const targetGLTF = enuToGLTF(0, 0, targetZ)

	// In glTF, cameras look along local -Z with +Y up and +X right.
	const back = normalizeVec3([
		translation[0] - targetGLTF[0],
		translation[1] - targetGLTF[1],
		translation[2] - targetGLTF[2],
	])

	const forwardAzimuthGLTF = enuToGLTF(Math.sin(bearingRad), Math.cos(bearingRad), 0)
	const worldUp: readonly [number, number, number] = input.pitchDeg < 0.5 ? forwardAzimuthGLTF : [0, 1, 0]
	const right = normalizeVec3(crossVec3(worldUp, back))
	const upAxis = normalizeVec3(crossVec3(back, right))
	const rotation = basisToQuaternion(right, upAxis, back)

	return {
		positionENU,
		targetENU,
		translation,
		rotation,
		distanceM,
		effectiveVerticalFOVDeg: yfovRad * RAD_TO_DEG,
		camera: {
			name: "Earth_Camera",
			yfovRad,
			aspectRatio: input.aspectRatio,
			znear: 0.5,
			zfar: Math.max(20_000, distanceM * 12),
		},
	}
}

/**
 * Derives a default export radius in meters from camera distance, pitch, and frustum FOV,
 * clamped to `[450, 1800]` m so pitched skyline shots retain surrounding context without over-fetching.
 */
export function computeDefaultExportRadius(input: EarthCameraInput): number {
	const cam = computeEarthCameraGLTF(input)
	const pitchRad = input.pitchDeg * DEG_TO_RAD
	const halfTanY = Math.tan(cam.camera.yfovRad * 0.5)
	const halfTanX = halfTanY * Math.max(0.5, input.aspectRatio)
	const estimated = cam.distanceM * (Math.sin(pitchRad) + Math.max(halfTanX, halfTanY) * 1.15)

	return Math.round(Math.max(MIN_DEFAULT_EXPORT_RADIUS_METERS, Math.min(MAX_DEFAULT_EXPORT_RADIUS_METERS, estimated)))
}

/**
 * Builds the version 1 `scene.meta.json` sidecar document emitted alongside `<name>.glb`.
 */
export function buildSceneMeta(params: {
	readonly cameraInput: EarthCameraInput
	readonly positionENU: readonly [number, number, number]
	readonly targetENU: readonly [number, number, number]
	readonly effectiveVerticalFOVDeg?: number
	readonly look: LookConfig
	readonly attributions: readonly SceneAttributionEntry[]
}): SceneMetaDocument {
	return {
		schemaVersion: 1,
		origin: {
			lat: params.cameraInput.lat,
			lon: params.cameraInput.lon,
			elevationM: params.cameraInput.originElevationM ?? 0,
			frame: "ENU_Z_UP_METERS",
			body: "earth",
		},
		camera: {
			positionENU: params.positionENU,
			targetENU: params.targetENU,
			pitchDeg: params.cameraInput.pitchDeg,
			bearingDeg: params.cameraInput.bearingDeg,
			verticalFOVDeg: params.effectiveVerticalFOVDeg ?? params.cameraInput.verticalFOVDeg,
			aspectRatio: params.cameraInput.aspectRatio,
		},
		look: params.look,
		attributions: params.attributions,
	}
}
