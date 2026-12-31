// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { escapeRegExp } from "@mailwoman/core/strings/regexp"
import { stringifyJSON } from "@mailwoman/core/values/json"

/**
 *   OverpassQL export emitter over a POI intent (spec §1: "we print the query. we never run it").
 *
 *   Overpass isn't a serving backend — this exists so users who live in
 *   Overpass-turbo can take a mailwoman intent there.
 *   The category→OSM-tag mapping is the caller's input (from `@mailwoman/poi-taxonomy`'s `osmTag`);
 *   the emitter is a pure string builder.
 *
 *   This package must not depend on `@mailwoman/core`, so `OverpassIntentLike` below
 *   is a local structural type covering exactly what the emitter reads.
 *   `POIIntent` (`@mailwoman/core/pipeline`) is structurally assignable to it —
 *   callers pass a real `POIIntent` without a cast.
 *
 *   `mailwoman/poi-overpass.ts` is a thin re-export of this module, kept for backward compatibility.
 *
 *   Two escaping contexts: the category branch and the `area["name"="…"]` anchor
 *   scope are string equality, so `escapeQL` by itself is correct.
 *   The brand/name branches interpolate into a `~"…"` regex context, so they need
 *   `escapeQLRegex` to neutralize regex metacharacters first.
 */

/**
 * Minimal structural shape the emitter reads off a POI intent.
 *
 * `@mailwoman/core/pipeline`'s `POIIntent` satisfies this — no cast needed at call sites —
 * but this package doesn't depend on core to define it.
 */
export interface OverpassIntentLike {
	subject:
		| { kind: "category"; categoryIDs: string[] }
		| { kind: "brand"; name: string }
		| { kind: "name"; text: string }
	/**
	 * Spatial anchor: the parse of the split-off remainder text, or `null` when the query has none.
	 */
	anchor: {
		tree: {
			roots: ReadonlyArray<{
				tag: string
				value: string
				metadata?: Record<string, unknown> | null
			}>
		} | null
	} | null
}

/**
 * Escape a value for an OverpassQL double-quoted string.
 */
function escapeQL(value: string): string {
	return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')
}

/**
 * Escape regex metacharacters.
 * The `~` operator's value is a regex rather than a literal.
 */
function escapeQLRegex(value: string): string {
	return escapeQL(escapeRegExp(value))
}

export interface EmitOverpassOpts {
	/**
	 * One `key=value` OSM tag per category the subject reaches (from `CategoryRecord.osmTag`),
	 * in the subject's own order.
	 *
	 * A subject reaching several categories emits an OverpassQL union over them.
	 * Overpass answers the same set the POI branch searches.
	 * The emitter states no preference between the members.
	 */
	osmTags?: string[]
	/**
	 * Multi-tag filter clauses per category (for example `[["amenity=restaurant", "cuisine=chinese"]]`).
	 * Takes precedence over `osmTags` when provided.
	 */
	osmTagSets?: ReadonlyArray<ReadonlyArray<string>>
	/**
	 * Radius for around-filters when the anchor is a bias point (future); default 10000.
	 */
	radiusM?: number
}

/**
 * Fallback OSM `key=value` tags for common Overture taxonomy nodes without a
 * curated `osmTag` in `taxonomy.json`.
 * Checked from deepest hierarchy node to shallowest.
 */
const OVERPASS_FALLBACK_OSM_TAGS: Readonly<Record<string, string>> = {
	bakery: "shop=bakery",
	bar: "amenity=bar",
	pub: "amenity=pub",
	coffee_shop: "amenity=cafe",
	tea_room: "amenity=cafe",
	ice_cream_shop: "amenity=ice_cream",
	grocery_store: "shop=supermarket",
	convenience_store: "shop=convenience",
	bookstore: "shop=books",
	cinema: "amenity=cinema",
	museum: "tourism=museum",
	art_gallery: "tourism=gallery",
	theaters_and_performance_venues: "amenity=theatre",
	gym: "leisure=fitness_centre",
	fitness_center: "leisure=fitness_centre",
	school: "amenity=school",
	university: "amenity=university",
	college_university: "amenity=university",
	place_of_worship: "amenity=place_of_worship",
	dentist: "amenity=dentist",
	doctor: "amenity=doctors",
	veterinarian: "amenity=veterinary",
	post_office: "amenity=post_office",
	police: "amenity=police",
	parking: "amenity=parking",
	ev_charging_station: "amenity=charging_station",
	accommodation: "tourism=hotel",
	eat_and_drink: "amenity=restaurant",
	health_and_medical: "amenity=clinic",
	education: "amenity=school",
	financial_service: "amenity=bank",
	religious_organization: "amenity=place_of_worship",
	arts_and_entertainment: "tourism=attraction",
	attractions_and_activities: "tourism=attraction",
	active_life: "leisure=sports_centre",
	beauty_and_spa: "shop=beauty",
	automotive: "shop=car_repair",
}

/**
 * Broad regional restaurant umbrella categories that shouldn't emit a `cuisine=<stem>` tag.
 */
