// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Address-intelligence and site-selection feasibility query recognizer.
 *
 *   Detects feasibility queries with grammatical constraints
 *   (`"potential data center location"`, `"industrial zoning near substation in Phoenix"`,
 *   `"broadband feasibility for 100 Main St"`, `"flood risk assessment in Miami"`), separating
 *   directly observed criteria spans from the infrastructure domains implied by a target asset class.
 */

import { hasPostalAddressGrammar } from "#intent/address-guard"
import { trimmedTextSpan } from "#intent/span"
import { recognizeSpatialConjunction } from "#intent/spatial-conjunction"
import {
	type FeasibilityCriterion,
	FeasibilityDomain,
	type FeasibilityIntentRecognition,
	QueryIntentKind,
	SpatialAnchorKind,
	type SpatialConjunction,
	SpatialRelationKind,
} from "#intent/types"
import type { TextSpan } from "#types"

interface AssetRule {
	readonly regex: RegExp
	readonly key: string
	readonly impliedDomains: readonly FeasibilityDomain[]
}

interface CriterionRule {
	readonly regex: RegExp
	readonly domain: FeasibilityDomain
	readonly canonical: string
}

/**
 * Known infrastructure or industrial facility classes that imply feasibility domain requirements
 * when paired with a suitability, site-selection, or infrastructure constraint cue.
 */
const TARGET_ASSET_RULES: readonly AssetRule[] = [
	{
		regex: /\bdata\s*cent(?:er|re)s?\b/iu,
		key: "data_center",
		impliedDomains: [FeasibilityDomain.SiteSelection, FeasibilityDomain.Zoning, FeasibilityDomain.Electrical],
	},
	{
		regex: /\bsolar\s+farms?\b/iu,
		key: "solar_farm",
		impliedDomains: [FeasibilityDomain.SiteSelection, FeasibilityDomain.LandUse, FeasibilityDomain.Electrical],
	},
	{
		regex: /\bwind\s+farms?\b/iu,
		key: "wind_farm",
		impliedDomains: [FeasibilityDomain.SiteSelection, FeasibilityDomain.LandUse, FeasibilityDomain.Electrical],
	},
	{
		regex: /\bbattery\s+storage(?:\s+facility)?\b/iu,
		key: "battery_storage",
		impliedDomains: [FeasibilityDomain.SiteSelection, FeasibilityDomain.Zoning, FeasibilityDomain.Electrical],
	},
	{
		regex: /\b(?:logistics\s+hub|fulfillment\s+cent(?:er|re)|distribution\s+cent(?:er|re)|warehouse)\b/iu,
		key: "logistics_facility",
		impliedDomains: [FeasibilityDomain.SiteSelection, FeasibilityDomain.Zoning, FeasibilityDomain.LandUse],
	},
	{
		regex: /\b(?:cell|telecom)\s+tower\b/iu,
		key: "telecom_tower",
		impliedDomains: [FeasibilityDomain.SiteSelection, FeasibilityDomain.Zoning, FeasibilityDomain.Broadband],
	},
	{
		regex: /\bfiber\s+hut\b/iu,
		key: "fiber_hut",
		impliedDomains: [FeasibilityDomain.SiteSelection, FeasibilityDomain.Broadband, FeasibilityDomain.Electrical],
	},
	{
		regex: /\bev\s+charging\s+(?:hub|depot)\b/iu,
		key: "ev_charging_hub",
		impliedDomains: [FeasibilityDomain.SiteSelection, FeasibilityDomain.Zoning, FeasibilityDomain.Electrical],
	},
	{
		regex: /\b(?:manufacturing\s+plant|industrial\s+park|factory)\b/iu,
		key: "industrial_facility",
		impliedDomains: [FeasibilityDomain.SiteSelection, FeasibilityDomain.Zoning, FeasibilityDomain.Electrical],
	},
]

/**
 * Explicit feasibility and infrastructure constraint cues matched in the query text.
 */
