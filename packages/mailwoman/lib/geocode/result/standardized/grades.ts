// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Per-component match grade derivation for {@link StandardizedAddressProjection}.
 */

import type { ComponentDict } from "@mailwoman/codex/address/render"
import type { ComponentTag } from "@mailwoman/codex/component"
import {
	ComponentMatchGrade,
	type FieldCorrection,
	type FieldProvenanceKind,
	type FormattingChange,
	type GeocodeResult,
	type StandardizationBasis,
} from "@mailwoman/core/geocode"
import type { LicenseObligation } from "@mailwoman/license/obligations"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

import {
	type AddressPointMetadataView,
	correctionReasonFor,
	fieldsSemanticallyDiffer,
	localityWasRecoveredByFuzzy,
	type runStandardization,
} from "#geocode/result/standardized/matching"

/**
 * Source, license, obligations, and record identifier stamped onto field corrections.
 */
export interface CorrectionStamp {
	source: string
	license: string
	obligations: LicenseObligation[]
	sourceRecordID: string | null
}

function recordUnverifiedFormatting(
	tag: ComponentTag,
	inputChangeByField: ReadonlyMap<ComponentTag, { before: string; after: string; reason: string }>,
	formattingChanges: FormattingChange[]
): void {
	const fmt = inputChangeByField.get(tag)

	if (fmt && fmt.before !== fmt.after) {
		formattingChanges.push({ field: tag, from: fmt.before, to: fmt.after, reason: fmt.reason })
	}
}

/**
 * Diffs standardized input and canonical dictionaries into corrections, formatting changes, and provenance.
 */
export function diffStandardizedFields(params: {
	result: GeocodeResult
	inputDict: ComponentDict
	stdInput: ReturnType<typeof runStandardization>
	stdCanonical: ReturnType<typeof runStandardization>
	basis: StandardizationBasis
	country: string
	apMeta: AddressPointMetadataView | null
	correctionStamp: CorrectionStamp
	houseNumberBaseFallback: boolean
	unitUnverified: boolean
	unitVerified: boolean
}): {
	corrections: FieldCorrection[]
	formattingChanges: FormattingChange[]
	provenance: Partial<Record<ComponentTag, FieldProvenanceKind>>
} {
	const {
		result,
		inputDict,
		stdInput,
		stdCanonical,
		basis,
		country,
		apMeta,
		correctionStamp,
		houseNumberBaseFallback,
		unitUnverified,
		unitVerified,
	} = params

	const corrections: FieldCorrection[] = []
	const formattingChanges: FormattingChange[] = []
	const provenance: Partial<Record<ComponentTag, FieldProvenanceKind>> = {}
	const inputChangeByField = new Map<ComponentTag, { before: string; after: string; reason: string }>()

	for (const change of stdInput.changes) {
		inputChangeByField.set(change.field, change)
	}

	const allTags = new Set<ComponentTag>([
		...(Object.keys(stdCanonical.components) as ComponentTag[]),
		...(Object.keys(stdInput.components) as ComponentTag[]),
	])

	for (const tag of allTags) {
		const rawInputVal = inputDict[tag]?.trim() ?? null
		const stdInputVal = stdInput.components[tag]?.trim() ?? null
		const stdCanonVal = stdCanonical.components[tag]?.trim() ?? null

		if (!stdCanonVal) continue

		if ((tag === "house_number" && houseNumberBaseFallback) || (tag === "unit" && unitUnverified)) {
			provenance[tag] = "unverified"
			recordUnverifiedFormatting(tag, inputChangeByField, formattingChanges)

			continue
		}

		if (!rawInputVal) {
			const { kind, reason } = correctionReasonFor(tag, true, basis, apMeta)

			corrections.push({
				field: tag,
				from: null,
				to: stdCanonVal,
				kind,
				reason,
				source: correctionStamp.source,
				license: correctionStamp.license,
				obligations: correctionStamp.obligations,
				...(correctionStamp.sourceRecordID ? { source_record_id: correctionStamp.sourceRecordID } : {}),
			})

			provenance[tag] = "enriched"

			continue
		}

		const semanticallyChanged =
			stdInputVal != null && fieldsSemanticallyDiffer(tag, stdInputVal, stdCanonVal, country, apMeta, result.input)

		if (semanticallyChanged) {
			const { kind, reason } = correctionReasonFor(tag, false, basis, apMeta)

			corrections.push({
				field: tag,
				from: rawInputVal,
				to: stdCanonVal,
				kind,
				reason,
				source: correctionStamp.source,
				license: correctionStamp.license,
				obligations: correctionStamp.obligations,
				...(correctionStamp.sourceRecordID ? { source_record_id: correctionStamp.sourceRecordID } : {}),
			})

			provenance[tag] = "corrected"

			continue
		}

		if (rawInputVal !== stdCanonVal) {
			const fmt = inputChangeByField.get(tag)

			formattingChanges.push({
				field: tag,
				from: rawInputVal,
				to: stdCanonVal,
				reason: fmt?.reason ?? `${stdCanonical.resolvedStandard}-format`,
			})
		}

		const isVerifiedByRecord =
			basis === "address_point" &&
			(tag === "street" ||
				tag === "street_prefix" ||
				tag === "street_prefix_particle" ||
				tag === "street_suffix" ||
				tag === "house_number" ||
				tag === "locality" ||
				tag === "dependent_locality" ||
				tag === "municipality" ||
				tag === "district" ||
				tag === "prefecture" ||
				tag === "block" ||
				tag === "sub_block" ||
				tag === "building_number" ||
				tag === "building_name" ||
				tag === "locality_unit" ||
				tag === "cedex" ||
				tag === "region" ||
				tag === "postcode" ||
				(tag === "unit" && unitVerified))

		const isVerifiedByHierarchy =
			(basis === "admin" || basis === "street") &&
			result.hierarchy.some((entry) => entry.tag === tag && entry.in_winner_lineage !== false)

		provenance[tag] =
			isVerifiedByRecord || isVerifiedByHierarchy ? "verified" : rawInputVal !== stdCanonVal ? "formatted" : "input"
	}

	return { corrections, formattingChanges, provenance }
}

