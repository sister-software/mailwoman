// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Projects canonical register records and gazetteer hierarchy into {@link StandardizedAddressProjection}.
 *
 * Keeps top-level parsed fields verbatim and separates formatting rewrites from semantic register edits.
 */

import { formatAddress } from "@mailwoman/codex/address/format"
import type { ComponentDict } from "@mailwoman/codex/address/render"
import { PostalStandard, standardizeComponents } from "@mailwoman/codex/address/standardize"
import type { ComponentTag } from "@mailwoman/codex/component"
import { walkNodes, type AddressNode, type AddressTree } from "@mailwoman/core/decoder"
import {
	type FieldCorrection,
	type FieldProvenanceKind,
	type FormattingChange,
	type GeocodeResult,
	isOpenStreetMapSource,
	StandardizationAction,
	type StandardizationBasis,
	type StandardizedAddressProjection,
	type StandardizedProjectionIssue,
	type StandardizedRecordSource,
} from "@mailwoman/core/geocode"
import type {
	AddressLifecycleStatus,
	AddressPointRecord,
	NumberMatchKind,
	PostcodeMatchKind,
	StreetMatchKind,
} from "@mailwoman/core/resolver"
import { LicenseObligation, summarizeLicense } from "@mailwoman/license/obligations"
import { assertOSMStandardizationAccepted } from "@mailwoman/license/refusals"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"

/**
 * Options controlling {@link buildStandardizedProjection}.
 *
 * @public
 */
export interface StandardizedProjectionOptions {
	/**
	 * Postal standardization profile (`national`, `usps-pub28`, `afnor-nf-z-10-011`, `din-5008`, `upu-s42`).
	 *
	 * @defaultValue `"national"`
	 */
	standard?: PostalStandard
	/**
	 * Whether OpenStreetMap or share-alike records may authorize register corrections.
	 *
	 * Defaults to `false`, degrading OSM records to `input_only` and `ABSTAIN` with zero OSM leakage.
	 *
	 * @defaultValue `false`
	 */
	allowOSMStandardization?: boolean
	/**
	 * Optional ISO 3166-1 alpha-2 country hint used when the resolved result lacks `countryCode`.
	 */
	country?: string | null
}

interface AddressPointMetadataView {
	record?: AddressPointRecord
	number_match?: NumberMatchKind
	street_match?: StreetMatchKind
	unit_matched?: boolean
	postcode_match?: PostcodeMatchKind
	neighbor_suburb?: boolean
	matched_status?: AddressLifecycleStatus
	current_street?: string
}

const STREET_SUBPART_TAGS: ReadonlySet<ComponentTag> = new Set([
	"street_prefix",
	"street_prefix_particle",
	"street_suffix",
])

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

function extractAddressPointMetadata(tree: AddressTree): AddressPointMetadataView | null {
	for (const node of walkNodes(tree.roots)) {
		if (node.metadata?.["resolution_tier"] === "address_point" && node.metadata?.["address_point"] != null) {
			return node.metadata["address_point"] as AddressPointMetadataView
		}
	}

	return null
}

function buildInputComponentDict(result: GeocodeResult, collapseStreetParts: boolean): ComponentDict {
	const dict: ComponentDict = {}

	for (const [key, value] of Object.entries(result.components)) {
		const trimmed = value?.trim()

		if (!trimmed) continue

		const tag = key as ComponentTag

		if (collapseStreetParts && STREET_SUBPART_TAGS.has(tag)) continue

		dict[tag] = trimmed
	}

	if (collapseStreetParts && result.street?.trim()) {
		dict.street = result.street.trim()
	}

	return dict
}

function fallbackFormatComponents(components: ComponentDict): {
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

	const line2 = [components.dependent_locality, components.locality, components.region, components.postcode]
		.filter((part): part is string => Boolean(part?.trim()))
		.join(" ")

	const lines = [components.venue, line1, line2, components.country].filter((line): line is string =>
		Boolean(line?.trim())
	)

	return {
		lines,
		formatted: lines.join("\n"),
		singleLine: lines.join(" "),
	}
}

function runStandardization(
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

	return {
		components: multi.components,
		lines: [...multi.lines],
		formatted: multi.formatted,
		singleLine: single.formatted,
		resolvedStandard: multi.resolvedStandard,
		changes: multi.changes,
		issues: multi.issues.map((issue) => ({ ...issue })),
	}
}

