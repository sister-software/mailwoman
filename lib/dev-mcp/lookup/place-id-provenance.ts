// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Classifies a gazetteer place ID by the source that minted it.
 *
 *   `spr.id` is a real Who's On First ID only for WOF rows.
 *   The places the build adds from Overture and GeoNames take synthetic IDs in
 *   reserved ranges above every WOF ID.
 *   Those IDs do not resolve on spelunker.
 */

import { syntheticIDRangeOf } from "@mailwoman/core/resolver/synthetic-id-ranges"

/**
 * The source whose build step minted a place ID.
 */
export const PlaceIDSource = {
	/**
	 * A real Who's On First ID, below every synthetic base.
	 * It resolves on spelunker.
	 */
	WOF: "wof",
	/**
	 * A synthetic ID from the Overture `divisions` backfill.
	 * The backfill hashes the GERS ID into its reserved range.
	 */
	Overture: "overture",
	/**
	 * A synthetic ID from the places the GeoNames alias step adds.
	 */
	GeoNames: "geonames",
	/**
	 * A synthetic ID from the postcodes the GeoNames postal step adds.
	 * Its range sits above the alias step's range.
	 */
	GeoNamesPostal: "geonames-postal",
	/**
	 * A synthetic ID from the Dutch PC6 postcode database.
	 */
	NLPC6: "nl-pc6",
	/**
	 * A synthetic ID from the LINZ New Zealand locality database.
	 */
	NZLocality: "nz-locality",
	/**
	 * A synthetic ID from Ordnance Survey Code-Point Open.
	 */
	CodePoint: "codepoint",
	/**
	 * A synthetic ID from the Northern Ireland OSM postcode database.
	 */
	NIOSM: "ni-osm",
	/**
	 * A synthetic ID from the Prague municipal districts database.
	 */
	CZDistrict: "cz-district",
	/**
	 * A synthetic ID from the Taiwan civil-affairs district database.
	 */
	TWDistrict: "tw-district",
	/**
	 * A synthetic ID from the French BAN missing-communes locality database.
	 */
	FRBANLocality: "fr-ban-locality",
	/**
	 * A synthetic ID from an Overture postcode centroid extract.
	 */
	OverturePostal: "overture-postal",
	/**
	 * A synthetic ID from the GeoNames international postcode extract.
	 */
	GeoNamesIntlPostal: "geonames-intl-postal",
	/**
	 * A synthetic ID from the India Post PIN code database.
	 */
	IndiaPostPostal: "indiapost-postal",
} as const

/**
 * One place ID source.
 */
export type PlaceIDSource = (typeof PlaceIDSource)[keyof typeof PlaceIDSource]

/**
 * The provenance of one place ID.
 */
export interface PlaceIDProvenance {
	id_source: PlaceIDSource
	/**
	 * The ID as a Who's On First ID, or `null` when it is synthetic.
	 * The field is always present.
	 */
	wof_id: number | null
	/**
	 * The spelunker permalink, or `null` for a synthetic ID.
	 */
	wof_url: string | null
}

/**
 * Classifies a place ID by the range it falls in.
 *
 * The range bounds come from `SYNTHETIC_ID_RANGES`.
 * Every registered synthetic range resolves to its source name with null WOF fields.
 */
export function placeIDProvenance(id: number): PlaceIDProvenance {
	const range = syntheticIDRangeOf(id)

	if (range) {
		return { id_source: range.name, wof_id: null, wof_url: null }
	}

	return { id_source: PlaceIDSource.WOF, wof_id: id, wof_url: `https://spelunker.whosonfirst.org/id/${id}` }
}

/**
 * Returns a note with the count of synthetic IDs per source.
 *
 * @returns `null` when every ID is a real WOF ID.
 */
export function syntheticIDNote(ids: readonly number[]): string | null {
	const counts = new Map<PlaceIDSource, number>()

	for (const id of ids) {
		const { id_source } = placeIDProvenance(id)
		counts.set(id_source, (counts.get(id_source) ?? 0) + 1)
	}

	const synthetic = [...counts].filter(([source]) => source !== PlaceIDSource.WOF)

	if (!synthetic.length) return null

	const parts = synthetic.map(([source, n]) => `${n} ${source}`).join(", ")

	return (
		`${parts} — those ids are SYNTHETIC, minted by a non-WOF source in a reserved range above every real WOF id, and they ` +
		"resolve to nothing on spelunker. `wof_id` is null on exactly those rows; a row with a non-null `wof_id` is a " +
		"real Who's On First record and `wof_url` links it."
	)
}
