// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Strict field-projection validation for Stage 6A headroom and Checkpoint 3 grading.
 */

import { foldLatinNonNFKD } from "@mailwoman/codex/names/script-folds"
import { isOpenStreetMapSource } from "@mailwoman/core/geocode"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { LicenseObligation } from "@mailwoman/license/obligations"
import { postcodeAcceptedCountries } from "@mailwoman/postcode/postcode-format"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { canonicalStreetKey, canonicalStreetsEquivalent } from "@mailwoman/resolver-wof-sqlite/labels/street/canonical"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"

import { stripCountryPostcodePrefix } from "#tools/eval-harness/correction/adjudicate/register/postcode"
import type { HeadroomGeocodeObservation } from "#tools/eval-harness/correction/headroom/types"
import {
	CorrectionCategory,
	type CorrectionEvalCase,
	type ExpectedComponents,
	FieldChangeKind,
} from "#tools/eval-harness/correction/schema"

const GRID_REFERENCE_TIERS = new Set<string>(["plus_code", "digipin", "spatial_id", "h3", "geohash", "coordinate"])

/**
 * Extracts the first non-empty string value for `key` from `components`.
 */
export function firstComponentString(components: ExpectedComponents | null, key: string): string | null {
	if (components == null) {
		return null
	}

	const raw = components[key]

	if (raw == null) {
		return null
	}

	if (Array.isArray(raw)) {
		const joined = raw.join(" ").trim()

		return joined.length ? joined : null
	}

	const trimmed = raw.trim()

	return trimmed.length ? trimmed : null
}

/**
 * Compares two postcodes after country-prefix stripping and key normalization.
 */
export function postcodeMatches(
	country: string,
	left: string | null | undefined,
	right: string | null | undefined
): boolean {
	if (!left || !right) {
		return false
	}

	const strippedLeft = stripCountryPostcodePrefix(country, left)
	const strippedRight = stripCountryPostcodePrefix(country, right)

	const a = (addressPostcodeKey(country, strippedLeft) || foldKeyText(strippedLeft)).replaceAll(/[\s-]+/gu, "")
	const b = (addressPostcodeKey(country, strippedRight) || foldKeyText(strippedRight)).replaceAll(/[\s-]+/gu, "")

	return Boolean(a && b && a === b)
}

function streetValuesEqual(country: string, left: string, right: string): boolean {
	const baseLocale = streetLocaleForCountry(country)
	const cleanLeft = foldLatinNonNFKD(left).trim()
	const cleanRight = foldLatinNonNFKD(right).trim()
	const leftLocale = streetLocaleForSurface(cleanLeft, baseLocale)
	const rightLocale = streetLocaleForSurface(cleanRight, baseLocale)
	const leftKey = normalizeStreetForKeyLocale(cleanLeft, leftLocale)
	const rightKey = normalizeStreetForKeyLocale(cleanRight, rightLocale)

	if (leftKey && rightKey && leftKey === rightKey) {
		return true
	}

	const leftCanon = canonicalStreetKey(cleanLeft, leftLocale)
	const rightCanon = canonicalStreetKey(cleanRight, rightLocale)

	if (canonicalStreetsEquivalent(leftCanon, rightCanon)) {
		return true
	}

	if (!leftKey || !rightKey) {
		const a = foldKeyText(left)
		const b = foldKeyText(right)

		return Boolean(a && b && a === b)
	}

	return false
}

/**
 * Compares two field values using strict field-aware equality.
 */
export function fieldValueEquals(
	country: string,
	field: string,
	left: string | null | undefined,
	right: string | null | undefined
): boolean {
	if (!left || !right) return false

	if (field === "postcode") {
		return postcodeMatches(country, left, right)
	}

	if (field === "street") {
		return streetValuesEqual(country, left, right)
	}

	if (field === "house_number") {
		const locale = streetLocaleForCountry(country)
		const a = normalizeHouseNumberForKey(left, locale).replaceAll(/\s+/gu, "")
		const b = normalizeHouseNumberForKey(right, locale).replaceAll(/\s+/gu, "")

		return Boolean(a && b && a === b)
	}

	const a = normalizeLocalityForKey(left) || foldKeyText(left)
	const b = normalizeLocalityForKey(right) || foldKeyText(right)

	return Boolean(a && b && a === b)
}

function correctionMatchesWinningRecord(
	item: CorrectionEvalCase,
	obs: HeadroomGeocodeObservation,
	field: string,
	targetValue: string
): boolean {
	const std = obs.standardized

	if (!std || !targetValue.trim()) return false

	if (field === "postcode") {
		const expectedCountry = item.country.toUpperCase()

		if (expectedCountry !== "ZZ") {
			const acceptedCountries = postcodeAcceptedCountries(targetValue)

			if (!acceptedCountries.includes(expectedCountry)) return false
		}

		const winningHierarchyMatches = obs.hierarchy.some(
			(entry) =>
				entry.in_winner_lineage !== false &&
				entry.tag === "postcode" &&
				postcodeMatches(item.country, entry.name || entry.value, targetValue)
		)

		const topCandidateMatches =
			obs.candidates[0] != null &&
			(obs.candidates[0].tag === "postcode" || obs.candidates[0].placetype === "postalcode") &&
			postcodeMatches(item.country, obs.candidates[0].name, targetValue)

		const backedByAddressPoint =
			std.basis === "address_point" &&
			std.record_source != null &&
			postcodeMatches(item.country, std.components.postcode, targetValue)

		return winningHierarchyMatches || topCandidateMatches || backedByAddressPoint
	}

	if (field === "locality" || field === "dependent_locality") {
		const winningHierarchyMatches = obs.hierarchy.some(
			(entry) =>
				entry.in_winner_lineage !== false &&
				(entry.tag === "locality" || entry.tag === "dependent_locality") &&
				fieldValueEquals(item.country, field, entry.name || entry.value, targetValue)
		)

		const topCandidateMatches =
			obs.candidates[0] != null && fieldValueEquals(item.country, field, obs.candidates[0].name, targetValue)

		const backedByAddressPoint =
			std.basis === "address_point" &&
			std.record_source != null &&
			fieldValueEquals(item.country, field, std.components[field], targetValue)

		return winningHierarchyMatches || topCandidateMatches || backedByAddressPoint
	}

	return std.record_source != null
}

