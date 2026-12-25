// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * First-failure classifier for the Stage 6A deterministic baseline and headroom audit.
 *
 * Separates wrong geographic scope, absent atlas records, missed top-K candidates,
 * ranking errors, abstentions, and standardized field-projection defects.
 */

import { isOpenStreetMapSource } from "@mailwoman/core/geocode"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import {
	checkFieldProjection,
	fieldValueEquals,
	firstComponentString,
	postcodeMatches,
} from "#tools/eval-harness/correction/headroom/projection"
import {
	classifyScriptDirection,
	COARSE_SCOPE_DISTANCE_M,
	DEFAULT_COORDINATE_TOLERANCE_M,
	GroundTruthKind,
	type HeadroomCaseClassification,
	type HeadroomCaseTruth,
	type HeadroomGeocodeObservation,
	HeadroomOutcome,
	HUNDRED_M_THRESHOLD_M,
	ONE_KM_THRESHOLD_M,
} from "#tools/eval-harness/correction/headroom/types"
import {
	AtlasSearchableStatus,
	type CorrectionEvalCase,
	FieldChangeKind,
	parseWOFRecordKey,
} from "#tools/eval-harness/correction/schema"

interface OutcomeDecision {
	outcome: HeadroomOutcome
	reason: string
	top1Hit: boolean
	topKHit: boolean
	cleanSemanticFix?: boolean
	projectionIssueCode?: string | null
}

interface ClassifyContext {
	item: CorrectionEvalCase
	obs: HeadroomGeocodeObservation
	truth: HeadroomCaseTruth
	distanceM: number | null
	observedTopPlaceID: string | null
	enforceNoShareAlike: boolean
	coordinateToleranceM: number
}

function determineGroundTruthKind(item: CorrectionEvalCase, truth: HeadroomCaseTruth): GroundTruthKind {
	if (item.expectAbstain) {
		return GroundTruthKind.ExpectAbstain
	}

	if (item.acceptableRecordIDs.some((id) => parseWOFRecordKey(id) != null)) {
		return GroundTruthKind.WOFRecord
	}

	if (truth.truthLat != null && truth.truthLon != null && truth.coordinateToleranceM != null) {
		return GroundTruthKind.Coordinate
	}

	const hasStreetAndNum =
		firstComponentString(item.expectedComponents, "street") != null &&
		firstComponentString(item.expectedComponents, "house_number") != null

	if (hasStreetAndNum && truth.allowedAddressLayerInstalled) {
		return GroundTruthKind.AddressLayerStreet
	}

	return GroundTruthKind.ComponentsScope
}

function computeDistanceM(
	latA: number | null,
	lonA: number | null,
	latB: number | null,
	lonB: number | null
): number | null {
	if (latA == null || lonA == null || latB == null || lonB == null) {
		return null
	}

	return Math.round(haversine(latA, lonA, latB, lonB) * 1000)
}

function decidePassOrProjectionError(ctx: ClassifyContext, passReason: string): OutcomeDecision {
	const proj = checkFieldProjection(ctx.item, ctx.obs, ctx.enforceNoShareAlike)

	if (!proj.ok) {
		return {
			outcome: HeadroomOutcome.IncorrectFieldProjection,
			reason: proj.issueCode ?? "field_projection_error",
			top1Hit: true,
			topKHit: true,
			cleanSemanticFix: proj.cleanSemanticFix,
			projectionIssueCode: proj.issueCode,
		}
	}

	return {
		outcome: HeadroomOutcome.Pass,
		reason: passReason,
		top1Hit: true,
		topKHit: true,
	}
}

function foldedEquals(left: string | null | undefined, right: string | null | undefined): boolean {
	if (!left || !right) {
		return false
	}

	const a = normalizeLocalityForKey(left) || foldKeyText(left)
	const b = normalizeLocalityForKey(right) || foldKeyText(right)

	return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)))
}

function hasExpectedCountryMismatch(itemCountry: string, observedCountry: string | null): boolean {
	if (itemCountry === "ZZ" || !itemCountry || !observedCountry) {
		return false
	}

	return observedCountry.toUpperCase() !== itemCountry.toUpperCase()
}

