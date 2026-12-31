// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared Who's On First sub-country containment grid used by both the street table
 * builder (`streets.ts`) and the unified OpenStreetMap staging assignment job.
 *
 * A point inside one or more polygon boundaries from `wof-polygons.db` receives `"boundary"` basis.
 * A point outside every polygon boundary that still falls inside a candidate bounding box from
 * `candidate.db` receives `"bbox"` basis (either every boundary-less candidate whose box contains it,
 * or the single smallest containing candidate box when every containing candidate has a polygon).
 *
 * Every returned place list is ordered smallest bounding-box area first.
 */

import { parseJSONStrict } from "@mailwoman/core/values/json"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import type { PolygonDatabase } from "@mailwoman/resolver-wof-sqlite/schema/polygon"
import { geometryContains, type ParsedGeometry } from "@mailwoman/spatial/geometries/polygon"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"

/**
 * Evidence class for a point's Who's On First place assignment.
 */
export type WOFContainmentBasis = "boundary" | "bbox" | "none"

/**
 * One sub-country candidate place indexed in {@link PlaceGrid}.
 */
export interface PlaceGridEntry {
	id: number
	minLat: number
	maxLat: number
	minLon: number
	maxLon: number
	boundary: ParsedGeometry | null
}

/**
 * Ordered containing places and containment basis for one coordinate.
 */
export interface PlaceGridAssignment {
	places: readonly PlaceGridEntry[]
	ids: readonly number[]
	basis: WOFContainmentBasis
}

/**
 * Coarse 0.1-degree spatial index over sub-country Who's On First places.
 */
export interface PlaceGrid {
	readonly places: number
	readonly placesWithBoundary: number
	assign(lat: number, lon: number): PlaceGridAssignment
}

/**
 * Inputs for {@link readPlaceGrid}.
 */
export interface ReadPlaceGridOptions {
	candidatePath: PathBuilderLike
	boundariesPath?: PathBuilderLike
	/**
	 * Upper-case ISO 3166-1 alpha-2 country codes to load from `candidate.db`.
	 */
	countries: readonly string[]
}

const PLACE_GRID_CELLS_PER_DEGREE = 10

const gridCell = (value: number) => Math.floor(value * PLACE_GRID_CELLS_PER_DEGREE)

const boxArea = ({ minLat, maxLat, minLon, maxLon }: PlaceGridEntry) => (maxLat - minLat) * (maxLon - minLon)

const compareByAreaThenID = (a: PlaceGridEntry, b: PlaceGridEntry) => boxArea(a) - boxArea(b) || a.id - b.id

/**
 * Reads sub-country primary candidates for `countries` and indexes their bounding boxes
 * and optional polygon boundaries into a coarse grid.
 */
export function readPlaceGrid(options: ReadPlaceGridOptions): PlaceGrid {
	const { candidatePath, boundariesPath, countries } = options
	const grid = new Map<string, PlaceGridEntry[]>()
	let places = 0
	let placesWithBoundary = 0

	if (countries.length) {
		using db = new DatabaseClient<CandidateDatabase>(candidatePath, { readOnly: true })
		using boundaries = boundariesPath ? new DatabaseClient<PolygonDatabase>(boundariesPath, { readOnly: true }) : null
		const readBoundary = boundaries?.prepare("SELECT geom FROM polygons WHERE id = ?")
		const seen = new Set<number>()

		const rows = db
			.prepare(
				`SELECT c.spr_id AS id, c.min_lat AS minLat, c.max_lat AS maxLat, c.min_lon AS minLon, c.max_lon AS maxLon
				 FROM candidate c
				 JOIN placetype_codes t ON t.id = c.placetype_id
				 JOIN country_codes k ON k.id = c.country_id
				 WHERE k.code IN (${countries.map(() => "?").join(", ")}) AND c.is_primary = 1
				 AND t.placetype IN ('locality', 'localadmin', 'borough', 'macrohood', 'neighbourhood', 'microhood')
				 AND c.max_lat > c.min_lat`
			)
			.iterate(...countries) as Iterable<Omit<PlaceGridEntry, "boundary">>

		for (const row of rows) {
			const id = Number(row.id)

			if (seen.has(id)) continue
			seen.add(id)

			places++

			const stored = readBoundary?.get(id) as { geom: string } | undefined
			let boundary: ParsedGeometry | null = null

			if (stored) {
				try {
					boundary = parseJSONStrict<ParsedGeometry>(stored.geom)
				} catch {
					boundary = null
				}
			}

			if (boundary) {
				placesWithBoundary++
			}

			const place: PlaceGridEntry = { ...row, id, boundary }

			for (let lat = gridCell(row.minLat); lat <= gridCell(row.maxLat); lat++) {
				for (let lon = gridCell(row.minLon); lon <= gridCell(row.maxLon); lon++) {
					const cell = `${lat}:${lon}`
					const held = grid.get(cell)

					if (held) {
						held.push(place)
					} else {
						grid.set(cell, [place])
					}
				}
			}
		}
	}

	const assign = (lat: number, lon: number): PlaceGridAssignment => {
		const inBox = (grid.get(`${gridCell(lat)}:${gridCell(lon)}`) ?? []).filter(
			(place) => lat >= place.minLat && lat <= place.maxLat && lon >= place.minLon && lon <= place.maxLon
		)

		if (!inBox.length) {
			return { places: [], ids: [], basis: "none" }
		}

		const insideBoundary: PlaceGridEntry[] = []
		const boxOnly: PlaceGridEntry[] = []

		for (const place of inBox) {
			if (place.boundary === null) {
				boxOnly.push(place)
			} else if (geometryContains(place.boundary, lon, lat) === true) {
				insideBoundary.push(place)
			}
		}

		if (insideBoundary.length) {
			const ordered = [...insideBoundary, ...boxOnly].toSorted(compareByAreaThenID)

			return {
				places: ordered,
				ids: ordered.map((place) => place.id),
				basis: "boundary",
			}
		}

		if (boxOnly.length) {
			const ordered = boxOnly.toSorted(compareByAreaThenID)

			return {
				places: ordered,
				ids: ordered.map((place) => place.id),
				basis: "bbox",
			}
		}

		// Boundaries leave gaps between towns, so a point inside no boundary belongs to the smallest box that holds it.
		const smallest = inBox.toSorted(compareByAreaThenID).slice(0, 1)

		return {
			places: smallest,
			ids: smallest.map((place) => place.id),
			basis: "bbox",
		}
	}

	return { places, placesWithBoundary, assign }
}