function hasFuzzyRecoveryForTag(
	tag: ComponentTag,
	apMeta: AddressPointMetadataView | null,
	tree: AddressTree,
	result: GeocodeResult
): boolean {
	if (tag === "street") {
		return (
			apMeta?.street_match === "fuzzy-edit1" ||
			apMeta?.street_match === "bare-core" ||
			apMeta?.street_match === "directional-relaxed" ||
			apMeta?.street_match === "canonical-alias"
		)
	}

	if (tag === "postcode") {
		return apMeta?.postcode_match === "edit1"
	}

	if (tag === "house_number") {
		return apMeta?.number_match === "respelled"
	}

	if (tag === "locality") {
		return localityWasRecoveredByFuzzy(tree, result)
	}

	return false
}

function isContradictedComponent(tag: ComponentTag, result: GeocodeResult): boolean {
	if (tag === "region" && result.admin_coherence?.region === "contradicted") return true

	if (tag === "country" && result.admin_coherence?.country === "contradicted") return true

	return Boolean(
		result.unfollowed_components?.some(
			(entry) =>
				entry.tag === tag &&
				(entry.reason === "postcode_move_refused" ||
					entry.reason === "postcode_unfollowed" ||
					entry.reason === "rooftop_outside_locality" ||
					entry.reason === "house_number_base_fallback")
		)
	)
}

/**
 * Derives per-component match grades from already-computed projection provenance and lookup state.
 */
export function deriveComponentMatchGrades(params: {
	result: GeocodeResult
	tree: AddressTree
	inputDict: ComponentDict
	provenance: Partial<Record<ComponentTag, FieldProvenanceKind>>
	apMeta: AddressPointMetadataView | null
}): Partial<Record<ComponentTag, ComponentMatchGrade>> {
	const { result, tree, inputDict, provenance, apMeta } = params
	const grades: Partial<Record<ComponentTag, ComponentMatchGrade>> = {}

	for (const [key, kind] of Object.entries(provenance)) {
		const tag = key as ComponentTag

		if (kind == null) continue

		if (kind === "enriched") {
			grades[tag] = ComponentMatchGrade.Appended

			continue
		}

		if (kind === "corrected") {
			grades[tag] = ComponentMatchGrade.Corrected

			continue
		}

		if (kind === "unverified") {
			grades[tag] = ComponentMatchGrade.Unmatched

			continue
		}

		if (kind === "verified") {
			if (isContradictedComponent(tag, result)) {
				grades[tag] = ComponentMatchGrade.Unmatched
			} else if (hasFuzzyRecoveryForTag(tag, apMeta, tree, result)) {
				grades[tag] = ComponentMatchGrade.Corrected
			} else {
				grades[tag] = ComponentMatchGrade.Verified
			}

			continue
		}

		// Stated input components without register or gazetteer corroboration remain `unmatched`
		// unless country coherence explicitly confirmed the stated country.
		grades[tag] =
			tag === "country" && inputDict.country && result.admin_coherence?.country === "confirmed"
				? ComponentMatchGrade.Verified
				: ComponentMatchGrade.Unmatched
	}

	return grades
}