const CRITERION_RULES: readonly CriterionRule[] = [
	// Site selection / feasibility framing
	{
		regex: /\b(?:feasibility(?:\s+(?:study|assessment|check|analysis))?)\b/iu,
		domain: FeasibilityDomain.SiteSelection,
		canonical: "feasibility",
	},
	{
		regex: /\bsite\s+(?:selection|suitability|assessment|candidates?)\b/iu,
		domain: FeasibilityDomain.SiteSelection,
		canonical: "site_suitability",
	},
	{
		regex: /\bsuitable\s+(?:locations?|sites?|land|parcels?|areas?)\b/iu,
		domain: FeasibilityDomain.SiteSelection,
		canonical: "suitable_site",
	},
	{
		regex: /\b(?:potential|candidate|prospective|viable)\b/iu,
		domain: FeasibilityDomain.SiteSelection,
		canonical: "candidate_location",
	},
	{
		regex: /\b(?:buildable\s+land|development\s+sites?|greenfield|brownfield)\b/iu,
		domain: FeasibilityDomain.SiteSelection,
		canonical: "development_site",
	},

	// Zoning & land use
	{
		regex: /\b(?:industrial|commercial|mixed[\s-]+use|residential|agricultural)\s+zoning\b/iu,
		domain: FeasibilityDomain.Zoning,
		canonical: "zoning_class",
	},
	{
		regex: /\bzoning(?:\s+(?:laws?|rules?|constraints?|eligibility|compliance))?\b/iu,
		domain: FeasibilityDomain.Zoning,
		canonical: "zoning",
	},
	{
		regex: /\b(?:industrial|commercial|agricultural)\s+(?:land|parcels?)\b/iu,
		domain: FeasibilityDomain.LandUse,
		canonical: "land_use",
	},
	{
		regex: /\bland\s+use\b/iu,
		domain: FeasibilityDomain.LandUse,
		canonical: "land_use",
	},

	// Electrical & power infrastructure
	{
		regex: /\belectrical\s+capacity\b/iu,
		domain: FeasibilityDomain.Electrical,
		canonical: "electrical_capacity",
	},
	{
		regex:
			/\b(?:power\s+(?:capacity|grid|availability)|high[\s-]+voltage|transmission\s+lines?|megawatts?|\d+\s*mw)\b/iu,
		domain: FeasibilityDomain.Electrical,
		canonical: "electrical_capacity",
	},
	{
		regex: /\bsubstations?\b/iu,
		domain: FeasibilityDomain.Electrical,
		canonical: "substation_proximity",
	},

	// Broadband & telecom infrastructure
	{
		regex: /\b(?:broadband|dark\s+fiber|fiber\s+(?:optic|connectivity|availability)|telecom)\b/iu,
		domain: FeasibilityDomain.Broadband,
		canonical: "broadband",
	},

	// Environmental & hazard layers
	{
		regex: /\b(?:flood\s+(?:risk|zone|plain|hazard)|floodplain)\b/iu,
		domain: FeasibilityDomain.Environmental,
		canonical: "flood_risk",
	},
	{
		regex: /\b(?:coastal\s+erosion|soil\s+(?:suitability|capability|arability)|wetland\s+constraints?)\b/iu,
		domain: FeasibilityDomain.Environmental,
		canonical: "environmental_constraint",
	},
]

/**
 * Site nouns that turn a candidate-modifier cue (`potential`) into a spatial feasibility
 * query (`potential data center location`, `potential warehouse site`).
 */
const SITE_LOCATION_NOUN = /\b(?:locations?|sites?|parcels?|land|areas?|plots?|corridors?)\b/iu

/**
 * Feasibility-specific `for <anchor>` separator (`broadband feasibility for 100 Main St`,
 * `zoning compliance for Austin TX`) when no standard spatial preposition split the query.
 */
const FEASIBILITY_FOR_ANCHOR = /\s(for)\s+/iu

/**
 * Recognizes a site-selection or address-intelligence feasibility query, returning `null`
 * for postal addresses, bare asset lookups (`data center near Ashburn`), and unrelated text.
 *
 * @public
 */
