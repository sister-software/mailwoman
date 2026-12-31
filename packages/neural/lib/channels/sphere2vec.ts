// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Multiscale spherical coordinate encoding (Sphere2Vec) matching `mtf-channels::sphere2vec`.
 *
 * Converts WGS84 `(latDeg, lonDeg)` into unit-sphere Cartesian `(x, y, z)` and sinusoidal
 * Fourier features across explicit metric length scales, avoiding dateline discontinuities.
 *
 * Browser-safe: imports no `node:` modules.
 */

/**
 * Mean Earth radius in meters (IUGG / WGS84 volumetric mean radius).
 */
export const EARTH_RADIUS_M = 6_371_008.8

/**
 * Coarse-to-regional length scales in meters for postcode-anchor centroids.
 */
export const SPHERE2VEC_POSTCODE_SCALES_M: readonly number[] = [1000, 10_000, 100_000, 1_000_000]

/**
 * Output width of {@link encodeSphere2VecPostcode}: 3 unit-sphere axes plus `4 * 6` sinusoidal features.
 */
export const SPHERE2VEC_POSTCODE_DIM = 3 + SPHERE2VEC_POSTCODE_SCALES_M.length * 6

/**
 * Street-to-continental length scales in meters for AddressBind and physical-prior coordinate encoders.
 */
export const SPHERE2VEC_FULL_SCALES_M: readonly number[] = [10, 50, 250, 1000, 10_000, 100_000, 1_000_000]

/**
 * Output width of {@link encodeSphere2VecFull}: 3 unit-sphere axes plus `7 * 6` sinusoidal features.
 *
 * @public
 */
export const SPHERE2VEC_FULL_DIM = 3 + SPHERE2VEC_FULL_SCALES_M.length * 6

const DEG_TO_RAD = Math.PI / 180

/**
 * Maximum WGS84 latitude magnitude in decimal degrees (North/South geographic poles).
 */
const MAX_LATITUDE_DEG = 90

/**
 * Converts WGS84 `(latDeg, lonDeg)` to unit-sphere Cartesian `[x, y, z]`.
 *
 * Clamps latitude to `[-90, 90]` and zeroes `x` and `y` at exact poles.
 *
 * @public
 */
export function latLonToUnitSphere(latDeg: number, lonDeg: number): readonly [number, number, number] {
	const clampedLat = Math.max(-MAX_LATITUDE_DEG, Math.min(MAX_LATITUDE_DEG, latDeg))

	if (clampedLat === MAX_LATITUDE_DEG) return [0, 0, 1]

	if (clampedLat === -MAX_LATITUDE_DEG) return [0, 0, -1]

	const phi = clampedLat * DEG_TO_RAD
	const lambda = lonDeg * DEG_TO_RAD
	const cosPhi = Math.cos(phi)

	return [cosPhi * Math.cos(lambda), cosPhi * Math.sin(lambda), Math.sin(phi)]
}

/**
 * Encodes `(latDeg, lonDeg)` into `[x, y, z]` and Fourier bands for `scalesMeters`.
 *
 * Each scale `s` appends `sin` and `cos` terms at angular frequency `Math.PI * EARTH_RADIUS_M / s`.
 *
 * Mirrors `mtf_channels::sphere2vec::encode_sphere2vec` with float32 output rounding.
 */
export function encodeSphere2Vec(latDeg: number, lonDeg: number, scalesMeters: readonly number[]): number[] {
	const [x, y, z] = latLonToUnitSphere(latDeg, lonDeg)
	const out = new Array<number>(3 + scalesMeters.length * 6)

	out[0] = Math.fround(x)
	out[1] = Math.fround(y)
	out[2] = Math.fround(z)

	let offset = 3

	for (const scaleM of scalesMeters) {
		const omega = (Math.PI * EARTH_RADIUS_M) / scaleM
		const ax = omega * x
		const ay = omega * y
		const az = omega * z

		out[offset++] = Math.fround(Math.sin(ax))
		out[offset++] = Math.fround(Math.cos(ax))
		out[offset++] = Math.fround(Math.sin(ay))
		out[offset++] = Math.fround(Math.cos(ay))
		out[offset++] = Math.fround(Math.sin(az))
		out[offset++] = Math.fround(Math.cos(az))
	}

	return out
}

/**
 * Encodes a postcode centroid using {@link SPHERE2VEC_POSTCODE_SCALES_M} (`27` features).
 */
export function encodeSphere2VecPostcode(latDeg: number, lonDeg: number): number[] {
	return encodeSphere2Vec(latDeg, lonDeg, SPHERE2VEC_POSTCODE_SCALES_M)
}

/**
 * Encodes a point coordinate using {@link SPHERE2VEC_FULL_SCALES_M} (`45` features).
 *
 * @public
 */
export function encodeSphere2VecFull(latDeg: number, lonDeg: number): number[] {
	return encodeSphere2Vec(latDeg, lonDeg, SPHERE2VEC_FULL_SCALES_M)
}
