// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Compares a POI row's category with the category a venue name's last word states.
 */

import { getPOICategory, lookupPOICategory } from "@mailwoman/poi-taxonomy"

/**
 * Maps OpenStreetMap `key:value` POI categories (stored in `poi-osm.db`) to Overture taxonomy IDs
 * so head-word compatibility checks accept OpenStreetMap stations, airports, museums, and venues.
 */
const OSM_TO_OVERTURE_CATEGORY: Readonly<Record<string, string>> = {
	"aeroway:aerodrome": "airport",
	"aeroway:terminal": "airport_terminal",
	"aeroway:helipad": "airport",
	"railway:station": "train_station",
	"railway:halt": "train_station",
	"railway:stop": "train_station",
	"railway:platform": "train_station",
	"public_transport:station": "train_station",
	"public_transport:stop_position": "train_station",
	"public_transport:platform": "train_station",
	"tourism:museum": "museum",
	"tourism:hotel": "hotel",
	"tourism:motel": "motel",
	"tourism:hostel": "hostel",
	"tourism:guest_house": "bed_and_breakfast",
	"tourism:attraction": "landmark_and_historical_building",
	"tourism:artwork": "landmark_and_historical_building",
	"tourism:viewpoint": "landmark_and_historical_building",
	"tourism:zoo": "zoo",
	"tourism:aquarium": "aquarium",
	"tourism:theme_park": "amusement_park",
	"historic:castle": "castle",
	"historic:monument": "monument",
	"historic:memorial": "monument",
	"historic:ruins": "landmark_and_historical_building",
	"historic:archaeological_site": "landmark_and_historical_building",
	"amenity:university": "college_university",
	"amenity:college": "college_university",
	"amenity:school": "school",
	"amenity:library": "library",
	"amenity:hospital": "hospital",
	"amenity:theatre": "performing_arts",
	"amenity:cinema": "cinema",
	"amenity:arts_centre": "arts_and_entertainment",
	"amenity:place_of_worship": "church_cathedral",
	"amenity:restaurant": "restaurant",
	"amenity:cafe": "cafe",
	"amenity:bar": "bar",
	"amenity:pub": "pub",
	"amenity:pharmacy": "pharmacy",
	"amenity:bank": "bank",
	"amenity:post_office": "post_office",
	"amenity:parking": "parking",
	"leisure:park": "park",
	"leisure:garden": "botanical_garden",
	"leisure:stadium": "stadium_arena",
	"shop:mall": "shopping_center",
}

/**
 * Legacy or variant Overture POI category IDs that do not appear verbatim in `@mailwoman/poi-taxonomy`.
 */
const OVERTURE_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
	shopping_mall: "shopping_center",
}

/**
 * Dual-use venue head words that also appear in the street-morphology FST.
 *
 * A prefix-stripped venue retry ending in one of these words passes only when the matched POI
 * row's category explicitly confirms the venue sense (see {@link dualUseVenueHeadConfirmed}).
 */
const DUAL_USE_VENUE_HEADS: ReadonlySet<string> = new Set(["mall", "plaza", "tower", "center", "centre"])

function resolveCategoryHierarchy(categoryID: string): readonly string[] | null {
	const direct = getPOICategory(categoryID)

	if (direct) return direct.hierarchy

	const normalized = categoryID.trim().toLowerCase()
	const mapped = OVERTURE_CATEGORY_ALIASES[normalized] ?? OSM_TO_OVERTURE_CATEGORY[normalized]

	if (mapped) {
		return getPOICategory(mapped)?.hierarchy ?? [mapped]
	}

	const colon = normalized.indexOf(":")

	if (colon > 0) {
		const rawValue = normalized.slice(colon + 1)
		const byID = getPOICategory(rawValue)

		if (byID) return byID.hierarchy

		const byWord = lookupPOICategory(rawValue.replaceAll("_", " "))[0]?.category

		if (byWord) return byWord.hierarchy
	}

	return null
}

/**
 * Returns whether a word is a POI category, as `Airport` is and `London` isn't.
 */
export function isVenueCategoryWord(word: string): boolean {
	return lookupPOICategory(word).length > 0
}

/**
 * Returns whether a POI row's category agrees with the last word of the name that found it.
 *
 * A name whose last word is a category, such as `Airport` in `JFK Airport`,
 * states what the place is, so a row filed as a locksmith cannot answer it.
 * A row filed under a narrower category passes: `airport_terminal` sits under `airport`.
 *
 * Every row passes for a name whose last word is no category, such as `Building`.
 */
export function rowFitsVenueHead(name: string, categoryID: string | null): boolean {
	const head = name.trim().split(/\s+/u).at(-1)

	if (!head) return true

	const stated = lookupPOICategory(head)[0]?.category

	if (!stated) return true

	if (!categoryID) return false

	return resolveCategoryHierarchy(categoryID)?.includes(stated.id) ?? false
}

/**
 * Returns whether `name` ends in a bounded dual-use venue head and `categoryID`
 * confirms a matching POI category.
 *
 * Unlike {@link rowFitsVenueHead}, this predicate is non-vacuous: a missing,
 * unknown, or unrelated category always returns `false`.
 */
export function dualUseVenueHeadConfirmed(name: string, categoryID: string | null): boolean {
	if (!categoryID) return false

	const head = name
		.trim()
		.split(/\s+/u)
		.at(-1)
		?.replaceAll(/[.,'’]/g, "")
		.toLowerCase()

	if (!head || !DUAL_USE_VENUE_HEADS.has(head)) return false

	const hierarchy = resolveCategoryHierarchy(categoryID)

	if (!hierarchy?.length) return false

	switch (head) {
		case "mall":
			return hierarchy.includes("shopping_center")
		case "plaza":
			return hierarchy.includes("plaza") || hierarchy.includes("shopping_center")
		case "tower":
			return hierarchy.includes("tower") || hierarchy.includes("landmark_and_historical_building")
		case "center":
		case "centre":
			return (
				hierarchy.some((id) => id.endsWith("_center") || id.endsWith("_centers")) ||
				hierarchy.includes("arts_and_entertainment")
			)
		default:
			return false
	}
}
