// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { US_STREET_SUFFIX_LOOKUP } from "@mailwoman/codex/us"
import { walkNodes } from "@mailwoman/core/decoder"
import {
	type LandmarkHit,
	type LandmarkLookup,
	type ResolvedPlace,
	type ResolverBackend,
	sprIDFromPlaceID,
} from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import {
	BARE_SUBLOCALITY_BANDS,
	type CapitalLevelProbe,
	localityRaceExcludedRoles,
	scopedSublocalityCandidates,
	shouldRegionYieldToLocality,
} from "#bare-toponym-race"
import { decorateNode, isProminentAdminNode, placeOfNode } from "#decorate-node"
import { resolvedNodeExtent } from "#extent-winner"
import { foldName } from "#fold-name"
import { OUTCOME_TARGET_KEY } from "#outcome/fetch"
import { streetNumberPairs } from "#street/tier"

/**
 * Reads a street address's region as the city of the same name when the
 * gazetteer holds one inside that region.
 *
 * `34 Lê Duẩn, Sài Gòn, Hồ Chí Minh, Vietnam` parses with a region and no locality.
 * The region's point can lie far from the street, and the address-point lookup
 * has no locality to search around.
 *
 * A place held at both levels occurs wherever a city is its own province, so the test reads the hierarchy.
 *
 * `Altona, Hamburg` and `Triana, Sevilla` state a resolved district, and a district also sits inside a city.
 *
 * A bare region stays a region, because only a street and number or a district
 * say the input means somewhere inside a city.
 *
 * A locality the gazetteer didn't resolve leaves the region as the only place,
 * and Bristol's region point lies in the Bristol Channel, so the city answers there too.
 */
export async function applyRegionCity(roots: AddressNode[], backend: ResolverBackend): Promise<void> {
	const nodes = [...walkNodes(roots)]

	// A street with a number, or a resolved district, places the input inside a city.
	const insideACity =
		streetNumberPairs(roots).length > 0 || nodes.some((node) => node.tag === "dependent_locality" && node.placeID)

	if (nodes.some((node) => node.tag === "locality" && node.placeID) || !insideACity) return

	const region = nodes.find((node) => node.tag === "region" && sprIDFromPlaceID(node.placeID) != null)

	if (!region) return

	const [city, ...others] = await backend.findPlace({
		text: region.value,
		placetype: "locality",
		parentID: sprIDFromPlaceID(region.placeID)!,
		exactOnly: true,
	})

	// A lookup that finds the name only outside the parent answers with that place and marks the miss.
	if (!city?.exactMatch || city.regionScopeMiss) return

	region.tag = "locality"
	decorateNode(region, city, others)
	region.metadata = { ...region.metadata, region_city: true }

	// A district inside the city's box answers ahead of the city, as the walk's containment stamp lets it.
	for (const district of nodes) {
		if (district.tag !== "dependent_locality" || !district.placeID || district.lat == null || district.lon == null)
			continue

		const box = city.bbox

		if (
			box &&
			district.lat >= box.minLat &&
			district.lat <= box.maxLat &&
			district.lon >= box.minLon &&
			district.lon <= box.maxLon
		) {
			district.metadata = { ...district.metadata, contained_by_parent: true }
		}
	}
}

/**
 * Splits a slash-doubled place name (`Derry/Londonderry`, `Biel/Bienne`) into
 * its whole form followed by each distinct branch.
 */
function slashSplitForms(value: string): string[] {
	return [value, ...value.split("/").map((form) => form.trim())].filter(
		(form, index, all) => form && all.indexOf(form) === index
	)
}

/**
 * Arbitrates a country-qualified `(region, country)` or unresolved `(subregion, country)`
 * pair against the `locality` band.
 *
 * When the region or subregion node didn't resolve in the stated country, checks exact
 * localities in that country (`Manukau City, New Zealand`, `Tó, Portugal`).
 * When the region node resolved (`Buenos Aires, Argentina`, `Kyiv, Ukraine`),
 * applies {@link shouldRegionYieldToLocality} so capital cities resolve as localities.
 */
