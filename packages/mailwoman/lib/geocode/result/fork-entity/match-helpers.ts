// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Single-complex clustering, connector-normalized name matching, and trailing-locality
 *   venue extraction for the fork-entity and venue tiers.
 */

import { collectNodes } from "@mailwoman/core/decoder"
import type { AddressPointLookup, ResolvedPlace, Resolver } from "@mailwoman/core/resolver"
import { lookupPOICategory } from "@mailwoman/poi-taxonomy"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { isProminentAdminNode } from "@mailwoman/resolver/decorate-node"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { isOSMFirstOrder, SOURCE_ORDER, type SourceOrder } from "#geocode/options/source-order"
import { osmPOICoordinateSource } from "#geocode/result/corroboration"
import {
	adminConsumedInput,
	applyMatchedEntity,
	type ForkEntityAnswerTarget,
	type ForkEntityHit,
} from "#geocode/result/fork-entity/answer"
import type { POIExecutorLookup } from "#poi/executor"

type POIHit = ReturnType<POIExecutorLookup["search"]>[number]

/**
 * Maximum distance in meters between two rows representing the same single-building entity.
 */
const SAME_ENTITY_DISTANCE_M = 150

/**
 * Maximum diameter in meters for rows treated as sub-features of one physical station,
 * airport, museum, or campus complex.
 */
const SAME_COMPLEX_M = 1000

/**
 * Maximum distance in meters between a matched venue and its trailing locality anchor.
 */
const TRAILING_LOCALITY_ANCHOR_M = 30_000

/**
 * Minimum distinctive query tokens required before accepting an anchored token-subset match.
 */
const MIN_SUBSET_QUERY_TOKENS = 3

/**
 * Minimum whitespace-separated words required before attempting trailing locality extraction.
 */
const MIN_TRAILING_QUERY_WORDS = 3

/**
 * Maximum trailing words probed as a locality suffix on an unlocated venue string.
 */
const MAX_TRAILING_LOCALITY_WORDS = 3

/**
 * Minimum gazetteer score for a single-word trailing city to stop longer suffix probes.
 */
const MIN_PROMINENT_TAIL_SCORE = 4

/**
 * Primary structural categories that represent a physical complex rather than a chain outlet.
 */
const COMPLEX_PRIMARY_CATEGORIES: ReadonlySet<string> = new Set([
	"train_station",
	"railway:station",
	"public_transport:station",
	"transit_station",
	"airport",
	"aeroway:aerodrome",
	"airport_terminal",
	"aeroway:terminal",
	"museum",
	"tourism:museum",
	"tourism:attraction",
	"landmark_and_historical_building",
	"castle",
	"historic:castle",
	"historic:monument",
	"historic:archaeological_site",
	"college_university",
	"amenity:university",
	"amenity:arts_centre",
	"performing_arts",
	"hospital",
	"healthcare:hospital",
	"stadium_arena",
])

/**
 * Secondary sub-feature categories inside a complex that rank below primary structural rows.
 */
const COMPLEX_SECONDARY_CATEGORIES: ReadonlySet<string> = new Set([
	"amenity:bicycle_rental",
	"amenity:parking",
	"parking",
	"railway:stop",
	"railway:platform",
	"public_transport:stop_position",
	"public_transport:platform",
	"tram_stop",
	"bus_stop",
])

/**
 * Connector articles, prepositions, and institutional qualifiers ignored during token matching.
 *
 * Covers differences such as `grotte lascaux` vs `Grotte de Lascaux`
 * and `Fort McMurray Airport` vs `Fort McMurray International Airport`.
 */
const CONNECTOR_TOKENS: ReadonlySet<string> = new Set([
	"a",
	"an",
	"and",
	"au",
	"aux",
	"d",
	"de",
	"des",
	"du",
	"en",
	"et",
	"international",
	"internationale",
	"l",
	"la",
	"le",
	"les",
	"national",
	"nationale",
	"of",
	"the",
])

/**
 * Matches French public-establishment boilerplate at the start of a venue string.
 */
const INSTITUTIONAL_PREFIX_PATTERN = /^établissement\s+public\s+(?:du\s+|de\s+la\s+|de\s+l['’]\s*|des\s+|d['’]\s*)?/iu

