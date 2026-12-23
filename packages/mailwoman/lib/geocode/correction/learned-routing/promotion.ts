// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Atomic admin-winner adoption and explicit ranker-veto recording for learned routing.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import type { WorkBudgetTracker } from "@mailwoman/core/resolver"
import {
	LearnedRankerAction,
	type LearnedRankerResult,
	type RankerCandidateInput,
} from "@mailwoman/resolver/ranking/learned-ranker"

import type { LearnedRoutingTelemetry, LearnedSpanRetrievalCandidate } from "#geocode/correction/learned-routing"
import { applyLearnedCandidateOrderingToResult } from "#geocode/correction/learned-routing/helpers"
import { isEvidencedAdminLocalityRepair } from "#geocode/result/standardized/matching"
import type { StandardizedRankerDecision } from "#geocode/result/standardized/suggestions"

/**
 * Atomically adopts a calibrated ranker `FIX` winner onto `result` only
 * when every narrow admin locality promotion precondition holds.
 *
 * Updates candidates, coordinates, country code, resolution tier, coordinate source,
 * and winning hierarchy entry together.
 * Leaves `result` unchanged whenever any precondition fails.
 */
export function tryAtomicallyAdoptAdminWinner(
	result: GeocodeResult,
	winnerInput: RankerCandidateInput,
	rankerResult: LearnedRankerResult,
	admissibleRetrieved: readonly LearnedSpanRetrievalCandidate[],
	budget?: WorkBudgetTracker
): boolean {
	if (rankerResult.action !== LearnedRankerAction.Fix || rankerResult.abstained || !rankerResult.winner) {
		return false
	}

	if (
		budget?.isTruncated() ||
		result.diagnostics?.budget_truncated ||
		result.diagnostics?.work_budget_usage?.budgetTruncated
	) {
		return false
	}

	if (result.resolution_tier !== "admin" || result.disputed || result.rooftop?.disputed) return false

	if (result.unfollowed_components?.length) return false

	if (result.admin_coherence?.region === "contradicted" || result.admin_coherence?.country === "contradicted") {
		return false
	}

	const hasDisqualifyingComponent = Boolean(
		result.venue?.trim() ||
		result.components.venue?.trim() ||
		result.entity != null ||
		result.street?.trim() ||
		result.components.street?.trim() ||
		result.components.street_prefix?.trim() ||
		result.components.street_prefix_particle?.trim() ||
		result.components.street_suffix?.trim() ||
		result.house_number?.trim() ||
		result.components.house_number?.trim() ||
		result.unit?.trim() ||
		result.components.unit?.trim()
	)

	if (hasDisqualifyingComponent) return false

	if (winnerInput.placetype !== "locality" || !winnerInput.id.startsWith("wof:")) return false

	if (rankerResult.decisionReason === "low_distinguishability_margin") return false

	if (rankerResult.ranked.length > 1 && !(rankerResult.calibratedMarginToSecond > 0)) return false

	const inputLocality = result.locality?.trim() || result.components.locality?.trim() || ""

	if (!inputLocality || !isEvidencedAdminLocalityRepair(inputLocality, winnerInput.name, result)) {
		return false
	}

	const winnerID = rankerResult.winner.id

	const existingCand = result.candidates.find(
		(cand) => (cand.placeID ?? `${cand.tag}:${cand.name}:${cand.countryCode ?? ""}`) === winnerID
	)

	const retrievedHit = existingCand ? null : admissibleRetrieved.find((cand) => cand.id === winnerID)
	const targetLat = existingCand?.lat ?? retrievedHit?.lat ?? null
	const targetLon = existingCand?.lon ?? retrievedHit?.lon ?? null
	const targetCountry = existingCand?.countryCode ?? retrievedHit?.countryCode ?? result.countryCode ?? null

	if (targetLat == null || targetLon == null || !Number.isFinite(targetLat) || !Number.isFinite(targetLon)) {
		return false
	}

	if (targetCountry && result.countryCode && targetCountry.toUpperCase() !== result.countryCode.toUpperCase()) {
		return false
	}

	applyLearnedCandidateOrderingToResult(result, rankerResult, admissibleRetrieved)

	result.lat = targetLat
	result.lon = targetLon
	result.countryCode = targetCountry
	result.resolution_tier = "admin"
	result.coordinate_source = null

	const localityEntry = {
		tag: "locality",
		value: inputLocality,
		name: winnerInput.name,
		lat: targetLat,
		lon: targetLon,
		placeID: winnerInput.id,
		in_winner_lineage: true as const,
	}

	const locIdx = result.hierarchy.findIndex((entry) => entry.tag === "locality")

	result.hierarchy =
		locIdx !== -1
			? [...result.hierarchy.slice(0, locIdx), localityEntry, ...result.hierarchy.slice(locIdx + 1)]
			: [localityEntry, ...result.hierarchy]

	return true
}

/**
 * Records an explicit ranker-caused veto transition on telemetry and `result.diagnostics`.
 */
export function recordExplicitRankerVeto(
	result: GeocodeResult,
	rankerDecision: StandardizedRankerDecision,
	telemetry: LearnedRoutingTelemetry | undefined
): void {
	const reason = rankerDecision.winnerBlocked ? "hard_invariant_block" : rankerDecision.result.decisionReason

	if (telemetry) {
		telemetry.rankerVetoCalls = (telemetry.rankerVetoCalls ?? 0) + 1
		telemetry.rankerVetoed = true
		telemetry.rankerVetoReason = reason
	}

	result.diagnostics = {
		...result.diagnostics,
		ranker_veto: {
			vetoed: true,
			reason,
			ranker_action: rankerDecision.result.action,
		},
	}
}
