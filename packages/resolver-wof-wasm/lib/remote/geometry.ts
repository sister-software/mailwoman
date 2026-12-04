// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The place-geometry route's interface: the Worker answers
 *   `GET /v1/place/:id/geometry` from `wof-polygons.db`.
 *
 *   A browser reads it through {@linkcode RemotePlaceGeometryLookup}.
 */

import type { AreaGeometry } from "@mailwoman/spatial/geometries/simplify"

/**
 * HTTP status indicating the polygon layer holds no boundary for the requested place id.
 */
const HTTP_NOT_FOUND = 404

/**
 * Prefix of the place-geometry route before the Who's On First id segment.
 */
export const PLACE_GEOMETRY_ROUTE_PREFIX = "/v1/place/"

/**
 * Suffix of the place-geometry route after the Who's On First id segment.
 */
export const PLACE_GEOMETRY_ROUTE_SUFFIX = "/geometry"

/**
 * Builds the Worker route path for one Who's On First place id.
 */
export function placeGeometryRoute(sprID: number): string {
	return `${PLACE_GEOMETRY_ROUTE_PREFIX}${sprID}${PLACE_GEOMETRY_ROUTE_SUFFIX}`
}

/**
 * One answer from `GET /v1/place/:id/geometry`, with the boundary source's credit and license.
 */
export interface PlaceGeometryRouteResponse {
	id: number
	geometry: AreaGeometry
	attribution: string
	license: string
}

/**
 * Reads simplified Who's On First admin polygons through the gazetteer Worker's geometry route.
 *
 * A 404 returns `null` because the polygon layer holds no geometry for that id.
 * Any other non-2xx status throws, so a failed request never reads as a missing boundary.
 */
export class RemotePlaceGeometryLookup {
	readonly #baseURL: URL

	constructor(baseURL: URL) {
		this.#baseURL = baseURL
	}

	async get(sprID: number): Promise<AreaGeometry | null> {
		const url = new URL(placeGeometryRoute(sprID), this.#baseURL)
		const response = await fetch(url)

		if (response.status === HTTP_NOT_FOUND) return null

		if (!response.ok) throw new Error(`The place geometry route answered ${response.status}`)

		const { geometry } = (await response.json()) as PlaceGeometryRouteResponse

		return geometry
	}
}
