// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Narrow opt-in admin promotion and bare-venue safety predicates for standardized projections.
 */

import type { ComponentDict } from "@mailwoman/codex/address/render"
import { walkNodes } from "@mailwoman/core/decoder"
import {
	type FieldCorrection,
	type GeocodeResult,
	isOpenStreetMapSource,
	StandardizationAction,
	type StandardizationBasis,
	type StandardizedRecordSource,
} from "@mailwoman/core/geocode"
import type { AddressPointRecord } from "@mailwoman/core/resolver"
import { LicenseObligation, summarizeLicense } from "@mailwoman/license/obligations"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

import type { CorrectionStamp } from "#geocode/result/standardized/grades"
import {
	type AddressPointMetadataView,
	isEvidencedAdminLocalityRepair,
	localityKeysFoldEqual,
	matchesRecordPlaceNames,
} from "#geocode/result/standardized/matching"
import type { StandardizedRankerDecision } from "#geocode/result/standardized/suggestions"

function fallbackLicenseForSource(source: string): string {
	const lowered = source.trim().toLowerCase()

	if (isOpenStreetMapSource(lowered)) return "ODbL-1.0"

	if (lowered === "usgov-nad") return "LicenseRef-USGov-Public-Domain"

	if (lowered.startsWith("ban:")) return "etalab-2.0"

	if (lowered.startsWith("overture:")) return "CDLA-Permissive-2.0"

	if (lowered === "whosonfirst") return "CC0-1.0"

	return "LicenseRef-Unknown"
}

function resolveLicenseAndObligations(
	source: string,
	recordedLicense: string | null | undefined
): { license: string; obligations: LicenseObligation[]; usesShareAlike: boolean } {
	const license = recordedLicense?.trim() || fallbackLicenseForSource(source)
	const summary = summarizeLicense(license)
	const obligations = [...summary.obligations]

	if (isOpenStreetMapSource(source) && !obligations.includes(LicenseObligation.ShareAlike)) {
		obligations.push(LicenseObligation.ShareAlike)
	}

	const usesShareAlike = isOpenStreetMapSource(source) || obligations.includes(LicenseObligation.ShareAlike)

	return { license, obligations, usesShareAlike }
}

/**
 * Reports whether `result` or `apRecord` depends on an OpenStreetMap or share-alike source.
 */
export function hasDisallowedOSMBacking(result: GeocodeResult, apRecord: AddressPointRecord | null): boolean {
	if (apRecord) {
		const { usesShareAlike } = resolveLicenseAndObligations(apRecord.source, apRecord.license)

		if (usesShareAlike) return true
	}

	if (isOpenStreetMapSource(result.coordinate_source?.source)) return true

	if (result.entity) {
		const entityUsesOSM =
			isOpenStreetMapSource(result.entity.source) ||
			Boolean(result.entity.obligations?.includes(LicenseObligation.ShareAlike))

		if (entityUsesOSM) return true
	}

	return false
}

/**
 * Resolved backing basis, record source provenance, and correction stamp for standardization.
 */
export interface ResolvedBackingEvidence {
	basis: StandardizationBasis
	recordSource: StandardizedRecordSource
	correctionStamp: CorrectionStamp
}

/**
 * Resolves the standardization basis, record source metadata, and correction stamp for `result`.
 */
