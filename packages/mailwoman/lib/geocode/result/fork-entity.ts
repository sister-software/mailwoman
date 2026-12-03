// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Resolves declared forks and venue names against the POI database.
 */

import { collectNodes, type AddressNode } from "@mailwoman/core/decoder"
import type { AdminCoherenceReport } from "@mailwoman/core/geocode"
import type { DefaultCountry, ResolvedPlace } from "@mailwoman/core/resolver"
import { isUnitGradePostcodeHit } from "@mailwoman/postcode/systems"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { decorateNode } from "@mailwoman/resolver/decorate-node"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { type AdminCoherenceTreeNode, forkedEntityCoherenceField } from "#geocode/result/admin-coherence"
import { epistemicStatusFor } from "#geocode/result/epistemic-status"
import {
	anchorCountryOf,
	callerScopeCountry,
	countryCentroidAnchor,
	explicitTreeCountry,
	hasExplicitCountryAnchor,
	normalizeCountryScope,
	probeWithCountryScope,
	storedStreetMatchesQuery,
} from "#geocode/result/fork-entity/scope"
import type { POIExecutorLookup } from "#poi/executor"

/**
 * The maximum distance in meters between two same-name rows treated as one venue.
 */
const SAME_ENTITY_M = 150

/**
 * The distance in meters within which a row whose name contains the query's name corroborates an exact row.
 *
 * The rows that decorate a landmark's name, such as `Empire State Building - 102nd Floor`
 * or `Hampton Inn Manhattan-35th Street and Empire State Building`, sit beside the landmark
 * and not beside a second exact row elsewhere in the city.
 */
const CORROBORATION_M = 1000

type POIHit = ReturnType<POIExecutorLookup["search"]>[number]

/**
 * The exact-name rows a search returns, beside the rows that decorate the name.
 */
interface ExactEntities {
	/**
	 * Exact-name rows, with the rows of one physical venue merged into its most confident row.
	 */
	entities: POIHit[]
	/**
	 * Rows whose name contains the query's name key without equaling it.
	 */
	decorated: POIHit[]
}

/**
 * Searches the POI database for the query and splits the hits into exact rows and decorated rows.
 *
 * Pushes `center` and `country` into `POILookup.search` so large chains and cross-country
 * namesakes hydrate and rank local rows before slicing to the limit.
 * Returns `null` for a query that normalizes to an empty key.
 */
function exactEntities(
	venueRaw: string,
	opts: Pick<ForkEntityProbeOpts, "lookup" | "country"> & {
		center?: { latitude: number; longitude: number } | null
	}
): ExactEntities | null {
	const nameKey = normalizeLocalityForKey(venueRaw)

	if (!nameKey) return null

	const country = normalizeCountryScope(opts.country)
	const exact: POIHit[] = []
	const decorated: POIHit[] = []

	for (const hit of opts.lookup.search({
		name: venueRaw,
		limit: 24,
		...(opts.center ? { center: opts.center } : {}),
		...(country ? { country } : {}),
	})) {
		if (hit.name === null) continue

		if (country && hit.country.toUpperCase() !== country) continue

		const key = normalizeLocalityForKey(hit.name)

		if (key === nameKey) {
			exact.push(hit)
		} else if (key.includes(nameKey)) {
			decorated.push(hit)
		}
	}

	return { entities: mergeSameEntityRows(exact), decorated }
}

/**
 * Merges rows of one physical venue, a short distance apart, into the most confident row.
 */
function mergeSameEntityRows(rows: readonly POIHit[]): POIHit[] {
	const entities: POIHit[] = []

	for (const hit of rows) {
		const twin = entities.find((e) => distanceM(e.latitude, e.longitude, hit.latitude, hit.longitude) <= SAME_ENTITY_M)

		if (twin) {
			if (hit.confidence > twin.confidence) {
				entities[entities.indexOf(twin)] = hit
			}

			continue
		}

		entities.push(hit)
	}

	return entities
}

/**
 * Picks one of several exact rows by the decorated rows beside it, or returns `null`.
 *
 * Two rows under one name are a data ambiguity that neither confidence nor an anchor breaks:
 * the second `Empire State Building` row holds the higher confidence and both sit in New York.
 * The row with the most decorated rows within {@link CORROBORATION_M} wins
 * when it holds the maximum by itself.
 * A tie, or no decorated row near any exact row, abstains.
 */
function pickCorroborated(entities: readonly POIHit[], decorated: readonly POIHit[]): POIHit | null {
	if (entities.length === 1) return entities[0]!

	if (!entities.length || !decorated.length) return null

	const counts = entities.map(
		(entity) =>
			decorated.filter(
				(row) => distanceM(entity.latitude, entity.longitude, row.latitude, row.longitude) <= CORROBORATION_M
			).length
	)

	const most = Math.max(...counts)

	if (most === 0) return null

	const winners = entities.filter((_, index) => counts[index] === most)

	return winners.length === 1 ? winners[0]! : null
}

/**
 * Returns the probe answer for a row.
 */
function hitOf(row: POIHit, venueRaw: string): ForkEntityHit {
	return {
		name: row.name ?? venueRaw,
		categoryID: row.categoryID,
		latitude: row.latitude,
		longitude: row.longitude,
		country: row.country,
		confidence: row.confidence,
	}
}

/**
 * A POI entity matched by a probe.
 */
export interface ForkEntityHit {
	name: string
	categoryID: string | null
	latitude: number
	longitude: number
	country: string
	confidence: number
}

/**
 * Dependencies for {@link probeForkEntity}.
 */