export async function applyCountryRegionCity(
	roots: AddressNode[],
	backend: ResolverBackend,
	capitalLevel?: CapitalLevelProbe
): Promise<void> {
	const nodes = [...walkNodes(roots)]

	const region = nodes.find(
		(node) => (node.tag === "region" || (node.tag === "subregion" && !node.placeID)) && node.value.trim()
	)

	const country = nodes.find(
		(node) => node.tag === "country" && typeof node.metadata?.["resolver_country"] === "string"
	)

	if (!region || !country || nodes.some((node) => node !== region && node !== country)) return

	const cc = country.metadata!["resolver_country"] as string
	const forms = slashSplitForms(region.value)

	if (!region.placeID) {
		for (const form of forms) {
			const [city, ...others] = await backend.findPlace({
				text: form,
				placetype: "locality",
				country: cc,
				exactOnly: true,
			})

			if (!city?.exactMatch || city.country?.toUpperCase() !== cc.toUpperCase()) continue

			region.tag = "locality"
			decorateNode(region, city, others)
			region.metadata = { ...region.metadata, region_city: true }

			return
		}

		return
	}

	const regionPlace = placeOfNode(region)

	if (!regionPlace) return

	const [city, ...others] = await backend.findPlace({
		text: region.value,
		placetype: "locality",
		country: cc,
		exactOnly: true,
		excludeNameRoles: localityRaceExcludedRoles(region.value),
	})

	if (!shouldRegionYieldToLocality(regionPlace, city, region.value, capitalLevel)) return

	region.tag = "locality"
	decorateNode(region, city!, [regionPlace, ...others])
	region.metadata = { ...region.metadata, region_city: true }
}

/**
 * Reads a locality the gazetteer holds only as a region, inside a country the input states.
 *
 * `Likiep Atoll, RMI` parses the atoll as a locality, and the Marshall Islands hold it as a region.
 * This runs after the locality band missed, so a place with a locality row keeps it.
 */
export async function applyLocalityAsRegion(
	roots: AddressNode[],
	backend: ResolverBackend,
	country: string
): Promise<void> {
	const nodes = [...walkNodes(roots)]
	const locality = nodes.find((node) => node.tag === "locality" && !node.placeID && node.value.trim())

	if (!locality || nodes.some((node) => node.tag === "region" && node.placeID)) return

	const [region, ...others] = await backend.findPlace({
		text: locality.value,
		placetype: "region",
		country,
		exactOnly: true,
	})

	if (!region?.exactMatch || region.country !== country) return

	locality.tag = "region"
	decorateNode(locality, region, others)
}

/**
 * Reads a country as the region of the same name when only that region holds the stated town.
 *
 * `Savannah, Georgia` parses `Georgia` as the country, and the country holds no Savannah.
 * `Tbilisi, Georgia` keeps the country, because the country holds Tbilisi.
 *
 * A caller's US scope leaves the country of Georgia unresolved, so that node has no country to test against.
 */
export async function applyCountryAsRegion(roots: AddressNode[], backend: ResolverBackend): Promise<void> {
	const nodes = [...walkNodes(roots)]
	const country = nodes.find((node) => node.tag === "country" && node.value.trim())
	const locality = nodes.find((node) => node.tag === "locality" && node.value.trim())

	if (!country || !locality || nodes.some((node) => node.tag === "region")) return

	const stated = country.metadata?.["resolver_country"]

	if (typeof stated === "string") {
		const [local] = await backend.findPlace({
			text: locality.value,
			placetype: "locality",
			country: stated,
			exactOnly: true,
		})

		if (local?.exactMatch) return
	}

	for (const region of await backend.findPlace({ text: country.value, placetype: "region", exactOnly: true })) {
		if (!region.exactMatch) continue

		const [city, ...others] = await backend.findPlace({
			text: locality.value,
			placetype: "locality",
			parentID: region.id,
			exactOnly: true,
		})

		if (!city?.exactMatch || city.regionScopeMiss) continue

		country.tag = "region"
		decorateNode(country, region, [])
		decorateNode(locality, city, others)

		return
	}
}

/**
 * The tags whose spans together write a street's name.
 */
const STREET_PART_TAGS: ReadonlySet<string> = new Set([
	"street_prefix",
	"street_prefix_particle",
	"street",
	"street_suffix",
])

/**
 * How far a town may sit from the stated postcode's point and still be the place the postcode serves.
 */
const TOWN_POSTCODE_REACH_KM = 15

/**
 * Removes the given nodes wherever they sit in the tree.
 */