export function resolveBackingEvidence(
	result: GeocodeResult,
	apMeta: AddressPointMetadataView | null,
	apRecord: AddressPointRecord | null
): ResolvedBackingEvidence {
	if (result.resolution_tier === "address_point" && apRecord) {
		const { license, obligations } = resolveLicenseAndObligations(apRecord.source, apRecord.license)

		const recordSource: StandardizedRecordSource = {
			source: apRecord.source,
			license,
			obligations,
			authority: apRecord.authority,
			release: result.coordinate_source?.release ?? null,
			source_record_id: apRecord.sourceRecordID || null,
			admin_code: apRecord.adminCode,
			...(apRecord.externalIDs ? { external_ids: { ...apRecord.externalIDs } } : {}),
			...(apRecord.status != null || apMeta?.matched_status != null
				? { status: apRecord.status ?? apMeta?.matched_status ?? null }
				: {}),
			...(apRecord.supersededBy != null || apMeta?.current_street != null
				? { superseded_by: apRecord.supersededBy ?? apMeta?.current_street ?? null }
				: {}),
		}

		return {
			basis: "address_point",
			recordSource,
			correctionStamp: {
				source: apRecord.source,
				license,
				obligations,
				sourceRecordID: apRecord.sourceRecordID || null,
			},
		}
	}

	if (
		result.resolution_tier === "street" ||
		result.resolution_tier === "interpolated" ||
		result.resolution_tier === "intersection"
	) {
		const src = result.coordinate_source?.source ?? "address-layer"
		const { license, obligations } = resolveLicenseAndObligations(src, null)

		return {
			basis: "street",
			recordSource: {
				source: src,
				license,
				obligations,
				release: result.coordinate_source?.release ?? null,
			},
			correctionStamp: { source: src, license, obligations, sourceRecordID: null },
		}
	}

	const src = "whosonfirst"
	const { license, obligations } = resolveLicenseAndObligations(src, "CC0-1.0")

	return {
		basis: "admin",
		recordSource: { source: src, license, obligations, release: null },
		correctionStamp: { source: src, license, obligations, sourceRecordID: null },
	}
}

/**
 * Reports whether `result` is a bare `venue` hit whose input supplied zero geographic qualifiers.
 */
export function isBareVenueResult(result: GeocodeResult): boolean {
	if (result.resolution_tier !== "venue") return false

	const hasGeographicQualifier = Boolean(
		result.locality?.trim() ||
		result.dependent_locality?.trim() ||
		result.region?.trim() ||
		result.postcode?.trim() ||
		result.components.locality?.trim() ||
		result.components.dependent_locality?.trim() ||
		result.components.subregion?.trim() ||
		result.components.region?.trim() ||
		result.components.postcode?.trim() ||
		result.components.country?.trim() ||
		result.components.prefecture?.trim() ||
		result.components.municipality?.trim() ||
		result.components.district?.trim() ||
		result.components.block?.trim() ||
		result.components.sub_block?.trim() ||
		result.components.building_number?.trim() ||
		result.components.building_name?.trim() ||
		result.components.locality_unit?.trim()
	)

	return !hasGeographicQualifier
}

function dependentLocalityMatchesRecordNames(
	inputDependentLocality: string,
	apRecord: AddressPointRecord,
	country: string
): boolean {
	const candidates: string[] = []

	if (apRecord.dependentLocality?.trim()) {
		candidates.push(apRecord.dependentLocality.trim())
	}

	if (apRecord.locality?.trim()) {
		candidates.push(apRecord.locality.trim())
	}

	for (const entry of apRecord.names) {
		if (entry.level !== "country" && entry.level !== "region" && entry.value.trim()) {
			candidates.push(entry.value.trim())
		}
	}

	return matchesRecordPlaceNames(inputDependentLocality, candidates, country)
}

/**
 * Reports whether postcode enrichment lacks country or `dependent_locality` corroboration.
 */