export interface ForkEntityProbeOpts {
	/**
	 * The `poi.db` reader.
	 */
	lookup: POIExecutorLookup
	/**
	 * Returns true for a street-type token.
	 *
	 * The probe rejects a query containing one so a street name cannot match a venue.
	 */
	isStreetGeneric: (token: string) => boolean
	/**
	 * Returns whether a row's category agrees with the name that found it.
	 *
	 * The landmark probe drops a row that disagrees, and a caller without the taxonomy reads every row.
	 */
	rowFitsVenueHead?: (name: string, categoryID: string | null) => boolean
	/**
	 * Lets {@link probeForkEntity} answer for a query with a street-type token
	 * when one physical POI entity holds the entire normalized input as its name key.
	 */
	allowWholeNameWithStreetGeneric?: boolean
	/**
	 * Optional ISO 3166-1 alpha-2 country code pushed into `POILookup.search`.
	 */
	country?: string | null
}

/**
 * Options for {@link probeVenueHeadAndStreet}.
 */
export interface VenueHeadAndStreetProbeOpts extends ForkEntityProbeOpts {
	/**
	 * Checks whether `street` sits near `(lat, lon)` in `country` when a POI row stores no `street` field.
	 */
	hasStreetNear?: (query: { street: string; lat: number; lon: number; country: string }) => boolean
	/**
	 * Explicit `(head, street)` pair already separated by the parser, tried beside the token splits.
	 */
	parsedPair?: { head: string; street: string } | null
}

/**
 * Matches a normalized token that's only a house number (such as `30` or `12a`).
 */
const NUMERIC_HEAD_PATTERN = /^\d+[a-z]?$/u

/**
 * Minimum token count for splitting a query into a venue head and a street span
 * (at least one head token, one street-name token, and one street-type token).
 */
const MIN_VENUE_AND_STREET_TOKENS = 3

/**
 * Returns the great-circle distance in meters.
 */
function distanceM(latA: number, lonA: number, latB: number, lonB: number): number {
	return haversine(latA, lonA, latB, lonB) * 1000
}

/**
 * Finds the entity worldwide whose name key equals the entire query when exactly one
 * physical entity bears that name, without falling back to decorated-row corroboration.
 */
function probeSingleExactEntity(
	rawQuery: string,
	opts: Pick<ForkEntityProbeOpts, "lookup" | "rowFitsVenueHead" | "country">
): ForkEntityHit | null {
	const found = exactEntities(rawQuery, opts)

	if (!found) return null

	const { rowFitsVenueHead } = opts

	const entities = rowFitsVenueHead
		? found.entities.filter((entity) => rowFitsVenueHead(rawQuery, entity.categoryID))
		: found.entities

	return entities.length === 1 ? hitOf(entities[0]!, rawQuery) : null
}

/**
 * Finds the entity worldwide whose name key equals the query's, or returns `null`.
 *
 * A street-type token returns `null` unless `allowWholeNameWithStreetGeneric` is set.
 * With it set, one physical POI holding the full input as its name key answers.
 *
 * Several entities under the name return `null` unless decorated rows single one
 * out. {@link pickCorroborated} decides that tie.
 */
export function probeForkEntity(rawQuery: string, opts: ForkEntityProbeOpts): ForkEntityHit | null {
	const nameKey = normalizeLocalityForKey(rawQuery)

	if (!nameKey) return null

	const hasStreetGeneric = nameKey.split(" ").some((token) => Boolean(token && opts.isStreetGeneric(token)))

	if (hasStreetGeneric) {
		if (opts.allowWholeNameWithStreetGeneric !== true) return null

		return probeSingleExactEntity(rawQuery, opts)
	}

	return probeLandmarkEntity(rawQuery, opts)
}

/**
 * Candidate `(head, street)` splits around the last street-type token in `rawQuery`.
 *
 * A bare two-word street such as `Church Street` yields zero splits
 * because no venue head precedes the street name.
 * A house-number-only head such as `30` in `30 Rockefeller Plaza` is skipped
 * so street addresses never probe as venues.
 */
function venueHeadAndStreetSplits(
	rawQuery: string,
	isStreetGeneric: ForkEntityProbeOpts["isStreetGeneric"]
): Array<{ head: string; street: string }> {
	const tokens = rawQuery
		.trim()
		.split(/\s+/u)
		.map((token) => token.replaceAll(/^[,;]+|[,;]+$/gu, ""))
		.filter((token) => token.length)

	if (tokens.length < MIN_VENUE_AND_STREET_TOKENS) return []

	let typeIndex = -1

	for (let index = tokens.length - 1; index >= 0; index--) {
		const norm = normalizeLocalityForKey(tokens[index]!)

		if (norm && isStreetGeneric(norm)) {
			typeIndex = index

			break
		}
	}

	if (typeIndex <= 0) return []

	const pairs: Array<{ head: string; street: string }> = []

	if (typeIndex === tokens.length - 1) {
		// Suffix street type (e.g. `The Alchemist New York Street`): try each head length leaving a name + type word.
		for (let splitAt = 1; splitAt < typeIndex; splitAt++) {
			const head = tokens.slice(0, splitAt).join(" ")
			const headKey = normalizeLocalityForKey(head)

			if (!headKey || NUMERIC_HEAD_PATTERN.test(headKey)) continue
			pairs.push({ head, street: tokens.slice(splitAt).join(" ") })
		}
	} else {
		// Prefix street type (e.g. `Le Bistrot Rue de Rivoli`): split right before the street-type token.
		const head = tokens.slice(0, typeIndex).join(" ")
		const headKey = normalizeLocalityForKey(head)

		if (headKey && !NUMERIC_HEAD_PATTERN.test(headKey)) {
			pairs.push({ head, street: tokens.slice(typeIndex).join(" ") })
		}
	}

	return pairs
}