function fieldsSemanticallyDiffer(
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

			const locale = streetLocaleForCountry(country)
			const leftKey = normalizeStreetForKeyLocale(inputValue, locale)
			const rightKey = normalizeStreetForKeyLocale(canonicalValue, locale)

			if (leftKey && rightKey && leftKey !== rightKey) return true

			return (
				apMeta?.street_match === "fuzzy-edit1" ||
				apMeta?.street_match === "bare-core" ||
				apMeta?.street_match === "directional-relaxed" ||
				apMeta?.street_match === "canonical-alias"
			)
		}

		case "locality":
		case "dependent_locality": {
			const leftKey = normalizeLocalityForKey(inputValue)
			const rightKey = normalizeLocalityForKey(canonicalValue)

			return leftKey !== rightKey
		}

		case "postcode": {
			const leftKey = addressPostcodeKey(country, inputValue)
			const rightKey = addressPostcodeKey(country, canonicalValue)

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

function correctionReasonFor(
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

function buildInputOnlyProjection(
	result: GeocodeResult,
	country: string,
	requestedStandard: PostalStandard,
	extraIssues: readonly StandardizedProjectionIssue[]
): StandardizedAddressProjection {
	const inputDict = buildInputComponentDict(result, false)
	const std = runStandardization(inputDict, country, requestedStandard)
	const provenance: Partial<Record<ComponentTag, FieldProvenanceKind>> = {}
	const formattingChanges: FormattingChange[] = []
	const formattedFields = new Set<ComponentTag>()

	for (const change of std.changes) {
		formattingChanges.push({
			field: change.field,
			from: change.before,
			to: change.after,
			reason: change.reason,
		})

		formattedFields.add(change.field)
	}

	for (const tag of Object.keys(std.components) as ComponentTag[]) {
		provenance[tag] = formattedFields.has(tag) ? "formatted" : "input"
	}

	return {
		action: StandardizationAction.Abstain,
		basis: "input_only",
		components: std.components,
		formatted: std.formatted,
		single_line: std.singleLine,
		lines: std.lines,
		standard: std.resolvedStandard,
		field_provenance: provenance,
		corrections: [],
		formatting_changes: formattingChanges,
		issues: [...std.issues, ...extraIssues],
		source_text_disagreement: false,
		record_source: null,
	}
}

function hasDisallowedOSMBacking(result: GeocodeResult, apRecord: AddressPointRecord | null): boolean {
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

interface CorrectionStamp {
	source: string
	license: string
	obligations: LicenseObligation[]
	sourceRecordID: string | null
}

interface ResolvedBackingEvidence {
	basis: StandardizationBasis
	recordSource: StandardizedRecordSource
	correctionStamp: CorrectionStamp
}

function resolveBackingEvidence(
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

interface CanonicalEvidenceState {
	canonicalDict: ComponentDict
	projectionIssues: StandardizedProjectionIssue[]
	houseNumberBaseFallback: boolean
	unitUnverified: boolean
	unitVerified: boolean
}

function applyBackingEvidence(
	result: GeocodeResult,
	inputDict: ComponentDict,
	basis: StandardizationBasis,
	apMeta: AddressPointMetadataView | null,
	apRecord: AddressPointRecord | null,
	sourceTextDisagreement: boolean
): CanonicalEvidenceState {
	const canonicalDict: ComponentDict = { ...inputDict }
	const projectionIssues: StandardizedProjectionIssue[] = []
	let houseNumberBaseFallback = false
	let unitUnverified = false
	let unitVerified = false

	if (sourceTextDisagreement) {
		projectionIssues.push({
			code: "source_text_disagreement",
			message:
				"Multiple sources under the matched address key disagree on canonical street, locality, or postcode text.",
		})
	}

	if (basis === "address_point" && apRecord) {
		const canonicalStreet = apMeta?.current_street || apRecord.supersededBy || apRecord.streetRaw

		if (canonicalStreet?.trim()) {
			delete canonicalDict.street_prefix
			delete canonicalDict.street_prefix_particle
			delete canonicalDict.street_suffix
			canonicalDict.street = canonicalStreet.trim()
		}

		const statedNumber = result.house_number?.trim() || inputDict.house_number?.trim() || null

		if (apMeta?.number_match === "base" && statedNumber) {
			canonicalDict.house_number = statedNumber
			houseNumberBaseFallback = true

			projectionIssues.push({
				code: "house_number_suffix_unverified",
				field: "house_number",
				message: `Only base house number "${apRecord.number}" matched; caller value "${statedNumber}" was preserved unverified.`,
			})
		} else if (apRecord.number?.trim()) {
			canonicalDict.house_number = apRecord.number.trim()
		}

		const statedUnit = result.unit?.trim() || inputDict.unit?.trim() || null

		if (statedUnit) {
			if (apMeta?.unit_matched === true) {
				canonicalDict.unit = apRecord.unit?.trim() || statedUnit
				unitVerified = true
			} else {
				canonicalDict.unit = statedUnit
				unitUnverified = true

				projectionIssues.push({
					code: "unverified_unit",
					field: "unit",
					message: `Stated unit "${statedUnit}" was not verified by the matched base-building record.`,
				})
			}
		}

		const resolvedLocalityName =
			apRecord.locality?.trim() ||
			result.hierarchy.find((entry) => entry.tag === "locality" && entry.in_winner_lineage !== false)?.name?.trim() ||
			null

		if (resolvedLocalityName) {
			canonicalDict.locality = resolvedLocalityName
		}

		if (apRecord.dependentLocality?.trim() && inputDict.dependent_locality) {
			canonicalDict.dependent_locality = apRecord.dependentLocality.trim()
		}

		if (apRecord.region?.trim()) {
			canonicalDict.region = apRecord.region.trim()
		}

		if (apRecord.postcode?.trim()) {
			canonicalDict.postcode = apRecord.postcode.trim()
		}
	} else if (basis === "admin" || basis === "street") {
		const resolvedLocality = result.hierarchy.find(
			(entry) => entry.tag === "locality" && entry.in_winner_lineage !== false && entry.name.trim()
		)

		if (resolvedLocality && inputDict.locality) {
			canonicalDict.locality = resolvedLocality.name.trim()
		}
	}

	return { canonicalDict, projectionIssues, houseNumberBaseFallback, unitUnverified, unitVerified }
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

function diffStandardizedFields(params: {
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
			stdInputVal != null && fieldsSemanticallyDiffer(tag, stdInputVal, stdCanonVal, country, apMeta)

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
				tag === "house_number" ||
				tag === "locality" ||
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

/**
 * Builds an additive {@link StandardizedAddressProjection} from a resolved tree and verbatim result.
 *
 * Keeps top-level parsed fields verbatim, separates formatting rewrites from semantic edits,
 * preserves house-number suffixes on base matches, and never verifies missing units on base hits.
 *
 * @public
 */
export function buildStandardizedProjection(
	result: GeocodeResult,
	tree: AddressTree,
	options: StandardizedProjectionOptions = {}
): StandardizedAddressProjection {
	const requestedStandard = options.standard ?? PostalStandard.National
	const allowOSMStandardization = options.allowOSMStandardization === true
	const country = (result.countryCode ?? options.country ?? "").trim().toUpperCase()

	const hasRefusalMarker = result.intent_markers.some(
		(marker) => marker.code === "non_address_input" || marker.code === "grid_reference_withheld"
	)

	if (result.lat == null || result.lon == null || result.kind === "grid_reference" || hasRefusalMarker) {
		return buildInputOnlyProjection(result, country, requestedStandard, [])
	}

	const apMeta = result.resolution_tier === "address_point" ? extractAddressPointMetadata(tree) : null
	const apRecord = apMeta?.record ?? null

	if (!allowOSMStandardization && hasDisallowedOSMBacking(result, apRecord)) {
		return buildInputOnlyProjection(result, country, requestedStandard, [
			{
				code: "osm_standardization_disallowed",
				message:
					"Backing record is sourced from OpenStreetMap (ODbL-1.0); set allow_osm_standardization: true to enable OSM-assisted standardization.",
			},
		])
	}

	const { basis, recordSource, correctionStamp } = resolveBackingEvidence(result, apMeta, apRecord)
	const collapseStreet = basis === "address_point" && apRecord != null
	const inputDict = buildInputComponentDict(result, collapseStreet)
	const sourceTextDisagreement = Boolean(apRecord?.sourceTextDisagreement)

	const { canonicalDict, projectionIssues, houseNumberBaseFallback, unitUnverified, unitVerified } =
		applyBackingEvidence(result, inputDict, basis, apMeta, apRecord, sourceTextDisagreement)

	const stdInput = runStandardization(inputDict, country, requestedStandard)
	const stdCanonical = runStandardization(canonicalDict, country, requestedStandard)

	const { corrections, formattingChanges, provenance } = diffStandardizedFields({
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
	})

	const statedStreetPremise = Boolean(
		(result.house_number || inputDict.house_number) && (result.street || inputDict.street)
	)

	const hasUnfollowedConflict = Boolean(
		result.unfollowed_components?.some(
			(entry) => entry.reason === "postcode_move_refused" || entry.reason === "rooftop_outside_locality"
		)
	)

	const needsConfirm =
		sourceTextDisagreement ||
		unitUnverified ||
		houseNumberBaseFallback ||
		Boolean(apMeta?.neighbor_suburb) ||
		hasUnfollowedConflict ||
		(statedStreetPremise && basis !== "address_point")

	const action: StandardizationAction = needsConfirm
		? StandardizationAction.Confirm
		: corrections.length
			? StandardizationAction.Fix
			: StandardizationAction.Accept

	return {
		action,
		basis,
		components: stdCanonical.components,
		formatted: stdCanonical.formatted,
		single_line: stdCanonical.singleLine,
		lines: stdCanonical.lines,
		standard: stdCanonical.resolvedStandard,
		field_provenance: provenance,
		corrections,
		formatting_changes: formattingChanges,
		issues: [...stdCanonical.issues, ...projectionIssues],
		source_text_disagreement: sourceTextDisagreement,
		record_source: recordSource,
	}
}

/**
 * Attaches {@link GeocodeResult.standardized} in place when `includeStandardized` is enabled.
 */
export function attachStandardizedProjection(
	result: GeocodeResult,
	tree: AddressTree,
	options?: {
		includeStandardized?: boolean
		postalStandard?: PostalStandard
		allowOSMStandardization?: boolean
		country?: string | null
		defaultCountry?: { country?: string } | null
	}
): void {
	if (!options?.includeStandardized) return

	const country = options.country ?? options.defaultCountry?.country ?? null

	result.standardized = buildStandardizedProjection(result, tree, {
		...(options.postalStandard ? { standard: options.postalStandard } : {}),
		...(options.allowOSMStandardization ? { allowOSMStandardization: true } : {}),
		...(country ? { country } : {}),
	})
}

/**
 * Builds an {@link AddressTree} directly from caller-segmented components without re-tokenizing them.
 *
 * @public
 */
export function buildTreeFromComponents(components: ComponentDict, rawInput: string): AddressTree {
	const roots: AddressNode[] = []
	let offset = 0

	const makeNode = (tag: ComponentTag, value: string, children: AddressNode[] = []): AddressNode => {
		const trimmed = value.trim()
		const start = offset
		const end = start + trimmed.length

		offset = end + 1

		return {
			tag,
			value: trimmed,
			start,
			end,
			confidence: 1,
			children,
		}
	}

	const streetChildren: AddressNode[] = []

	for (const childTag of ["house_number", "street_prefix", "street_prefix_particle"] as const) {
		const value = components[childTag]?.trim()

		if (value) {
			streetChildren.push(makeNode(childTag, value))
		}
	}

	if (components.street?.trim()) {
		const streetNode = makeNode("street", components.street.trim())
		const suffix = components.street_suffix?.trim()

		if (suffix) {
			streetChildren.push(makeNode("street_suffix", suffix))
		}

		streetNode.children = streetChildren
		roots.push(streetNode)
	} else {
		const suffix = components.street_suffix?.trim()

		if (suffix) {
			streetChildren.push(makeNode("street_suffix", suffix))
		}

		roots.push(...streetChildren)
	}

	const handled = new Set<ComponentTag>([
		"street",
		"house_number",
		"street_prefix",
		"street_prefix_particle",
		"street_suffix",
	])

	for (const [key, value] of Object.entries(components)) {
		const tag = key as ComponentTag

		if (handled.has(tag) || !value?.trim()) continue

		roots.push(makeNode(tag, value.trim()))
	}

	return { raw: rawInput, roots }
}

/**
 * Enforces `MAILWOMAN_DATA_POLICY` for `allowOSMStandardization: true` requests in Node and Workers.
 *
 * @throws When `allowOSMStandardization` is true and `dataPolicy` declines share-alike obligations.
 * @public
 */
export function validateStandardizationPolicy(allowOSMStandardization: boolean, dataPolicy?: string | null): void {
	assertOSMStandardizationAccepted(allowOSMStandardization, dataPolicy)
}

/**
 * Renders a structured component dictionary into a human-readable raw address string
 * for `POST /standardize` responses and fallback geocode inputs.
 *
 * @public
 */
export function renderComponentInput(components: ComponentDict, country?: string | null): string {
	const code = country?.trim().toUpperCase() ?? ""
	const formatted = code ? formatAddress(components, code, { singleLine: false }).trim() : ""

	if (formatted) return formatted

	return Object.values(components)
		.filter((value): value is string => typeof value === "string" && value.trim().length > 0)
		.join(" ")
}
