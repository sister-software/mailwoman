// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The street route's interface: the Worker answers it, and a browser reads it
 *   through {@linkcode RemoteStreetTable}.
 *
 *   The tier below chooses one answer from the table's rows, the same way for every country.
 */

import type { SourceCorroboration } from "@mailwoman/core/geocode"
import type {
	CrossingHit,
	CrossingTableQuery,
	StreetTableHit,
	StreetTableLookup,
	StreetTableQuery,
} from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

/**
 * The route that reads streets.
 */
export const STREET_ROUTE = "/v1/streets"

/**
 * The route that reads crossings.
 */
export const CROSSING_ROUTE = "/v1/crossings"

/**
 * Source-order precedence modes supported by the street and crossing routes.
 */
export type StreetSourceOrder = "registers-first" | "osm-first" | "osm-first-strict"

/**
 * Manifest provenance ID of the street table that supplied the winning hits
 * (for example `"openstreetmap"`, `"os-open-roads:gb"`, or `"tiger:us"`), or `null` on an empty miss.
 */
export type StreetTableSource = string | null

/**
 * One answer from either route, with the winning source's credit and optional corroboration.
 *
 * Includes `release` from the answering manifest and `osmRelease` when OpenStreetMap contributed.
 */
export interface StreetRouteResponse<Hit> {
	hits: Hit[]
	source: StreetTableSource
	sourceOrder: StreetSourceOrder
	release?: string
	corroboration?: SourceCorroboration
	osmRelease?: string
	attribution: string | null
	license: string | null
}

const appendPlaces = (url: URL, places: readonly number[] | undefined) => {
	for (const place of places ?? []) {
		url.searchParams.append("place", String(place))
	}
}

const appendScopeParams = (
	url: URL,
	scope: { country?: string; near?: { lat: number; lon: number; radiusM: number } }
) => {
	const country = scope.country?.trim().toUpperCase()

	if (country) {
		url.searchParams.set("country", country)
	}

	if (scope.near) {
		url.searchParams.set("near", `${scope.near.lat},${scope.near.lon}`)
		url.searchParams.set("radius", String(scope.near.radiusM))
	}
}

/**
 * Options for {@linkcode RemoteStreetTable}.
 */
export interface RemoteStreetTableOptions {
	sourceOrder?: StreetSourceOrder
}

/**
 * Reads the street table through the Worker's routes.
 *
 * A failed request throws, because an empty answer would claim the table holds no such street.
 */
export class RemoteStreetTable implements StreetTableLookup {
	readonly #baseURL: URL
	readonly #sourceOrder?: StreetSourceOrder

	constructor(baseURL: URL, options?: RemoteStreetTableOptions) {
		this.#baseURL = baseURL
		this.#sourceOrder = options?.sourceOrder
	}

	async #read<Hit>(url: URL): Promise<Hit[]> {
		if (this.#sourceOrder) {
			url.searchParams.set("sourceOrder", this.#sourceOrder)
		}

		const response = await fetch(url)

		if (!response.ok) throw new Error(`The street table route answered ${response.status}`)

		const { hits } = (await response.json()) as StreetRouteResponse<Hit>

		return hits
	}

	findStreets({ street, country, places, near }: StreetTableQuery): Promise<StreetTableHit[]> {
		const url = new URL(STREET_ROUTE, this.#baseURL)

		url.searchParams.set("street", street)
		appendPlaces(url, places)
		appendScopeParams(url, { country, near })

		return this.#read(url)
	}

	findCrossings({ first, second, country, places, near }: CrossingTableQuery): Promise<CrossingHit[]> {
		const url = new URL(CROSSING_ROUTE, this.#baseURL)

		url.searchParams.set("first", first)
		url.searchParams.set("second", second)
		appendPlaces(url, places)
		appendScopeParams(url, { country, near })

		return this.#read(url)
	}
}

/**
 * A resolved place an address states, deepest first in the list a caller passes.
 */
export interface StatedPlace {
	id: number
	lat: number
	lon: number
}

/**
 * What the street table answered, and how sure the answer is.
 */
export interface StreetTableAnswer {
	lat: number
	lon: number
	name: string
	/**
	 * The merged street's length.
	 * It bounds how far the answer can sit from the address.
	 */
	meters: number
	/**
	 * The evidence that chose this street.
	 */
	basis: "postcode" | "place" | "near_place"
	/**
	 * The other streets the same words could mean, nearest the evidence first.
	 * A non-empty list marks the answer as ambiguous.
	 */
	alternatives: StreetTableHit[]
	/**
	 * Whether the address states a postcode and no street of this name lies within reach of its point.
	 */
	postcodeDisagrees: boolean
}

/**
 * How far a postcode's point may sit from a street the same address states.
 */
const POSTCODE_REACH_METERS = 2000

/**
 * How far a street may sit from a place that the table holds as a point with no extent.
 */
const PLACE_REACH_METERS = 5000

const answerFrom = (
	ranked: StreetTableHit[],
	basis: StreetTableAnswer["basis"],
	postcodeDisagrees = false
): StreetTableAnswer | null => {
	const [best, ...alternatives] = ranked

	return best
		? { lat: best.lat, lon: best.lon, name: best.name, meters: best.meters, basis, alternatives, postcodeDisagrees }
		: null
}

/**
 * Chooses a street from the table's rows.
 *
 * A postcode's point decides first, because it locates the address directly.
 * A postcode can cover an area wider than its reach, so a postcode no street reaches
 * falls through to the stated places and the answer reports the disagreement.
 *
 * Each stated place is tried deepest first, ranking its rows by distance from the place's own point.
 */
export async function readStreetFromTable(
	lookup: StreetTableLookup,
	query: {
		street: string
		country?: string | null
		places: readonly StatedPlace[]
		postcodePoint?: { lat: number; lon: number } | null
	}
): Promise<StreetTableAnswer | null> {
	const { street, places, postcodePoint } = query
	const country = query.country?.trim().toUpperCase() || undefined

	if (postcodePoint) {
		const near = { ...postcodePoint, radiusM: POSTCODE_REACH_METERS }

		const answer = answerFrom(await lookup.findStreets({ street, near, ...(country ? { country } : {}) }), "postcode")

		if (answer) return answer
	}

	const postcodeDisagrees = Boolean(postcodePoint)

	for (const place of places) {
		const hits = await lookup.findStreets({ street, places: [place.id], ...(country ? { country } : {}) })

		if (hits.length) {
			const distance = ({ lat, lon }: StreetTableHit) => haversine(place.lat, place.lon, lat, lon, "meters")

			return answerFrom(
				hits.toSorted((a, b) => distance(a) - distance(b)),
				"place",
				postcodeDisagrees
			)
		}
	}

	for (const place of places) {
		const near = { lat: place.lat, lon: place.lon, radiusM: PLACE_REACH_METERS }

		const answer = answerFrom(
			await lookup.findStreets({ street, near, ...(country ? { country } : {}) }),
			"near_place",
			postcodeDisagrees
		)

		if (answer) return answer
	}

	return null
}
