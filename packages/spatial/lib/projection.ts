// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * A coordinate system used to represent the Earth's surface.
 *
 * @category Geo
 */
export const CoordinateProjection = {
	/**
	 * Coordinate system used in Google Earth and GSP systems.
	 *
	 * It represents Earth as a three-dimensional ellipsoid.
	 */
	WGS84: "4326",
	/**
	 * North American Datum 1983, a geodetic reference system used in the tiger/Line data.
	 */
	NAD83: "4269",
	/**
	 * Spherical Web Mercator (EPSG:3857), the projected coordinate system used by slippy map tiles and COGs.
	 */
	WebMercator: "3857",
} as const

export type CoordinateProjection = (typeof CoordinateProjection)[keyof typeof CoordinateProjection]