/**
 * Reports whether a POI row sits on `street`.
 *
 * Compares the row's own `street` field when stored via {@link storedStreetMatchesQuery},
 * and falls back to `hasStreetNear` when the POI layer omits a street column.
 */
function rowMatchesStreet(
	row: POIHit,
	street: string,
	streetKey: string,
	hasStreetNear?: VenueHeadAndStreetProbeOpts["hasStreetNear"]
): boolean {
	if (typeof row.street === "string" && row.street.trim().length) {
		return storedStreetMatchesQuery(row.street, street, streetKey, row.country)
	}

	if (hasStreetNear) {
		return hasStreetNear({ street, lat: row.latitude, lon: row.longitude, country: row.country })
	}

	return false
}

/**
 * Splits a query into a venue head and a street span, looks up the head in the POI layer,
 * and answers when exactly one physical venue matches the stated street.
 *
 * Zero matches or two or more distinct venues on that street return `null`.
 */
export function probeVenueHeadAndStreet(rawQuery: string, opts: VenueHeadAndStreetProbeOpts): ForkEntityHit | null {
	const candidatePairs: Array<{ head: string; street: string }> = []
	const seenPairs = new Set<string>()

	const pushPair = (head: string, street: string) => {
		const headKey = normalizeLocalityForKey(head)
		const streetKey = normalizeLocalityForKey(street)

		if (!headKey || !streetKey || NUMERIC_HEAD_PATTERN.test(headKey)) return
		const dedupeKey = `${headKey}\0${streetKey}`

		if (seenPairs.has(dedupeKey)) return
		seenPairs.add(dedupeKey)
		candidatePairs.push({ head, street })
	}

	if (opts.parsedPair) {
		pushPair(opts.parsedPair.head, opts.parsedPair.street)
	}

	for (const split of venueHeadAndStreetSplits(rawQuery, opts.isStreetGeneric)) {
		pushPair(split.head, split.street)
	}

	if (!candidatePairs.length) return null

	const matched: POIHit[] = []

	for (const { head, street } of candidatePairs) {
		const streetKey = normalizeLocalityForKey(street)

		if (!streetKey) continue

		const found = exactEntities(head, opts)

		if (!found || !found.entities.length) continue

		const candidates = opts.rowFitsVenueHead
			? found.entities.filter((entity) => opts.rowFitsVenueHead!(head, entity.categoryID))
			: found.entities

		for (const entity of candidates) {
			if (rowMatchesStreet(entity, street, streetKey, opts.hasStreetNear)) {
				matched.push(entity)
			}
		}
	}

	const unique = mergeSameEntityRows(matched)

	return unique.length === 1 ? hitOf(unique[0]!, unique[0]!.name ?? rawQuery) : null
}

/**
 * Finds the entity worldwide whose name key equals a landmark name, or returns `null`.
 *
 * This is {@link probeForkEntity} without the street-type guard.
 * A landmark name holds a street-type word as its own, as `Building` in `Empire State Building`
 * and `Center` in `Rockefeller Center`, and the kind classifier has already refused a
 * name that ends in a street suffix before an input reaches the `landmark` kind.
 */
export function probeLandmarkEntity(
	rawQuery: string,
	opts: Pick<ForkEntityProbeOpts, "lookup" | "rowFitsVenueHead" | "country">
): ForkEntityHit | null {
	const found = exactEntities(rawQuery, opts)

	if (!found) return null

	const { rowFitsVenueHead } = opts

	const entities = rowFitsVenueHead
		? found.entities.filter((entity) => rowFitsVenueHead(rawQuery, entity.categoryID))
		: found.entities

	const top = pickCorroborated(entities, found.decorated)

	return top ? hitOf(top, rawQuery) : null
}

/**
 * The result fields that an entity answer writes.
 *
 * The type is structural to avoid an import cycle with the result module.
 */
export interface ForkEntityAnswerTarget {
	lat: number | null
	lon: number | null
	resolution_tier: string | null
	epistemic_status?: string
	/**
	 * The register row behind the coordinate, cleared when an entity's coordinate replaces it.
	 */
	coordinate_source?: unknown
	/**
	 * The matched register key behind a street-tier coordinate, cleared
	 * when an entity's coordinate replaces it.
	 */
	matched_key?: unknown
	countryCode: string | null
	venue: string | null
	entity: { name: string; categoryID: string | null; confidence: number; country: string } | null
	admin_coherence: AdminCoherenceReport | null
	/**
	 * The flat component map, cleared when the whole input identifies one entity.
	 */
	components?: Record<string, string | undefined>
	locality?: string | null
	region?: string | null
	postcode?: string | null
	house_number?: string | null
	street?: string | null
	dependent_locality?: string | null
	unit?: string | null
	hierarchy?: unknown[]
}

/**
 * Rewrites a result whose whole input is one entity's name as that entity and no other component.
 *
 * The parse read the name as admin words, so every component it produced and the hierarchy
 * the resolver built from them describe a place the input doesn't state.
 */
function answerAsWholeInputEntity(result: ForkEntityAnswerTarget, entity: ForkEntityHit): void {
	applyForkEntityAnswer(result, entity, [])

	for (const key of [
		"locality",
		"region",
		"postcode",
		"house_number",
		"street",
		"dependent_locality",
		"unit",
	] as const) {
		if (key in result) {
			result[key] = null
		}
	}

	if (result.components) {
		result.components = { venue: result.venue ?? entity.name }
	}

	if (result.hierarchy) {
		result.hierarchy = []
	}
}

/**
 * Reports whether a resolved node's value is the whole input, so the admin race consumed it.
 */
