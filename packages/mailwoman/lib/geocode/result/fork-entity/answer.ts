// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Result-writing and admin-override predicates for the fork-entity and venue tiers.
 */

import { collectNodes } from "@mailwoman/core/decoder"
import {
	type AdminCoherenceReport,
	type CoordinateSource,
	type GeocodeEntity,
	GeocodeResultKind,
	type SourceCorroboration,
} from "@mailwoman/core/geocode"
import type { NameMatch } from "@mailwoman/evidence"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { getPOICategory } from "@mailwoman/poi-taxonomy"
import { isUnitGradePostcodeHit } from "@mailwoman/postcode/systems"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { isProminentAdminNode } from "@mailwoman/resolver/decorate-node"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { isOSMFirstOrder, SOURCE_ORDER, type SourceOrder } from "#geocode/options/source-order"
import { type AdminCoherenceTreeNode, forkedEntityCoherenceField } from "#geocode/result/admin-coherence"
import { isCorroborationEnabled, osmPOICoordinateSource, selectVenueSourceMatch } from "#geocode/result/corroboration"
import { epistemicStatusFor } from "#geocode/result/epistemic-status"
import type { POIExecutorLookup } from "#poi/executor"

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
	match?: NameMatch | null
	source?: string | null
	license?: string | null
	brandWikidata?: string | null
	sourceRecordID?: string | null
}

/**
 * Fallback provenance metadata attached to a matched entity when the hit itself records none.
 */