function removeNodes(list: AddressNode[], drop: ReadonlySet<AddressNode>): void {
	for (let index = list.length - 1; index >= 0; index--) {
		const node = list[index]!

		if (drop.has(node)) {
			list.splice(index, 1)
		} else if (node.children?.length) {
			removeNodes(node.children, drop)
		}
	}
}

/**
 * Reads an unnumbered street as the town of that name when the town holds the stated postcode.
 *
 * `Alameda, CA 94501` and `Crocketts Bluff, AR 72038` parse the town as a street,
 * because a name before a region and postcode is where a street sits in a full address.
 * A street name and a town name agree this close to the postcode's point only when they
 * name one place, so a real street such as `Main Street, CA 94501` keeps its tag.
 */
export async function applyStreetAsTown(roots: AddressNode[], backend: ResolverBackend): Promise<void> {
	const nodes = [...walkNodes(roots)]
	const parts = nodes.filter((node) => STREET_PART_TAGS.has(node.tag)).toSorted((a, b) => a.start - b.start)
	const postcode = nodes.find((node) => node.tag === "postcode" && node.lat != null && node.lon != null)

	if (!parts.some((node) => node.tag === "street") || !postcode) return

	if (nodes.some((node) => node.tag === "house_number" || node.tag === "locality" || node.tag === "venue")) return

	const region = nodes.find((node) => node.tag === "region" && sprIDFromPlaceID(node.placeID) != null)
	const country = postcode.metadata?.["resolver_country"]

	if (!region && typeof country !== "string") return

	const name = parts.map((node) => node.value.trim()).join(" ")

	const [town, ...others] = await backend.findPlace({
		text: name,
		placetype: "locality",
		exactOnly: true,
		...(region ? { parentID: sprIDFromPlaceID(region.placeID)! } : { country: country as string }),
	})

	if (!town?.exactMatch || town.regionScopeMiss || town.lat == null || town.lon == null) return

	if (haversine(postcode.lat!, postcode.lon!, town.lat, town.lon, "km") > TOWN_POSTCODE_REACH_KM) return

	const [first, ...rest] = parts

	first!.tag = "locality"
	first!.value = name
	first!.end = parts.at(-1)!.end
	removeNodes(roots, new Set(rest))
	decorateNode(first!, town, others)
	first!.metadata = { ...first!.metadata, street_as_town: true }
}

/**
 * How far a sub-locality or barrio may sit from a resolved parent locality without a bbox.
 */
const SUBLOCALITY_PARENT_REACH_KM = 15

/**
 * How far a sub-locality may sit outside a parent locality's bounding box edge and still
 * count as belonging to that city's extent (covers centroid drift at municipal boundaries).
 */
const SUBLOCALITY_BBOX_PAD_DEG = 0.02

const SUBLOCALITY_LOOKUP_LIMIT = 20

/**
 * Checks whether `(lat, lon)` falls inside `parent`'s extent (its bounding box padded by
 * {@link SUBLOCALITY_BBOX_PAD_DEG}, or within {@link SUBLOCALITY_PARENT_REACH_KM} of its centroid).
 */
function insideParentExtent(parent: AddressNode, lat: number, lon: number): boolean {
	const box = resolvedNodeExtent(parent)

	if (box) {
		return latLonBoundsContain(
			{
				minLat: box.minLat - SUBLOCALITY_BBOX_PAD_DEG,
				maxLat: box.maxLat + SUBLOCALITY_BBOX_PAD_DEG,
				minLon: box.minLon - SUBLOCALITY_BBOX_PAD_DEG,
				maxLon: box.maxLon + SUBLOCALITY_BBOX_PAD_DEG,
			},
			lat,
			lon
		)
	}

	if (parent.lat == null || parent.lon == null) return false

	return haversine(parent.lat, parent.lon, lat, lon, "km") <= SUBLOCALITY_PARENT_REACH_KM
}

/**
 * Reads an unnumbered, unresolved `street` span beside a resolved `locality`
 * (or `postcode`) as a `dependent_locality` when `candidate.db` holds a neighborhood,
 * sub-locality, or barrio of that name inside the parent's extent.
 *
 * Runs after exact rooftop, interpolation, and street-centroid resolution so real
 * streets that resolve at street granularity keep their `street` reading.
 * Handles quartiers and barrios (`Les Halles, 75001 Paris, France`, `Bordeaux, St John 00830, USVI`,
 * `San Francisco, San Juan, 00927, Puerto Rico`, `Venezuela, San Juan, 00926, Puerto Rico`).
 */