function adminConsumedInput(roots: readonly AddressNode[], parseInput: string): boolean {
	const inputKey = normalizeLocalityForKey(parseInput)

	return collectNodes(roots, (node) => node.lat != null && normalizeLocalityForKey(node.value) === inputKey).length > 0
}

/**
 * Tags that qualify an admin query with a parent division, country, or address component.
 */
const ENTITY_QUALIFIER_TAGS: ReadonlySet<string> = new Set([
	"region",
	"subregion",
	"country",
	"postcode",
	"street",
	"house_number",
	"unit",
	"po_box",
])

/**
 * Reports whether the result is a bare (unqualified) admin answer whose winning
 * node matched through `name_role === "foreign-script"`.
 *
 * A query carrying a region, subregion, country, postcode, street, house number,
 * or comma-separated qualifier returns `false`, so qualified queries such as `Москва, Айдахо`
 * and `הר תבור, ורמונט` never lose their admin match to the entity probe.
 */
function isBareForeignScriptAdminAnswer(
	result: Pick<
		ForkEntityAnswerTarget,
		"lat" | "lon" | "resolution_tier" | "region" | "postcode" | "street" | "house_number"
	>,
	resolvedRoots: readonly AddressNode[],
	parseInput: string
): boolean {
	if (result.resolution_tier !== "admin" || result.lat === null || result.lon === null) return false

	if (result.region || result.postcode || result.street || result.house_number) return false

	if (parseInput.includes(",")) return false

	const allNodes = collectNodes(resolvedRoots, () => true)

	if (allNodes.some((node) => ENTITY_QUALIFIER_TAGS.has(node.tag))) return false

	const winner =
		allNodes.find(
			(node) => node.lat === result.lat && node.lon === result.lon && node.metadata?.["resolver_name_role"] != null
		) ?? allNodes.find((node) => node.lat != null && node.metadata?.["resolver_name_role"] != null)

	return winner?.metadata?.["resolver_name_role"] === "foreign-script"
}

/**
 * Writes the entity's coordinates, venue tier and admin coherence report to the result.
 */
function applyForkEntityAnswer(
	result: ForkEntityAnswerTarget,
	entity: ForkEntityHit,
	roots: readonly AdminCoherenceTreeNode[]
): void {
	result.lat = entity.latitude
	result.lon = entity.longitude
	result.resolution_tier = "venue"
	result.epistemic_status = epistemicStatusFor("venue", result.lat)
	result.coordinate_source = null
	delete result.matched_key
	result.countryCode = entity.country
	result.venue = result.venue?.trim() ? result.venue : entity.name

	result.entity = {
		name: entity.name,
		categoryID: entity.categoryID,
		confidence: entity.confidence,
		country: entity.country,
	}

	const coherence = forkedEntityCoherenceField(roots, entity)

	if (coherence) {
		result.admin_coherence = coherence
	}
}

/**
 * The maximum venue distance in meters from an anchor that's not a unit-grade postcode.
 */
const VENUE_ANCHOR_THRESHOLD_M = 30_000

/**
 * The maximum venue distance in meters from a unit-grade postcode anchor.
 */
const VENUE_UNIT_ANCHOR_THRESHOLD_M = 1000

/**
 * The anchor coordinate for a venue lookup, with an optional radius in meters.
 */
export interface VenueAnchor {
	lat: number
	lon: number
	radiusM?: number
}

/**
 * Returns the venue search radius for an anchor, tighter when the anchor coordinate
 * came from a unit-grade postcode node.
 */
export function venueAnchorRadiusM(anchor: { lat: number; lon: number }, roots: readonly AddressNode[]): number {
	const postcode = collectNodes(
		roots,
		(node) => node.tag === "postcode" && node.lat === anchor.lat && node.lon === anchor.lon
	)[0]

	if (!postcode) return VENUE_ANCHOR_THRESHOLD_M

	const resolverName = postcode.metadata?.["resolver_name"]

	return isUnitGradePostcodeHit(postcode.value, typeof resolverName === "string" ? resolverName : null)
		? VENUE_UNIT_ANCHOR_THRESHOLD_M
		: VENUE_ANCHOR_THRESHOLD_M
}

/**
 * The exact-name probe near an anchor, with the count of exact rows inside the radius.
 *
 * The count lets a caller tell an abstention among exact rows from an absence of them.
 */
function probeExactNearAnchor(
	venueRaw: string,
	anchor: VenueAnchor,
	opts: Pick<ForkEntityProbeOpts, "lookup" | "country"> & {
		street?: string | null
		hasStreetNear?: VenueHeadAndStreetProbeOpts["hasStreetNear"]
	}
): { hit: ForkEntityHit | null; exactNear: number } {
	const found = exactEntities(venueRaw, {
		...opts,
		center: { latitude: anchor.lat, longitude: anchor.lon },
	})

	if (!found) return { hit: null, exactNear: 0 }

	const radiusM = anchor.radiusM ?? VENUE_ANCHOR_THRESHOLD_M

	const near = found.entities.filter((e) => distanceM(anchor.lat, anchor.lon, e.latitude, e.longitude) <= radiusM)

	// When multiple chain branches sit inside the anchor radius and the parsed address states a street,
	// narrow the candidates to the branch matching that street before falling back to corroboration.
	if (near.length > 1 && opts.street) {
		const streetKey = normalizeLocalityForKey(opts.street)

		if (streetKey) {
			const onStreet = near.filter((entity) => rowMatchesStreet(entity, opts.street!, streetKey, opts.hasStreetNear))

			if (onStreet.length === 1) {
				return { hit: hitOf(onStreet[0]!, venueRaw), exactNear: near.length }
			}
		}
	}

	const top = pickCorroborated(near, found.decorated)

	return { hit: top ? hitOf(top, venueRaw) : null, exactNear: near.length }
}