/**
 * Matches a parenthetical acronym at the end of a venue string (e.g. `(FEMIS)` or `(OPPIC)`).
 */
const TRAILING_PAREN_PATTERN = /\s*\([^)]{2,24}\)\s*$/u

function distanceM(latA: number, lonA: number, latB: number, lonB: number): number {
	return haversine(latA, lonA, latB, lonB) * 1000
}

function isComplexCategory(categoryID: string | null): boolean {
	if (!categoryID) return false

	const norm = categoryID.trim().toLowerCase()

	return (
		COMPLEX_PRIMARY_CATEGORIES.has(norm) ||
		COMPLEX_SECONDARY_CATEGORIES.has(norm) ||
		norm.startsWith("historic:") ||
		norm.startsWith("natural:") ||
		norm.startsWith("railway:") ||
		norm.startsWith("aeroway:")
	)
}

function complexCategoryPriority(categoryID: string | null): number {
	if (!categoryID) return 1

	const norm = categoryID.trim().toLowerCase()

	if (COMPLEX_PRIMARY_CATEGORIES.has(norm)) return 3

	if (COMPLEX_SECONDARY_CATEGORIES.has(norm)) return 0

	return 2
}

/**
 * Collapses multiple exact-name rows into one entity when every pair lies within {@link SAME_COMPLEX_M}.
 *
 * Requires at least one row to have a structural complex category such as a station or museum.
 *
 * Picks the highest-priority primary structural row, breaking ties by confidence.
 */
export function collapseSingleComplex(entities: readonly POIHit[]): POIHit | null {
	if (entities.length === 1) return entities[0]!

	if (entities.length < 2) return null

	if (!entities.some((e) => isComplexCategory(e.categoryID))) return null

	for (let i = 0; i < entities.length; i++) {
		for (let j = i + 1; j < entities.length; j++) {
			if (
				distanceM(entities[i]!.latitude, entities[i]!.longitude, entities[j]!.latitude, entities[j]!.longitude) >
				SAME_COMPLEX_M
			) {
				return null
			}
		}
	}

	let best = entities[0]!
	let bestPriority = complexCategoryPriority(best.categoryID)

	for (let i = 1; i < entities.length; i++) {
		const candidate = entities[i]!
		const priority = complexCategoryPriority(candidate.categoryID)

		if (priority > bestPriority || (priority === bestPriority && candidate.confidence > best.confidence)) {
			best = candidate
			bestPriority = priority
		}
	}

	return best
}

/**
 * Returns distinctive normalized venue tokens with hyphens, parentheses, and connectors removed.
 */
function distinctiveVenueTokens(text: string): string[] {
	const norm = normalizeLocalityForKey(text.replaceAll(/[-–—()]/gu, " "))

	if (!norm) return []

	return norm.split(/\s+/u).filter((token) => token.length > 0 && !CONNECTOR_TOKENS.has(token))
}

function hasAtLeastTwoAlphabeticTokens(tokens: readonly string[]): boolean {
	let alphaCount = 0

	for (const token of tokens) {
		if (/\p{L}{2,}/u.test(token)) {
			alphaCount++

			if (alphaCount >= 2) return true
		}
	}

	return false
}

/**
 * Reports whether two venue names contain the same distinctive tokens in the same order.
 *
 * Ignores hyphens, parentheses, minor articles, prepositions, and `national` or `international`.
 *
 * Requires at least two multi-letter alphabetic tokens so `Floor 3` never matches `3 floor`.
 */
function hasEquivalentVenueTokens(query: string, candidateName: string): boolean {
	const qTokens = distinctiveVenueTokens(query)

	if (!hasAtLeastTwoAlphabeticTokens(qTokens)) return false

	const cTokens = distinctiveVenueTokens(candidateName)

	if (cTokens.length !== qTokens.length) return false

	for (let i = 0; i < qTokens.length; i++) {
		if (qTokens[i] !== cTokens[i]) return false
	}

	return true
}

/**
 * Reports whether every distinctive token of `query` appears in `candidateName`
 * with at most `maxExtra` additions.
 * Used only inside a 30 km locality anchor.
 */