export async function applyStreetAsSublocality(roots: AddressNode[], backend: ResolverBackend): Promise<void> {
	const nodes = [...walkNodes(roots)]

	if (
		nodes.some(
			(node) =>
				node.tag === "house_number" ||
				node.tag === "dependent_locality" ||
				node.tag === "street_prefix" ||
				node.tag === "street_suffix" ||
				node.tag === "street_prefix_particle"
		)
	) {
		return
	}

	const street = nodes.find(
		(node) =>
			node.tag === "street" &&
			!node.placeID &&
			node.lat == null &&
			node.metadata?.["resolution_tier"] == null &&
			node.value.trim()
	)

	if (!street) return

	// A multi-word span with an embedded thoroughfare suffix (`Independence Avenue Southwest`) keeps its street tag.
	const streetWords = street.value
		.trim()
		.split(/\s+/)
		.filter((word) => word.length > 0)

	if (
		streetWords.length >= 2 &&
		streetWords.slice(1).some((word) => US_STREET_SUFFIX_LOOKUP.has(word.toLowerCase().replaceAll(/[.,]/g, "")))
	) {
		return
	}

	const locality = nodes.find((node) => node.tag === "locality" && node.placeID && node.lat != null && node.lon != null)
	const postcode = nodes.find((node) => node.tag === "postcode" && node.lat != null && node.lon != null)

	if (!locality && !postcode) return

	// An overlapping locality span inside the street text isn't an independent parent locality.
	if (locality && street.start < locality.end && locality.start < street.end) return

	const anchor = locality ?? postcode!

	const country =
		(locality?.metadata?.["resolver_country"] as string | undefined) ??
		(postcode?.metadata?.["resolver_country"] as string | undefined) ??
		(nodes.find((node) => node.tag === "country")?.metadata?.["resolver_country"] as string | undefined)

	if (typeof country !== "string" || !country) return

	const localityId = sprIDFromPlaceID(locality?.placeID)
	const bands = [...BARE_SUBLOCALITY_BANDS, "locality"]

	for (const placetype of bands) {
		const hits = await backend.findPlace({
			text: street.value,
			placetype,
			country,
			bias: [{ lat: anchor.lat!, lon: anchor.lon! }],
			limit: SUBLOCALITY_LOOKUP_LIMIT,
			exactOnly: true,
		})

		const matching = hits
			.filter((c) => {
				if (c.lat === 0 && c.lon === 0) return false

				if (localityId != null && c.id === localityId) return false

				const keyMatched = c.exactMatch === true || (c.matchedAlias === true && c.nameRole === "abbr")

				if (!keyMatched) return false

				if (locality && !insideParentExtent(locality, c.lat, c.lon)) return false

				if (postcode && haversine(postcode.lat!, postcode.lon!, c.lat, c.lon, "km") > TOWN_POSTCODE_REACH_KM) {
					return false
				}

				return true
			})
			.toSorted((a, b) => {
				const refLat = postcode?.lat ?? anchor.lat!
				const refLon = postcode?.lon ?? anchor.lon!

				return haversine(refLat, refLon, a.lat, a.lon, "km") - haversine(refLat, refLon, b.lat, b.lon, "km")
			})

		const [hit, ...others] = matching

		if (!hit) continue

		street.tag = "dependent_locality"
		decorateNode(street, hit, others)

		street.metadata = {
			...street.metadata,
			contained_by_parent: true,
			street_as_sublocality: true,
		}

		return
	}
}

const LANDMARK_MIN_SITELINKS_OVER_TOWN = 20
const LANDMARK_PROMINENCE_MARGIN = 0.15
const LANDMARK_SITELINK_LOG_SCALE = Math.log10(200)
const REGION_LANDMARK_RADIUS_KM = 150

function landmarkMatchesCountry(hit: LandmarkHit, targetCountry: string | null): boolean {
	if (!targetCountry) return true

	if (hit.countries?.length) {
		return hit.countries.some((code) => code.toUpperCase() === targetCountry)
	}

	return hit.country?.toUpperCase() === targetCountry
}