const UMBRELLA_RESTAURANT_CATEGORIES = new Set([
	"asian_restaurant",
	"latin_american_restaurant",
	"middle_eastern_restaurant",
	"african_restaurant",
	"european_restaurant",
	"fast_food_restaurant",
	"buffet_restaurant",
	"fine_dining_restaurant",
	"family_style_restaurant",
	"breakfast_and_brunch_restaurant",
])

/**
 * Resolves one taxonomy category id to OSM `key=value` predicates for {@link emitOverpassQL}.
 *
 * Walks `hierarchy` from leaf to root and attaches `cuisine=<stem>` for specific `*_restaurant` leaves.
 */
export function resolveOverpassTagSet(
	categoryID: string,
	getCategory: (id: string) => { id: string; hierarchy: readonly string[]; osmTag?: string } | null
): string[] | null {
	const record = getCategory(categoryID)

	if (!record) return null

	if (typeof record.osmTag === "string" && record.osmTag.length) {
		return [record.osmTag]
	}

	let baseTag: string | null = null

	for (let i = record.hierarchy.length - 1; i >= 0; i--) {
		const ancestorID = record.hierarchy[i]!
		const ancestor = getCategory(ancestorID)

		if (typeof ancestor?.osmTag === "string" && ancestor.osmTag.length) {
			baseTag = ancestor.osmTag

			break
		}

		const fallback = OVERPASS_FALLBACK_OSM_TAGS[ancestorID]

		if (fallback) {
			baseTag = fallback

			break
		}
	}

	if (!baseTag) return null

	if (
		baseTag === "amenity=restaurant" &&
		categoryID.endsWith("_restaurant") &&
		!UMBRELLA_RESTAURANT_CATEGORIES.has(categoryID)
	) {
		const cuisine = categoryID.slice(0, -"_restaurant".length)

		if (cuisine) {
			return [baseTag, `cuisine=${cuisine}`]
		}
	}

	return [baseTag]
}

function formatOSMTagPredicate(osmTag: string): string {
	const parts = osmTag.split("=")

	if (parts.length !== 2 || !parts[0] || !parts[1]) {
		throw new Error(`emitOverpassQL: malformed osmTag ${stringifyJSON(osmTag)} — expected key=value`)
	}

	return `["${escapeQL(parts[0])}"="${escapeQL(parts[1])}"]`
}

/**
 * Render an OverpassQL query for the intent.
 *
 * Category subjects need `opts.osmTagSets` or `opts.osmTags`.
 * Name and brand subjects render a case-insensitive name regex.
 *
 * A resolved anchor locality becomes an area scope, narrowed to the resolved ISO country when available.
 *
 * Otherwise the query is global (Overpass-turbo users add their own bbox).
 *
 * Several filters become an OverpassQL union block — `( … ; … ; );` —
 * which is the language's own way of saying "the rows under either tag",
 * and is what a category subject reaching several categories asks for.
 * One filter renders exactly as it always has, with no block around it.
 */
export function emitOverpassQL(intent: OverpassIntentLike, opts: EmitOverpassOpts = {}): string {
	let filters: string[]

	switch (intent.subject.kind) {
		case "category": {
			const tagSets: ReadonlyArray<ReadonlyArray<string>> = opts.osmTagSets?.length
				? opts.osmTagSets
				: opts.osmTags?.length
					? opts.osmTags.map((tag) => [tag])
					: []

			if (!tagSets.length) {
				throw new Error(
					`emitOverpassQL: category subject ${intent.subject.categoryIDs.join(", ")} requires opts.osmTags`
				)
			}

			filters = tagSets.map((tags) => {
				if (!tags.length) {
					throw new Error("emitOverpassQL: empty osmTagSet")
				}

				return `nwr${tags.map(formatOSMTagPredicate).join("")}`
			})

			break
		}
		case "brand":
			filters = [`nwr["name"~"${escapeQLRegex(intent.subject.name)}",i]`]
			break
		case "name":
			filters = [`nwr["name"~"${escapeQLRegex(intent.subject.text)}",i]`]
			break
	}

	const localityRoot = intent.anchor?.tree?.roots.find((r) => r.tag === "locality")
	const locality = localityRoot?.value
	const rawCountry = localityRoot?.metadata?.["resolver_country"]
	const country = typeof rawCountry === "string" && /^[A-Z]{2}$/i.test(rawCountry) ? rawCountry.toUpperCase() : null
	const scope = locality ? "(area.anchor)" : ""
	const statements = filters.map((filter) => `${filter}${scope};`)
	const body = statements.length === 1 ? statements[0]! : `(${statements.join("")});`

	if (locality && country) {
		return [
			"[out:json][timeout:25];",
			`area["ISO3166-1"="${escapeQL(country)}"][admin_level=2]->.country;`,
			`area["name"="${escapeQL(locality)}"](area.country)->.anchor;`,
			body,
			"out center;",
		].join("\n")
	}

	if (locality) {
		return ["[out:json][timeout:25];", `area["name"="${escapeQL(locality)}"]->.anchor;`, body, "out center;"].join("\n")
	}

	return ["[out:json][timeout:25];", body, "out center;"].join("\n")
}
