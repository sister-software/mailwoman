// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Strict candidate-to-gold verification and legacy-vs-strict label diff accounting.
 *
 * Enforces unresolved-premise exclusion before every positive branch, exact `acceptableRecordIDs`,
 * verified same-record WOF aliases, placetype compatibility, region agreement, and measured distance.
 */

import { ISO2_TO_NAME } from "@mailwoman/codex/country"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { regionKeys } from "@mailwoman/resolver-wof-sqlite/labels/region"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { isPremisePlacetype } from "@mailwoman/resolver/ranking/learned-ranker"
import { foldForRankerComparison } from "@mailwoman/resolver/ranking/learned-ranker/helpers"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import {
	rankerPostcodesMatch,
	rankerRegionsAgree,
	type RankerResultObservation,
} from "#geocode/correction/learned-routing/ranker-input"
import type { HeadroomCaseTruth } from "#tools/eval-harness/correction/headroom/types"
import {
	foldAliasLookupKey,
	type WOFAliasVerificationIndex,
	type WOFAliasVerificationRecord,
} from "#tools/eval-harness/correction/ranker/alias-index"
import {
	parseWOFRecordKey,
	type CorrectionEvalCase,
	type ExpectedComponents,
} from "#tools/eval-harness/correction/schema"

const LOCALITY_CENTROID_TOLERANCE_M = 25_000

// country-branch: City-state jurisdictions omit a separate locality line in postal and LEI records,
// so a locality candidate matching the jurisdiction name is accepted when country and postcode agree.
// Replace with a codex table when city-state postal conventions are cataloged in `@mailwoman/codex`.
const CITY_STATE_ALIASES: Readonly<Record<string, readonly string[]>> = {
	SG: ["Singapore"],
	MC: ["Monaco"],
	VA: ["Vatican City", "Holy See", "Citta del Vaticano"],
	SM: ["San Marino"],
	GI: ["Gibraltar"],
	HK: ["Hong Kong"],
	MO: ["Macao", "Macau"],
}

const PLACETYPE_FAMILIES: Readonly<Record<string, string>> = {
	address_point: "premise_street",
	street: "premise_street",
	venue: "venue",
	poi: "venue",
	landmark: "venue",
	building: "venue",
	building_name: "venue",
	postalcode: "postcode",
	postcode: "postcode",
	locality: "locality",
	localadmin: "locality",
	borough: "locality",
	town: "locality",
	city: "locality",
	municipality: "locality",
	neighbourhood: "dependent_locality",
	neighborhood: "dependent_locality",
	microhood: "dependent_locality",
	macrohood: "dependent_locality",
	dependent_locality: "dependent_locality",
	suburb: "dependent_locality",
	district: "dependent_locality",
	county: "subregion",
	macrocounty: "subregion",
	subregion: "subregion",
	region: "region",
	macroregion: "region",
	state: "region",
	province: "region",
	prefecture: "region",
	country: "country",
	dependency: "country",
}

const LOCALITY_TARGET_PLACETYPES: ReadonlySet<string> = new Set([
	"locality",
	"localadmin",
	"borough",
	"town",
	"city",
	"municipality",
])

const DEPENDENT_LOCALITY_TARGET_PLACETYPES: ReadonlySet<string> = new Set([
	"neighbourhood",
	"neighborhood",
	"microhood",
	"macrohood",
	"dependent_locality",
	"suburb",
	"district",
	"borough",
	"locality",
])

const SUBREGION_TARGET_PLACETYPES: ReadonlySet<string> = new Set(["county", "macrocounty", "subregion", "localadmin"])

const REGION_TARGET_PLACETYPES: ReadonlySet<string> = new Set([
	"region",
	"macroregion",
	"state",
	"province",
	"prefecture",
])

const VENUE_TARGET_PLACETYPES: ReadonlySet<string> = new Set(["venue", "poi", "landmark", "building", "building_name"])

/**
 * Minimal candidate record checked against ground truth.
 */
