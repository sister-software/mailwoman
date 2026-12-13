// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WGS84 Earth-Centered Earth-Fixed (ECEF) coordinates and local East-North-Up frames.
 */

import { ConversionFactor } from "#distance"

/**
 * WGS84 equatorial semi-major axis in meters.
 *
 * @public
 */
export const WGS84_SEMI_MAJOR_AXIS_METERS = 6_378_137

/**
 * Squared first eccentricity of the WGS84 reference ellipsoid.
 *
 * @public
 */
export const WGS84_FIRST_ECCENTRICITY_SQUARED = 6.69437999014e-3

/**
 * Three-dimensional Cartesian coordinates `[x, y, z]` in meters.
 *
 * @public
 */
export type ECEFPoint = readonly [number, number, number]

/**
 * Orthonormal local East-North-Up (ENU) tangent frame anchored at a WGS84 point in ECEF meters.
 *
 * @public
 */
export interface LocalENUFrame {
	readonly origin: ECEFPoint
	readonly east: ECEFPoint
	readonly north: ECEFPoint
	readonly up: ECEFPoint
	readonly longitude: number
	readonly latitude: number
}

/**
 * Converts geodetic WGS84 `(longitude, latitude, heightMeters)` to ECEF Cartesian meters `[x, y, z]`.
 *
 * @public
 */
export function wgs84ToECEF(longitude: number, latitude: number, heightMeters = 0): [number, number, number] {
	const lambda = longitude * ConversionFactor.DegreesToRadians
	const phi = latitude * ConversionFactor.DegreesToRadians
	const sinPhi = Math.sin(phi)
	const cosPhi = Math.cos(phi)
	const radius = WGS84_SEMI_MAJOR_AXIS_METERS / Math.sqrt(1 - WGS84_FIRST_ECCENTRICITY_SQUARED * sinPhi * sinPhi)

	return [
		(radius + heightMeters) * cosPhi * Math.cos(lambda),
		(radius + heightMeters) * cosPhi * Math.sin(lambda),
		(radius * (1 - WGS84_FIRST_ECCENTRICITY_SQUARED) + heightMeters) * sinPhi,
	]
}

/**
 * Computes the local East-North-Up (ENU) tangent frame on the WGS84 ellipsoid
 * at `(longitude, latitude, heightMeters)`.
 *
 * @public
 */
export function localENUFrame(longitude: number, latitude: number, heightMeters = 0): LocalENUFrame {
	const lambda = longitude * ConversionFactor.DegreesToRadians
	const phi = latitude * ConversionFactor.DegreesToRadians
	const sinLambda = Math.sin(lambda)
	const cosLambda = Math.cos(lambda)
	const sinPhi = Math.sin(phi)
	const cosPhi = Math.cos(phi)

	return {
		origin: wgs84ToECEF(longitude, latitude, heightMeters),
		east: [-sinLambda, cosLambda, 0],
		north: [-sinPhi * cosLambda, -sinPhi * sinLambda, cosPhi],
		up: [cosPhi * cosLambda, cosPhi * sinLambda, sinPhi],
		longitude,
		latitude,
	}
}