function candidateMatchesExpectedScope(
	cand: HeadroomGeocodeObservation["candidates"][number],
	item: CorrectionEvalCase,
	expectedLocality: string | null,
	expectedPostcode: string | null,
	expectedRegion: string | null
): boolean {
	if (hasExpectedCountryMismatch(item.country, cand.countryCode)) {
		return false
	}

	if (expectedLocality && foldedEquals(cand.name, expectedLocality)) {
		return true
	}

	if (expectedPostcode && postcodeMatches(item.country, cand.name, expectedPostcode)) {
		return true
	}

	if (!expectedLocality && !expectedPostcode && expectedRegion && foldedEquals(cand.name, expectedRegion)) {
		return true
	}

	return false
}

function classifyExpectAbstain(ctx: ClassifyContext): OutcomeDecision {
	const abstained = ctx.obs.lat == null || ctx.obs.lon == null || ctx.obs.standardized?.action === "ABSTAIN"

	if (abstained) {
		return {
			outcome: HeadroomOutcome.Pass,
			reason: "expected_abstention_honored",
			top1Hit: true,
			topKHit: true,
		}
	}

	if (hasExpectedCountryMismatch(ctx.item.country, ctx.obs.countryCode)) {
		return {
			outcome: HeadroomOutcome.WrongScope,
			reason: `expected_abstain_resolved_wrong_country:${ctx.obs.countryCode ?? "null"}!=${ctx.item.country}`,
			top1Hit: false,
			topKHit: false,
		}
	}

	return {
		outcome: HeadroomOutcome.RankingError,
		reason: "expected_abstain_false_positive_selection",
		top1Hit: false,
		topKHit: true,
	}
}

function classifyWOFRecord(ctx: ClassifyContext): OutcomeDecision {
	const { item, obs, truth, observedTopPlaceID } = ctx

	const recordAbsentFromAtlas =
		truth.wofRecord != null ? !truth.wofRecord.present : item.atlas_searchable === AtlasSearchableStatus.Absent

	if (recordAbsentFromAtlas) {
		return {
			outcome: HeadroomOutcome.MissingRecord,
			reason: "wof_record_absent_from_candidate_db",
			top1Hit: false,
			topKHit: false,
		}
	}

	const acceptableSet = new Set(item.acceptableRecordIDs)

	const winningHierarchyMatch = obs.hierarchy.some(
		(entry) => entry.in_winner_lineage !== false && entry.placeID != null && acceptableSet.has(entry.placeID)
	)

	const top1Matched =
		obs.lat != null &&
		obs.lon != null &&
		((obs.candidates[0]?.placeID != null && acceptableSet.has(obs.candidates[0].placeID)) || winningHierarchyMatch)

	if (top1Matched) {
		return decidePassOrProjectionError(ctx, "wof_record_matched_top1")
	}

	const inScopeCandidate = obs.candidates.some(
		(cand) => cand.placeID != null && acceptableSet.has(cand.placeID) && cand.outsideScope !== true
	)

	const outOfScopeCandidate = obs.candidates.some(
		(cand) => cand.placeID != null && acceptableSet.has(cand.placeID) && cand.outsideScope === true
	)

	if (obs.lat == null || obs.lon == null) {
		if (outOfScopeCandidate) {
			return {
				outcome: HeadroomOutcome.WrongScope,
				reason: "wof_record_excluded_by_hard_scope",
				top1Hit: false,
				topKHit: false,
			}
		}

		if (inScopeCandidate || obs.candidates.length) {
			return {
				outcome: HeadroomOutcome.Abstention,
				reason: inScopeCandidate ? "wof_record_in_candidates_but_abstained" : "abstained_with_candidates",
				top1Hit: false,
				topKHit: inScopeCandidate,
			}
		}

		return {
			outcome: HeadroomOutcome.MissingTopKCandidate,
			reason: "wof_record_searchable_but_zero_candidates",
			top1Hit: false,
			topKHit: false,
		}
	}

	if (inScopeCandidate) {
		return {
			outcome: HeadroomOutcome.RankingError,
			reason: `wof_record_in_top_k_not_top_1:picked_${observedTopPlaceID ?? "none"}`,
			top1Hit: false,
			topKHit: true,
		}
	}

	const expectedCountry = truth.wofRecord?.country ?? item.country

	if (outOfScopeCandidate || hasExpectedCountryMismatch(expectedCountry, obs.countryCode)) {
		return {
			outcome: HeadroomOutcome.WrongScope,
			reason: outOfScopeCandidate
				? "wof_record_marked_outside_scope"
				: `wrong_country_scope:${obs.countryCode ?? "null"}!=${expectedCountry}`,
			top1Hit: false,
			topKHit: false,
		}
	}

	return {
		outcome: HeadroomOutcome.MissingTopKCandidate,
		reason: `wof_record_searchable_not_in_top_k:picked_${observedTopPlaceID ?? "none"}`,
		top1Hit: false,
		topKHit: false,
	}
}