export interface MatchableCandidate {
	readonly placeID: string | null
	readonly name: string
	readonly placetype: string | null
	readonly countryCode: string | null
	readonly lat: number | null
	readonly lon: number | null
	readonly outsideScope?: boolean
	readonly parentAgreement?: boolean | null
}

/**
 * Runtime observation context supplied to {@link evaluateCandidateGoldMatch}.
 */
export interface GoldMatchObservationContext {
	readonly obsPostcode: string | null
	readonly hasPostalcodeCandidate: boolean
	readonly hasUnresolvedPremise: boolean
	readonly hierarchy: RankerResultObservation["hierarchy"]
	readonly aliasIndex: WOFAliasVerificationIndex | null
}

/**
 * Structured grading decision returned for one candidate.
 */
export interface GoldMatchVerdict {
	readonly matched: boolean
	readonly quarantined: boolean
	readonly reason: string
}

/**
 * Bidirectional summary comparing legacy vs. strict gold labeling across a split.
 */
export interface GoldLabelDiffReport {
	readonly totalQueries: number
	readonly queriesWithChangedCandidateLabels: number
	readonly newlyPositiveCandidates: number
	readonly newlyNegativeCandidates: number
	readonly newlyPositiveNoMatch: number
	readonly newlyNegativeNoMatch: number
	readonly quarantinedCandidateCount: number
	readonly quarantineReasonCounts: Readonly<Record<string, number>>
	readonly sampleNewlyPositiveCaseIDs: readonly string[]
	readonly sampleNewlyNegativeCaseIDs: readonly string[]
}

interface ParsedExpectedTargets {
	readonly venue: string | null
	readonly locality: string | null
	readonly dependentLocality: string | null
	readonly subregion: string | null
	readonly postcode: string | null
	readonly region: string | null
	readonly truthPlacetype: string | null
}

interface DistanceAssessment {
	readonly distM: number | null
	readonly withinMeasuredPlaceRadius: boolean
	readonly missingRequiredDistance: boolean
}

function firstExpectedComponent(components: ExpectedComponents | null, key: string): string | null {
	if (components == null) return null

	const raw = components[key]

	if (raw == null) return null

	if (Array.isArray(raw)) {
		const joined = raw.join(" ").trim()

		return joined.length ? joined : null
	}

	const trimmed = raw.trim()

	return trimmed.length ? trimmed : null
}

function exactNormalizedNameMatches(left: string | null | undefined, right: string | null | undefined): boolean {
	if (!left || !right) return false

	const a = normalizeLocalityForKey(left) || foldKeyText(left)
	const b = normalizeLocalityForKey(right) || foldKeyText(right)

	if (a && b && a === b) return true

	const fa = foldForRankerComparison(left)
	const fb = foldForRankerComparison(right)

	return Boolean(fa && fb && fa === fb)
}

function legacyFoldedNameMatches(left: string | null | undefined, right: string | null | undefined): boolean {
	if (!left || !right) return false

	const a = normalizeLocalityForKey(left) || foldKeyText(left)
	const b = normalizeLocalityForKey(right) || foldKeyText(right)

	return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)))
}

function isWOFPostalcodeCase(item: CorrectionEvalCase, truth: HeadroomCaseTruth): boolean {
	if (truth.wofRecord?.placetype === "postalcode") return true

	if (item.source === "wof-postalcode" || item.source.startsWith("wof-postalcode-")) return true

	if (item.caseID.startsWith("wof-postalcode") || item.entityGroupID.startsWith("wof-postalcode")) return true

	return false
}

function matchesCityStateLocality(countryCode: string, candidateName: string): boolean {
	const aliases = CITY_STATE_ALIASES[countryCode]

	if (!aliases) return false

	if (aliases.some((alias) => exactNormalizedNameMatches(candidateName, alias))) return true

	const canonical = ISO2_TO_NAME.get(countryCode)

	return canonical != null && exactNormalizedNameMatches(candidateName, canonical)
}

function parseWOFNumericID(placeID: string | null | undefined): number | null {
	const key = parseWOFRecordKey(placeID)

	if (!key) return null

	const numeric = Number(key.slice("wof:".length))

	return Number.isSafeInteger(numeric) && numeric > 0 ? numeric : null
}