function landmarkInRegionScope(hit: LandmarkHit, region: AddressNode | null): boolean {
	if (!region) return true

	const regionBox = resolvedNodeExtent(region)

	return regionBox
		? latLonBoundsContain(regionBox, hit.lat, hit.lon)
		: region.lat != null &&
				region.lon != null &&
				haversine(region.lat, region.lon, hit.lat, hit.lon, "km") <= REGION_LANDMARK_RADIUS_KM
}

/**
 * Decides whether a primary `venue`-kind Wikidata landmark outranks a namesake `locality`
 * inside the same country (and region extent, when a region qualified the query).
 *
 * Uses Wikidata sitelinks on a normalized log scale against the town's gazetteer importance
 * (or log-population proxy), so famous landmarks (`Alhambra, Spain`, `Copacabana, Brazil`) win
 * over minor namesake towns while established towns (`Biggin Hill`, `Road Town`, `St David's`)
 * keep their settlement resolution.
 */
function landmarkOutranksTown(
	hits: readonly LandmarkHit[],
	town: ResolvedPlace,
	country: string | null,
	region: AddressNode | null
): boolean {
	const targetCountry = country?.toUpperCase() ?? null

	const townProminence =
		town.importance ?? (town.population != null && town.population > 0 ? Math.log10(town.population + 1) / 8 : 0)

	for (const hit of hits) {
		if (hit.kind !== "venue" || !hit.primary || hit.sitelinks < LANDMARK_MIN_SITELINKS_OVER_TOWN) continue

		if (!landmarkMatchesCountry(hit, targetCountry) || !landmarkInRegionScope(hit, region)) continue

		const landmarkProminence = Math.log10(hit.sitelinks + 1) / LANDMARK_SITELINK_LOG_SCALE

		if (landmarkProminence > townProminence + LANDMARK_PROMINENCE_MARGIN) {
			return true
		}
	}

	return false
}

/**
 * Reports whether `hits` holds any primary `venue`-kind landmark inside `country` and `region`.
 *
 * Used when a `locality` match was only a fuzzy spelling approximation
 * (`Matterhorn` → `Mattere`, `Eldgjá` → `Elgia`) or unresolved, so an exact primary
 * landmark (including GeoNames features or border landmarks with multi-country membership)
 * wins without requiring a sitelink margin.
 */
function hasExactPrimaryVenueLandmark(
	hits: readonly LandmarkHit[],
	country: string | null,
	region: AddressNode | null
): boolean {
	const targetCountry = country?.toUpperCase() ?? null

	return hits.some(
		(hit) =>
			hit.kind === "venue" &&
			hit.primary &&
			landmarkMatchesCountry(hit, targetCountry) &&
			landmarkInRegionScope(hit, region)
	)
}

function isFuzzyLocalityPick(node: AddressNode): boolean {
	if (node.metadata?.["resolver_matched_alias"] === true) return false

	const resolvedName = node.metadata?.["resolver_name"]

	return typeof resolvedName === "string" && foldName(resolvedName) !== foldName(node.value)
}

/**
 * The unresolved venue, qualifier (`country` and/or resolved `region`), and slash-split forms.
 *
 * Accepts `(venue, country)`, `(venue, region)`, or `(venue, region, country)`.
 * Returns null when any other node is present or the venue already resolved.
 */
function venueQualifierForms(roots: AddressNode[]): {
	venue: AddressNode
	country: string | null
	region: AddressNode | null
	forms: string[]
} | null {
	const nodes = [...walkNodes(roots)]
	const venue = nodes.find((node) => node.tag === "venue" && !node.placeID && node.value.trim())

	const countryNode = nodes.find(
		(node) => node.tag === "country" && typeof node.metadata?.["resolver_country"] === "string"
	)

	const regionNode = nodes.find((node) => node.tag === "region" && sprIDFromPlaceID(node.placeID) != null)

	if (!venue || (!countryNode && !regionNode)) return null

	if (nodes.some((node) => node !== venue && node !== countryNode && node !== regionNode)) return null

	const country =
		(countryNode?.metadata?.["resolver_country"] as string | undefined) ??
		(regionNode?.metadata?.["resolver_country"] as string | undefined) ??
		null

	// A name written in two forms, `Derry/Londonderry` or `Biel/Bienne`, is read whole and then as each form.
	return { venue, country, region: regionNode ?? null, forms: slashSplitForms(venue.value) }
}

