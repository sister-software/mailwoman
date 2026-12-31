// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   GeoJSON Line String
 */

import type { GeoObjectLiteral } from "#objects"
import type { Coordinates2D, Coordinates3D } from "#position"

/**
 * An array of positions forming a line, such as a road or a path.
 */
export type LineStringPath = [...points: Array<Coordinates2D | Coordinates3D>]

/**
 * A collection of points forming a line, such as a road or a path.
 */
export interface LineStringLiteral extends GeoObjectLiteral {
	/**
	 * Declares the type of GeoJSON object as a `LineString` geometry.
	 */
	type: "LineString"
	/**
	 * An array of positions for each point in the geometry.
	 *
	 * @see {@linkcode Coordinates2D} for more information.
	 */
	coordinates: LineStringPath
}

/**
 * A collection of points forming a line, such as a road or a path.
 */
export interface MultiLineStringLiteral extends GeoObjectLiteral {
	/**
	 * Declares the type of GeoJSON object as a `MultiLineString` geometry.
	 */
	type: "MultiLineString"
	/**
	 * An array for each line in the geometry.
	 *
	 * @see {@linkcode Coordinates2D} for more information.
	 */
	coordinates: LineStringPath[]
}

/**
 * A polyline as loose coordinate pairs read from decoded vector tiles or parsed JSON.
 */
export type PolylineCoords = ReadonlyArray<readonly number[]>

/**
 * Extracts polylines from a GeoJSON `LineString` or `MultiLineString` geometry,
 * lifting a bare `LineString` to `[coordinates]` and returning `null` otherwise.
 */
export function linearPolylines(
	geometry: { readonly type: string; readonly coordinates?: unknown } | null
): readonly PolylineCoords[] | null {
	if (!geometry) return null

	if (geometry.type === "LineString") return [geometry.coordinates as PolylineCoords]

	if (geometry.type === "MultiLineString") return geometry.coordinates as readonly PolylineCoords[]

	return null
}