function classifyCoordinate(ctx: ClassifyContext): OutcomeDecision {
	const { item, obs, truth, distanceM } = ctx
	const toleranceM = truth.coordinateToleranceM ?? ctx.coordinateToleranceM

	const tierSatisfied =
		truth.expectTier == null ||
		obs.resolution_tier === truth.expectTier ||
		(truth.expectTier === "street" &&
			(obs.resolution_tier === "address_point" || obs.resolution_tier === "interpolated"))

	if (distanceM != null && distanceM <= toleranceM) {
		if (tierSatisfied) {
			return decidePassOrProjectionError(ctx, `coordinate_within_${toleranceM}m:dist=${distanceM}m`)
		}

		if (!truth.allowedAddressLayerInstalled || truth.nearbyAddressRecordFound === false) {
			return {
				outcome: HeadroomOutcome.MissingRecord,
				reason: `coordinate_within_${toleranceM}m_but_tier_${obs.resolution_tier}_below_${truth.expectTier}_and_layer_absent`,
				top1Hit: false,
				topKHit: false,
			}
		}

		return {
			outcome: HeadroomOutcome.MissingTopKCandidate,
			reason: `coordinate_within_${toleranceM}m_but_tier_${obs.resolution_tier}_below_${truth.expectTier}`,
			top1Hit: false,
			topKHit: false,
		}
	}

	const candidatePool = obs.lat == null || obs.lon == null ? obs.candidates : obs.candidates.slice(1)

	const candidateWithinTol =
		candidatePool.some((cand) => {
			if (cand.outsideScope === true) {
				return false
			}

			const dist = computeDistanceM(cand.lat, cand.lon, truth.truthLat, truth.truthLon)

			return dist != null && dist <= toleranceM
		}) ||
		(obs.positions?.some((pos) => {
			if (pos.chosen && obs.lat != null && obs.lon != null) {
				return false
			}

			const dist = computeDistanceM(pos.lat, pos.lon, truth.truthLat, truth.truthLon)

			return dist != null && dist <= toleranceM
		}) ??
			false)

	const outOfScopeWithinTol = obs.candidates.some((cand) => {
		if (cand.outsideScope !== true) {
			return false
		}

		const dist = computeDistanceM(cand.lat, cand.lon, truth.truthLat, truth.truthLon)

		return dist != null && dist <= toleranceM
	})

	if (obs.lat == null || obs.lon == null) {
		if (outOfScopeWithinTol) {
			return {
				outcome: HeadroomOutcome.WrongScope,
				reason: "coordinate_candidate_excluded_by_hard_scope",
				top1Hit: false,
				topKHit: false,
			}
		}

		if (candidateWithinTol || obs.candidates.length) {
			return {
				outcome: HeadroomOutcome.Abstention,
				reason: candidateWithinTol ? "coordinate_candidate_in_top_k_but_abstained" : "abstained_coordinate_query",
				top1Hit: false,
				topKHit: candidateWithinTol,
			}
		}

		if (!truth.allowedAddressLayerInstalled && item.source === "messy-streets") {
			return {
				outcome: HeadroomOutcome.MissingRecord,
				reason: `no_allowed_address_layer_for_${item.country}`,
				top1Hit: false,
				topKHit: false,
			}
		}

		return {
			outcome: HeadroomOutcome.MissingTopKCandidate,
			reason: "abstained_with_zero_candidates",
			top1Hit: false,
			topKHit: false,
		}
	}

	if (candidateWithinTol) {
		return {
			outcome: HeadroomOutcome.RankingError,
			reason: `coordinate_within_${toleranceM}m_in_top_k_not_top_1:dist=${distanceM}m`,
			top1Hit: false,
			topKHit: true,
		}
	}

	if (
		outOfScopeWithinTol ||
		hasExpectedCountryMismatch(item.country, obs.countryCode) ||
		(distanceM != null && distanceM > COARSE_SCOPE_DISTANCE_M)
	) {
		return {
			outcome: HeadroomOutcome.WrongScope,
			reason: hasExpectedCountryMismatch(item.country, obs.countryCode)
				? `wrong_country_scope:${obs.countryCode ?? "null"}!=${item.country}`
				: `wrong_geographic_scope:dist=${distanceM}m`,
			top1Hit: false,
			topKHit: false,
		}
	}

	if (truth.nearbyAddressRecordFound === true) {
		const rooftopAbstained =
			obs.unfollowed_components?.some(
				(entry) => entry.reason === "rooftop_outside_locality" || entry.reason === "postcode_move_refused"
			) ?? false

		return {
			outcome: rooftopAbstained ? HeadroomOutcome.Abstention : HeadroomOutcome.MissingTopKCandidate,
			reason: rooftopAbstained
				? `nearby_record_present_rooftop_abstained:dist=${distanceM}m`
				: `nearby_address_record_present_not_surfaced:tier=${obs.resolution_tier},dist=${distanceM}m`,
			top1Hit: false,
			topKHit: false,
		}
	}

	if (!truth.allowedAddressLayerInstalled || truth.nearbyAddressRecordFound === false) {
		return {
			outcome: HeadroomOutcome.MissingRecord,
			reason: !truth.allowedAddressLayerInstalled
				? `no_allowed_address_layer_for_${item.country}:tier=${obs.resolution_tier},dist=${distanceM}m`
				: `no_nearby_record_in_loaded_address_layer:tier=${obs.resolution_tier},dist=${distanceM}m`,
			top1Hit: false,
			topKHit: false,
		}
	}

	return {
		outcome: HeadroomOutcome.MissingTopKCandidate,
		reason: `in_scope_coordinate_miss:tier=${obs.resolution_tier},dist=${distanceM}m`,
		top1Hit: false,
		topKHit: false,
	}
}

