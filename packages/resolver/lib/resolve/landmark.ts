// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Answers a query that's a place's name, with no street or postcode, from the landmark layer.
 *
 *   The place of that name with the most Wikipedia language editions answers,
 *   and the others stay as alternatives.
 *   A prominence of log10(sitelinks) puts the lead on the scale the admin tier's `declared_ambiguity`
 *   margin reads, so a close call is declared by the same rule that declares one between two towns.
 *
 *   A code written in capitals reads by one rule.
 *   A code a country is written as answers the country, and the airport holding the same
 *   IATA code is listed as an alternative: `AUS` is Australia, then Austin–Bergstrom.
 *
 *   Every other code answers the place holding it: `SFO`, `LHR` and `DTW` are airports.
 *   `writtenCountryCode` states which codes a country claims.
 */

import { walkNodes, type AddressNode } from "@mailwoman/core/decoder"
import {
	EMPTY_PLACE_FIELDS,
	GEONAMES_LANDMARK_PREFIX,
	landmarkPlaceID,
	OSM_LANDMARK_PREFIX,
	type LandmarkHit,
	type LandmarkLookup,
	type ResolvedPlace,
} from "@mailwoman/core/resolver"
import { OutcomeLayer, type ResolveOutcome } from "@mailwoman/core/resolver/outcome"
import { isCountryAirportCollision } from "@mailwoman/registry/overlap/country-airport"
import { isLatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { decorateNode } from "#decorate-node"
import { foldName } from "#fold-name"
import { findWithOutcome, OUTCOME_SET_KEY, OUTCOME_TARGET_KEY, outcomeOrderOf } from "#outcome/fetch"
import { orderWithinLayerByOutcome } from "#outcome/ordering"
import { writtenCountryCode } from "#resolve/country-code"

/**
 * The tags that make an input an address.
 * A landmark name cannot answer an address.
 */
const ADDRESS_TAGS: ReadonlySet<string> = new Set(["house_number", "postcode", "unit", "po_box"])

/**
 * The admin-qualifier tags that mark a query as qualified rather than bare.
 *
 * A foreign-script admin match yields to a landmark only on a bare query.
 */
const QUALIFIER_TAGS: ReadonlySet<string> = new Set(["region", "subregion", "country"])

/**
 * The namesakes a landmark answer lists: OpenStreetMap can hold hundreds of parks under one name.
 */
const LISTED_ALTERNATIVES = 8

/**
 * The farthest a landmark may lie from a locality the input states, matching span rescore's postcode radius.
 */
export const STATED_LOCALITY_RADIUS_KM = 50

/**
 * The farthest a landmark may lie from a stated region or subregion that lacks a bounding box.
 */
const STATED_REGION_RADIUS_KM = 150

/**
 * Reports whether a landmark hit spans the requested ISO 3166-1 alpha-2 country code.
 *
 * Checks the full `countries` set for border landmarks (for example, Matterhorn in CH and IT)
 * and falls back to `hit.country` for single-country hits or legacy databases.
 */
function hitMatchesCountry(hit: LandmarkHit, country: string | undefined): boolean {
	if (!country) return false

	if (hit.countries?.length) return hit.countries.includes(country)

	return hit.country === country
}

/**
 * Keeps the hits permitted by the query's country and finest resolved admin context.
 */
function hitsInContext(hits: readonly LandmarkHit[], context: readonly AddressNode[]): LandmarkHit[] {
	const nodes = [...walkNodes(context)]

	const country = nodes
		.map((node) => node.metadata?.["resolver_country"])
		.find((code): code is string => typeof code === "string")

	const locality = nodes.find((node) => node.tag === "locality" && node.lat != null && node.lon != null)

	const regionScope = locality
		? undefined
		: (nodes.find((node) => node.tag === "subregion" && node.lat != null && node.lon != null) ??
			nodes.find((node) => node.tag === "region" && node.lat != null && node.lon != null))

	const anchor = locality ?? regionScope
	const extent = anchor?.metadata?.["resolver_bbox"]

	const distance = (hit: LandmarkHit) => (anchor ? haversine(anchor.lat!, anchor.lon!, hit.lat, hit.lon) : 0)

	// OpenStreetMap holds a St Mary's in every village, so a town's extent bounds OSM hits.
	// Wikipedia editions separate famous namesakes, so Wikidata hits keep the wider radius.
	// A stated region or subregion without a locality bounds hits to its extent or 150 km.
	const inScope = (hit: LandmarkHit) => {
		if (locality) {
			return hit.qid.startsWith(OSM_LANDMARK_PREFIX) && isLatLonBounds(extent)
				? latLonBoundsContain(extent, hit.lat, hit.lon)
				: distance(hit) <= STATED_LOCALITY_RADIUS_KM
		}

		if (regionScope) {
			return isLatLonBounds(extent)
				? latLonBoundsContain(extent, hit.lat, hit.lon)
				: distance(hit) <= STATED_REGION_RADIUS_KM
		}

		return true
	}

	const kept = hits.filter((hit) => hitMatchesCountry(hit, country) && inScope(hit))

	return kept.every((hit) => hit.qid.startsWith(OSM_LANDMARK_PREFIX))
		? kept.toSorted((a, b) => distance(a) - distance(b))
		: kept
}

/**
 * The place a landmark hit answers.
 *
 * A place from a hit read with an outcome query also holds its outcome set,
 * its data layer, its Wikidata item and its comparable prominence.
 */
export function placeOfLandmark(hit: LandmarkHit): ResolvedPlace {
	const prominence = hit.importance ?? Math.log10(hit.sitelinks + 1)
	const fromOSM = hit.qid.startsWith(OSM_LANDMARK_PREFIX)
	const fromGeoNames = hit.qid.startsWith(GEONAMES_LANDMARK_PREFIX)
	const hasWikidata = !fromOSM && !fromGeoNames

	return {
		...EMPTY_PLACE_FIELDS,
		id: hit.qid,
		name: hit.name,
		placetype: "venue",
		country: hit.country,
		lat: hit.lat,
		lon: hit.lon,
		parent_id: null,
		score: prominence,
		prominence,
		exactMatch: true,
		...(hit.outcomes
			? {
					outcomes: hit.outcomes,
					layer: fromOSM ? OutcomeLayer.OpenStreetMap : OutcomeLayer.Landmarks,
					wikidata: hasWikidata ? hit.qid : null,
					// OpenStreetMap and GeoNames rows have no Wikipedia edition count, so `s(e)` is unknown.
					sitelinkProminence: hasWikidata ? Math.log10(hit.sitelinks + 1) : null,
				}
			: {}),
	}
}

/**
 * Lists every landmark that holds the written code on the resolved country node, as its alternatives.
 *
 * `AUS` answers Australia, and Austin–Bergstrom International Airport is the
 * reading a caller can pick instead.
 * A word spelled like the code, such as the town of Usa under `USA`,
 * isn't a holder of the code and stays out.
 *
 * The list sits on a resolved country node, so a country the gazetteer left unresolved keeps its parse.
 *
 * The node also records `code_collision`, the identifier registry's verdict on whether the written
 * code is both an officially assigned ISO 3166-1 alpha-3 code and an IATA airport code in its profile.
 * The registry and the landmark layer read different sources, so the flag
 * and the listed holders can disagree, and both are kept.
 */
function listCodeHoldersOnCountry(roots: AddressNode[], code: string, hits: readonly LandmarkHit[]): void {
	const country = roots.find((root) => root.tag === "country" && typeof root.placeID === "string")

	if (!country) return

	country.metadata = { ...country.metadata, code_collision: isCountryAirportCollision(code) }

	const holders = hits.filter((hit) => hit.code && hit.kind === "venue")

	if (!holders.length) return

	const listed = (country.alternatives as ResolvedPlace[] | undefined) ?? []

	country.alternatives = [...listed, ...holders.map(placeOfLandmark)]
}

/**
 * Replaces the parse's reading of a landmark name with a venue node that holds the answer.
 *
 * The first comma-separated part is the name, and any other part is context that has to have resolved.
 * A settlement that leads the name stays with the admin ladder, because the ladder ranks settlements.
 */
export async function applyLandmark(
	roots: AddressNode[],
	raw: string,
	landmarks: LandmarkLookup,
	outcome: ResolveOutcome | null = null
): Promise<void> {
	const nodes = [...walkNodes(roots)]

	if (nodes.some((node) => ADDRESS_TAGS.has(node.tag))) return

	// The walk already ordered the span across the data layers.
	if (outcome && nodes.some((node) => node.metadata?.[OUTCOME_TARGET_KEY] === true && node.placeID)) return

	const name = raw.split(",", 1)[0]!.trim()

	if (!name) return

	const hits = outcome ? await findWithOutcome(landmarks, name, outcome) : await landmarks.find(name)
	const hasContext = raw.trim().length > name.length

	// A bare country code answers the country, and the airport holding the same code is listed beside it.
	// The registry's collision verdict is stamped whether or not the landmark layer holds the code.
	// With context, `FRA, Germany` can still reach the airport.
	if (!hasContext && writtenCountryCode(name)) {
		listCodeHoldersOnCountry(roots, name, hits)

		return
	}

	if (!hits.length) return

	const nameEnd = raw.indexOf(name) + name.length
	const context = roots.filter((node) => node.start >= nameEnd && typeof node.placeID === "string")

	if (hasContext && !context.length) return

	// The stated context already removed the hits it doesn't admit, so the outcome order runs over one class.
	const inContext = hasContext ? hitsInContext(hits, context) : hits
	const candidates = outcome ? orderWithinLayerByOutcome(inContext, outcomeOrderOf(outcome)) : inContext
	const leader = candidates[0]

	if (!leader || leader.kind !== "venue") return

	// A translation or alias is the weakest claim on a name, so it answers only where the
	// gazetteer holds none: `Hamburg` is an alias of Hamburg Airport and the name of a city.
	// On a bare (unqualified) query, an admin match reached through `name_role ===
	// "foreign-script"` doesn't block the landmark answer, so `Фавор` reaches Mount Tabor in
	// Israel rather than Mount Tabor, Vermont, while a qualified query such as
	// `הר תבור, ורמונט` keeps its admin match.
	const resolved = roots.filter((root) => typeof root.placeID === "string")
	const hasQualifier = hasContext || nodes.some((node) => QUALIFIER_TAGS.has(node.tag))

	const isForeignScriptAdmin = (node: AddressNode): boolean =>
		node.metadata?.["resolver_name_role"] === "foreign-script"

	const fromOSM = leader.qid.startsWith(OSM_LANDMARK_PREFIX)
	const fromGeoNames = leader.qid.startsWith(GEONAMES_LANDMARK_PREFIX)

	// The parser reads `Wall Street` and `Times Square` as streets, and `Central Park` as a venue.
	// It also reads some parks as a street with the suffix `Park`, and those stay places.
	const inName = (node: AddressNode) => node.start < nameEnd

	const readsAsPark = nodes.some(
		(node) => node.tag === "street_suffix" && inName(node) && foldName(node.value) === "park"
	)

	const readsAsStreet = !readsAsPark && nodes.some((node) => node.tag === "street" && inName(node))

	if (fromOSM) {
		// OpenStreetMap holds a place spelled like a street in some other town: `Wall Street` also answers in Utah.
		if (readsAsStreet) return

		// A bare name that several OpenStreetMap places hold names none of them: `bus stop`
		// is held in India and Kiribati, and `The Big Apple` in South Carolina and Australia.
		// With no context to choose, the layer abstains.
		if (!hasContext && candidates.length > 1) return

		// A school or a park in OpenStreetMap can share its town's name,
		// so a place holding the whole name keeps it.
		// A park reading beats a row with no measured population, as `Piedmont Park`
		// in South Carolina yields to the park in Atlanta.
		const holdsName = (node: AddressNode) =>
			typeof node.placeID === "string" &&
			(hasQualifier || !isForeignScriptAdmin(node)) &&
			foldName(node.value) === foldName(name) &&
			(!readsAsPark || Number(node.metadata?.["resolver_score"] ?? 0) > 0)

		if (nodes.some(holdsName)) return
	} else if (fromGeoNames) {
		// GeoNames physical features supplement Wikidata without displacing resolved settlements or streets.
		if (readsAsStreet) return

		const nameResolved = resolved.some(
			(root) =>
				(hasQualifier || !isForeignScriptAdmin(root)) &&
				(root.start < nameEnd || root.value.toLowerCase() === name.toLowerCase())
		)

		if (nameResolved) return
	} else {
		const nameResolved = resolved.some(
			(root) =>
				(hasQualifier || !isForeignScriptAdmin(root)) &&
				(root.start < nameEnd || root.value.toLowerCase() === name.toLowerCase())
		)

		// `Baker Street` is an alias of the tube station, and the street keeps its name.
		if (!leader.primary && !leader.code && (nameResolved || readsAsStreet)) return
	}

	const node: AddressNode = {
		// A famous street answers from Wikidata and stays a street: `Downing Street` holds a coordinate and a street.
		tag: readsAsStreet ? "street" : "venue",
		value: name.normalize("NFC").replaceAll(/\s+/gu, " "),
		start: raw.indexOf(name),
		end: nameEnd,
		confidence: 1,
		children: [],
	}

	decorateNode(node, placeOfLandmark(leader), candidates.slice(1, LISTED_ALTERNATIVES + 1).map(placeOfLandmark))
	node.placeID = landmarkPlaceID(leader.qid)

	node.metadata = {
		...node.metadata,
		landmark_sitelinks: leader.sitelinks,
		...(fromOSM ? { landmark_source: "openstreetmap:planet" } : {}),
		...(outcome ? { [OUTCOME_TARGET_KEY]: true, [OUTCOME_SET_KEY]: leader.outcomes ?? [] } : {}),
	}

	roots.splice(0, roots.length, node, ...context)
}