/**
 * Reads a venue as a town when the input states a country and/or resolved region beside it
 * and that parent holds an exact town of that name, unless a more prominent primary
 * `venue` landmark in the same scope outranks the town.
 *
 * `Road Town, British Virgin Islands` and `St David's, Pembrokeshire` parse the
 * town as a venue and resolve to their WOF locality.
 * Famous landmarks with minor namesake towns (`Alhambra, Spain`, `Copacabana, Brazil`)
 * keep their `venue` tag so `applyLandmark` resolves the landmark instead.
 */
export async function applyVenueAsTown(
	roots: AddressNode[],
	backend: ResolverBackend,
	landmarks?: LandmarkLookup
): Promise<void> {
	const pair = venueQualifierForms(roots)

	if (!pair) return

	const regionBox = pair.region ? resolvedNodeExtent(pair.region) : null
	const parentID = pair.region && !regionBox ? (sprIDFromPlaceID(pair.region.placeID) ?? undefined) : undefined
	let town: ResolvedPlace | undefined
	let others: ResolvedPlace[] = []
	let matchedForm = pair.forms[0]!

	for (const form of pair.forms) {
		const found = await backend.findPlace({
			text: form,
			placetype: "locality",
			exactOnly: true,
			...(parentID != null ? { parentID } : {}),
			...(pair.country ? { country: pair.country } : {}),
			...(regionBox && pair.region?.lat != null && pair.region?.lon != null
				? { bias: [{ lat: pair.region.lat, lon: pair.region.lon }], limit: 10 }
				: {}),
		})

		const matching = regionBox
			? found.filter((c) => c.exactMatch && latLonBoundsContain(regionBox, c.lat, c.lon))
			: found.filter((c) => c.exactMatch && !c.regionScopeMiss)

		if (matching.length) {
			;[town, ...others] = matching
			matchedForm = form

			break
		}
	}

	if (!town) return

	if (landmarks) {
		const landmarkHits = await landmarks.find(matchedForm)

		if (landmarkOutranksTown(landmarkHits, town, pair.country, pair.region)) return
	}

	pair.venue.tag = "locality"
	decorateNode(pair.venue, town, others)
}

/**
 * Releases a resolved minor namesake town, a fuzzy spelling-approximation locality, or an outcome-blocked
 * unresolved locality when a primary `venue`-kind landmark in the same scope outranks it.
 *
 * Runs right before `applyLandmark` so famous landmarks
 * (`Alhambra, Spain`, `Copacabana, Brazil`, `Matterhorn, Italy`, `Eldgjá`) that the model
 * tagged `locality` are not preempted by small namesake or fuzzy settlements.
 */
export async function applyTownVsLandmarkArbitration(roots: AddressNode[], landmarks: LandmarkLookup): Promise<void> {
	const nodes = [...walkNodes(roots)]
	const locality = nodes.find((node) => node.tag === "locality" && node.value.trim())

	const countryNode = nodes.find(
		(node) => node.tag === "country" && typeof node.metadata?.["resolver_country"] === "string"
	)

	const regionNode = nodes.find((node) => node.tag === "region" && sprIDFromPlaceID(node.placeID) != null)

	if (!locality) return

	const hasQualifier = countryNode != null || regionNode != null

	if (nodes.some((node) => node !== locality && node !== countryNode && node !== regionNode)) return

	const country =
		(countryNode?.metadata?.["resolver_country"] as string | undefined) ??
		(regionNode?.metadata?.["resolver_country"] as string | undefined) ??
		(locality.metadata?.["resolver_country"] as string | undefined) ??
		null

	// Unresolved locality beside a qualifier: release any outcome-target lock on the qualifier
	// when a primary `venue` landmark matches in that country/region.
	if (!locality.placeID) {
		if (!hasQualifier) return

		const landmarkHits = await landmarks.find(locality.value)

		if (!hasExactPrimaryVenueLandmark(landmarkHits, country, regionNode ?? null)) return

		locality.tag = "venue"

		for (const qualifier of [countryNode, regionNode]) {
			if (qualifier?.metadata?.[OUTCOME_TARGET_KEY] === true) {
				const { [OUTCOME_TARGET_KEY]: _dropped, ...rest } = qualifier.metadata

				qualifier.metadata = rest
			}
		}

		return
	}

	if (sprIDFromPlaceID(locality.placeID) == null) return

	const fuzzy = isFuzzyLocalityPick(locality)

	if (!hasQualifier && !fuzzy) return

	const town = placeOfNode(locality)

	if (!town) return

	const landmarkHits = await landmarks.find(locality.value)

	const shouldYield = fuzzy
		? hasExactPrimaryVenueLandmark(landmarkHits, hasQualifier ? country : null, regionNode ?? null)
		: landmarkOutranksTown(landmarkHits, town, country, regionNode ?? null)

	if (!shouldYield) return

	locality.tag = "venue"
	delete locality.placeID
	delete locality.lat
	delete locality.lon
	delete locality.alternatives
	delete locality.metadata
}

