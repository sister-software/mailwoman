// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Field-equivalence matching, formatting fallback, and correction classification
 * for {@linkcode buildStandardizedProjection}.
 */

import type { ComponentDict } from "@mailwoman/codex/address/render"
import { type PostalStandard, standardizeComponents } from "@mailwoman/codex/address/standardize"
import type { ComponentTag } from "@mailwoman/codex/component"
import { POSTCODE_PREFIX_RECORDS } from "@mailwoman/codex/labels/postcode/documented-forms"
import { walkNodes, type AddressNode, type AddressTree } from "@mailwoman/core/decoder"
import type {
	FieldCorrection,
	GeocodeResult,
	StandardizationBasis,
	StandardizedProjectionIssue,
} from "@mailwoman/core/geocode"
import type {
	AddressLifecycleStatus,
	AddressPointRecord,
	NumberMatchKind,
	PostcodeMatchKind,
	StreetMatchKind,
} from "@mailwoman/core/resolver"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { canonicalStreetKey } from "@mailwoman/resolver-wof-sqlite/labels/street/canonical"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
	streetKeyRulesOf,
	streetKeyVariants,
	stripArrondissement,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"

/**
 * Subset of `node.metadata.address_point` read during standardized projection.
 */
export interface AddressPointMetadataView {
	record?: AddressPointRecord
	number_match?: NumberMatchKind
	street_match?: StreetMatchKind
	unit_matched?: boolean
	postcode_match?: PostcodeMatchKind
	neighbor_suburb?: boolean
	matched_status?: AddressLifecycleStatus
	current_street?: string
}

const FALLBACK_ORDERED_TAGS: ReadonlySet<ComponentTag> = new Set([
	"attention",
	"venue",
	"po_box",
	"house_number",
	"street_prefix",
	"street_prefix_particle",
	"street",
	"street_suffix",
	"unit",
	"prefecture",
	"municipality",
	"district",
	"block",
	"sub_block",
	"building_number",
	"building_name",
	"locality_unit",
	"dependent_locality",
	"locality",
	"subregion",
	"region",
	"postcode",
	"cedex",
	"country",
])

/**
 * Shortest bare place key kept after stripping a municipal legal-form word.
 * Prevents short ambiguous fragments from colliding.
 */
const MIN_BARE_MUNICIPAL_LENGTH = 3