function placetypeFamilyOf(placetype: string | null | undefined): string | null {
	if (placetype == null) return null

	return PLACETYPE_FAMILIES[placetype.trim().toLowerCase()] ?? placetype.trim().toLowerCase()
}

function placetypesAreCompatible(
	expectedPlacetype: string | null | undefined,
	candidatePlacetype: string | null | undefined
): boolean {
	if (!expectedPlacetype || !candidatePlacetype) return false

	const expNorm = expectedPlacetype.trim().toLowerCase()
	const candNorm = candidatePlacetype.trim().toLowerCase()

	if (expNorm === candNorm) return true

	const expFam = placetypeFamilyOf(expNorm)
	const candFam = placetypeFamilyOf(candNorm)

	return expFam != null && candFam != null && expFam === candFam
}

function allowedCandidatePlacetypesForTarget(
	targetKind: "venue" | "locality" | "dependent_locality" | "subregion" | "region"
): ReadonlySet<string> {
	switch (targetKind) {
		case "venue":
			return VENUE_TARGET_PLACETYPES
		case "locality":
			return LOCALITY_TARGET_PLACETYPES
		case "dependent_locality":
			return DEPENDENT_LOCALITY_TARGET_PLACETYPES
		case "subregion":
			return SUBREGION_TARGET_PLACETYPES
		case "region":
			return REGION_TARGET_PLACETYPES
	}
}

function findVerifiedAliasRow(params: {
	readonly cand: MatchableCandidate
	readonly expectedName: string
	readonly itemCountry: string
	readonly allowedPlacetypes: ReadonlySet<string>
	readonly truthPlacetype: string | null
	readonly aliasIndex: WOFAliasVerificationIndex | null
}): WOFAliasVerificationRecord | null {
	const { cand, expectedName, itemCountry, allowedPlacetypes, truthPlacetype, aliasIndex } = params

	if (aliasIndex == null) return null

	const candSprID = parseWOFNumericID(cand.placeID)

	if (candSprID == null) return null

	const key = foldAliasLookupKey(expectedName, aliasIndex.keyFolds)

	if (!key) return null

	const rows = aliasIndex.byNameKey[key]

	if (!rows?.length) return null

	const candPlacetype = cand.placetype?.trim().toLowerCase() ?? ""

	if (!allowedPlacetypes.has(candPlacetype)) return null

	if (truthPlacetype != null && !placetypesAreCompatible(truthPlacetype, candPlacetype)) return null

	for (const row of rows) {
		if (row.sprID !== candSprID) continue

		if (itemCountry !== "ZZ" && row.countryCode && row.countryCode !== itemCountry) continue

		if (!allowedPlacetypes.has(row.placetype)) continue

		if (!placetypesAreCompatible(row.placetype, candPlacetype)) continue

		if (truthPlacetype != null && !placetypesAreCompatible(truthPlacetype, row.placetype)) continue

		return row
	}

	return null
}

function expectedRegionIDsFromIndex(
	expectedRegion: string,
	itemCountry: string,
	aliasIndex: WOFAliasVerificationIndex | null
): ReadonlySet<number> | null {
	if (aliasIndex == null || itemCountry === "ZZ") return null

	const ids = new Set<number>()

	const addKey = (raw: string): void => {
		const folded = foldAliasLookupKey(raw, aliasIndex.keyFolds)

		if (!folded) return

		const matched = aliasIndex.regionIDsByCountryAndKey[`${itemCountry}|${folded}`]

		if (!matched) return

		for (const id of matched) {
			ids.add(id)
		}
	}

	addKey(expectedRegion)

	for (const expanded of regionKeys(expectedRegion, itemCountry)) {
		addKey(expanded)
	}

	return ids.size ? ids : null
}