/**
 * Finds the exact-name venue within the anchor's radius, or returns `null`.
 *
 * Several exact rows inside the radius answer only when the decorated rows beside one
 * of them single it out, as {@link pickCorroborated} reads them.
 */
export function probeVenueNearAnchor(
	venueRaw: string,
	anchor: VenueAnchor,
	opts: Pick<ForkEntityProbeOpts, "lookup" | "country">
): ForkEntityHit | null {
	return probeExactNearAnchor(venueRaw, anchor, opts).hit
}

/**
 * Probes for a unique or corroborated venue anywhere inside one country, without a local centroid radius.
 *
 * Used when the resolved anchor is a country centroid (for example, `Castle Geyser, United States`).
 */
function probeVenueInCountry(
	venueRaw: string,
	country: string,
	opts: Pick<ForkEntityProbeOpts, "lookup"> & Partial<Pick<ForkEntityProbeOpts, "isStreetGeneric">>
): ForkEntityHit | null {
	const found = exactEntities(venueRaw, { lookup: opts.lookup, country })

	if (found) {
		const top = pickCorroborated(found.entities, found.decorated)

		if (top) return hitOf(top, venueRaw)

		if (found.entities.length) return null
	}

	const words = venueRaw.trim().split(/\s+/u)

	if (words.length - 1 >= LEADING_WORD_RETRY_MIN_REMAINDER) {
		const remainder = words.slice(1).join(" ")
		const lastWord = normalizeLocalityForKey(remainder).split(" ").at(-1)

		if (!opts.isStreetGeneric || !lastWord || !opts.isStreetGeneric(lastWord)) {
			const trimmedFound = exactEntities(remainder, { lookup: opts.lookup, country })
			const trimmedTop = trimmedFound ? pickCorroborated(trimmedFound.entities, trimmedFound.decorated) : null

			if (trimmedTop) return hitOf(trimmedTop, venueRaw)
		}
	}

	return null
}

/**
 * Applies the fork-entity probe, then the near-anchor venue refinement.
 *
 * The fork probe runs for a declared fork with no coordinate.
 * A parsed venue with no coordinate takes the same exact-name probe.
 *
 * `Buckingham Palace` as one venue span resolves without a locality.
 *
 * The probe answers only when one entity holds the name.
 * The refinement runs when the current tier is `admin`, `postcode`, or `street`.
 *
 * A bare landmark with no full-input resolved node takes the exact-name probe.
 * `Empire State Building` answers from the POI layer rather than the locality Empire.
 *
 * A venue span counts here only when it covers the whole input.
 * A shorter venue span beside other components takes the near-anchor search instead.
 */
