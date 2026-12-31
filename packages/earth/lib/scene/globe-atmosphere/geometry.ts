// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure camera and color math for {@link GlobeAtmosphereLayer}.
 *
 * Recovers the exact view-space planet center and radius from MapLibre's public
 * `CustomRenderMethodInput` matrices across zoom, pitch, rotation, roll, padding, and FOV.
 */

import type { ResolvedSceneLook } from "@mailwoman/cartographer/look"
import { clamp } from "@mailwoman/core/math/numeric"

/**
 * View-space globe sphere parameters and inverse projection matrix for one frame.
 */
export interface GlobeViewSphere {
	readonly center: readonly [number, number, number]
	readonly radius: number
	readonly distance: number
	readonly projScaleY: number
	readonly invProjectionMatrix: Float32Array
}

/**
 * RGB color palette driving the three-stop Rayleigh scattering gradient.
 */
export interface GlobeAtmospherePalette {
	readonly rimSunlit: readonly [number, number, number]
	readonly rimShaded: readonly [number, number, number]
	readonly midBlue: readonly [number, number, number]
	readonly outerCobalt: readonly [number, number, number]
	readonly sunDir: readonly [number, number, number]
	readonly intensity: number
}

const MIN_DET = 1e-12
const MIN_CAMERA_CLEARANCE_RATIO = 1.0005

/**
 * Inverts a column-major 4x4 matrix in float64 precision, returning `null` if singular.
 */
function invertMat4(m: ArrayLike<number>): Float64Array | null {
	const a00 = m[0] ?? 0
	const a01 = m[1] ?? 0
	const a02 = m[2] ?? 0
	const a03 = m[3] ?? 0
	const a10 = m[4] ?? 0
	const a11 = m[5] ?? 0
	const a12 = m[6] ?? 0
	const a13 = m[7] ?? 0
	const a20 = m[8] ?? 0
	const a21 = m[9] ?? 0
	const a22 = m[10] ?? 0
	const a23 = m[11] ?? 0
	const a30 = m[12] ?? 0
	const a31 = m[13] ?? 0
	const a32 = m[14] ?? 0
	const a33 = m[15] ?? 0

	const b00 = a00 * a11 - a01 * a10
	const b01 = a00 * a12 - a02 * a10
	const b02 = a00 * a13 - a03 * a10
	const b03 = a01 * a12 - a02 * a11
	const b04 = a01 * a13 - a03 * a11
	const b05 = a02 * a13 - a03 * a12
	const b06 = a20 * a31 - a21 * a30
	const b07 = a20 * a32 - a22 * a30
	const b08 = a20 * a33 - a23 * a30
	const b09 = a21 * a32 - a22 * a31
	const b10 = a21 * a33 - a23 * a31
	const b11 = a22 * a33 - a23 * a32

	const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06

	if (!Number.isFinite(det) || Math.abs(det) <= MIN_DET) return null

	const invDet = 1 / det
	const out = new Float64Array(16)

	out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * invDet
	out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * invDet
	out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * invDet
	out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * invDet
	out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * invDet
	out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * invDet
	out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * invDet
	out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * invDet
	out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * invDet
	out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * invDet
	out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * invDet
	out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * invDet
	out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * invDet
	out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * invDet
	out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * invDet
	out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * invDet

	return out
}

function transformPoint(
	m: ArrayLike<number>,
	x: number,
	y: number,
	z: number
): readonly [number, number, number] | null {
	const rx = (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0)
	const ry = (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0)
	const rz = (m[2] ?? 0) * x + (m[6] ?? 0) * y + (m[10] ?? 0) * z + (m[14] ?? 0)
	const rw = (m[3] ?? 0) * x + (m[7] ?? 0) * y + (m[11] ?? 0) * z + (m[15] ?? 0)

	if (!Number.isFinite(rw) || Math.abs(rw) <= MIN_DET) return null

	return [rx / rw, ry / rw, rz / rw]
}

/**
 * Extracts the view-space globe sphere from MapLibre's projection and planet MVP matrices.
 *
 * Returns `null` when the projection is singular or the camera lies inside the sphere.
 */