function checkExpectedRegionAgreement(params: {
	readonly cand: MatchableCandidate
	readonly expectedRegion: string | null
	readonly itemCountry: string
	readonly obsCtx: GoldMatchObservationContext
	readonly matchedAliasRow: WOFAliasVerificationRecord | null
}): "agree" | "disagree" | "unverified" {
	const { cand, expectedRegion, itemCountry, obsCtx, matchedAliasRow } = params

	if (expectedRegion == null) return "agree"

	const validRegionIDs = expectedRegionIDsFromIndex(expectedRegion, itemCountry, obsCtx.aliasIndex)
	let candRegionID = matchedAliasRow?.regionID ?? 0

	if (candRegionID <= 0 && obsCtx.aliasIndex != null) {
		const candSprID = parseWOFNumericID(cand.placeID)
		const candKey = foldAliasLookupKey(cand.name, obsCtx.aliasIndex.keyFolds)

		if (candSprID != null && candKey != null) {
			const exactRow = obsCtx.aliasIndex.byNameKey[candKey]?.find((row) => row.sprID === candSprID)

			if (exactRow && exactRow.regionID > 0) {
				candRegionID = exactRow.regionID
			}
		}
	}

	if (candRegionID > 0 && validRegionIDs != null) {
		return validRegionIDs.has(candRegionID) ? "agree" : "disagree"
	}

	const winningIDs = new Set(
		obsCtx.hierarchy
			.filter((entry) => entry.in_winner_lineage !== false && entry.placeID != null)
			.map((entry) => entry.placeID!)
	)

	if (cand.placeID != null && winningIDs.has(cand.placeID)) {
		const regionEntries = obsCtx.hierarchy.filter(
			(entry) =>
				entry.in_winner_lineage !== false &&
				(entry.tag === "region" || entry.tag === "prefecture" || entry.tag === "subregion")
		)

		if (regionEntries.length) {
			const agrees = regionEntries.some(
				(entry) =>
					rankerRegionsAgree(entry.name, expectedRegion, itemCountry === "ZZ" ? null : itemCountry) ||
					rankerRegionsAgree(entry.value, expectedRegion, itemCountry === "ZZ" ? null : itemCountry)
			)

			return agrees ? "agree" : "disagree"
		}
	}

	if (cand.parentAgreement === false) return "disagree"

	return "unverified"
}

function parseExpectedTargets(item: CorrectionEvalCase, truth: HeadroomCaseTruth): ParsedExpectedTargets {
	const venue = firstExpectedComponent(item.expectedComponents, "venue")
	const locality = firstExpectedComponent(item.expectedComponents, "locality")
	const dependentLocality = firstExpectedComponent(item.expectedComponents, "dependent_locality")

	const subregion =
		firstExpectedComponent(item.expectedComponents, "subregion") ??
		firstExpectedComponent(item.expectedComponents, "county")

	const postcode = firstExpectedComponent(item.expectedComponents, "postcode")

	const region =
		firstExpectedComponent(item.expectedComponents, "region") ??
		firstExpectedComponent(item.expectedComponents, "prefecture")

	return {
		venue,
		locality,
		dependentLocality,
		subregion,
		postcode,
		region,
		truthPlacetype: truth.wofRecord?.placetype?.trim().toLowerCase() ?? null,
	}
}

function assessMeasuredDistance(cand: MatchableCandidate, truth: HeadroomCaseTruth): DistanceAssessment {
	const hasTruthCoords = truth.truthLat != null && truth.truthLon != null
	const requiresMeasuredDistance = hasTruthCoords || truth.coordinateToleranceM != null

	const distM =
		cand.lat != null && cand.lon != null && hasTruthCoords
			? haversine(cand.lat, cand.lon, truth.truthLat!, truth.truthLon!) * 1000
			: null

	const placeRadiusM = Math.max(truth.coordinateToleranceM ?? 0, LOCALITY_CENTROID_TOLERANCE_M)

	return {
		distM,
		withinMeasuredPlaceRadius: requiresMeasuredDistance ? distM != null && distM <= placeRadiusM : true,
		missingRequiredDistance: requiresMeasuredDistance && distM == null,
	}
}