export function applyEntityTiers(
	result: ForkEntityAnswerTarget & {
		resolution_tier: string | null
		entity: { name: string; categoryID: string | null; confidence: number; country: string } | null
	},
	markers: readonly { code: string }[],
	parseInput: string,
	resolvedRoots: readonly AddressNode[],
	deps: {
		poiLookup?: ForkEntityProbeOpts["lookup"]
		isStreetGeneric?: ForkEntityProbeOpts["isStreetGeneric"]
		rowFitsVenueHead?: ForkEntityProbeOpts["rowFitsVenueHead"]
		venueWholeNameWithStreetGeneric?: boolean
		hasStreetNear?: VenueHeadAndStreetProbeOpts["hasStreetNear"]
		/**
		 * Country scope passed to the resolver, used for caller-scoped POI lookup pushdown.
		 */
		defaultCountry?: DefaultCountry
		/**
		 * The kind verdict for the input, read for the bare-landmark probe.
		 */
		kind?: string
	}
): void {
	const allowWholeName = deps.venueWholeNameWithStreetGeneric === true
	const treeCountry = explicitTreeCountry(resolvedRoots)
	const callerCountry = callerScopeCountry(deps.defaultCountry)

	if (
		result.lat === null &&
		markers.some((m) => m.code === "declared_fork") &&
		deps.poiLookup &&
		deps.isStreetGeneric
	) {
		const entity = probeWithCountryScope(treeCountry, callerCountry, (country) =>
			probeForkEntity(parseInput, {
				lookup: deps.poiLookup!,
				isStreetGeneric: deps.isStreetGeneric!,
				...(deps.rowFitsVenueHead ? { rowFitsVenueHead: deps.rowFitsVenueHead } : {}),
				...(allowWholeName ? { allowWholeNameWithStreetGeneric: true } : {}),
				...(country ? { country } : {}),
			})
		)

		if (entity) {
			applyForkEntityAnswer(result, entity, resolvedRoots)
		}
	}

	const bareForeignScriptAdmin = isBareForeignScriptAdminAnswer(result, resolvedRoots, parseInput)

	if (
		deps.kind === "landmark" &&
		!result.street &&
		(!result.venue || normalizeLocalityForKey(result.venue) === normalizeLocalityForKey(parseInput)) &&
		deps.poiLookup &&
		(!adminConsumedInput(resolvedRoots, parseInput) || bareForeignScriptAdmin)
	) {
		const entity = probeWithCountryScope(treeCountry, callerCountry, (country) =>
			probeLandmarkEntity(parseInput, {
				lookup: deps.poiLookup!,
				...(deps.rowFitsVenueHead ? { rowFitsVenueHead: deps.rowFitsVenueHead } : {}),
				...(country ? { country } : {}),
			})
		)

		if (entity) {
			answerAsWholeInputEntity(result, entity)
		}
	}

	if (result.lat === null && result.venue && deps.poiLookup && deps.isStreetGeneric) {
		const entity = probeWithCountryScope(treeCountry, callerCountry, (country) =>
			probeForkEntity(result.venue!, {
				lookup: deps.poiLookup!,
				isStreetGeneric: deps.isStreetGeneric!,
				...(deps.rowFitsVenueHead ? { rowFitsVenueHead: deps.rowFitsVenueHead } : {}),
				...(allowWholeName ? { allowWholeNameWithStreetGeneric: true } : {}),
				...(country ? { country } : {}),
			})
		)

		if (entity) {
			applyForkEntityAnswer(result, entity, resolvedRoots)
		}
	}

	// An input that still has no coordinate (or a bare query whose admin winner matched only through
	// `name_role === "foreign-script"`) and no venue span takes the exact-name probe on the whole input.
	// The kind classifier's landmark rules read Latin head nouns, so a station written `渋谷駅` parses
	// as an unresolved locality and would otherwise never reach the POI layer that holds it.
	// A bare street (`Rodeo Drive`) also has no coordinate, so the probe refuses an input
	// holding a street-type word and a parse holding a street, as the fork probe does.
	if (
		(result.lat === null || bareForeignScriptAdmin) &&
		!result.venue &&
		!result.street &&
		deps.poiLookup &&
		deps.isStreetGeneric
	) {
		const entity = probeWithCountryScope(treeCountry, callerCountry, (country) =>
			probeForkEntity(parseInput, {
				lookup: deps.poiLookup!,
				isStreetGeneric: deps.isStreetGeneric!,
				...(deps.rowFitsVenueHead ? { rowFitsVenueHead: deps.rowFitsVenueHead } : {}),
				...(allowWholeName ? { allowWholeNameWithStreetGeneric: true } : {}),
				...(country ? { country } : {}),
			})
		)

		// When replacing a bare foreign-script admin namesake, clear its admin components and hierarchy.
		// Otherwise keep the parse's components, because a bare `Southbank` is both a locality name
		// and a POI name, and the reading the parse chose stays visible to the caller.
		if (entity) {
			if (bareForeignScriptAdmin) {
				answerAsWholeInputEntity(result, entity)
			} else {
				applyForkEntityAnswer(result, entity, resolvedRoots)
			}
		}
	}

	if (result.lat === null && deps.poiLookup && deps.isStreetGeneric) {
		const parsedPair = result.venue && result.street ? { head: result.venue, street: result.street } : null
		const probeInput = result.venue && !result.street ? result.venue : parseInput

		const entity = probeWithCountryScope(treeCountry, callerCountry, (country) =>
			probeVenueHeadAndStreet(probeInput, {
				lookup: deps.poiLookup!,
				isStreetGeneric: deps.isStreetGeneric!,
				...(deps.rowFitsVenueHead ? { rowFitsVenueHead: deps.rowFitsVenueHead } : {}),
				...(deps.hasStreetNear ? { hasStreetNear: deps.hasStreetNear } : {}),
				...(parsedPair ? { parsedPair } : {}),
				...(country ? { country } : {}),
			})
		)

		if (entity) {
			applyForkEntityAnswer(result, entity, resolvedRoots)
		}
	}

	const hit = venueNearAnswer(result, resolvedRoots, deps)

	if (hit) {
		result.lat = hit.latitude
		result.lon = hit.longitude
		result.resolution_tier = "venue"
		result.epistemic_status = epistemicStatusFor("venue", result.lat)
		result.coordinate_source = null
		delete result.matched_key
		result.countryCode = hit.country
		result.venue = result.venue?.trim() ? result.venue : hit.name
		result.entity = { name: hit.name, categoryID: hit.categoryID, confidence: hit.confidence, country: hit.country }
	}
}

/**
 * The near-anchor venue refinement's hit: the parsed venue's single exact-name entity near an admin,
 * postcode or street answer, or inside a country when the resolved anchor is a country centroid.
 */
function venueNearAnswer(
	result: Pick<ForkEntityAnswerTarget, "lat" | "lon" | "resolution_tier" | "venue"> &
		Partial<Pick<ForkEntityAnswerTarget, "countryCode" | "locality" | "street" | "postcode" | "house_number">>,
	resolvedRoots: readonly AddressNode[],
	deps: {
		poiLookup?: ForkEntityProbeOpts["lookup"]
		isStreetGeneric?: ForkEntityProbeOpts["isStreetGeneric"]
		rowFitsVenueHead?: ForkEntityProbeOpts["rowFitsVenueHead"]
		venueWholeNameWithStreetGeneric?: boolean
		hasStreetNear?: VenueHeadAndStreetProbeOpts["hasStreetNear"]
	}
): ForkEntityHit | null {
	if (
		!deps.poiLookup ||
		result.lat === null ||
		result.lon === null ||
		(result.resolution_tier !== "admin" && result.resolution_tier !== "postcode" && result.resolution_tier !== "street")
	) {
		return null
	}

	const anchor = { lat: result.lat, lon: result.lon }

	const countryAnchor =
		result.resolution_tier === "admin" ? countryCentroidAnchor(anchor, resolvedRoots, result.countryCode ?? null) : null

	if (countryAnchor) {
		if (result.venue) {
			return probeVenueInCountry(result.venue, countryAnchor, {
				lookup: deps.poiLookup,
				...(deps.isStreetGeneric ? { isStreetGeneric: deps.isStreetGeneric } : {}),
			})
		}

		// A country-qualified venue such as `Castle Geyser, United States` can parse as a locality.
		// Probe it inside the resolved country when no finer address component is present.
		if (result.locality && !result.street && !result.postcode && !result.house_number && deps.isStreetGeneric) {
			return probeForkEntity(result.locality, {
				lookup: deps.poiLookup,
				isStreetGeneric: deps.isStreetGeneric,
				country: countryAnchor,
				...(deps.rowFitsVenueHead ? { rowFitsVenueHead: deps.rowFitsVenueHead } : {}),
				...(deps.venueWholeNameWithStreetGeneric ? { allowWholeNameWithStreetGeneric: true } : {}),
			})
		}

		return null
	}

	if (!result.venue) return null

	const anchorCountry = anchorCountryOf(anchor, resolvedRoots, result.countryCode ?? null)

	return probeVenueNearAnchorFolded(
		result.venue,
		{ ...anchor, radiusM: venueAnchorRadiusM(anchor, resolvedRoots) },
		{
			lookup: deps.poiLookup,
			...(deps.isStreetGeneric ? { isStreetGeneric: deps.isStreetGeneric } : {}),
			...(anchorCountry ? { country: anchorCountry } : {}),
			...(result.street ? { street: result.street } : {}),
			...(deps.hasStreetNear ? { hasStreetNear: deps.hasStreetNear } : {}),
		}
	)
}