function classifyAddressLayerStreet(ctx: ClassifyContext): OutcomeDecision {
	const { item, obs, truth } = ctx

	if (obs.resolution_tier === "address_point" && obs.lat != null && obs.lon != null) {
		if (hasExpectedCountryMismatch(item.country, obs.countryCode)) {
			return {
				outcome: HeadroomOutcome.WrongScope,
				reason: `address_point_wrong_country:${obs.countryCode ?? "null"}!=${item.country}`,
				top1Hit: false,
				topKHit: false,
			}
		}

		const repairedFields = new Set(
			item.acceptableFieldChanges
				.filter((change) => change.kind !== FieldChangeKind.Abstain)
				.map((change) => change.field)
		)

		const expectedHouseNumber = firstComponentString(item.expectedComponents, "house_number")

		const observedHouseNumber =
			obs.standardized?.components.house_number ?? obs.house_number ?? obs.components.house_number ?? null

		if (
			expectedHouseNumber != null &&
			!repairedFields.has("house_number") &&
			observedHouseNumber != null &&
			!fieldValueEquals(item.country, "house_number", observedHouseNumber, expectedHouseNumber)
		) {
			return {
				outcome: HeadroomOutcome.IncorrectFieldProjection,
				reason: `address_point_house_number_mismatch:${observedHouseNumber}!=${expectedHouseNumber}`,
				top1Hit: false,
				topKHit: false,
			}
		}

		const expectedPostcode = firstComponentString(item.expectedComponents, "postcode")
		const observedPostcode = obs.standardized?.components.postcode ?? obs.postcode ?? null

		if (
			expectedPostcode != null &&
			!repairedFields.has("postcode") &&
			observedPostcode != null &&
			!postcodeMatches(item.country, observedPostcode, expectedPostcode)
		) {
			return {
				outcome: HeadroomOutcome.WrongScope,
				reason: `address_point_postcode_mismatch:${observedPostcode}!=${expectedPostcode}`,
				top1Hit: false,
				topKHit: false,
			}
		}

		const expectedLocality =
			firstComponentString(item.expectedComponents, "locality") ??
			firstComponentString(item.expectedComponents, "dependent_locality")

		if (expectedLocality != null && !repairedFields.has("locality") && !repairedFields.has("dependent_locality")) {
			const winningHierarchy = obs.hierarchy.filter((entry) => entry.in_winner_lineage !== false)

			const observedLocalityPresent =
				Boolean(obs.standardized?.components.locality?.trim()) ||
				Boolean(obs.locality?.trim()) ||
				winningHierarchy.some((entry) => entry.tag === "locality" || entry.tag === "dependent_locality")

			const localityMatches =
				!observedLocalityPresent ||
				foldedEquals(obs.standardized?.components.locality, expectedLocality) ||
				foldedEquals(obs.locality, expectedLocality) ||
				winningHierarchy.some(
					(entry) =>
						(entry.tag === "locality" || entry.tag === "dependent_locality") &&
						(foldedEquals(entry.name, expectedLocality) || foldedEquals(entry.value, expectedLocality))
				)

			if (!localityMatches) {
				return {
					outcome: HeadroomOutcome.WrongScope,
					reason: `address_point_locality_mismatch:${obs.standardized?.components.locality ?? obs.locality ?? "none"}!=${expectedLocality}`,
					top1Hit: false,
					topKHit: false,
				}
			}
		}

		return decidePassOrProjectionError(ctx, `address_point_resolved:${obs.coordinate_source?.source ?? "register"}`)
	}

	if (hasExpectedCountryMismatch(item.country, obs.countryCode)) {
		return {
			outcome: HeadroomOutcome.WrongScope,
			reason: `wrong_country_scope:${obs.countryCode ?? "null"}!=${item.country}`,
			top1Hit: false,
			topKHit: false,
		}
	}

	if (obs.lat == null || obs.lon == null) {
		return {
			outcome: obs.candidates.length ? HeadroomOutcome.Abstention : HeadroomOutcome.MissingTopKCandidate,
			reason: "street_address_abstained",
			top1Hit: false,
			topKHit: false,
		}
	}

	if (truth.nearbyAddressRecordFound === false) {
		return {
			outcome: HeadroomOutcome.MissingRecord,
			reason: `street_address_absent_from_loaded_layer:tier=${obs.resolution_tier}`,
			top1Hit: false,
			topKHit: false,
		}
	}

	if (truth.nearbyAddressRecordFound === true) {
		const abstainedFromRooftop =
			obs.unfollowed_components?.some(
				(entry) => entry.reason === "rooftop_outside_locality" || entry.reason === "postcode_move_refused"
			) ?? false

		return {
			outcome: abstainedFromRooftop ? HeadroomOutcome.Abstention : HeadroomOutcome.MissingTopKCandidate,
			reason: abstainedFromRooftop
				? `street_address_present_rooftop_abstained:tier=${obs.resolution_tier}`
				: `street_address_present_not_matched:tier=${obs.resolution_tier}`,
			top1Hit: false,
			topKHit: false,
		}
	}

	// Without a live layer probe, treat missed address_point lookup as a top-K retrieval miss.
	return {
		outcome: HeadroomOutcome.MissingTopKCandidate,
		reason: `address_point_missed:tier=${obs.resolution_tier}`,
		top1Hit: false,
		topKHit: false,
	}
}