function evaluateAcceptableRecordIDs(
	cand: MatchableCandidate,
	item: CorrectionEvalCase,
	truth: HeadroomCaseTruth,
	targets: ParsedExpectedTargets,
	itemCountry: string,
	obsCtx: GoldMatchObservationContext
): GoldMatchVerdict {
	if (cand.placeID != null && item.acceptableRecordIDs.includes(cand.placeID)) {
		return { matched: true, quarantined: false, reason: "acceptable_record_id" }
	}

	const postalExpectedLocality = targets.locality ?? targets.dependentLocality

	if (
		isWOFPostalcodeCase(item, truth) &&
		!obsCtx.hasPostalcodeCandidate &&
		(cand.placetype === "locality" || cand.placetype === "localadmin") &&
		postalExpectedLocality != null &&
		targets.postcode != null &&
		rankerPostcodesMatch(item.country, obsCtx.obsPostcode, targets.postcode)
	) {
		const exactLocality = exactNormalizedNameMatches(cand.name, postalExpectedLocality)

		const verifiedAlias = exactLocality
			? null
			: findVerifiedAliasRow({
					cand,
					expectedName: postalExpectedLocality,
					itemCountry,
					allowedPlacetypes: LOCALITY_TARGET_PLACETYPES,
					truthPlacetype: null,
					aliasIndex: obsCtx.aliasIndex,
				})

		if (exactLocality || verifiedAlias != null) {
			const regionCheck = checkExpectedRegionAgreement({
				cand,
				expectedRegion: targets.region,
				itemCountry,
				obsCtx,
				matchedAliasRow: verifiedAlias,
			})

			if (regionCheck === "disagree") {
				return { matched: false, quarantined: false, reason: "postal_exception_region_mismatch" }
			}

			if (!exactLocality && targets.region != null && regionCheck !== "agree") {
				return { matched: false, quarantined: true, reason: "unverified_alias_region" }
			}

			return { matched: true, quarantined: false, reason: "wof_postalcode_locality_exception" }
		}
	}

	return { matched: false, quarantined: false, reason: "not_in_acceptable_record_ids" }
}

function evaluateTypedTargetMatch(params: {
	readonly targetKind: "venue" | "locality" | "dependent_locality" | "subregion" | "region"
	readonly expectedName: string
	readonly cand: MatchableCandidate
	readonly candPlacetype: string
	readonly targets: ParsedExpectedTargets
	readonly itemCountry: string
	readonly obsCtx: GoldMatchObservationContext
	readonly distance: DistanceAssessment
}): GoldMatchVerdict | null {
	const { targetKind, expectedName, cand, candPlacetype, targets, itemCountry, obsCtx, distance } = params
	const allowed = allowedCandidatePlacetypesForTarget(targetKind)

	if (!allowed.has(candPlacetype)) return null

	if (targets.truthPlacetype != null && !placetypesAreCompatible(targets.truthPlacetype, candPlacetype)) return null

	const exact = exactNormalizedNameMatches(cand.name, expectedName)

	const verifiedAlias = exact
		? null
		: findVerifiedAliasRow({
				cand,
				expectedName,
				itemCountry,
				allowedPlacetypes: allowed,
				truthPlacetype: targets.truthPlacetype,
				aliasIndex: obsCtx.aliasIndex,
			})

	if (!exact && verifiedAlias == null) return null

	if (distance.missingRequiredDistance) {
		return { matched: false, quarantined: true, reason: "missing_measured_distance" }
	}

	if (!distance.withinMeasuredPlaceRadius) {
		return { matched: false, quarantined: false, reason: "outside_place_radius" }
	}

	if (targetKind !== "region" && targets.region != null) {
		const regionCheck = checkExpectedRegionAgreement({
			cand,
			expectedRegion: targets.region,
			itemCountry,
			obsCtx,
			matchedAliasRow: verifiedAlias,
		})

		if (regionCheck === "disagree") {
			return { matched: false, quarantined: false, reason: "region_mismatch" }
		}

		if (!exact && regionCheck !== "agree") {
			return { matched: false, quarantined: true, reason: "unverified_alias_region" }
		}
	}

	return {
		matched: true,
		quarantined: false,
		reason: exact ? `${targetKind}_exact` : `${targetKind}_verified_alias`,
	}
}