/**
 * The most runner-up localities sharing the pick's name that {@link repickLocalityByVenue} probes.
 */
const VENUE_NAMESAKE_PROBES = 10

/**
 * Reports whether a node's runner-up is a resolved place with a coordinate.
 */
function isLocatedPlace(value: unknown): value is ResolvedPlace {
	if (typeof value !== "object" || value === null) return false
	const place = value as Partial<ResolvedPlace>

	return typeof place.name === "string" && typeof place.lat === "number" && typeof place.lon === "number"
}

/**
 * Moves a locality node to the runner-up sharing its name that holds the parsed venue.
 *
 * The venue must sit within the venue tier's 30 km search radius.
 *
 * A state can hold two towns of one name, such as the two Andersons in Alabama.
 * The resolver ranks them by population, and the venue identifies which town matches.
 *
 * The node moves only when no exact-name row sits near the resolver's pick.
 * Every runner-up that has a row must find the same venue.
 *
 * The first such runner-up in the resolver's order replaces the pick.
 *
 * Foreign namesakes also qualify when neither the caller nor the address states a country.
 *
 * A node with a street, house number or postcode coordinate stays as resolved.
 * Those components anchor the venue search themselves.
 *
 * @returns Whether the node moved.
 */
export function repickLocalityByVenue(
	roots: readonly AddressNode[],
	deps: {
		poiLookup?: ForkEntityProbeOpts["lookup"]
		isStreetGeneric?: ForkEntityProbeOpts["isStreetGeneric"]
		explicitCountry?: boolean
	}
): boolean {
	const lookup = deps.poiLookup

	if (!lookup) return false

	const venue = collectNodes(roots, (node) => node.tag === "venue" && !!node.value.trim())[0]?.value
	const locality = collectNodes(roots, (node) => node.tag === "locality" && node.lat != null && node.lon != null)[0]

	if (!venue || !locality || locality.lat == null || locality.lon == null) return false

	const finerAnchor = collectNodes(
		roots,
		(node) => (node.tag === "street" || node.tag === "house_number" || node.tag === "postcode") && node.lat != null
	)

	if (finerAnchor.length) return false

	const opts = { lookup, ...(deps.isStreetGeneric ? { isStreetGeneric: deps.isStreetGeneric } : {}) }
	const near = (lat: number, lon: number) => probeVenueNearAnchorFolded(venue, { lat, lon }, opts)

	if (near(locality.lat, locality.lon)) return false

	const pickedName = locality.metadata?.["resolver_name"]
	const pickedCountry = locality.metadata?.["resolver_country"]

	if (typeof pickedName !== "string") return false
	const nameKey = normalizeLocalityForKey(pickedName)

	const allowCrossCountry = !deps.explicitCountry && !hasExplicitCountryAnchor(roots)

	const namesakes = (locality.alternatives ?? [])
		.filter(isLocatedPlace)
		.filter(
			(place) =>
				place.exactMatch !== false &&
				(allowCrossCountry || typeof pickedCountry !== "string" || place.country === pickedCountry) &&
				normalizeLocalityForKey(place.name) === nameKey
		)
		.slice(0, VENUE_NAMESAKE_PROBES)

	const found = namesakes.flatMap((place) => {
		const hit = near(place.lat, place.lon)

		return hit ? [{ place, hit }] : []
	})

	const [first] = found

	if (
		!first ||
		found.some(
			({ hit }) => distanceM(hit.latitude, hit.longitude, first.hit.latitude, first.hit.longitude) > SAME_ENTITY_M
		)
	) {
		return false
	}

	const alternatives = (locality.alternatives ?? []).filter(isLocatedPlace).filter((place) => place !== first.place)

	decorateNode(locality, first.place, alternatives)
	locality.metadata = { ...locality.metadata, venue_namesake_repick: true }

	return true
}

/**
 * The span-rescore locality a result must give up before the entity tiers run, or `null`.
 *
 * Span rescore marks a sub-span that leaves a word of the name behind with
 * `rescore_drops_name`, as `Manchester` in `The Manchester Art Gallery`.
 * That locality still scopes the near-anchor venue lookup, so the gallery answers from the venue tier.
 *
 * When the lookup finds no venue near it and the locality is the answer, the locality would
 * answer a name it only appears inside, so the caller drops the node and the input abstains.
 * The declared-fork probe then reads the whole input.
 */
export function nameDroppingRescoreToWithdraw(
	result: Pick<ForkEntityAnswerTarget, "lat" | "lon" | "resolution_tier" | "venue"> &
		Partial<Pick<ForkEntityAnswerTarget, "countryCode">>,
	resolvedRoots: readonly AddressNode[],
	deps: {
		poiLookup?: ForkEntityProbeOpts["lookup"]
		isStreetGeneric?: ForkEntityProbeOpts["isStreetGeneric"]
	}
): AddressNode | null {
	const node = resolvedRoots.find((n) => n.metadata?.["rescore_drops_name"] === true)

	if (!node || result.resolution_tier !== "admin" || result.lat !== node.lat || result.lon !== node.lon) return null

	return venueNearAnswer(result, resolvedRoots, deps) ? null : node
}