function isAnchoredTokenSubset(query: string, candidateName: string, maxExtra: number): boolean {
	const qTokens = distinctiveVenueTokens(query)

	if (!hasAtLeastTwoAlphabeticTokens(qTokens)) return false

	const cTokens = distinctiveVenueTokens(candidateName)

	if (cTokens.length < qTokens.length || cTokens.length - qTokens.length > maxExtra) return false

	const cSet = new Set(cTokens)

	return qTokens.every((t) => cSet.has(t))
}

/**
 * Strips leading French public-establishment boilerplate and trailing parenthetical acronyms
 * when an exact lookup missed, returning `null` when the trimmed string stays unchanged.
 */
function stripInstitutionalDecorations(venueRaw: string): string | null {
	let cleaned = venueRaw.trim()
	cleaned = cleaned.replace(INSTITUTIONAL_PREFIX_PATTERN, "").trim()
	cleaned = cleaned.replace(TRAILING_PAREN_PATTERN, "").trim()

	if (!cleaned || cleaned === venueRaw.trim()) return null

	if (distinctiveVenueTokens(cleaned).length < 2) return null

	return cleaned
}

/**
 * Reports whether a bare prominent city consumed the whole input and was duplicated into `venue`.
 *
 * Keeps prominent cities such as `Long Beach` or `St. Louis` from being overwritten by a venue.
 */
function isBareProminentCitySelfVenue(
	result: Pick<
		ForkEntityAnswerTarget,
		"resolution_tier" | "venue" | "locality" | "street" | "postcode" | "house_number"
	>,
	resolvedRoots: readonly AddressNode[],
	parseInput: string
): boolean {
	if (result.resolution_tier !== "admin") return false

	if (!result.venue || !result.locality) return false

	if (result.street || result.postcode || result.house_number) return false

	if (normalizeLocalityForKey(result.venue) !== normalizeLocalityForKey(result.locality)) return false

	if (!adminConsumedInput(resolvedRoots, parseInput)) return false

	const venueKey = normalizeLocalityForKey(result.venue)
	const localityNodes = collectNodes(resolvedRoots, (n) => n.tag === "locality" && n.lat != null)

	return localityNodes.some((n) => {
		if (!isProminentAdminNode(n)) return false

		const resolvedName = n.metadata?.["resolver_name"]

		return typeof resolvedName === "string" && normalizeLocalityForKey(resolvedName) === venueKey
	})
}

function toForkHit(row: POIHit, fallbackName: string): ForkEntityHit {
	return {
		name: row.name ?? fallbackName,
		categoryID: row.categoryID,
		latitude: row.latitude,
		longitude: row.longitude,
		country: row.country,
		confidence: row.confidence,
		...(row.match ? { match: row.match } : {}),
	}
}

function isLocatedPlace(value: unknown): value is ResolvedPlace {
	if (typeof value !== "object" || value === null) return false
	const place = value as Partial<ResolvedPlace>

	return typeof place.name === "string" && typeof place.lat === "number" && typeof place.lon === "number"
}

function maxSpreadM(rows: readonly POIHit[]): number {
	const first = rows[0]!
	let maxDist = 0

	for (let i = 1; i < rows.length; i++) {
		const d = distanceM(first.latitude, first.longitude, rows[i]!.latitude, rows[i]!.longitude)

		if (d > maxDist) {
			maxDist = d
		}
	}

	return maxDist
}

function highestConfidenceHit(rows: readonly POIHit[]): POIHit {
	let best = rows[0]!

	for (let i = 1; i < rows.length; i++) {
		if (rows[i]!.confidence > best.confidence) {
			best = rows[i]!
		}
	}

	return best
}

/**
 * Probes one POI lookup near an anchor using exact, connector-equivalent, and subset matching.
 *
 * Returns a hit only when one physical entity or complex matches inside {@link TRAILING_LOCALITY_ANCHOR_M}.
 */