function evaluateCoordinateToleranceFallback(params: {
	readonly cand: MatchableCandidate
	readonly candPlacetype: string
	readonly truth: HeadroomCaseTruth
	readonly targets: ParsedExpectedTargets
	readonly itemCountry: string
	readonly obsCtx: GoldMatchObservationContext
	readonly distance: DistanceAssessment
}): GoldMatchVerdict | null {
	const { cand, candPlacetype, truth, targets, itemCountry, obsCtx, distance } = params

	if (distance.distM == null || truth.coordinateToleranceM == null || distance.distM > truth.coordinateToleranceM) {
		return null
	}

	if (targets.truthPlacetype != null && !placetypesAreCompatible(targets.truthPlacetype, candPlacetype)) {
		return { matched: false, quarantined: false, reason: "distance_placetype_mismatch" }
	}

	if (targets.subregion != null && !targets.locality && !SUBREGION_TARGET_PLACETYPES.has(candPlacetype)) {
		return { matched: false, quarantined: false, reason: "distance_subregion_placetype_mismatch" }
	}

	if (targets.region != null) {
		const regionCheck = checkExpectedRegionAgreement({
			cand,
			expectedRegion: targets.region,
			itemCountry,
			obsCtx,
			matchedAliasRow: null,
		})

		if (regionCheck === "disagree") {
			return { matched: false, quarantined: false, reason: "distance_region_mismatch" }
		}
	}

	return { matched: true, quarantined: false, reason: "measured_coordinate_tolerance" }
}

/**
 * Evaluates whether `cand` matches ground truth under strict edit or place-retrieval rules.
 */
export function evaluateCandidateGoldMatch(
	cand: MatchableCandidate,
	item: CorrectionEvalCase,
	truth: HeadroomCaseTruth,
	obsCtx: GoldMatchObservationContext,
	mode: "edit" | "place_retrieval"
): GoldMatchVerdict {
	if (item.expectAbstain) return { matched: false, quarantined: false, reason: "expect_abstain" }

	if (cand.outsideScope === true) return { matched: false, quarantined: false, reason: "outside_scope" }

	const itemCountry = item.country.toUpperCase()

	if (itemCountry !== "ZZ" && cand.countryCode && cand.countryCode.toUpperCase() !== itemCountry) {
		return { matched: false, quarantined: false, reason: "country_mismatch" }
	}

	// Exclude unresolved non-premise targets before any positive branch for edit labels.
	if (mode === "edit" && obsCtx.hasUnresolvedPremise && !isPremisePlacetype(cand.placetype)) {
		return { matched: false, quarantined: false, reason: "unresolved_premise_non_premise_candidate" }
	}

	const targets = parseExpectedTargets(item, truth)

	// Explicit acceptableRecordIDs take precedence.
	// Test the WOF postalcode exception separately.
	if (item.acceptableRecordIDs.length) {
		return evaluateAcceptableRecordIDs(cand, item, truth, targets, itemCountry, obsCtx)
	}

	const distance = assessMeasuredDistance(cand, truth)
	const candPlacetype = cand.placetype?.trim().toLowerCase() ?? ""

	if (
		(candPlacetype === "postalcode" || candPlacetype === "postcode") &&
		targets.postcode != null &&
		rankerPostcodesMatch(item.country, cand.name, targets.postcode)
	) {
		if (distance.missingRequiredDistance) {
			return { matched: false, quarantined: true, reason: "missing_measured_distance" }
		}

		return distance.withinMeasuredPlaceRadius
			? { matched: true, quarantined: false, reason: "postalcode_match" }
			: { matched: false, quarantined: false, reason: "outside_place_radius" }
	}

	if (
		targets.venue != null &&
		targets.locality == null &&
		targets.dependentLocality == null &&
		targets.postcode == null
	) {
		const verdict = evaluateTypedTargetMatch({
			targetKind: "venue",
			expectedName: targets.venue,
			cand,
			candPlacetype,
			targets,
			itemCountry,
			obsCtx,
			distance,
		})

		return verdict ?? { matched: false, quarantined: false, reason: "placetype_or_venue_mismatch" }
	}

	const adminChecks: Array<readonly ["locality" | "dependent_locality" | "subregion" | "region", string | null]> = [
		["locality", targets.locality],
		["dependent_locality", targets.dependentLocality],
		["subregion", targets.locality == null ? targets.subregion : null],
		[
			"region",
			!targets.locality && !targets.dependentLocality && !targets.subregion && !targets.postcode
				? targets.region
				: null,
		],
	]

	for (const [targetKind, expectedName] of adminChecks) {
		if (expectedName == null) continue

		const verdict = evaluateTypedTargetMatch({
			targetKind,
			expectedName,
			cand,
			candPlacetype,
			targets,
			itemCountry,
			obsCtx,
			distance,
		})

		if (verdict != null) return verdict
	}

	// City-state records omit `locality`.
	// Accept the matching city-state locality when country and postcode agree.
	if (
		!targets.locality &&
		!targets.dependentLocality &&
		targets.postcode != null &&
		rankerPostcodesMatch(item.country, obsCtx.obsPostcode, targets.postcode) &&
		(candPlacetype === "locality" || candPlacetype === "localadmin") &&
		matchesCityStateLocality(itemCountry, cand.name)
	) {
		if (distance.missingRequiredDistance) {
			return { matched: false, quarantined: true, reason: "missing_measured_distance" }
		}

		return distance.withinMeasuredPlaceRadius
			? { matched: true, quarantined: false, reason: "city_state_locality" }
			: { matched: false, quarantined: false, reason: "outside_place_radius" }
	}

	const coordFallback = evaluateCoordinateToleranceFallback({
		cand,
		candPlacetype,
		truth,
		targets,
		itemCountry,
		obsCtx,
		distance,
	})

	return coordFallback ?? { matched: false, quarantined: false, reason: "no_gold_match" }
}