/**
 * Returns the head of a decorated venue name — the text before the first spaced dash,
 * with any trailing parenthetical removed — or `null` when no text was removed.
 * A single-word head matches too broadly.
 */
function venueHeadSegment(venueRaw: string): string | null {
	let separator = -1

	for (let index = 1; index < venueRaw.length - 1; index++) {
		const character = venueRaw[index]

		if (
			(character === "-" || character === "–" || character === "—") &&
			/\s/u.test(venueRaw[index - 1]!) &&
			/\s/u.test(venueRaw[index + 1]!)
		) {
			separator = index

			break
		}
	}

	let head = (separator === -1 ? venueRaw : venueRaw.slice(0, separator)).trim()

	if (head.endsWith(")")) {
		const parenthetical = head.lastIndexOf("(")

		if (parenthetical !== -1) {
			head = head.slice(0, parenthetical).trimEnd()
		}
	}

	if (!head || head === venueRaw.trim()) return null

	if (head.split(/\s+/).length < 2) return null

	return head
}

/**
 * Runs {@link probeVenueNearAnchor}, then retries by comparing {@link venueHeadSegment}
 * of the query and of each row.
 * It still requires a single match within the radius.
 *
 * An exact row inside the radius outranks every partial-name reading: when exact rows
 * are present and the exact probe abstains among them, the retries do not run, so
 * `Empire State Building, New York, NY` cannot fall through to a row with the name `State Building`.
 */
export function probeVenueNearAnchorFolded(
	venueRaw: string,
	anchor: VenueAnchor,
	opts: Pick<ForkEntityProbeOpts, "lookup" | "country"> &
		Partial<Pick<ForkEntityProbeOpts, "isStreetGeneric">> & {
			street?: string | null
			hasStreetNear?: VenueHeadAndStreetProbeOpts["hasStreetNear"]
		}
): ForkEntityHit | null {
	const exact = probeExactNearAnchor(venueRaw, anchor, opts)

	if (exact.hit) return exact.hit

	if (exact.exactNear > 0) return null

	return probeVenueHeadNearAnchor(venueRaw, anchor, opts) ?? probeVenueWithoutLeadingWord(venueRaw, anchor, opts)
}

/**
 * The fewest words the leading-word retry may probe with.
 *
 * A one-word remainder such as `Ivy` from `The Ivy` is treated as a common noun
 * rather than one venue's name.
 */
const LEADING_WORD_RETRY_MIN_REMAINDER = 2

/**
 * Retries a venue of three or more words without its first word, as in
 * `The Manchester Art Gallery`, whose POI row is `Manchester Art Gallery`.
 *
 * The retry reads no article list, so it applies to a leading determiner in any
 * script that separates words with spaces.
 * A name in a script without spaces is one word and never retried.
 *
 * The remainder must still name a single venue within the anchor's radius.
 *
 * A remainder ending in a street-type word is refused.
 * Without its brand, `UTEA Old Street` leaves the street name `Old Street`.
 * A venue row of that name would then answer the query.
 *
 * A street-type word inside the name, as `Center` in `Aquatic Visitors Center (AVC)`, doesn't refuse it.
 */
function probeVenueWithoutLeadingWord(
	venueRaw: string,
	anchor: VenueAnchor,
	opts: Pick<ForkEntityProbeOpts, "lookup" | "country"> & Partial<Pick<ForkEntityProbeOpts, "isStreetGeneric">>
): ForkEntityHit | null {
	const words = venueRaw.trim().split(/\s+/u)

	if (words.length - 1 < LEADING_WORD_RETRY_MIN_REMAINDER) return null

	const remainder = words.slice(1).join(" ")

	const lastWord = normalizeLocalityForKey(remainder).split(" ").at(-1)

	if (opts.isStreetGeneric && lastWord && opts.isStreetGeneric(lastWord)) return null

	return probeVenueNearAnchor(remainder, anchor, opts)
}

/**
 * Compares {@link venueHeadSegment} of the query and of each row, and requires
 * a single match within the radius.
 */
function probeVenueHeadNearAnchor(
	venueRaw: string,
	anchor: VenueAnchor,
	opts: Pick<ForkEntityProbeOpts, "lookup" | "country">
): ForkEntityHit | null {
	// Either side may include the decoration, so the retry runs even when the query has no head to strip.
	const queryHead = venueHeadSegment(venueRaw) ?? venueRaw.trim()
	const queryKey = normalizeLocalityForKey(queryHead)

	if (!queryKey) return null

	const country = normalizeCountryScope(opts.country)

	const hits = opts.lookup.search({
		name: queryHead,
		limit: 24,
		center: { latitude: anchor.lat, longitude: anchor.lon },
		...(country ? { country } : {}),
	})

	const folded = hits.filter((h) => {
		if (!h.name) return false

		if (country && h.country.toUpperCase() !== country) return false

		const hitHead = venueHeadSegment(h.name) ?? h.name

		return normalizeLocalityForKey(hitHead) === queryKey
	})

	if (!folded.length) return null

	const radiusM = anchor.radiusM ?? VENUE_ANCHOR_THRESHOLD_M

	const near = mergeSameEntityRows(folded).filter(
		(e) => distanceM(anchor.lat, anchor.lon, e.latitude, e.longitude) <= radiusM
	)

	return near.length === 1 ? hitOf(near[0]!, venueRaw) : null
}