export function extractGlobeViewSphere(
	projectionMatrix: ArrayLike<number>,
	globeModelViewProjectionMatrix: ArrayLike<number>
): GlobeViewSphere | null {
	const invProjectionMatrix = invertMat4(projectionMatrix)

	if (!invProjectionMatrix) return null

	const clipCenter = [
		globeModelViewProjectionMatrix[12] ?? 0,
		globeModelViewProjectionMatrix[13] ?? 0,
		globeModelViewProjectionMatrix[14] ?? 0,
		globeModelViewProjectionMatrix[15] ?? 1,
	] as const

	const viewCenterX =
		invProjectionMatrix[0]! * clipCenter[0] +
		invProjectionMatrix[4]! * clipCenter[1] +
		invProjectionMatrix[8]! * clipCenter[2] +
		invProjectionMatrix[12]! * clipCenter[3]

	const viewCenterY =
		invProjectionMatrix[1]! * clipCenter[0] +
		invProjectionMatrix[5]! * clipCenter[1] +
		invProjectionMatrix[9]! * clipCenter[2] +
		invProjectionMatrix[13]! * clipCenter[3]

	const viewCenterZ =
		invProjectionMatrix[2]! * clipCenter[0] +
		invProjectionMatrix[6]! * clipCenter[1] +
		invProjectionMatrix[10]! * clipCenter[2] +
		invProjectionMatrix[14]! * clipCenter[3]

	const viewCenterW =
		invProjectionMatrix[3]! * clipCenter[0] +
		invProjectionMatrix[7]! * clipCenter[1] +
		invProjectionMatrix[11]! * clipCenter[2] +
		invProjectionMatrix[15]! * clipCenter[3]

	if (!Number.isFinite(viewCenterW) || Math.abs(viewCenterW) <= MIN_DET) return null

	const cx = viewCenterX / viewCenterW
	const cy = viewCenterY / viewCenterW
	const cz = viewCenterZ / viewCenterW

	// Transform the unit-sphere surface point `(1, 0, 0)` through `inv(P) * MVP` to measure
	// the exact view-space sphere radius regardless of camera scale or padding.
	const clipSurface = transformPoint(globeModelViewProjectionMatrix, 1, 0, 0)

	if (!clipSurface) return null

	const viewSurface = transformPoint(invProjectionMatrix, clipSurface[0], clipSurface[1], clipSurface[2])

	if (!viewSurface) return null

	const radius = Math.hypot(viewSurface[0] - cx, viewSurface[1] - cy, viewSurface[2] - cz)
	const distance = Math.hypot(cx, cy, cz)
	const projScaleY = Math.abs(projectionMatrix[5] ?? 0)

	if (
		!Number.isFinite(radius) ||
		!Number.isFinite(distance) ||
		radius <= 0 ||
		projScaleY <= 0 ||
		distance <= radius * MIN_CAMERA_CLEARANCE_RATIO
	) {
		return null
	}

	return {
		center: [cx, cy, cz],
		radius,
		distance,
		projScaleY,
		invProjectionMatrix: new Float32Array(invProjectionMatrix),
	}
}

const DAY_PALETTE: GlobeAtmospherePalette = {
	rimSunlit: [0.82, 0.93, 1],
	rimShaded: [0.46, 0.74, 0.99],
	midBlue: [0.22, 0.56, 0.98],
	outerCobalt: [0.06, 0.24, 0.78],
	sunDir: [-0.42, 0.52, 0.74],
	intensity: 1,
}

function lerpRGB(
	a: readonly [number, number, number],
	b: readonly [number, number, number],
	t: number
): readonly [number, number, number] {
	return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

/**
 * Derives an orbital Rayleigh atmosphere palette from the active scene look state.
 *
 * Daylight views stay orbital blue, golden hour warms the sunlit rim, and twilight cools it.
 */
export function globeAtmospherePaletteForLook(resolved?: ResolvedSceneLook): GlobeAtmospherePalette {
	if (!resolved) return DAY_PALETTE

	const elevation = resolved.solar.elevationDeg
	const goldenWeight = clamp(1 - Math.abs(elevation - 8) / 14, 0, 1)
	const nightWeight = clamp((-elevation - 2) / 16, 0, 1)

	let rimSunlit = DAY_PALETTE.rimSunlit
	let rimShaded = DAY_PALETTE.rimShaded
	let midBlue = DAY_PALETTE.midBlue
	let outerCobalt = DAY_PALETTE.outerCobalt
	let intensity = DAY_PALETTE.intensity

	if (goldenWeight > 0) {
		rimSunlit = lerpRGB(rimSunlit, [1, 0.84, 0.66], goldenWeight * 0.65)
		midBlue = lerpRGB(midBlue, [0.38, 0.54, 0.92], goldenWeight * 0.45)
	}

	if (nightWeight > 0) {
		rimSunlit = lerpRGB(rimSunlit, [0.42, 0.62, 0.95], nightWeight * 0.7)
		rimShaded = lerpRGB(rimShaded, [0.16, 0.34, 0.74], nightWeight * 0.75)
		midBlue = lerpRGB(midBlue, [0.1, 0.28, 0.72], nightWeight * 0.75)
		outerCobalt = lerpRGB(outerCobalt, [0.04, 0.14, 0.52], nightWeight * 0.8)
		intensity = 1 - nightWeight * 0.22
	}

	return {
		rimSunlit,
		rimShaded,
		midBlue,
		outerCobalt,
		sunDir: DAY_PALETTE.sunDir,
		intensity,
	}
}