export function hasAmbiguousPostcodeEnrichment(params: {
	result: GeocodeResult
	tree: AddressTree
	inputDict: ComponentDict
	apRecord: AddressPointRecord | null
	country: string
	rankerDecision?: StandardizedRankerDecision | null
}): boolean {
	const { result, tree, inputDict, apRecord, country, rankerDecision } = params

	if (apRecord == null) return false

	const hasInputCountry = Boolean(inputDict.country?.trim() || result.components.country?.trim())
	const hasInputRegion = Boolean(inputDict.region?.trim() || result.region?.trim() || result.components.region?.trim())

	const hasInputPostcode = Boolean(
		inputDict.postcode?.trim() || result.postcode?.trim() || result.components.postcode?.trim()
	)

	if (hasInputPostcode) return false

	const statedDependentLocalities = new Set<string>()

	for (const rawDep of [
		inputDict.dependent_locality,
		result.dependent_locality,
		result.components.dependent_locality,
		...(result.dropped_components ?? [])
			.filter((entry) => entry.tag === "dependent_locality")
			.map((entry) => entry.value),
	]) {
		const trimmed = rawDep?.trim()

		if (trimmed) {
			statedDependentLocalities.add(trimmed)
		}
	}

	if (!hasInputCountry && !hasInputRegion) {
		for (const dropped of result.dropped_components ?? []) {
			if (dropped.tag === "locality" && dropped.value.trim()) {
				statedDependentLocalities.add(dropped.value.trim())
			}
		}
	}

	if (statedDependentLocalities.size) {
		const recordHasDependentLocality = Boolean(
			apRecord.dependentLocality?.trim() ||
			apRecord.names.some((entry) => entry.level === "dependent_locality" && entry.value.trim())
		)

		for (const statedDep of statedDependentLocalities) {
			if (
				!dependentLocalityMatchesRecordNames(statedDep, apRecord, country) &&
				(recordHasDependentLocality || (!hasInputCountry && !hasInputRegion))
			) {
				return true
			}
		}
	}

	if (hasInputCountry || hasInputRegion) return false

	if (result.admin_coherence?.country === "contradicted") return true

	const resolvedCountry = country.trim().toUpperCase()
	const seenCountries = new Set<string>()

	if (resolvedCountry) {
		seenCountries.add(resolvedCountry)
	}

	const recordCandidateCountry = (rawCountry: unknown, outsideScope?: unknown): boolean => {
		if (outsideScope === true || typeof rawCountry !== "string") return false

		const normalized = rawCountry.trim().toUpperCase()

		if (!normalized) return false

		seenCountries.add(normalized)

		return seenCountries.size > 1
	}

	for (const cand of result.candidates) {
		if (cand.tag === "venue" || cand.placetype === "venue") continue

		if (recordCandidateCountry(cand.countryCode, cand.outsideScope)) return true
	}

	for (const node of walkNodes(tree.roots)) {
		if (node.tag === "venue") continue

		if (recordCandidateCountry(node.metadata?.["resolver_country"])) return true

		const weighed = [
			...(Array.isArray(node.alternatives) ? node.alternatives : []),
			...(Array.isArray(node.considered) ? node.considered : []),
		]

		for (const entry of weighed) {
			if (entry && typeof entry === "object") {
				const alt = entry as { country?: unknown; outsideScope?: unknown; placetype?: unknown }

				if (alt.placetype === "venue") continue

				if (recordCandidateCountry(alt.country, alt.outsideScope)) return true
			}
		}
	}

	if (rankerDecision != null) {
		for (const cand of rankerDecision.candidates) {
			if (cand.placetype === "venue") continue

			if (recordCandidateCountry(cand.countryCode)) return true
		}
	}

	return false
}

/**
 * Selects the machine-readable suggestion reason code for a non-mutating `CONFIRM` projection.
 */
export function selectConfirmReason(flags: {
	disputed: boolean
	budgetTruncated: boolean
	sourceTextDisagreement: boolean
	unitUnverified: boolean
	houseNumberBaseFallback: boolean
	hasUncorroboratedDisagreement: boolean
	hasAmbiguousPostcodeEnrichment?: boolean
}): string {
	if (flags.disputed) return "disputed_source_coordinates"

	if (flags.budgetTruncated) return "incomplete_work_budget"

	if (flags.sourceTextDisagreement) return "source_text_disagreement"

	if (flags.unitUnverified) return "unverified_unit"

	if (flags.houseNumberBaseFallback) return "house_number_suffix_unverified"

	if (flags.hasUncorroboratedDisagreement) return "uncorroborated_disagreement"

	if (flags.hasAmbiguousPostcodeEnrichment) return "ambiguous_postcode_enrichment"

	return "confirm_candidate"
}

