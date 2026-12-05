// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Row mappers and concordance schema for building `places-osm.db` directly from enriched
 * OpenStreetMap Parquet staging partitions, retiring the Photon OpenSearch scroll.
 */

import { OSM_LANDMARK_PREFIX } from "@mailwoman/core/resolver"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { landmarkNameKey, type LandmarkNameTable } from "@mailwoman/resolver-wof-sqlite/landmark/rows"
import { shortCellToInt } from "@mailwoman/spatial"
import { latLngToCell } from "@sister.software/h3"

import { STAGING_SPINE_H3_RESOLUTION } from "#tools/staging/types"

/**
 * The OSM `key=value` landmark classes indexed into `landmark_name`, matching the
 * Photon-scrolled `OSM_PLACE_CLASSES` set so name lookups answer the same venues.
 */
export const OSM_STAGING_PLACE_CLASSES: Readonly<Record<string, readonly string[]>> = {
	leisure: ["park", "nature_reserve", "garden", "stadium"],
	tourism: ["museum", "attraction", "viewpoint", "zoo", "theme_park", "gallery"],
	historic: ["monument", "memorial", "castle"],
	man_made: ["lighthouse"],
	amenity: ["hospital", "school", "university", "library", "theatre", "place_of_worship"],
	aeroway: ["aerodrome"],
	place: ["islet", "island"],
}

const OSM_PLACE_TAG_SET = new Set<string>(
	Object.entries(OSM_STAGING_PLACE_CLASSES).flatMap(([key, values]) => values.map((value) => `${key}=${value}`))
)

const CLASS_BASE_IMPORTANCE: Readonly<Record<string, number>> = Object.fromEntries(
	(
		[
			["aeroway", "aerodrome", 0.45],
			["amenity", "university", 0.42],
			["leisure", "stadium", 0.4],
			["tourism", "museum", 0.38],
			["tourism", "theme_park", 0.38],
			["tourism", "zoo", 0.38],
			["historic", "castle", 0.36],
			["amenity", "hospital", 0.35],
			["tourism", "attraction", 0.32],
			["leisure", "nature_reserve", 0.32],
			["amenity", "theatre", 0.3],
			["place", "island", 0.3],
			["man_made", "lighthouse", 0.28],
			["historic", "monument", 0.28],
			["tourism", "gallery", 0.28],
			["leisure", "park", 0.25],
			["amenity", "library", 0.24],
			["leisure", "garden", 0.22],
			["place", "islet", 0.22],
			["tourism", "viewpoint", 0.2],
			["amenity", "school", 0.2],
			["amenity", "place_of_worship", 0.18],
			["historic", "memorial", 0.18],
		] as const
	).map(([key, value, weight]) => [`${key}=${value}`, weight])
)

/**
 * Companion table preserving Phase 2B enrichment (`concorded_wof_id`, `concordance_basis`,
 * `wikidata`, `wof_ids`) on every OSM place and venue landmark written into `places-osm.db`.
 */
export interface OSMPlaceConcordanceTable {
	qid: string
	element_type: string
	element_id: number
	primary_tag: string
	name: string | null
	country: string | null
	wikidata: string | null
	concorded_wof_id: number | null
	concordance_basis: string | null
	wof_ids_json: string
	wof_basis: string | null
}

/**
 * Input fields required to project one staging row into `landmark_name` rows.
 */
export interface StagingOSMPlaceInput {
	elementType: string
	elementID: number
	primaryTag: string
	name: string | null
	country: string | null
	lat: number
	lon: number
	wikidata: string | null
	tagsJSON: string
	/**
	 * Row kind stored in `landmark_name` (`"venue"` for POIs and islands, `"settlement"` for place rows).
	 *
	 * @defaultValue `"venue"`
	 */
	kind?: "venue" | "settlement"
}

/**
 * Returns whether an OSM `key=value` tag belongs to {@link OSM_STAGING_PLACE_CLASSES}.
 */
export function matchesOSMPlaceClass(primaryTag: string): boolean {
	return OSM_PLACE_TAG_SET.has(primaryTag)
}

/**
 * Formats the primary `key=value` tag for one `kind=place` staging row from
 * its `place` and `boundary` columns.
 */
export function stagingPlacePrimaryTag(place: string | null, boundary: string | null): string {
	const trimmedPlace = place?.trim()

	if (trimmedPlace) return `place=${trimmedPlace}`

	const trimmedBoundary = boundary?.trim()

	if (trimmedBoundary) return `boundary=${trimmedBoundary}`

	return "place=unknown"
}

const NON_CLASSIFICATION_TAG_KEYS = new Set([
	"alt_name",
	"ele",
	"int_name",
	"name",
	"note",
	"official_name",
	"opening_hours",
	"phone",
	"population",
	"ref",
	"short_name",
	"source",
	"url",
	"website",
	"wikidata",
	"wikipedia",
])

/**
 * Extracts distinct secondary `key=value` classification tags from `tags_json`.
 *
 * Excludes `primaryTag`, address tags (`addr:*`), name tags (`name:*`), and descriptive metadata keys.
 */