export function recognizeFeasibilityQuery(text: string): FeasibilityIntentRecognition | null {
	const span = trimmedTextSpan(text, 0, text.length)

	if (!span) return null

	if (hasPostalAddressGrammar(span.body)) return null

	// Detect an optional target facility asset.
	let targetAsset: TextSpan | null = null
	let targetAssetKey: string | null = null
	let assetDomains: readonly FeasibilityDomain[] = []

	for (const rule of TARGET_ASSET_RULES) {
		const hit = rule.regex.exec(span.body)

		if (!hit) continue

		const start = span.start + hit.index
		const end = start + hit[0].length

		targetAsset = { start, end, body: text.slice(start, end) }
		targetAssetKey = rule.key
		assetDomains = rule.impliedDomains

		break
	}

	// Extract every distinct non-overlapping feasibility criterion observed in the text.
	const criteria: FeasibilityCriterion[] = []
	const seenCanonical = new Set<string>()

	for (const rule of CRITERION_RULES) {
		const hit = rule.regex.exec(span.body)

		if (!hit) continue

		const dedupeKey = `${rule.domain}:${rule.canonical}`

		if (seenCanonical.has(dedupeKey)) continue

		const start = span.start + hit.index
		const end = start + hit[0].length
		const overlaps = criteria.some((existing) => start < existing.span.end && existing.span.start < end)

		if (overlaps) continue

		seenCanonical.add(dedupeKey)

		criteria.push({
			domain: rule.domain,
			canonical: rule.canonical,
			span: { start, end, body: text.slice(start, end) },
		})
	}

	if (!criteria.length) return null

	const hasExplicitFeasibilityCue = criteria.some(
		(criterion) =>
			criterion.canonical === "feasibility" ||
			criterion.canonical === "site_suitability" ||
			criterion.canonical === "suitable_site" ||
			criterion.canonical === "development_site" ||
			criterion.domain === FeasibilityDomain.Zoning ||
			criterion.domain === FeasibilityDomain.Environmental ||
			criterion.canonical === "electrical_capacity"
	)

	const hasCandidateSiteFrame =
		criteria.some((criterion) => criterion.canonical === "candidate_location") &&
		(SITE_LOCATION_NOUN.test(span.body) || targetAsset != null)

	const hasMultiDomainCriteria = new Set(criteria.map((criterion) => criterion.domain)).size >= 2

	const hasAssetWithConstraint = targetAsset != null && criteria.length >= 1

	// Reject a bare `substation` or `fiber` lookup without feasibility framing or a second constraint,
	// so ordinary POI searches (`substation near Austin`) stay on the venue-search path.
	if (!hasExplicitFeasibilityCue && !hasCandidateSiteFrame && !hasMultiDomainCriteria && !hasAssetWithConstraint) {
		return null
	}

	// Preserve an optional spatial conjunction
	// (`potential data center location in Virginia`, `broadband feasibility for 100 Main St`).
	let conjunction: SpatialConjunction | null = recognizeSpatialConjunction(text)

	// Do not treat an infrastructure noun itself as a place anchor (`industrial zoning near substation`).
	if (conjunction?.anchor.span) {
		const anchorText = conjunction.anchor.span.body

		if (/^(?:a\s+)?(?:substation|power\s+line|transmission\s+line|fiber\s+line)$/iu.test(anchorText)) {
			conjunction = null
		}
	}

	if (!conjunction) {
		const forMatch = FEASIBILITY_FOR_ANCHOR.exec(span.body)

		if (forMatch && forMatch.index > 0) {
			const subject = trimmedTextSpan(text, span.start, span.start + forMatch.index)
			const anchorSpan = trimmedTextSpan(text, span.start + forMatch.index + forMatch[0].length, span.end)

			// Only treat `for <anchor>` as a location anchor when the remainder isn't the
			// target asset itself (as in `suitable site for a data center`).
			if (subject && anchorSpan && !(targetAsset && targetAsset.start >= anchorSpan.start)) {
				const relationStart = span.start + forMatch.index + forMatch[0].indexOf(forMatch[1]!)

				conjunction = {
					subject,
					relation: SpatialRelationKind.At,
					relationSpan: {
						start: relationStart,
						end: relationStart + forMatch[1]!.length,
						body: text.slice(relationStart, relationStart + forMatch[1]!.length),
					},
					anchor: {
						kind: /^\d{1,6}[a-z]?\s+\S/iu.test(anchorSpan.body) ? SpatialAnchorKind.Address : SpatialAnchorKind.Place,
						span: anchorSpan,
						focusPointRequired: false,
					},
				}
			}
		}
	}

	const domainOrder: FeasibilityDomain[] = []
	const seenDomains = new Set<FeasibilityDomain>()

	for (const domain of [...criteria.map((criterion) => criterion.domain), ...assetDomains]) {
		if (seenDomains.has(domain)) continue

		seenDomains.add(domain)
		domainOrder.push(domain)
	}

	return {
		kind: QueryIntentKind.Feasibility,
		outcomeKind: null,
		targetAsset,
		targetAssetKey,
		criteria,
		impliedDomains: domainOrder,
		conjunction,
		span,
	}
}