/**
 * Reports whether an admin `CONFIRM` projection satisfies every precondition for narrow
 * opt-in `CONFIRM -> FIX` promotion backed by a calibrated ranker decision.
 */
export function canPromoteAdminConfirmToFix(params: {
	result: GeocodeResult
	inputDict: ComponentDict
	basis: StandardizationBasis
	country: string
	deterministicAction: StandardizationAction
	budgetTruncated: boolean
	disputed: boolean
	sourceTextDisagreement: boolean
	hasUnfollowedConflict: boolean
	rankerMatchesCandidateSpace: boolean
	rankerDecision: StandardizedRankerDecision | null
	recordSource: StandardizedRecordSource
	corrections: readonly FieldCorrection[]
}): boolean {
	const {
		result,
		inputDict,
		basis,
		country,
		deterministicAction,
		budgetTruncated,
		disputed,
		sourceTextDisagreement,
		hasUnfollowedConflict,
		rankerMatchesCandidateSpace,
		rankerDecision,
		recordSource,
		corrections,
	} = params

	if (deterministicAction !== StandardizationAction.Confirm || basis !== "admin") return false

	if (result.resolution_tier !== "admin") return false

	if (budgetTruncated || disputed || sourceTextDisagreement || hasUnfollowedConflict) return false

	if (result.unfollowed_components?.length) return false

	if (result.admin_coherence?.region === "contradicted" || result.admin_coherence?.country === "contradicted") {
		return false
	}

	const hasDisqualifyingComponent = Boolean(
		result.venue?.trim() ||
		inputDict.venue?.trim() ||
		result.entity != null ||
		result.street?.trim() ||
		inputDict.street?.trim() ||
		inputDict.street_prefix?.trim() ||
		inputDict.street_prefix_particle?.trim() ||
		inputDict.street_suffix?.trim() ||
		inputDict.intersection_a?.trim() ||
		inputDict.intersection_b?.trim() ||
		inputDict.building_number?.trim() ||
		inputDict.building_name?.trim() ||
		inputDict.block?.trim() ||
		inputDict.sub_block?.trim() ||
		result.house_number?.trim() ||
		inputDict.house_number?.trim() ||
		result.unit?.trim() ||
		inputDict.unit?.trim()
	)

	if (hasDisqualifyingComponent) return false

	if (
		!rankerMatchesCandidateSpace ||
		rankerDecision == null ||
		rankerDecision.winnerBlocked === true ||
		rankerDecision.result.action !== "FIX" ||
		rankerDecision.result.winner == null ||
		rankerDecision.result.decisionReason === "low_distinguishability_margin"
	) {
		return false
	}

	if (rankerDecision.result.ranked.length > 1 && !(rankerDecision.result.calibratedMarginToSecond > 0)) {
		return false
	}

	const winnerInput = rankerDecision.candidates[rankerDecision.result.winner.index]

	if (!winnerInput || winnerInput.placetype !== "locality") return false

	if (!winnerInput.id.startsWith("wof:") || recordSource.source !== "whosonfirst") return false

	if (winnerInput.countryCode && country && winnerInput.countryCode.toUpperCase() !== country) return false

	const winningLocality = result.hierarchy.find(
		(entry) => entry.tag === "locality" && entry.in_winner_lineage !== false
	)

	if (!winningLocality || winningLocality.placeID !== winnerInput.id) return false

	if (
		winningLocality.lat == null ||
		winningLocality.lon == null ||
		winningLocality.lat !== result.lat ||
		winningLocality.lon !== result.lon
	) {
		return false
	}

	if (!localityKeysFoldEqual(winningLocality.name, winnerInput.name)) return false

	if (corrections.length !== 1) return false

	const onlyCorrection = corrections[0]!

	if (
		onlyCorrection.field !== "locality" ||
		onlyCorrection.kind !== "semantic" ||
		onlyCorrection.from == null ||
		onlyCorrection.to == null
	) {
		return false
	}

	return isEvidencedAdminLocalityRepair(onlyCorrection.from, onlyCorrection.to, result)
}