function classifyComponentsScope(ctx: ClassifyContext): OutcomeDecision {
	const { item, obs, truth } = ctx

	const expectedLocality =
		firstComponentString(item.expectedComponents, "locality") ??
		firstComponentString(item.expectedComponents, "dependent_locality")

	const expectedPostcode = firstComponentString(item.expectedComponents, "postcode")
	const expectedRegion = firstComponentString(item.expectedComponents, "region")

	if (obs.lat == null || obs.lon == null) {
		const matchedInCandidates = obs.candidates.some(
			(cand) =>
				cand.outsideScope !== true &&
				candidateMatchesExpectedScope(cand, item, expectedLocality, expectedPostcode, expectedRegion)
		)

		const outOfScopeMatch = obs.candidates.some(
			(cand) =>
				cand.outsideScope === true &&
				candidateMatchesExpectedScope(cand, item, expectedLocality, expectedPostcode, expectedRegion)
		)

		if (outOfScopeMatch) {
			return {
				outcome: HeadroomOutcome.WrongScope,
				reason: "expected_place_excluded_by_hard_scope",
				top1Hit: false,
				topKHit: false,
			}
		}

		if (matchedInCandidates || obs.candidates.length) {
			return {
				outcome: HeadroomOutcome.Abstention,
				reason: matchedInCandidates ? "expected_place_in_candidates_but_abstained" : "abstained_components_query",
				top1Hit: false,
				topKHit: matchedInCandidates,
			}
		}

		if (truth.expectedScopeInCandidateDB === false) {
			return {
				outcome: HeadroomOutcome.MissingRecord,
				reason: "expected_scope_absent_from_candidate_db",
				top1Hit: false,
				topKHit: false,
			}
		}

		return {
			outcome: HeadroomOutcome.MissingTopKCandidate,
			reason: "resolved_null_coordinate",
			top1Hit: false,
			topKHit: false,
		}
	}

	const wrongCountry = hasExpectedCountryMismatch(item.country, obs.countryCode)
	const winningHierarchy = obs.hierarchy.filter((entry) => entry.in_winner_lineage !== false)

	const repairedFields = new Set(
		item.acceptableFieldChanges
			.filter((change) => change.kind !== FieldChangeKind.Abstain)
			.map((change) => change.field)
	)

	const localityMatched =
		expectedLocality == null ||
		winningHierarchy.some(
			(entry) => foldedEquals(entry.name, expectedLocality) || foldedEquals(entry.value, expectedLocality)
		) ||
		foldedEquals(obs.locality, expectedLocality) ||
		(obs.candidates[0] != null && foldedEquals(obs.candidates[0].name, expectedLocality))

	const observedPostcodePresent =
		Boolean(obs.postcode?.trim()) ||
		winningHierarchy.some((entry) => entry.tag === "postcode") ||
		Boolean(obs.standardized?.components.postcode?.trim())

	const postcodeMatched =
		expectedPostcode == null ||
		postcodeMatches(item.country, obs.postcode, expectedPostcode) ||
		postcodeMatches(item.country, obs.standardized?.components.postcode, expectedPostcode) ||
		winningHierarchy.some((entry) => postcodeMatches(item.country, entry.name, expectedPostcode))

	const regionMatched =
		expectedRegion == null ||
		winningHierarchy.some(
			(entry) => foldedEquals(entry.name, expectedRegion) || foldedEquals(entry.value, expectedRegion)
		) ||
		foldedEquals(obs.region, expectedRegion)

	const requireLocality =
		expectedLocality != null && !repairedFields.has("locality") && !repairedFields.has("dependent_locality")

	const requirePostcode = expectedPostcode != null && !repairedFields.has("postcode")

	const scopeMatched =
		!wrongCountry &&
		(requireLocality && requirePostcode
			? localityMatched && (!observedPostcodePresent || postcodeMatched)
			: requireLocality
				? localityMatched
				: requirePostcode
					? postcodeMatched
					: regionMatched)

	if (scopeMatched) {
		return decidePassOrProjectionError(ctx, `scope_matched:tier=${obs.resolution_tier}`)
	}

	const altInScopeMatch = obs.candidates
		.slice(1)
		.some(
			(cand) =>
				cand.outsideScope !== true &&
				candidateMatchesExpectedScope(cand, item, expectedLocality, expectedPostcode, expectedRegion)
		)

	if (altInScopeMatch) {
		return {
			outcome: HeadroomOutcome.RankingError,
			reason: `expected_scope_in_top_k_not_top_1:picked_${obs.candidates[0]?.name ?? "none"}(${obs.countryCode ?? "null"})`,
			top1Hit: false,
			topKHit: true,
		}
	}

	if (wrongCountry) {
		return {
			outcome: HeadroomOutcome.WrongScope,
			reason: `wrong_country_scope:${obs.countryCode ?? "null"}!=${item.country}`,
			top1Hit: false,
			topKHit: false,
		}
	}

	if (truth.expectedScopeInCandidateDB === false) {
		return {
			outcome: HeadroomOutcome.MissingRecord,
			reason: "expected_locality_or_postcode_absent_from_candidate_db",
			top1Hit: false,
			topKHit: false,
		}
	}

	return {
		outcome: HeadroomOutcome.MissingTopKCandidate,
		reason: `expected_scope_not_surfaced:tier=${obs.resolution_tier},resolved=${obs.candidates[0]?.name ?? "none"}`,
		top1Hit: false,
		topKHit: false,
	}
}