/**
 * Validates projected standardized fields, permitted repair target values, winning-record
 * corroboration, ODbL isolation, and clean-input mutation invariants.
 */
export function checkFieldProjection(
	item: CorrectionEvalCase,
	obs: HeadroomGeocodeObservation,
	enforceNoShareAlike: boolean
): { ok: boolean; issueCode: string | null; cleanSemanticFix: boolean } {
	if (GRID_REFERENCE_TIERS.has(obs.resolution_tier)) {
		return { ok: true, issueCode: null, cleanSemanticFix: false }
	}

	const std = obs.standardized

	if (std == null || !std.formatted.trim() || !std.single_line.trim()) {
		return { ok: false, issueCode: "missing_standardized_output", cleanSemanticFix: false }
	}

	if (enforceNoShareAlike) {
		const recordSourceViolated =
			std.record_source != null &&
			(isOpenStreetMapSource(std.record_source.source) ||
				std.record_source.obligations.includes(LicenseObligation.ShareAlike))

		const correctionViolated = std.corrections.some(
			(corr) => isOpenStreetMapSource(corr.source) || corr.obligations.includes(LicenseObligation.ShareAlike)
		)

		if (recordSourceViolated || correctionViolated) {
			return { ok: false, issueCode: "osm_share_alike_leak", cleanSemanticFix: false }
		}
	}

	for (const requiredChange of item.acceptableFieldChanges) {
		if (requiredChange.kind === FieldChangeKind.Abstain) {
			continue
		}

		const matching = std.corrections.filter((corr) => corr.field === requiredChange.field)

		if (!matching.length) {
			return {
				ok: false,
				issueCode: `missing_required_${requiredChange.field}_repair`,
				cleanSemanticFix: false,
			}
		}

		const hasValidTarget = matching.some((corr) => {
			const toVal = corr.to?.trim() ?? ""

			if (!toVal) return false

			if (
				requiredChange.from != null &&
				corr.from != null &&
				!fieldValueEquals(item.country, requiredChange.field, corr.from, requiredChange.from)
			) {
				return false
			}

			const projectedValue = std.components[requiredChange.field]

			if (requiredChange.to != null) {
				const targetMatches = fieldValueEquals(item.country, requiredChange.field, toVal, requiredChange.to)

				const projectedMatches =
					projectedValue == null ||
					fieldValueEquals(item.country, requiredChange.field, projectedValue, requiredChange.to)

				return targetMatches && projectedMatches
			}

			// Untargeted required repair (`to: null`): reject no-op edits, invalid country syntax,
			// and values not corroborated by the winning record.
			if (corr.from != null && fieldValueEquals(item.country, requiredChange.field, toVal, corr.from)) {
				return false
			}

			return correctionMatchesWinningRecord(item, obs, requiredChange.field, toVal)
		})

		if (!hasValidTarget) {
			return {
				ok: false,
				issueCode: `invalid_required_${requiredChange.field}_repair`,
				cleanSemanticFix: false,
			}
		}
	}

	// On Clean rows, any `FIX` that mutates a stated written field (regardless of reported `kind`)
	// or introduces an enrichment contradicting `expectedComponents` is an erroneous semantic edit.
	if (item.category === CorrectionCategory.Clean && std.action === "FIX") {
		const erroneousCleanFix = std.corrections.find((corr) => {
			if (corr.kind === "semantic") return true

			const fromVal = corr.from?.trim() ?? ""
			const toVal = corr.to?.trim() ?? ""

			if (fromVal && toVal && !fieldValueEquals(item.country, corr.field, fromVal, toVal)) {
				return true
			}

			const expectedForField = firstComponentString(item.expectedComponents, corr.field)

			if (expectedForField != null && toVal && !fieldValueEquals(item.country, corr.field, toVal, expectedForField)) {
				return true
			}

			return false
		})

		if (erroneousCleanFix != null) {
			return {
				ok: false,
				issueCode: `clean_semantic_fix_${erroneousCleanFix.field}`,
				cleanSemanticFix: true,
			}
		}
	}

	const expectedHouseNumber = firstComponentString(item.expectedComponents, "house_number")

	if (
		item.category === CorrectionCategory.Clean &&
		expectedHouseNumber != null &&
		std.components.house_number == null &&
		!std.single_line.includes(expectedHouseNumber)
	) {
		return {
			ok: false,
			issueCode: "dropped_clean_house_number",
			cleanSemanticFix: false,
		}
	}

	return { ok: true, issueCode: null, cleanSemanticFix: false }
}
