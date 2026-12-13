// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Spherical Web Mercator (EPSG:3857) projection, unit-square coordinates, and quadkey tile indexing.
 */

import { MERCATOR_LATITUDE_MAX, MERCATOR_LATITUDE_MIN } from "#coordinate/bounds"

/**
 * EPSG code for Spherical Web Mercator.
 *
 * @public
 */
export const WEB_MERCATOR_EPSG = 3857

/**
 * Half of the WGS84 equatorial circumference in meters (`pi * 6_378_137`), the half-width of EPSG:3857.
 *
 * @public
 */
export const WEB_MERCATOR_HALF_CIRCUMFERENCE_METERS = 20_037_508.342789244

/**
 * Full WGS84 equatorial circumference in meters (`2 * pi * 6_378_137`), the width of EPSG:3857.
 *
 * @public
 */
export const WEB_MERCATOR_CIRCUMFERENCE_METERS = WEB_MERCATOR_HALF_CIRCUMFERENCE_METERS * 2

const MIN_MERCATOR_COS_LAT = 1e-4

/**
 * Ground meters spanned by the full `[0, 1]` Web Mercator world axis at `latitudeDeg`.
 *
 * @public
 */
export function mercatorMetersPerWorldUnit(latitudeDeg: number): number {
	const cosLat = Math.max(MIN_MERCATOR_COS_LAT, Math.cos((latitudeDeg * Math.PI) / 180))

	return WEB_MERCATOR_CIRCUMFERENCE_METERS * cosLat
}

/**
 * Ground meters spanned by the full `[0, 1]` Web Mercator world axis at unit coordinate `mercatorY`.
 *
 * @public
 */
export function mercatorMetersPerUnitAtY(mercatorY: number): number {
	const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * mercatorY)))

	return WEB_MERCATOR_CIRCUMFERENCE_METERS * Math.max(MIN_MERCATOR_COS_LAT, Math.cos(latRad))
}

const MAX_UNIT_COORD = 0.999999999999

function clampMercatorLatitude(latitude: number): number {
	return Math.max(MERCATOR_LATITUDE_MIN, Math.min(MERCATOR_LATITUDE_MAX, latitude))
}

/**
 * Converts WGS84 `(longitude, latitude)` in degrees to Spherical Web Mercator (EPSG:3857) meters `[x, y]`.
 *
 * @public
 */
export function lonLatToWebMercator(longitude: number, latitude: number): [number, number] {
	const x = (longitude * WEB_MERCATOR_HALF_CIRCUMFERENCE_METERS) / 180
	const rad = (clampMercatorLatitude(latitude) * Math.PI) / 180
	const y = (Math.log(Math.tan(Math.PI / 4 + rad / 2)) * WEB_MERCATOR_HALF_CIRCUMFERENCE_METERS) / Math.PI

	return [x, y]
}

/**
 * Converts Spherical Web Mercator (EPSG:3857) meters `(x, y)` to WGS84 `[longitude, latitude]` in degrees.
 *
 * @public
 */
export function webMercatorToLonLat(x: number, y: number): [number, number] {
	const longitude = (x / WEB_MERCATOR_HALF_CIRCUMFERENCE_METERS) * 180
	const rad = 2 * Math.atan(Math.exp((y / WEB_MERCATOR_HALF_CIRCUMFERENCE_METERS) * Math.PI)) - Math.PI / 2
	const latitude = (rad * 180) / Math.PI

	return [longitude, latitude]
}

/**
 * Projects WGS84 `(longitude, latitude)` in degrees into the Web Mercator unit square `[0, 1)^2`.
 * `x` increases eastward and `y` increases southward.
 *
 * @public
 */
export function lonLatToUnitMercator(longitude: number, latitude: number): [number, number] {
	const x = Math.min(MAX_UNIT_COORD, Math.max(0, (longitude + 180) / 360))
	const rad = (clampMercatorLatitude(latitude) * Math.PI) / 180
	const y = Math.min(MAX_UNIT_COORD, Math.max(0, (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2))

	return [x, y]
}

/**
 * Computes the Bing Maps / slippy-tile quadkey string for `(longitude, latitude)` at integer `zoom`.
 *
 * @public
 */
export function lonLatToQuadkey(longitude: number, latitude: number, zoom: number): string {
	const scale = 2 ** zoom
	const [ux, uy] = lonLatToUnitMercator(longitude, latitude)
	const tileX = Math.max(0, Math.min(scale - 1, Math.floor(ux * scale)))
	const tileY = Math.max(0, Math.min(scale - 1, Math.floor(uy * scale)))

	let quadkey = ""

	for (let level = zoom; level > 0; level--) {
		const mask = 1 << (level - 1)
		let digit = 0

		if ((tileX & mask) !== 0) {
			digit += 1
		}

		if ((tileY & mask) !== 0) {
			digit += 2
		}

		quadkey += String(digit)
	}

	return quadkey
}