function probeCleanedVenueNearAnchor(
	venueQuery: string,
	anchor: { lat: number; lon: number; country?: string | null },
	lookup: POIExecutorLookup,
	rowFitsVenueHead?: (name: string, categoryID: string | null) => boolean
): ForkEntityHit | null {
	const stripped = stripInstitutionalDecorations(venueQuery)
	const base = stripped ?? venueQuery
	const variants = [base]

	// Also try right side of ` - ` when the prefix before the dash holds the city (e.g. `Sèvres - Cité de la Céramique`).
	const dashIdx = base.indexOf(" - ")

	if (dashIdx > 0) {
		const right = base.slice(dashIdx + 3).trim()

		if (hasAtLeastTwoAlphabeticTokens(distinctiveVenueTokens(right))) {
			variants.push(right)
		}
	}

	const country = anchor.country?.trim().toUpperCase() || undefined

	for (const candidateQuery of variants) {
		const tokens = distinctiveVenueTokens(candidateQuery)

		if (!hasAtLeastTwoAlphabeticTokens(tokens)) continue

		const normQuery = normalizeLocalityForKey(candidateQuery)

		if (!normQuery) continue

		// One lookup on the cleaned candidate query tries exact `name_key` B-tree keys first, then FTS5.
		const rawHits = lookup.search({
			name: candidateQuery,
			limit: 24,
			center: { latitude: anchor.lat, longitude: anchor.lon },
			...(country ? { country } : {}),
		})

		const combined = rawHits.filter(
			(h) =>
				h.name != null &&
				(!country || h.country.toUpperCase() === country) &&
				distanceM(anchor.lat, anchor.lon, h.latitude, h.longitude) <= TRAILING_LOCALITY_ANCHOR_M &&
				(!rowFitsVenueHead || rowFitsVenueHead(candidateQuery, h.categoryID))
		)

		if (!combined.length) continue

		const exact = combined.filter(
			(h) => normalizeLocalityForKey(h.name!) === normQuery || hasEquivalentVenueTokens(candidateQuery, h.name!)
		)

		if (exact.length) {
			const collapsed = collapseSingleComplex(exact)

			if (collapsed) return toForkHit(collapsed, candidateQuery)

			if (maxSpreadM(exact) <= SAME_ENTITY_DISTANCE_M) {
				return toForkHit(highestConfidenceHit(exact), candidateQuery)
			}

			continue
		}

		// Inside a 30 km locality anchor, allow a unique match with all distinctive query tokens
		// and at most 2 extra distinctive tokens (e.g. `Musée du Quai Branly - Jacques-Chirac`).
		if (distinctiveVenueTokens(candidateQuery).length >= MIN_SUBSET_QUERY_TOKENS) {
			const subset = combined.filter((h) => isAnchoredTokenSubset(candidateQuery, h.name!, 2))

			if (subset.length && maxSpreadM(subset) <= SAME_COMPLEX_M) {
				return toForkHit(highestConfidenceHit(subset), candidateQuery)
			}
		}
	}

	return null
}

/**
 * Reports whether an unlocated query matches a generic category or transit-exit phrase.
 *
 * Examples such as `parking garage`, `coffee shop`, and `highway exit` abstain without FTS5.
 */
function isGenericCategoryQuery(rawQuery: string, tokens: readonly string[]): boolean {
	if (lookupPOICategory(rawQuery.trim()).length) return true

	// A 2-token phrase containing a standalone POI category lacks a proper-noun anchor.
	if (tokens.length <= 2 && tokens.some((token) => lookupPOICategory(token).length)) {
		return true
	}

	return false
}

/**
 * Probes one POI lookup globally via FTS5 for a unique connector-equivalent landmark or airport.
 *
 * Matches variants such as `Rouyn Noranda Airport` against `Rouyn-Noranda Airport`.
 */