export interface EntityProvenanceDefaults {
	source?: string | null
	license?: string | null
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
	kind?: GeocodeResultKind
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
	/**
	 * Extent-based admin choice provenance, cleared when an entity's coordinate replaces it.
	 */
	admin_choice?: unknown
	/**
	 * Uncertainty radius from a coarser tier, cleared when an entity's coordinate replaces it.
	 */
	uncertainty_m?: number | null
	countryCode: string | null
	venue: string | null
	entity: GeocodeEntity | null
	match?: NameMatch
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
 * A probe hit paired with the mode that produced it (`fork`, `whole`, or `near`).
 */
export interface EntityProbeMatch {
	entity: ForkEntityHit
	mode: "fork" | "whole" | "near"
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
 * Reports whether a resolved node's value is the whole input, so the admin race consumed it.
 */
export function adminConsumedInput(roots: readonly AddressNode[], parseInput: string): boolean {
	const inputKey = normalizeLocalityForKey(parseInput)

	return collectNodes(roots, (node) => node.lat != null && normalizeLocalityForKey(node.value) === inputKey).length > 0
}

/**
 * Taxonomy top-level roots representing geographic features or landmarks rather than commercial businesses.
 */
const LANDMARK_TAXONOMY_ROOTS: ReadonlySet<string> = new Set(["structure_and_geography", "attractions_and_activities"])

/**
 * OpenStreetMap `tourism:*` values that denote landmarks or cultural attractions rather than lodging.
 */
const OSM_LANDMARK_TOURISM_CATEGORIES: ReadonlySet<string> = new Set([
	"tourism:aquarium",
	"tourism:artwork",
	"tourism:attraction",
	"tourism:museum",
	"tourism:theme_park",
	"tourism:viewpoint",
	"tourism:zoo",
])

/**
 * Reports whether a POI category denotes a geographic feature or landmark.
 *
 * Commercial businesses, lodging venues, shops, and transit stops return `false`.
 * Physical landmarks such as mountains return `true`.
 */
export function isLandmarkPOICategory(categoryID: string | null): boolean {
	if (!categoryID) return false

	const taxonomy = getPOICategory(categoryID)

	if (taxonomy) {
		const root = taxonomy.hierarchy[0]

		return typeof root === "string" && LANDMARK_TAXONOMY_ROOTS.has(root)
	}

	const normalized = categoryID.trim().toLowerCase()

	return (
		normalized.startsWith("natural:") ||
		normalized.startsWith("historic:") ||
		OSM_LANDMARK_TOURISM_CATEGORIES.has(normalized)
	)
}

/**
 * Reports whether the result is a bare admin answer for a minor `foreign-script` match.
 *
 * Established divisions and cities ({@linkcode isProminentAdminNode}) return `false`.
 * Cross-script city exonyms such as `ミュンヘン`, `ロンドン`, `برلين`, and `ウィーン`
 * therefore keep their administrative match.
 *
 * Qualified queries such as `Москва, Айдахо` and `הר תבור, ורמונט` also return `false`.
 */
export function isBareForeignScriptAdminAnswer(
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

	if (winner?.metadata?.["resolver_name_role"] !== "foreign-script") return false

	return !isProminentAdminNode(winner)
}

function entityFromHit(hit: ForkEntityHit, provenance?: EntityProvenanceDefaults): GeocodeEntity {
	const source = hit.source ?? provenance?.source ?? null
	const license = hit.license ?? provenance?.license ?? null
	const obligations = license ? summarizeLicense(license).obligations : undefined

	return {
		name: hit.name,
		categoryID: hit.categoryID,
		confidence: hit.confidence,
		country: hit.country,
		...(hit.match ? { match: hit.match } : {}),
		...(source != null ? { source } : {}),
		...(license != null ? { license } : {}),
		...(obligations ? { obligations } : {}),
		...(hit.brandWikidata !== undefined ? { brand_wikidata: hit.brandWikidata } : {}),
		...(hit.sourceRecordID !== undefined ? { source_record_id: hit.sourceRecordID } : {}),
	}
}

/**
 * Writes the entity's coordinates, venue tier and admin coherence report to the result.
 */
function applyForkEntityAnswer(
	result: ForkEntityAnswerTarget,
	entity: ForkEntityHit,
	roots: readonly AdminCoherenceTreeNode[],
	provenance?: EntityProvenanceDefaults
): void {
	result.lat = entity.latitude
	result.lon = entity.longitude
	result.resolution_tier = "venue"
	result.kind = GeocodeResultKind.Address
	result.epistemic_status = epistemicStatusFor("venue", result.lat)
	result.coordinate_source = null
	delete result.matched_key
	result.admin_choice = null
	result.uncertainty_m = null
	result.countryCode = entity.country
	result.venue = result.venue?.trim() ? result.venue : entity.name
	result.entity = entityFromHit(entity, provenance)

	if (entity.match) {
		result.match = entity.match
	}

	const coherence = forkedEntityCoherenceField(roots, entity)

	if (coherence) {
		result.admin_coherence = coherence
	}
}

/**
 * Rewrites a result whose whole input is one entity's name as that entity and no other component.
 *
 * The parse read the name as admin words, so every component it produced and the hierarchy
 * the resolver built from them describe a place the input doesn't state.
 */
function answerAsWholeInputEntity(
	result: ForkEntityAnswerTarget,
	entity: ForkEntityHit,
	provenance?: EntityProvenanceDefaults
): void {
	applyForkEntityAnswer(result, entity, [], provenance)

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
 * Writes a winning venue match onto `result` using the mode that matched it and stamps `coordinate_source`.
 */
export function applyMatchedEntity(
	result: ForkEntityAnswerTarget & {
		resolution_tier: string | null
		entity: GeocodeEntity | null
	},
	match: EntityProbeMatch,
	resolvedRoots: readonly AddressNode[],
	coordinateSource: CoordinateSource | null,
	provenance?: EntityProvenanceDefaults
): void {
	if (match.mode === "whole") {
		answerAsWholeInputEntity(result, match.entity, provenance)
	} else if (match.mode === "fork") {
		applyForkEntityAnswer(result, match.entity, resolvedRoots, provenance)
	} else {
		result.lat = match.entity.latitude
		result.lon = match.entity.longitude
		result.resolution_tier = "venue"
		result.kind = GeocodeResultKind.Address
		result.epistemic_status = epistemicStatusFor("venue", result.lat)
		delete result.matched_key
		result.admin_choice = null
		result.uncertainty_m = null
		result.countryCode = match.entity.country
		result.venue = result.venue?.trim() ? result.venue : match.entity.name
		result.entity = entityFromHit(match.entity, provenance)

		if (match.entity.match) {
			result.match = match.entity.match
		}
	}

	result.coordinate_source = coordinateSource
}

const SAME_PHYSICAL_ENTITY_M = 150

/**
 * Reports whether the supplied POI lookups hold at least two distinct physical entities
 * matching `name` exactly (after merging rows within 150 meters).
 *
 * Refuses bare non-Wikidata `places-osm.db` rows on ambiguous phrases such as `urgent care`.
 */
export function isAmbiguousPOIName(name: string, lookups: readonly POIExecutorLookup[]): boolean {
	const nameKey = normalizeLocalityForKey(name)

	if (!nameKey || !lookups.length) return false

	const unique: Array<{ latitude: number; longitude: number }> = []

	for (const lookup of lookups) {
		for (const hit of lookup.search({ name, limit: 8, exactOnly: true })) {
			if (hit.name === null) continue

			const key = normalizeLocalityForKey(hit.name)
			const matchedKey = hit.matchedName ? normalizeLocalityForKey(hit.matchedName) : ""

			if (key !== nameKey && matchedKey !== nameKey) continue

			const isTwin = unique.some(
				(seen) => haversine(seen.latitude, seen.longitude, hit.latitude, hit.longitude) * 1000 <= SAME_PHYSICAL_ENTITY_M
			)

			if (!isTwin) {
				unique.push(hit)

				if (unique.length > 1) return true
			}
		}
	}

	return false
}

/**
 * Reports whether `result` resolved to a `street` or unit-grade `postcode` coordinate.
 *
 * Secondary OSM POI near-anchor fallbacks leave these register anchors in place under `registers-first`.
 */
export function hasHighPrecisionRegisterAnchor(
	result: Pick<ForkEntityAnswerTarget, "lat" | "lon" | "resolution_tier">,
	roots: readonly AddressNode[]
): boolean {
	if (result.resolution_tier === "street") return true

	if (result.resolution_tier !== "postcode" || result.lat === null || result.lon === null) return false

	const postcode = collectNodes(
		roots,
		(node) => node.tag === "postcode" && node.lat === result.lat && node.lon === result.lon
	)[0]

	if (!postcode) return false

	const resolverName = postcode.metadata?.["resolver_name"]
	const country = postcode.metadata?.["resolver_country"]

	return isUnitGradePostcodeHit(
		postcode.value,
		typeof resolverName === "string" ? resolverName : null,
		typeof country === "string" ? country : null
	)
}

/**
 * Selects between private `custom-entity-aliases`, shipped Overture `poi.db`, and build-local
 * OpenStreetMap POI lookups, applying provenance and corroboration to `result`.
 */
export function selectAndApplyEntityTier(opts: {
	result: ForkEntityAnswerTarget & {
		resolution_tier: string | null
		entity: GeocodeEntity | null
	}
	resolvedRoots: readonly AddressNode[]
	privateLookup?: POIExecutorLookup
	overtureLookup?: POIExecutorLookup
	osmLookup?: POIExecutorLookup
	sourceOrder?: SourceOrder
	corroborateSources?: boolean
	onCorroboration?: (record: SourceCorroboration) => void
	probe: (lookup: POIExecutorLookup) => EntityProbeMatch | null
}): void {
	const { result, resolvedRoots, privateLookup, overtureLookup, osmLookup, probe } = opts

	if (privateLookup) {
		const privateMatch = probe(privateLookup)

		if (privateMatch) {
			applyMatchedEntity(result, privateMatch, resolvedRoots, null, {
				source: privateLookup.source ?? "custom:entity-aliases",
				license: privateLookup.license ?? "LicenseRef-Customer-Private",
			})

			return
		}
	}

	if (!overtureLookup && !osmLookup) return

	const sourceOrder = opts.sourceOrder ?? SOURCE_ORDER.RegistersFirst
	const osmFirst = isOSMFirstOrder(sourceOrder)
	const corroborate = isCorroborationEnabled({ sourceOrder, corroborateSources: opts.corroborateSources ?? false })
	const protectRegisterAnchor = !osmFirst && hasHighPrecisionRegisterAnchor(result, resolvedRoots)

	const overtureProvenance = {
		source: overtureLookup?.source ?? "overture:places",
		license: overtureLookup?.license ?? "CDLA-Permissive-2.0",
	}

	const osmProvenanceOf = (country: string) => ({
		source: osmLookup?.source ?? osmPOICoordinateSource(country, osmLookup?.release ?? null).source,
		license: osmLookup?.license ?? "ODbL-1.0",
	})

	if (!corroborate) {
		const overtureMatch = overtureLookup ? probe(overtureLookup) : null

		if (overtureMatch) {
			applyMatchedEntity(result, overtureMatch, resolvedRoots, null, overtureProvenance)

			return
		}

		const osmMatch = osmLookup ? probe(osmLookup) : null

		if (osmMatch && !(protectRegisterAnchor && osmMatch.mode === "near")) {
			applyMatchedEntity(
				result,
				osmMatch,
				resolvedRoots,
				osmPOICoordinateSource(osmMatch.entity.country, osmLookup?.release ?? null),
				osmProvenanceOf(osmMatch.entity.country)
			)
		}

		return
	}

	const osmMatch = osmFirst && osmLookup ? probe(osmLookup) : null
	const overtureMatch = overtureLookup ? probe(overtureLookup) : null
	const resolvedOSMMatch = osmFirst ? osmMatch : osmLookup ? probe(osmLookup) : null

	const usableOSMMatch =
		resolvedOSMMatch && !(protectRegisterAnchor && !overtureMatch && resolvedOSMMatch.mode === "near")
			? resolvedOSMMatch
			: null

	if (!overtureMatch && !usableOSMMatch) return

	const selection = selectVenueSourceMatch({
		overtureMatch,
		osmMatch: usableOSMMatch,
		sourceOrder,
		overtureRelease: overtureLookup?.release ?? null,
		osmRelease: osmLookup?.release ?? null,
		...(opts.onCorroboration ? { onCorroboration: opts.onCorroboration } : {}),
	})

	const winner = selection.winnerIsOSM ? usableOSMMatch! : overtureMatch!

	applyMatchedEntity(
		result,
		winner,
		resolvedRoots,
		selection.coordinateSource,
		selection.winnerIsOSM ? osmProvenanceOf(winner.entity.country) : overtureProvenance
	)
}
