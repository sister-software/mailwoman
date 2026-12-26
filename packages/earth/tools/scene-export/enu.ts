// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Geodesic WGS84 and Web Mercator tile projections into local metric East-North-Up (ENU) coordinates.
 *
 * Shared by the single-block building shader sandbox (#4155) and full Earth-to-Blender scene
 * exporter (#4158) so every exported asset aligns at millimeter precision in 1-unit = 1-meter space.
 */

import { metersPerDegreeAt } from "@mailwoman/spatial/distance"

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

/**
 * WGS84 equatorial radius in meters.
 */
const WGS84_A = 6_378_137

/**
 * WGS84 first eccentricity squared (`2f - f^2`).
 */
const WGS84_E2 = 0.006694379990141316

/**
 * Geodetic anchor point for a local metric East-North-Up coordinate frame.
 */
export interface ENUOrigin {
	readonly latDeg: number
	readonly lonDeg: number
	readonly elevationMeters?: number
}

/**
 * Precomputed trig and ECEF anchor for projecting WGS84 points into one ENU frame.
 */
export interface ENUFrame {
	readonly origin: ENUOrigin
	readonly originECEF: readonly [number, number, number]
	readonly sinLat: number
	readonly cosLat: number
	readonly sinLon: number
	readonly cosLon: number
}

function geodeticToECEF(lonDeg: number, latDeg: number, elevationMeters: number): readonly [number, number, number] {
	const lat = latDeg * DEG_TO_RAD
	const lon = lonDeg * DEG_TO_RAD
	const sinLat = Math.sin(lat)
	const cosLat = Math.cos(lat)
	const sinLon = Math.sin(lon)
	const cosLon = Math.cos(lon)
	const primeVertical = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat)

	return [
		(primeVertical + elevationMeters) * cosLat * cosLon,
		(primeVertical + elevationMeters) * cosLat * sinLon,
		(primeVertical * (1 - WGS84_E2) + elevationMeters) * sinLat,
	]
}

/**
 * Precomputes the ECEF anchor and rotation basis for a local metric ENU coordinate frame.
 */
export function createENUFrame(origin: ENUOrigin): ENUFrame {
	const lat = origin.latDeg * DEG_TO_RAD
	const lon = origin.lonDeg * DEG_TO_RAD

	return {
		origin,
		originECEF: geodeticToECEF(origin.lonDeg, origin.latDeg, origin.elevationMeters ?? 0),
		sinLat: Math.sin(lat),
		cosLat: Math.cos(lat),
		sinLon: Math.sin(lon),
		cosLon: Math.cos(lon),
	}
}

/**
 * Projects a WGS84 geodetic point `(lonDeg, latDeg, elevationMeters)` into local metric
 * East-North-Up coordinates `[eastM, northM, upM]` relative to `frame`.
 */
export function lngLatToENU(
	lonDeg: number,
	latDeg: number,
	elevationMeters: number,
	frame: ENUFrame
): readonly [eastM: number, northM: number, upM: number] {
	const [x, y, z] = geodeticToECEF(lonDeg, latDeg, elevationMeters)
	const dx = x - frame.originECEF[0]
	const dy = y - frame.originECEF[1]
	const dz = z - frame.originECEF[2]

	const east = -frame.sinLon * dx + frame.cosLon * dy
	const north = -frame.sinLat * frame.cosLon * dx - frame.sinLat * frame.sinLon * dy + frame.cosLat * dz
	const up = frame.cosLat * frame.cosLon * dx + frame.cosLat * frame.sinLon * dy + frame.sinLat * dz

	return [east, north, up]
}

/**
 * Converts local metric ENU Z-up coordinates `[east, north, up]` to right-handed
 * glTF 2.0 Y-up coordinates `[east, up, -north]`.
 *
 * Blender's built-in glTF importer maps glTF Y-up back to Blender Z-up (`+X` east, `+Y` north, `+Z` up).
 */
export function enuToGLTF(east: number, north: number, up: number): readonly [number, number, number] {
	return [east, up, -north]
}

/**
 * Computes canonical Web Mercator tile coordinates `(x, y)` containing `(lonDeg, latDeg)` at zoom `z`.
 */
export function lngLatToTileXY(lonDeg: number, latDeg: number, z: number): { readonly x: number; readonly y: number } {
	const scale = 2 ** z
	const x = Math.floor(((lonDeg + 180) / 360) * scale)
	const latRad = Math.max(-85.051129, Math.min(85.051129, latDeg)) * DEG_TO_RAD
	const mercY = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) * 0.5
	const y = Math.floor(mercY * scale)

	return {
		x: Math.max(0, Math.min(scale - 1, x)),
		y: Math.max(0, Math.min(scale - 1, y)),
	}
}

/**
 * Converts a point `(tileX, tileY)` inside Web Mercator tile `(z, x, y)` of extent
 * `extent` back into WGS84 `[lonDeg, latDeg]`.
 */
export function tileUnitToLngLat(
	z: number,
	x: number,
	y: number,
	tileX: number,
	tileY: number,
	extent = 8192
): readonly [lonDeg: number, latDeg: number] {
	const scale = 2 ** z
	const worldX = (x + tileX / extent) / scale
	const worldY = (y + tileY / extent) / scale
	const lonDeg = worldX * 360 - 180
	const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * worldY)))

	return [lonDeg, latRad * RAD_TO_DEG]
}

/**
 * Converts a point `(tileX, tileY)` inside Web Mercator tile `(z, x, y)` with altitude
 * `elevationMeters` directly into local metric ENU coordinates relative to `frame`.
 */
export function tileUnitToENU(
	z: number,
	x: number,
	y: number,
	tileX: number,
	tileY: number,
	elevationMeters: number,
	frame: ENUFrame,
	extent = 8192
): readonly [eastM: number, northM: number, upM: number] {
	const [lonDeg, latDeg] = tileUnitToLngLat(z, x, y, tileX, tileY, extent)

	return lngLatToENU(lonDeg, latDeg, elevationMeters, frame)
}

/**
 * Computes covering Web Mercator tile coordinates sorted radially before `maxTiles` truncation.
 */
export function coveringTilesForRadius(
	lonDeg: number,
	latDeg: number,
	radiusMeters: number,
	z: number,
	maxTiles: number
): Array<{ readonly z: number; readonly x: number; readonly y: number }> {
	const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt(latDeg)
	const dLat = radiusMeters / metersPerDegLat
	const dLon = radiusMeters / metersPerDegLon
	const nw = lngLatToTileXY(lonDeg - dLon, latDeg + dLat, z)
	const se = lngLatToTileXY(lonDeg + dLon, latDeg - dLat, z)
	const candidates: Array<{ readonly z: number; readonly x: number; readonly y: number; readonly distSq: number }> = []

	for (let y = nw.y; y <= se.y; y++) {
		for (let x = nw.x; x <= se.x; x++) {
			const [cLon, cLat] = tileUnitToLngLat(z, x, y, 0.5, 0.5, 1)
			const dx = (cLon - lonDeg) * metersPerDegLon
			const dy = (cLat - latDeg) * metersPerDegLat
			candidates.push({ z, x, y, distSq: dx * dx + dy * dy })
		}
	}

	candidates.sort((a, b) => a.distSq - b.distSq || a.y - b.y || a.x - b.x)

	return candidates.slice(0, Math.max(0, maxTiles)).map(({ z: tz, x, y }) => ({ z: tz, x, y }))
}