/**
 * Classifies one evaluation case's first failure and top-1 / top-K recall status
 * on the frozen deterministic baseline.
 */
export function classifyHeadroomCase(
	item: CorrectionEvalCase,
	obs: HeadroomGeocodeObservation,
	truth: HeadroomCaseTruth,
	options: {
		enforceNoShareAlike?: boolean
		coordinateToleranceM?: number
	} = {}
): HeadroomCaseClassification {
	const direction = classifyScriptDirection(item.script)
	const groundTruthKind = determineGroundTruthKind(item, truth)
	const distanceM = computeDistanceM(obs.lat, obs.lon, truth.truthLat, truth.truthLon)
	const within100m = distanceM != null ? distanceM <= HUNDRED_M_THRESHOLD_M : null
	const within1km = distanceM != null ? distanceM <= ONE_KM_THRESHOLD_M : null

	const observedTopPlaceID =
		obs.candidates[0]?.placeID ??
		obs.hierarchy.find((entry) => entry.in_winner_lineage !== false && entry.placeID != null)?.placeID ??
		null

	const observedCandidateIDs = obs.candidates
		.map((cand) => cand.placeID)
		.filter((id): id is string => id != null)
		.slice(0, 10)

	const addressPointMissingRecordBasis =
		obs.resolution_tier === "address_point" &&
		!isOpenStreetMapSource(obs.coordinate_source?.source) &&
		obs.standardized != null &&
		obs.standardized.basis !== "address_point"

	const ctx: ClassifyContext = {
		item,
		obs,
		truth,
		distanceM,
		observedTopPlaceID,
		enforceNoShareAlike: options.enforceNoShareAlike ?? true,
		coordinateToleranceM: options.coordinateToleranceM ?? DEFAULT_COORDINATE_TOLERANCE_M,
	}

	let decision: OutcomeDecision

	switch (groundTruthKind) {
		case GroundTruthKind.ExpectAbstain:
			decision = classifyExpectAbstain(ctx)
			break

		case GroundTruthKind.WOFRecord:
			decision = classifyWOFRecord(ctx)
			break

		case GroundTruthKind.Coordinate:
			decision = classifyCoordinate(ctx)
			break

		case GroundTruthKind.AddressLayerStreet:
			decision = classifyAddressLayerStreet(ctx)
			break

		case GroundTruthKind.ComponentsScope:
			decision = classifyComponentsScope(ctx)
			break
	}

	return {
		caseID: item.caseID,
		source: item.source,
		input: item.input,
		country: item.country,
		script: item.script,
		direction,
		category: item.category,
		groundTruthKind,
		outcome: decision.outcome,
		reason: decision.reason,
		top1Hit: decision.top1Hit,
		topKHit: decision.topKHit || decision.top1Hit,
		distanceM,
		within100m,
		within1km,
		resolutionTier: obs.resolution_tier,
		resolvedCountry: obs.countryCode,
		coordinateSource: obs.coordinate_source?.source ?? null,
		standardizedAction: obs.standardized?.action ?? null,
		standardizedBasis: obs.standardized?.basis ?? null,
		cleanSemanticFix: decision.cleanSemanticFix ?? false,
		addressPointMissingRecordBasis,
		projectionIssueCode: decision.projectionIssueCode ?? null,
		nearbyAddressRecordFound: truth.nearbyAddressRecordFound,
		expectedScopeInCandidateDB: truth.expectedScopeInCandidateDB,
		acceptableRecordIDs: [...item.acceptableRecordIDs],
		observedTopPlaceID,
		observedCandidateIDs,
		observedFormatted: obs.standardized?.single_line ?? null,
		latencyMs: obs.latencyMs,
	}
}
