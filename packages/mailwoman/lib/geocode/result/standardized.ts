// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Projects canonical register records and gazetteer hierarchy into {@link StandardizedAddressProjection}.
 *
 * Keeps top-level parsed fields verbatim and separates formatting rewrites from semantic register edits.
 */

import { formatAddress } from "@mailwoman/codex/address/format"
import type { ComponentDict } from "@mailwoman/codex/address/render"
import { PostalStandard } from "@mailwoman/codex/address/standardize"
import type { ComponentTag } from "@mailwoman/codex/component"
import { walkNodes, type AddressNode, type AddressTree } from "@mailwoman/core/decoder"
import {
	ComponentMatchGrade,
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
import type { AddressPointRecord, WorkBudgetTracker } from "@mailwoman/core/resolver"
import { LicenseObligation, summarizeLicense } from "@mailwoman/license/obligations"
import { assertOSMStandardizationAccepted } from "@mailwoman/license/refusals"

import {
	type CorrectionStamp,
	deriveComponentMatchGrades,
	diffStandardizedFields,
} from "#geocode/result/standardized/grades"
import {
	type AddressPointMetadataView,
	isEvidencedLocalityTypo,
	isEvidencedStreetRecovery,
	localityMatchesRecordNames,
	localityWasRecoveredByFuzzy,
	runStandardization,
} from "#geocode/result/standardized/matching"
import {
	buildDisputedCoordinateProjection,
	buildIncompleteBudgetProjection,
	buildRankerVetoedProjection,
	buildStandardizedSuggestions,
	buildUnfollowedPostcodeProjection,
	type StandardizedRankerDecision,
} from "#geocode/result/standardized/suggestions"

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
	 * Suppresses OpenStreetMap-sourced suggestions even if candidates have OSM IDs.
	 *
	 * @defaultValue `false`
	 */
	excludeOSMSources?: boolean
	/**
	 * Optional ISO 3166-1 alpha-2 country hint used when the resolved result lacks `countryCode`.
	 */
	country?: string | null
	/**
	 * Optional calibrated GBDT ranker decision authorizing or vetoing deterministic `FIX` mutations.
	 */
	rankerDecision?: StandardizedRankerDecision | null
	/**
	 * True when the work budget stopped lookup or recovery reads early.
	 *
	 * Refuses automatic `FIX` and downgrades to non-mutating `CONFIRM` with `incomplete_work_budget`.
	 */
	budgetTruncated?: boolean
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

function buildInputOnlyProjection(
	result: GeocodeResult,
	country: string,
	requestedStandard: PostalStandard,
	extraIssues: readonly StandardizedProjectionIssue[],
	suggestionContext?: {
		readonly allowOSM: boolean
		readonly rankerDecision?: StandardizedRankerDecision | null
	}
): StandardizedAddressProjection {
	const inputDict = buildInputComponentDict(result, false)
	const std = runStandardization(inputDict, country, requestedStandard)
	const provenance: Partial<Record<ComponentTag, FieldProvenanceKind>> = {}
	const componentMatchGrades: Partial<Record<ComponentTag, ComponentMatchGrade>> = {}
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
		componentMatchGrades[tag] = ComponentMatchGrade.Unmatched
	}

	const suggestions = buildStandardizedSuggestions({
		result,
		action: StandardizationAction.Abstain,
		inputDict,
		country,
		requestedStandard,
		allowOSM: suggestionContext?.allowOSM ?? false,
		rankerDecision: suggestionContext?.rankerDecision ?? null,
	})

	return {
		action: StandardizationAction.Abstain,
		basis: "input_only",
		components: std.components,
		formatted: std.formatted,
		single_line: std.singleLine,
		lines: std.lines,
		standard: std.resolvedStandard,
		field_provenance: provenance,
		componentMatchGrades,
		corrections: [],
		formatting_changes: formattingChanges,
		issues: [...std.issues, ...extraIssues],
		source_text_disagreement: false,
		record_source: null,
		...(suggestions.length ? { suggestions } : {}),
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

function applyBackingEvidence(params: {
	result: GeocodeResult
	tree: AddressTree
	inputDict: ComponentDict
	basis: StandardizationBasis
	apMeta: AddressPointMetadataView | null
	apRecord: AddressPointRecord | null
	sourceTextDisagreement: boolean
	disputed: boolean
	country: string
}): CanonicalEvidenceState {
	const { result, tree, inputDict, basis, apMeta, apRecord, sourceTextDisagreement, disputed, country } = params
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

	if (disputed) {
		projectionIssues.push({
			code: "disputed_source_coordinates",
			message:
				"Multiple sources for the matched address disagree on coordinates; automatic FIX was downgraded to CONFIRM.",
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
			canonicalDict.unit = statedUnit

			if (apMeta?.unit_matched === true) {
				unitVerified = true
			} else {
				unitUnverified = true

				projectionIssues.push({
					code: "unverified_unit",
					field: "unit",
					message: `Stated unit "${statedUnit}" was not verified by the matched base-building record.`,
				})
			}
		}

		const resolvedLocalityName =
			result.hierarchy.find((entry) => entry.tag === "locality" && entry.in_winner_lineage !== false)?.name?.trim() ||
			null

		if (!inputDict.locality) {
			const enrichedLocality = apRecord.locality?.trim() || resolvedLocalityName

			if (enrichedLocality) {
				canonicalDict.locality = enrichedLocality
			}
		} else if (apRecord.locality?.trim()) {
			const matchesRecord =
				!apMeta?.neighbor_suburb && localityMatchesRecordNames(inputDict.locality, apRecord, country)

			if (!matchesRecord) {
				canonicalDict.locality = apRecord.locality.trim()
			}
		} else if (resolvedLocalityName && localityWasRecoveredByFuzzy(tree, result)) {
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

		if (resolvedLocality && inputDict.locality && localityWasRecoveredByFuzzy(tree, result)) {
			canonicalDict.locality = resolvedLocality.name.trim()
		}
	}

	return { canonicalDict, projectionIssues, houseNumberBaseFallback, unitUnverified, unitVerified }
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
	const allowOSMStandardization = options.allowOSMStandardization === true && options.excludeOSMSources !== true
	const country = (result.countryCode ?? options.country ?? "").trim().toUpperCase()
	const rankerDecision = options.rankerDecision ?? null

	const budgetTruncated = Boolean(
		options.budgetTruncated ||
		result.diagnostics?.budget_truncated ||
		result.diagnostics?.work_budget_usage?.budgetTruncated
	)

	const hasRefusalMarker = result.intent_markers.some(
		(marker) => marker.code === "non_address_input" || marker.code === "grid_reference_withheld"
	)

	if (result.lat == null || result.lon == null || result.kind === "grid_reference" || hasRefusalMarker) {
		return buildInputOnlyProjection(result, country, requestedStandard, [], {
			allowOSM: allowOSMStandardization,
			rankerDecision: hasRefusalMarker || result.kind === "grid_reference" ? null : rankerDecision,
		})
	}

	const apMeta = result.resolution_tier === "address_point" ? extractAddressPointMetadata(tree) : null
	const apRecord = apMeta?.record ?? null

	if (!allowOSMStandardization && hasDisallowedOSMBacking(result, apRecord)) {
		return buildInputOnlyProjection(
			result,
			country,
			requestedStandard,
			[
				{
					code: "osm_standardization_disallowed",
					message:
						"Backing record is sourced from OpenStreetMap (ODbL-1.0); set allow_osm_standardization: true to enable OSM-assisted standardization.",
				},
			],
			{ allowOSM: false, rankerDecision }
		)
	}

	const { basis, recordSource, correctionStamp } = resolveBackingEvidence(result, apMeta, apRecord)
	const collapseStreet = basis === "address_point" && apRecord != null
	const inputDict = buildInputComponentDict(result, collapseStreet)
	const sourceTextDisagreement = Boolean(apRecord?.sourceTextDisagreement)
	const disputed = Boolean(result.disputed || result.rooftop?.disputed || apMeta?.disputed || apRecord?.disputed)

	const { canonicalDict, projectionIssues, houseNumberBaseFallback, unitUnverified, unitVerified } =
		applyBackingEvidence({
			result,
			tree,
			inputDict,
			basis,
			apMeta,
			apRecord,
			sourceTextDisagreement,
			disputed,
			country,
		})

	const stdInput = runStandardization(inputDict, country, requestedStandard)
	const stdCanonical = runStandardization(canonicalDict, country, requestedStandard)

	const fallbackLabel = !stdCanonical.formatted.trim()
		? result.hierarchy
				.find((entry) => entry.in_winner_lineage !== false && (entry.value.trim() || entry.name.trim()))
				?.value.trim() ||
			result.hierarchy.find((entry) => entry.in_winner_lineage !== false && entry.name.trim())?.name.trim() ||
			result.input.trim()
		: ""

	const finalLines = stdCanonical.lines.length ? stdCanonical.lines : fallbackLabel ? [fallbackLabel] : []
	const finalFormatted = stdCanonical.formatted.trim() ? stdCanonical.formatted : fallbackLabel
	const finalSingleLine = stdCanonical.singleLine.trim() ? stdCanonical.singleLine : fallbackLabel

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

	const componentMatchGrades = deriveComponentMatchGrades({
		result,
		tree,
		inputDict,
		provenance,
		apMeta,
	})

	const statedStreetPremise = Boolean(
		(result.house_number || inputDict.house_number) && (result.street || inputDict.street)
	)

	const hasUnfollowedConflict = Boolean(
		result.unfollowed_components?.some(
			(entry) => entry.reason === "postcode_move_refused" || entry.reason === "rooftop_outside_locality"
		)
	)

	// Uncorroborated register or admin disagreements emit `CONFIRM` rather than auto-mutating with `FIX`.
	const hasUncorroboratedDisagreement = corrections.some((corr) => {
		if (corr.kind !== "semantic" || corr.from == null || corr.to == null) return false

		if (corr.field === "locality" || corr.field === "dependent_locality") {
			return !isEvidencedLocalityTypo(corr.from, corr.to, basis, tree, result)
		}

		if (corr.field === "postcode") {
			return apMeta?.postcode_match !== "edit1"
		}

		if (corr.field === "street") {
			return !isEvidencedStreetRecovery(corr.from, corr.to, country, apMeta)
		}

		if (corr.field === "house_number") {
			return apMeta?.number_match !== "respelled"
		}

		return true
	})

	const hasUnfollowedPostcodeDisagreement =
		apMeta?.postcode_match === "unfollowed" &&
		corrections.some((corr) => corr.field === "postcode" && corr.kind === "semantic")

	const needsConfirm =
		sourceTextDisagreement ||
		unitUnverified ||
		houseNumberBaseFallback ||
		Boolean(apMeta?.neighbor_suburb) ||
		hasUnfollowedConflict ||
		hasUncorroboratedDisagreement ||
		(statedStreetPremise && basis !== "address_point")

	const deterministicAction: StandardizationAction = needsConfirm
		? StandardizationAction.Confirm
		: corrections.length
			? StandardizationAction.Fix
			: StandardizationAction.Accept

	const rankerMatchesCandidateSpace =
		rankerDecision != null &&
		(basis !== "address_point" ||
			rankerDecision.candidates.some((cand) => cand.placetype === "address_point" || cand.placetype === "street"))

	// Suggest the matched register record in `suggestions[]` without mutating caller components.
	if (hasUnfollowedPostcodeDisagreement) {
		return buildUnfollowedPostcodeProjection({
			result,
			inputDict,
			stdInput,
			stdCanonical,
			finalFormatted,
			finalSingleLine,
			fallbackLabel,
			basis,
			country,
			requestedStandard,
			allowOSMStandardization,
			sourceTextDisagreement,
			disputed,
			componentMatchGrades,
			recordSource,
			projectionIssues,
			registerPostcode: stdCanonical.components.postcode?.trim() ?? apRecord?.postcode?.trim() ?? "",
			rankerDecision: rankerMatchesCandidateSpace ? rankerDecision : null,
		})
	}

	// Downgrade automatic `FIX` to non-mutating `CONFIRM` when work-budget truncation left evidence incomplete.
	if (deterministicAction === StandardizationAction.Fix && budgetTruncated) {
		return buildIncompleteBudgetProjection({
			result,
			inputDict,
			stdInput,
			stdCanonical,
			finalFormatted,
			finalSingleLine,
			fallbackLabel,
			basis,
			country,
			requestedStandard,
			allowOSMStandardization,
			sourceTextDisagreement,
			disputed,
			componentMatchGrades,
			recordSource,
			projectionIssues,
			rankerDecision: rankerMatchesCandidateSpace ? rankerDecision : null,
		})
	}

	// Downgrade automatic `FIX` to non-mutating `CONFIRM` when sources disagree on coordinates.
	if (deterministicAction === StandardizationAction.Fix && disputed) {
		return buildDisputedCoordinateProjection({
			result,
			inputDict,
			stdInput,
			stdCanonical,
			finalFormatted,
			finalSingleLine,
			fallbackLabel,
			basis,
			country,
			requestedStandard,
			allowOSMStandardization,
			sourceTextDisagreement,
			componentMatchGrades,
			recordSource,
			projectionIssues,
			rankerDecision: rankerMatchesCandidateSpace ? rankerDecision : null,
		})
	}

	// Demote deterministic `FIX` to `CONFIRM` when a candidate-space-matched calibrated ranker refuses `FIX`.
	if (
		deterministicAction === StandardizationAction.Fix &&
		rankerMatchesCandidateSpace &&
		rankerDecision.result.action !== "FIX"
	) {
		return buildRankerVetoedProjection({
			result,
			inputDict,
			stdInput,
			stdCanonical,
			finalFormatted,
			finalSingleLine,
			fallbackLabel,
			basis,
			country,
			requestedStandard,
			allowOSMStandardization,
			sourceTextDisagreement,
			disputed,
			componentMatchGrades,
			recordSource,
			projectionIssues,
			rankerDecision,
		})
	}

	if (deterministicAction === StandardizationAction.Confirm && budgetTruncated) {
		projectionIssues.push({
			code: "incomplete_work_budget",
			message: "Work budget stopped candidate lookup or recovery before uniqueness was established.",
		})
	}

	const confirmReason = disputed
		? "disputed_source_coordinates"
		: budgetTruncated
			? "incomplete_work_budget"
			: sourceTextDisagreement
				? "source_text_disagreement"
				: unitUnverified
					? "unverified_unit"
					: houseNumberBaseFallback
						? "house_number_suffix_unverified"
						: hasUncorroboratedDisagreement
							? "uncorroborated_disagreement"
							: "confirm_candidate"

	const suggestions = buildStandardizedSuggestions({
		result,
		action: deterministicAction,
		inputDict,
		country,
		requestedStandard,
		allowOSM: allowOSMStandardization,
		rankerDecision,
		proposed:
			deterministicAction === StandardizationAction.Confirm
				? {
						label: finalSingleLine,
						formatted: finalFormatted,
						components: stdCanonical.components,
						basis,
						reason: confirmReason,
						source: recordSource.source,
					}
				: null,
	})

	return {
		action: deterministicAction,
		basis,
		components: stdCanonical.components,
		formatted: finalFormatted,
		single_line: finalSingleLine,
		lines: finalLines,
		standard: stdCanonical.resolvedStandard,
		field_provenance: provenance,
		componentMatchGrades,
		corrections,
		formatting_changes: formattingChanges,
		issues: [...stdCanonical.issues, ...projectionIssues],
		source_text_disagreement: sourceTextDisagreement,
		...(disputed ? { disputed: true } : {}),
		record_source: recordSource,
		...(suggestions.length ? { suggestions } : {}),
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
		excludeOSMSources?: boolean
		country?: string | null
		defaultCountry?: { country?: string } | null
		rankerDecision?: StandardizedRankerDecision | null
		budget?: WorkBudgetTracker
		budgetTruncated?: boolean
	}
): void {
	if (!options?.includeStandardized) return

	const country = options.country ?? options.defaultCountry?.country ?? null
	const budgetTruncated = Boolean(options.budgetTruncated || options.budget?.isTruncated())

	result.standardized = buildStandardizedProjection(result, tree, {
		...(options.postalStandard ? { standard: options.postalStandard } : {}),
		...(options.allowOSMStandardization ? { allowOSMStandardization: true } : {}),
		...(options.excludeOSMSources ? { excludeOSMSources: true } : {}),
		...(country ? { country } : {}),
		...(options.rankerDecision != null ? { rankerDecision: options.rankerDecision } : {}),
		...(budgetTruncated ? { budgetTruncated: true } : {}),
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