const MUNICIPAL_LEADING_FORM = /^(?:city|town|village|borough|township|municipality|commune)\s+(?:of|de|d')\s+/u
const MUNICIPAL_TRAILING_FORM = /\s+(?:city|town|village|borough|township|municipality)$/u

/**
 * Formats populated components into fallback lines when a country has no postal layout
 * or omits every populated component (such as region-only or parish-only inputs).
 */
export function fallbackFormatComponents(components: ComponentDict): {
	lines: string[]
	formatted: string
	singleLine: string
} {
	const line1 = [
		components.house_number,
		components.street_prefix,
		components.street_prefix_particle,
		components.street,
		components.street_suffix,
		components.unit,
	]
		.filter((part): part is string => Boolean(part?.trim()))
		.join(" ")

	const blockAdminLine = [
		components.prefecture,
		components.municipality,
		components.district,
		components.block,
		components.sub_block,
		components.building_number,
		components.building_name,
		components.locality_unit,
	]
		.filter((part): part is string => Boolean(part?.trim()))
		.join(" ")

	const line2 = [
		components.dependent_locality,
		components.locality,
		components.subregion,
		components.region,
		components.postcode,
		components.cedex,
	]
		.filter((part): part is string => Boolean(part?.trim()))
		.join(" ")

	const extras: string[] = []

	for (const [key, value] of Object.entries(components)) {
		const trimmed = value?.trim()

		if (!trimmed || FALLBACK_ORDERED_TAGS.has(key as ComponentTag)) continue

		extras.push(trimmed)
	}

	const lines = [
		components.attention,
		components.venue,
		components.po_box,
		line1,
		blockAdminLine,
		line2,
		...extras,
		components.country,
	].filter((line): line is string => Boolean(line?.trim()))

	return {
		lines,
		formatted: lines.join("\n"),
		singleLine: lines.join(" "),
	}
}

/**
 * Runs postal standardization for `country` and falls back to {@linkcode fallbackFormatComponents}
 * whenever the selected layout produces no rendered lines.
 */
export function runStandardization(
	components: ComponentDict,
	country: string,
	standard: PostalStandard
): {
	components: ComponentDict
	lines: string[]
	formatted: string
	singleLine: string
	resolvedStandard: PostalStandard
	changes: readonly { field: ComponentTag; before: string; after: string; reason: string }[]
	issues: StandardizedProjectionIssue[]
} {
	if (!country) {
		const fallback = fallbackFormatComponents(components)

		return {
			components: { ...components },
			lines: fallback.lines,
			formatted: fallback.formatted,
			singleLine: fallback.singleLine,
			resolvedStandard: standard,
			changes: [],
			issues: [],
		}
	}

	const multi = standardizeComponents(components, country, { standard })
	const single = standardizeComponents(components, country, { standard, singleLine: true })

	if (!multi.formatted.trim()) {
		const fallback = fallbackFormatComponents(multi.components)

		return {
			components: multi.components,
			lines: fallback.lines,
			formatted: fallback.formatted,
			singleLine: fallback.singleLine,
			resolvedStandard: multi.resolvedStandard,
			changes: multi.changes,
			issues: multi.issues.map((issue) => ({ ...issue })),
		}
	}

	return {
		components: multi.components,
		lines: [...multi.lines],
		formatted: multi.formatted,
		singleLine: single.formatted || multi.lines.join(" "),
		resolvedStandard: multi.resolvedStandard,
		changes: multi.changes,
		issues: multi.issues.map((issue) => ({ ...issue })),
	}
}

function bareMunicipalKey(key: string): string {
	const withoutLeading = key.replace(MUNICIPAL_LEADING_FORM, "").trim()
	const withoutTrailing = withoutLeading.replace(MUNICIPAL_TRAILING_FORM, "").trim()

	return withoutTrailing.length >= MIN_BARE_MUNICIPAL_LENGTH ? withoutTrailing : key
}

/**
 * Reports whether `inputLocality` matches an attested locality name on `apRecord`.
 *
 * Includes arrondissement base-city equivalence and bare municipal-form equivalence.
 */
export function localityMatchesRecordNames(
	inputLocality: string,
	apRecord: AddressPointRecord,
	country: string
): boolean {
	const inputKey = normalizeLocalityForKey(inputLocality)

	if (!inputKey) return false

	const rules = streetKeyRulesOf(streetLocaleForCountry(country))
	const inputBase = rules.arrondissementAtBaseCity ? stripArrondissement(inputKey) : inputKey
	const inputBare = bareMunicipalKey(inputBase)

	const candidates: string[] = []

	if (apRecord.locality?.trim()) {
		candidates.push(apRecord.locality.trim())
	}

	for (const entry of apRecord.names) {
		if ((entry.level === "locality" || entry.level === "dependent_locality") && entry.value.trim()) {
			candidates.push(entry.value.trim())
		}
	}

	for (const candidate of candidates) {
		const candidateKey = normalizeLocalityForKey(candidate)

		if (!candidateKey) continue

		const candidateBase = rules.arrondissementAtBaseCity ? stripArrondissement(candidateKey) : candidateKey

		if (candidateKey === inputKey || candidateBase === inputBase) return true

		if (bareMunicipalKey(candidateBase) === inputBare) return true
	}

	return false
}

/**
 * Reports whether the winning `locality` node in `tree` was recovered via typo-tolerant
 * fuzzy lookup rather than an exact primary, native-script, exonym, or alias match.
 */
export function localityWasRecoveredByFuzzy(tree: AddressTree, result: GeocodeResult): boolean {
	const winningLocality = result.hierarchy.find(
		(entry) => entry.tag === "locality" && entry.in_winner_lineage !== false
	)

	let matchedNode: AddressNode | null = null

	for (const node of walkNodes(tree.roots)) {
		if (node.tag !== "locality") continue

		if (winningLocality?.placeID && node.placeID === winningLocality.placeID) {
			matchedNode = node

			break
		}

		if (!matchedNode && node.placeID) {
			matchedNode = node
		}
	}

	if (!matchedNode?.metadata) return false

	if (matchedNode.metadata["resolver_fuzzy_match"] === true) return true

	return matchedNode.metadata["resolver_exact_match"] === false && !matchedNode.metadata["resolver_matched_alias"]
}

function normalizePostcodeForSemanticDiff(country: string, raw: string): string {
	const upperCountry = country.trim().toUpperCase()
	let value = raw.trim().toUpperCase()

	const documented = POSTCODE_PREFIX_RECORDS[upperCountry]

	if (documented) {
		for (const form of documented.forms) {
			const prefix = form.prefix.trim().toUpperCase()

			if (prefix && value.startsWith(prefix)) {
				value = value.slice(prefix.length).trim()

				break
			}
		}
	}

	if (upperCountry.length === 2) {
		const isoPrefix = new RegExp(`^${upperCountry}(?:-|\\s+)(?=[0-9A-Z])`, "u")

		value = value.replace(isoPrefix, "")
	}

	value = value.replace(/^[A-Z]{1,2}-(?=\d)/u, "")

	const keyed = addressPostcodeKey(upperCountry, value) ?? value

	return keyed.replaceAll(/[\s-]+/gu, "")
}

/**
 * Reports whether `inputValue` and `canonicalValue` differ semantically for `field`.
 *
 * Separates register edits from casing, spacing, prefix, and abbreviation diffs.
 */
export function fieldsSemanticallyDiffer(
	field: ComponentTag,
	inputValue: string,
	canonicalValue: string,
	country: string,
	apMeta: AddressPointMetadataView | null
): boolean {
	if (inputValue === canonicalValue) return false

	switch (field) {
		case "street": {
			if (apMeta?.current_street) return true

			if (
				apMeta?.street_match === "fuzzy-edit1" ||
				apMeta?.street_match === "bare-core" ||
				apMeta?.street_match === "directional-relaxed"
			) {
				return true
			}

			const locale = streetLocaleForCountry(country)
			const leftKey = normalizeStreetForKeyLocale(inputValue, locale)
			const rightKey = normalizeStreetForKeyLocale(canonicalValue, locale)

			if (leftKey && rightKey && leftKey === rightKey) return false

			if (apMeta?.street_match === "respelled") {
				const leftVariants = new Set(streetKeyVariants(inputValue, locale))

				if (streetKeyVariants(canonicalValue, locale).some((variant) => leftVariants.has(variant))) {
					return false
				}
			}

			if (apMeta?.street_match === "canonical-alias") {
				const leftCanon = canonicalStreetKey(inputValue, locale).key
				const rightCanon = canonicalStreetKey(canonicalValue, locale).key

				if (leftCanon && rightCanon && leftCanon === rightCanon) return false

				return true
			}

			return Boolean(leftKey && rightKey && leftKey !== rightKey)
		}

		case "locality":
		case "dependent_locality": {
			const leftKey = normalizeLocalityForKey(inputValue)
			const rightKey = normalizeLocalityForKey(canonicalValue)

			return leftKey !== rightKey
		}

		case "postcode": {
			const leftKey = normalizePostcodeForSemanticDiff(country, inputValue)
			const rightKey = normalizePostcodeForSemanticDiff(country, canonicalValue)

			if (leftKey && rightKey) return leftKey !== rightKey

			return inputValue.trim().toLowerCase() !== canonicalValue.trim().toLowerCase()
		}

		case "region":
		case "country":
			return inputValue.trim().toLowerCase() !== canonicalValue.trim().toLowerCase()

		case "house_number":
			return (
				apMeta?.number_match === "respelled" && inputValue.trim().toLowerCase() !== canonicalValue.trim().toLowerCase()
			)

		default:
			return inputValue.trim().toLowerCase() !== canonicalValue.trim().toLowerCase()
	}
}

/**
 * Selects the structured correction kind and reason code for a modified or enriched field.
 */
export function correctionReasonFor(
	field: ComponentTag,
	wasAbsent: boolean,
	basis: StandardizationBasis,
	apMeta: AddressPointMetadataView | null
): { kind: FieldCorrection["kind"]; reason: string } {
	if (wasAbsent) {
		return {
			kind: "enrichment",
			reason: basis === "address_point" ? `register_${field}_enrichment` : `${basis}_${field}_enrichment`,
		}
	}

	if (field === "street") {
		if (apMeta?.current_street) {
			return { kind: "alias", reason: "street_alias_superseded" }
		}

		if (apMeta?.street_match === "fuzzy-edit1") return { kind: "semantic", reason: "street_fuzzy_edit1" }

		if (apMeta?.street_match === "bare-core") return { kind: "semantic", reason: "street_bare_core" }

		if (apMeta?.street_match === "directional-relaxed")
			return { kind: "semantic", reason: "street_directional_relaxed" }

		if (apMeta?.street_match === "canonical-alias") return { kind: "semantic", reason: "street_canonical_alias" }

		return { kind: "semantic", reason: "register_street_correction" }
	}

	if (field === "postcode") {
		if (apMeta?.postcode_match === "edit1") return { kind: "semantic", reason: "postcode_edit1_recovered" }

		if (apMeta?.postcode_match === "unfollowed") return { kind: "semantic", reason: "postcode_unfollowed" }

		return { kind: "semantic", reason: "register_postcode_correction" }
	}

	if (field === "locality" || field === "dependent_locality") {
		if (apMeta?.neighbor_suburb) return { kind: "semantic", reason: "locality_neighbor_suburb" }

		return {
			kind: "semantic",
			reason: basis === "address_point" ? "register_locality_correction" : "gazetteer_locality_correction",
		}
	}

	if (field === "house_number" && apMeta?.number_match === "respelled") {
		return { kind: "semantic", reason: "house_number_respelled" }
	}

	return { kind: "semantic", reason: `${basis}_${field}_correction` }
}