function probeGlobalEquivalentEntity(
	rawQuery: string,
	lookup: POIExecutorLookup,
	rowFitsVenueHead?: (name: string, categoryID: string | null) => boolean
): ForkEntityHit | null {
	const tokens = distinctiveVenueTokens(rawQuery)

	if (!hasAtLeastTwoAlphabeticTokens(tokens)) return null

	if (isGenericCategoryQuery(rawQuery, tokens)) return null

	const rawHits = lookup.search({ name: rawQuery, limit: 24, exactOnly: false })

	if (!rawHits.length) return null

	const matched = rawHits.filter(
		(h) =>
			h.name != null &&
			hasEquivalentVenueTokens(rawQuery, h.name) &&
			(!rowFitsVenueHead || rowFitsVenueHead(rawQuery, h.categoryID))
	)

	if (!matched.length) return null

	// Merge close rows within `SAME_ENTITY_DISTANCE_M` before checking uniqueness.
	const merged: POIHit[] = []

	for (const hit of matched) {
		const twin = merged.find(
			(e) => distanceM(e.latitude, e.longitude, hit.latitude, hit.longitude) <= SAME_ENTITY_DISTANCE_M
		)

		if (twin) {
			if (hit.confidence > twin.confidence) {
				merged[merged.indexOf(twin)] = hit
			}
		} else {
			merged.push(hit)
		}
	}

	const single = merged.length === 1 ? merged[0]! : collapseSingleComplex(merged)

	return single ? toForkHit(single, rawQuery) : null
}

/**
 * Probes trailing locality suffixes on failed unanchored venues and cleans institutional venues.
 *
 * Abstains whenever the prefix fails to match a unique physical venue near the resolved locality.
 */