/**
 * Recovers a two-node query whose country was tagged `locality` while the city stayed unresolved.
 *
 * Japanese-script `city, country` exonyms (`オークランド, ニュージーランド`, `ミュンヘン, ドイツ`) can assign
 * `locality` to the country span and match minor hamlets (`New Zealand` in CA, `Germany` in BY)
 * while leaving the city span unresolved.
 */
export async function applySwappedLocalityCountry(roots: AddressNode[], backend: ResolverBackend): Promise<void> {
	const nodes = [...walkNodes(roots)]

	if (nodes.length !== 2) return

	const locality = nodes.find(
		(node) => node.tag === "locality" && node.value.trim() && (!node.placeID || !isProminentAdminNode(node))
	)

	const other = nodes.find(
		(node) =>
			node !== locality && !node.placeID && (node.tag === "country" || node.tag === "venue") && node.value.trim()
	)

	if (!locality || !other) return

	const countries = await backend.findPlace({
		text: locality.value,
		placetype: "country",
		exactOnly: true,
		limit: 2,
	})

	const [countryHit, ...otherCountries] = countries

	if (
		!countryHit?.exactMatch ||
		countryHit.placetype !== "country" ||
		!countryHit.country ||
		(countryHit.lat === 0 && countryHit.lon === 0)
	) {
		return
	}

	const cities = await backend.findPlace({
		text: other.value,
		placetype: "locality",
		country: countryHit.country,
		exactOnly: true,
		limit: 5,
	})

	const [cityHit, ...otherCities] = cities.filter(
		(candidate) =>
			candidate.exactMatch &&
			candidate.country?.toUpperCase() === countryHit.country?.toUpperCase() &&
			!(candidate.lat === 0 && candidate.lon === 0)
	)

	if (!cityHit) return

	locality.tag = "country"
	decorateNode(locality, countryHit, otherCountries)
	other.tag = "locality"
	decorateNode(other, cityHit, otherCities)
}

/**
 * Reads an unresolved venue or subregion beside a country or resolved region as a sub-locality.
 *
 * Runs after the landmark layer so landmarks keep their landmark resolution.
 * Sub-locality settlements (`Ifo Junction, Ogun State, Nigeria`) stay reachable
 * inside their stated country or region extent.
 */
export async function applyVenueAsSublocality(roots: AddressNode[], backend: ResolverBackend): Promise<void> {
	const nodes = [...walkNodes(roots)]

	const target = nodes.find(
		(node) => (node.tag === "venue" || node.tag === "subregion") && !node.placeID && node.value.trim()
	)

	const countryNode = nodes.find(
		(node) => node.tag === "country" && typeof node.metadata?.["resolver_country"] === "string"
	)

	const regionNode = nodes.find((node) => node.tag === "region" && sprIDFromPlaceID(node.placeID) != null)

	if (!target || (!countryNode && !regionNode)) return

	if (nodes.some((node) => node !== target && node !== countryNode && node !== regionNode)) return

	const country =
		(countryNode?.metadata?.["resolver_country"] as string | undefined) ??
		(regionNode?.metadata?.["resolver_country"] as string | undefined) ??
		null

	if (!country) return

	for (const form of slashSplitForms(target.value)) {
		const found = await scopedSublocalityCandidates(backend, {
			text: form,
			country,
			...(regionNode?.lat != null && regionNode?.lon != null
				? { bias: [{ lat: regionNode.lat, lon: regionNode.lon }], limit: 10 }
				: {}),
		})

		const matching = regionNode
			? found.filter((candidate) => insideParentExtent(regionNode, candidate.lat, candidate.lon))
			: found

		const [place, ...others] = matching

		if (place) {
			target.tag = "locality"
			decorateNode(target, place, others)

			return
		}
	}
}