export function extractSecondaryOSMTags(primaryTag: string, tagsJSON: string): string[] {
	const tags = parseStagingTagsJSON(tagsJSON)
	const secondary = new Set<string>()

	for (const [key, value] of Object.entries(tags)) {
		if (
			NON_CLASSIFICATION_TAG_KEYS.has(key) ||
			key.startsWith("addr:") ||
			key.startsWith("name:") ||
			key.startsWith("source:")
		) {
			continue
		}

		const formatted = `${key}=${value}`

		if (formatted !== primaryTag) {
			secondary.add(formatted)
		}
	}

	return [...secondary].toSorted()
}

/**
 * Formats an OSM element type and ID into the `osm:<N|W|R><id>` key `LandmarkSqliteLookup` reads.
 */
export function osmElementQID(elementType: string, elementID: number): string | null {
	if (!Number.isFinite(elementID) || elementID <= 0) return null

	const normalized = elementType.trim().toLowerCase()

	const prefix =
		normalized === "node" || normalized === "n"
			? "N"
			: normalized === "way" || normalized === "w"
				? "W"
				: normalized === "relation" || normalized === "r"
					? "R"
					: null

	return prefix ? `${OSM_LANDMARK_PREFIX}${prefix}${elementID}` : null
}

/**
 * Parses `tags_json` safely into a string dictionary.
 */
export function parseStagingTagsJSON(tagsJSON: string): Record<string, string> {
	if (!tagsJSON || tagsJSON === "{}") return {}

	const raw = tryParsingJSON<Record<string, unknown>>(tagsJSON)

	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}

	const parsed: Record<string, string> = {}

	for (const [key, value] of Object.entries(raw)) {
		if (typeof value === "string" && value.trim().length) {
			parsed[key] = value.trim()
		}
	}

	return parsed
}

/**
 * Extracts default and translated names from `tags_json`
 * (`name`, `name:*`, `int_name`, `alt_name`, `official_name`).
 */
export function extractNamesFromTags(
	tags: Readonly<Record<string, string>>,
	fallbackName: string | null
): { displayName: string; allNames: string[] } | null {
	const defaultName = tags["name"] ?? fallbackName?.trim() ?? null
	const englishName = tags["name:en"] ?? null
	const displayName = englishName ?? defaultName

	if (!displayName) return null

	const allNames: string[] = [displayName]

	if (defaultName && defaultName !== displayName) {
		allNames.push(defaultName)
	}

	for (const [key, value] of Object.entries(tags)) {
		if (
			key.startsWith("name:") ||
			key === "int_name" ||
			key === "official_name" ||
			key === "alt_name" ||
			key === "short_name"
		) {
			// Skip metadata tags such as `name:etymology:wikidata` or `name:source`.
			if (key.includes(":etymology") || key.includes(":source") || key.includes(":pronunciation")) continue

			allNames.push(value)
		}
	}

	return { displayName, allNames }
}

/**
 * Computes a deterministic importance score in `[0.15, 0.75]` from class weight, Wikidata/Wikipedia
 * presence, and translation breadth so namesakes rank consistently without Photon's clickrank index.
 */
export function estimateOSMPlaceImportance(
	primaryTag: string,
	tags: Readonly<Record<string, string>>,
	wikidata: string | null,
	translationCount: number
): number {
	let score = CLASS_BASE_IMPORTANCE[primaryTag] ?? 0.2

	if (wikidata || tags["wikidata"]) {
		score += 0.12
	}

	if (tags["wikipedia"]) {
		score += 0.08
	}

	if (translationCount > 1) {
		score += Math.min(0.1, Math.log2(translationCount) * 0.03)
	}

	return Math.min(0.75, Math.round(score * 1e6) / 1e6)
}

/**
 * Projects one staging OSM venue/landmark row into its `landmark_name` rows (one per distinct name key).
 */
export function stagingRowToLandmarkNameRows(input: StagingOSMPlaceInput): LandmarkNameTable[] {
	const qid = osmElementQID(input.elementType, input.elementID)

	if (!qid || !Number.isFinite(input.lat) || !Number.isFinite(input.lon)) return []

	const tags = parseStagingTagsJSON(input.tagsJSON)
	const extracted = extractNamesFromTags(tags, input.name)

	if (!extracted) return []

	const h3Cell = shortCellToInt(latLngToCell(input.lat, input.lon, STAGING_SPINE_H3_RESOLUTION))
	const country = input.country?.trim().toUpperCase() || null
	const rows = new Map<string, LandmarkNameTable>()

	const importance = estimateOSMPlaceImportance(
		input.primaryTag,
		tags,
		input.wikidata,
		new Set(extracted.allNames).size
	)

	for (const written of extracted.allNames) {
		const key = landmarkNameKey(written)

		if (key.length < 2 || rows.has(key)) continue

		rows.set(key, {
			name_key: key,
			qid,
			name: extracted.displayName,
			kind: input.kind ?? "venue",
			country,
			latitude: input.lat,
			longitude: input.lon,
			sitelinks: 0,
			code: null,
			is_primary: 0,
			importance,
			h3_cell: h3Cell,
		})
	}

	return [...rows.values()]
}