export async function applyTrailingLocalityVenueRescue(
	result: ForkEntityAnswerTarget & {
		resolution_tier: string | null
		entity: { name: string; categoryID: string | null; confidence: number; country: string } | null
	},
	parseInput: string,
	resolvedRoots: readonly AddressNode[],
	deps: {
		resolver?: Resolver | undefined
		poiLookup?: POIExecutorLookup | undefined
		osmPOILookup?: POIExecutorLookup | undefined
		sourceOrder?: SourceOrder | undefined
		rowFitsVenueHead?: ((name: string, categoryID: string | null) => boolean) | undefined
		isVenueCategoryWord?: ((word: string) => boolean) | undefined
	},
	sourceOrderOverride?: SourceOrder
): Promise<void> {
	if (!deps.poiLookup && !deps.osmPOILookup) return

	if (result.street || result.house_number || result.postcode) return

	const sourceOrder = sourceOrderOverride ?? deps.sourceOrder ?? SOURCE_ORDER.RegistersFirst

	const lookups: Array<{ lookup: POIExecutorLookup; isOSM: boolean }> = isOSMFirstOrder(sourceOrder)
		? [
				...(deps.osmPOILookup ? [{ lookup: deps.osmPOILookup, isOSM: true }] : []),
				...(deps.poiLookup ? [{ lookup: deps.poiLookup, isOSM: false }] : []),
			]
		: [
				...(deps.poiLookup ? [{ lookup: deps.poiLookup, isOSM: false }] : []),
				...(deps.osmPOILookup ? [{ lookup: deps.osmPOILookup, isOSM: true }] : []),
			]

	const probeAllLookups = (
		venueQuery: string,
		anchor: { lat: number; lon: number; country?: string | null }
	): { hit: ForkEntityHit; isOSM: boolean; release: string | null } | null => {
		for (const { lookup, isOSM } of lookups) {
			const hit = probeCleanedVenueNearAnchor(venueQuery, anchor, lookup, deps.rowFitsVenueHead)

			if (hit) return { hit, isOSM, release: lookup.release ?? null }
		}

		return null
	}

	// Case 1: Admin-tier result with an unmatched `venue` or unresolved `dependent_locality`
	// (e.g. `CITÉ DE LA MUSIQUE PARIS` or `ÉTABLISSEMENT PUBLIC DU MUSÉE DU QUAI BRANLY PARIS`).
	if (result.lat != null && result.lon != null && result.resolution_tier === "admin") {
		if (isBareProminentCitySelfVenue(result, resolvedRoots, parseInput)) return

		const hasResolvedDependentLocality =
			collectNodes(resolvedRoots, (n) => n.tag === "dependent_locality" && n.lat != null).length > 0

		const targetVenue =
			result.venue?.trim() || (!hasResolvedDependentLocality ? result.dependent_locality?.trim() : null) || null

		if (!targetVenue) return

		if (result.locality && normalizeLocalityForKey(targetVenue) === normalizeLocalityForKey(result.locality)) {
			return
		}

		const matched = probeAllLookups(targetVenue, {
			lat: result.lat,
			lon: result.lon,
			country: result.countryCode,
		})

		if (matched) {
			applyMatchedEntity(
				result,
				{ entity: matched.hit, mode: "near" },
				resolvedRoots,
				matched.isOSM ? osmPOICoordinateSource(matched.hit.country, matched.release) : null
			)
		}

		return
	}

	// Case 2: Unlocated venue (e.g. `Rouyn Noranda Airport`, `grotte lascaux`, `MUSEE EUGENE DELACROIX PARIS`,
	// `hotel du pont grolejac`, `gouter de charlotte villefranche du périgord`).
	if (result.lat != null) return

	const rawText = (result.venue ?? parseInput).trim()

	// Step 2a: Global connector-equivalent / hyphen-normalized FTS match for landmarks and airports.
	for (const { lookup, isOSM } of lookups) {
		const hit = probeGlobalEquivalentEntity(rawText, lookup, deps.rowFitsVenueHead)

		if (hit) {
			applyMatchedEntity(
				result,
				{ entity: hit, mode: "fork" },
				resolvedRoots,
				isOSM ? osmPOICoordinateSource(hit.country, lookup.release ?? null) : null
			)

			return
		}
	}

	if (!deps.resolver?.findPlace) return

	const words = rawText.split(/\s+/u).filter((w) => w.length > 0)

	if (words.length < MIN_TRAILING_QUERY_WORDS) return

	const maxTailWords = Math.min(MAX_TRAILING_LOCALITY_WORDS, words.length - 2)

	for (let tailLen = 1; tailLen <= maxTailWords; tailLen++) {
		const head = words.slice(0, words.length - tailLen).join(" ")
		const tail = words.slice(words.length - tailLen).join(" ")

		if (!hasAtLeastTwoAlphabeticTokens(distinctiveVenueTokens(head))) continue

		if (deps.isVenueCategoryWord && deps.isVenueCategoryWord(tail)) continue

		const places = await deps.resolver
			.findPlace({ text: tail, placetype: "locality", limit: 1, exactOnly: true })
			.catch(() => [])

		const topPlace = places.find((p): p is ResolvedPlace => isLocatedPlace(p) && p.exactMatch !== false)

		if (!topPlace) continue

		const matched = probeAllLookups(head, {
			lat: topPlace.lat,
			lon: topPlace.lon,
			country: topPlace.country,
		})

		if (matched) {
			applyMatchedEntity(
				result,
				{ entity: matched.hit, mode: "fork" },
				resolvedRoots,
				matched.isOSM ? osmPOICoordinateSource(matched.hit.country, matched.release) : null
			)

			return
		}

		// Once a prominent single-word trailing city resolved and its venue lookup missed,
		// longer trailing spans belong to the venue name.
		if (tailLen === 1 && topPlace.score >= MIN_PROMINENT_TAIL_SCORE) {
			return
		}
	}
}

/**
 * Builds the `hasStreetNear` predicate over national and OSM address-point lookups in source order.
 */
export function buildHasStreetNear(
	deps: {
		nationalDatabases?: ((country: string) => { addressPoints?: AddressPointLookup | null | undefined }) | undefined
		osmDatabases?: ((country: string) => { addressPoints?: AddressPointLookup | null | undefined }) | undefined
	},
	sourceOrder: SourceOrder
):
	| (({ street, lat, lon, country }: { street: string; lat: number; lon: number; country: string }) => boolean)
	| undefined {
	if (!deps.nationalDatabases && !deps.osmDatabases) return undefined

	return ({ street, lat, lon, country }) => {
		const slug = country.toLowerCase()
		const first = isOSMFirstOrder(sourceOrder) ? deps.osmDatabases : deps.nationalDatabases
		const second = isOSMFirstOrder(sourceOrder) ? deps.nationalDatabases : deps.osmDatabases

		return (
			first?.(slug).addressPoints?.hasStreetNear?.({ street, lat, lon }) ||
			second?.(slug).addressPoints?.hasStreetNear?.({ street, lat, lon }) ||
			false
		)
	}
}
