// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The POI route's interface: the Worker answers `GET /v1/pois?name=&near=&radius=` from `poi-osm.db`.
 *   A browser reads it through {@linkcode RemotePOILookup}.
 */

import type { StreetTableArea } from "@mailwoman/resolver-wof-sqlite/labels/street/table"

/**
 * HTTP route path for OpenStreetMap POI lookups on the gazetteer Worker.
 */
export const POI_ROUTE = "/v1/pois"

/**
 * Parameters for a remote or RPC POI lookup.
 */
export interface POIRouteQuery {
	name: string
	near?: StreetTableArea
	place?: number
	country?: string
	limit?: number
}

/**
 * One POI match returned by `GET /v1/pois` and `GazetteerWorker.findPOIs`.
 */
export interface POIRouteHit {
	name: string
	categoryID: string | null
	brandWikidata: string | null
	lat: number
	lon: number
	country: string
	confidence: number
	distanceM: number | null
	street: string | null
}

/**
 * One answer from `GET /v1/pois`, with OpenStreetMap attribution and release metadata.
 */
export interface POIRouteResponse {
	hits: POIRouteHit[]
	source: "openstreetmap"
	osmRelease: string
	attribution: string
	license: string
}

/**
 * Reads OpenStreetMap POIs through the gazetteer Worker's `/v1/pois` route.
 *
 * A failed request throws, because an empty list would claim the layer holds no matching POI.
 */
export class RemotePOILookup {
	readonly #routeURL: URL

	constructor(baseURL: URL) {
		this.#routeURL = new URL(POI_ROUTE, baseURL)
	}

	async find(query: POIRouteQuery): Promise<POIRouteHit[]> {
		const url = new URL(this.#routeURL)

		url.searchParams.set("name", query.name)

		if (query.near) {
			url.searchParams.set("near", `${query.near.lat},${query.near.lon}`)
			url.searchParams.set("radius", String(query.near.radiusM))
		}

		if (typeof query.place === "number") {
			url.searchParams.set("place", String(query.place))
		}

		if (query.country) {
			url.searchParams.set("country", query.country)
		}

		if (typeof query.limit === "number") {
			url.searchParams.set("limit", String(query.limit))
		}

		const response = await fetch(url)

		if (!response.ok) throw new Error(`The POI route answered ${response.status}`)

		const { hits } = (await response.json()) as POIRouteResponse

		return hits
	}
}