/**
 * Legacy gold-matching rule retained strictly for bidirectional label-change audits.
 */
export function legacyCandidateMatchesGold(
	cand: MatchableCandidate,
	item: CorrectionEvalCase,
	truth: HeadroomCaseTruth,
	obsCtx: Pick<GoldMatchObservationContext, "obsPostcode" | "hasPostalcodeCandidate">
): boolean {
	if (item.expectAbstain) return false

	if (cand.outsideScope === true) return false

	const itemCountry = item.country.toUpperCase()

	if (itemCountry !== "ZZ" && cand.countryCode && cand.countryCode.toUpperCase() !== itemCountry) {
		return false
	}

	const expectedLocality =
		firstExpectedComponent(item.expectedComponents, "locality") ??
		firstExpectedComponent(item.expectedComponents, "dependent_locality")

	const expectedPostcode = firstExpectedComponent(item.expectedComponents, "postcode")
	const expectedRegion = firstExpectedComponent(item.expectedComponents, "region")

	if (item.acceptableRecordIDs.length) {
		if (cand.placeID != null && item.acceptableRecordIDs.includes(cand.placeID)) return true

		return Boolean(
			isWOFPostalcodeCase(item, truth) &&
			!obsCtx.hasPostalcodeCandidate &&
			(cand.placetype === "locality" || cand.placetype === "localadmin") &&
			expectedLocality != null &&
			legacyFoldedNameMatches(cand.name, expectedLocality) &&
			expectedPostcode != null &&
			rankerPostcodesMatch(item.country, obsCtx.obsPostcode, expectedPostcode)
		)
	}

	const distM =
		cand.lat != null && cand.lon != null && truth.truthLat != null && truth.truthLon != null
			? haversine(cand.lat, cand.lon, truth.truthLat, truth.truthLon) * 1000
			: null

	const placeRadiusM = Math.max(truth.coordinateToleranceM ?? 0, LOCALITY_CENTROID_TOLERANCE_M)
	const withinPlaceRadius = distM == null || distM <= placeRadiusM

	if (
		cand.placetype === "postalcode" &&
		expectedPostcode &&
		rankerPostcodesMatch(item.country, cand.name, expectedPostcode)
	) {
		return withinPlaceRadius
	}

	if (expectedLocality && legacyFoldedNameMatches(cand.name, expectedLocality) && withinPlaceRadius) return true

	if (
		!expectedLocality &&
		expectedPostcode != null &&
		rankerPostcodesMatch(item.country, obsCtx.obsPostcode, expectedPostcode) &&
		(cand.placetype === "locality" || cand.placetype === "localadmin") &&
		matchesCityStateLocality(itemCountry, cand.name) &&
		withinPlaceRadius
	) {
		return true
	}

	if (expectedPostcode && rankerPostcodesMatch(item.country, cand.name, expectedPostcode) && withinPlaceRadius) {
		return true
	}

	if (!expectedLocality && !expectedPostcode && expectedRegion && legacyFoldedNameMatches(cand.name, expectedRegion)) {
		return withinPlaceRadius
	}

	return distM != null && truth.coordinateToleranceM != null && distM <= truth.coordinateToleranceM
}

/**
 * Computes bidirectional label-change counts comparing legacy grading against strict grading.
 */
export function auditGoldLabelDiff(
	examples: readonly {
		readonly caseID: string
		readonly expectAbstain: boolean
		readonly positiveCandidateIndices: readonly number[]
		readonly legacyPositiveCandidateIndices?: readonly number[]
		readonly quarantinedCandidateIndices?: readonly number[]
		readonly quarantineReasons?: readonly string[]
	}[]
): GoldLabelDiffReport {
	let queriesWithChangedCandidateLabels = 0
	let newlyPositiveCandidates = 0
	let newlyNegativeCandidates = 0
	let newlyPositiveNoMatch = 0
	let newlyNegativeNoMatch = 0
	let quarantinedCandidateCount = 0
	const quarantineReasonCounts: Record<string, number> = {}
	const sampleNewlyPositiveCaseIDs: string[] = []
	const sampleNewlyNegativeCaseIDs: string[] = []
	const SAMPLE_CAP = 25

	for (const example of examples) {
		const quarantined = example.quarantinedCandidateIndices ?? []

		quarantinedCandidateCount += quarantined.length

		for (const reason of example.quarantineReasons ?? []) {
			quarantineReasonCounts[reason] = (quarantineReasonCounts[reason] ?? 0) + 1
		}

		if (example.legacyPositiveCandidateIndices == null) continue

		const legacySet = new Set(example.legacyPositiveCandidateIndices)
		const strictSet = new Set(example.positiveCandidateIndices)
		let addedHere = 0
		let removedHere = 0

		for (const idx of strictSet) {
			if (!legacySet.has(idx)) {
				newlyPositiveCandidates += 1
				addedHere += 1
			}
		}

		for (const idx of legacySet) {
			if (!strictSet.has(idx)) {
				newlyNegativeCandidates += 1
				removedHere += 1
			}
		}

		if (addedHere > 0 || removedHere > 0) {
			queriesWithChangedCandidateLabels += 1

			if (addedHere > 0 && sampleNewlyPositiveCaseIDs.length < SAMPLE_CAP) {
				sampleNewlyPositiveCaseIDs.push(example.caseID)
			}

			if (removedHere > 0 && sampleNewlyNegativeCaseIDs.length < SAMPLE_CAP) {
				sampleNewlyNegativeCaseIDs.push(example.caseID)
			}
		}

		const legacyNoMatch = example.expectAbstain || legacySet.size === 0
		const strictNoMatch = example.expectAbstain || strictSet.size === 0

		if (!legacyNoMatch && strictNoMatch) {
			newlyPositiveNoMatch += 1
		} else if (legacyNoMatch && !strictNoMatch) {
			newlyNegativeNoMatch += 1
		}
	}

	return {
		totalQueries: examples.length,
		queriesWithChangedCandidateLabels,
		newlyPositiveCandidates,
		newlyNegativeCandidates,
		newlyPositiveNoMatch,
		newlyNegativeNoMatch,
		quarantinedCandidateCount,
		quarantineReasonCounts,
		sampleNewlyPositiveCaseIDs,
		sampleNewlyNegativeCaseIDs,
	}
}
