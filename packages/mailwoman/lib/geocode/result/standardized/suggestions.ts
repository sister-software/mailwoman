// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unified top-N suggestion builder and ranker-veto helpers for standardized projections.
 */

import type { ComponentDict } from "@mailwoman/codex/address/render"
import type { PostalStandard } from "@mailwoman/codex/address/standardize"
import type { ComponentTag } from "@mailwoman/codex/component"
import {
	ComponentMatchGrade,
	type FieldProvenanceKind,
	type FormattingChange,
	type GeocodeCandidate,
	type GeocodeResult,
	isOpenStreetMapSource,
	StandardizationAction,
	type StandardizationBasis,
	type StandardizedAddressProjection,
	type StandardizedProjectionIssue,
	type StandardizedRecordSource,
	type StandardizedSuggestion,
} from "@mailwoman/core/geocode"
import { LicenseObligation } from "@mailwoman/license/obligations"
import type { LearnedRankerResult, RankerCandidateInput } from "@mailwoman/resolver/ranking/learned-ranker"

import { runStandardization } from "#geocode/result/standardized/matching"

/**
 * Maximum number of ranked alternative suggestions returned on `CONFIRM` or `ABSTAIN`.
 */
const MAX_STANDARDIZED_SUGGESTIONS = 5

/**
 * Ranker verdict and candidate list supplied to `buildStandardizedProjection`.
 */
export interface StandardizedRankerDecision {
	readonly result: LearnedRankerResult
	readonly candidates: readonly RankerCandidateInput[]
	readonly sourceByID?: ReadonlyMap<string, string | null>
	/**
	 * True when hard component invariants blocked the ranker's winning candidate from authorizing `FIX`.
	 */
	readonly winnerBlocked?: boolean
}

function isOSMIdentifierOrSource(value: string | null | undefined): boolean {
	if (!value) return false

	const lowered = value.trim().toLowerCase()

	return isOpenStreetMapSource(lowered) || lowered.startsWith("osm:")
}

function isOSMGeocodeCandidate(candidate: GeocodeCandidate, result: GeocodeResult): boolean {
	if (isOSMIdentifierOrSource(candidate.placeID)) return true

	if (
		isOpenStreetMapSource(result.coordinate_source?.source) &&
		result.lat != null &&
		result.lon != null &&
		candidate.lat === result.lat &&
		candidate.lon === result.lon
	) {
		return true
	}

	if (
		candidate.placetype === "venue" &&
		result.entity != null &&
		result.entity.name === candidate.name &&
		(isOpenStreetMapSource(result.entity.source) ||
			Boolean(result.entity.obligations?.includes(LicenseObligation.ShareAlike)))
	) {
		return true
	}

	return false
}

function inferCandidateSource(id: string | null | undefined, explicitSource?: string | null): string | null {
	if (explicitSource?.trim()) return explicitSource.trim()

	if (!id) return null

	const trimmed = id.trim()

	if (trimmed.startsWith("wof:")) return "whosonfirst"

	if (isOSMIdentifierOrSource(trimmed)) return trimmed

	return null
}

function formatSuggestionForCandidate(params: {
	name: string
	tagOrPlacetype: string | null | undefined
	countryCode: string | null | undefined
	postcode?: string | null | undefined
	inputDict: ComponentDict
	fallbackCountry: string
	requestedStandard: PostalStandard
}): { label: string; formatted: string; components?: ComponentDict } {
	const name = params.name.trim()
	const cc = (params.countryCode ?? params.fallbackCountry).trim().toUpperCase()
	const isStreet = params.tagOrPlacetype === "street"

	if (isStreet) {
		const houseNumber = params.inputDict.house_number?.trim() ?? ""
		const hasLeadingHouse = houseNumber.length > 0 && name.toLowerCase().startsWith(`${houseNumber.toLowerCase()} `)
		const candidateDict: ComponentDict = { ...params.inputDict }

		delete candidateDict.street_prefix
		delete candidateDict.street_prefix_particle
		delete candidateDict.street_suffix

		candidateDict.street = hasLeadingHouse ? name.slice(houseNumber.length).trim() || name : name

		if (params.postcode?.trim()) {
			candidateDict.postcode = params.postcode.trim()
		}

		const std = runStandardization(candidateDict, cc, params.requestedStandard)
		const label = hasLeadingHouse ? name : houseNumber ? `${houseNumber} ${name}` : name

		return {
			label,
			formatted: std.formatted.trim() || label,
			components: std.components,
		}
	}

	const label = name.includes(",") || !cc ? name : `${name}, ${cc}`
	const candidateDict: ComponentDict = {}

	if (params.tagOrPlacetype === "region") {
		candidateDict.region = name
	} else if (params.tagOrPlacetype === "postcode") {
		candidateDict.postcode = name
	} else {
		candidateDict.locality = name
	}

	if (params.postcode?.trim() && !candidateDict.postcode) {
		candidateDict.postcode = params.postcode.trim()
	}

	if (cc) {
		candidateDict.country = cc
	}

	return {
		label,
		formatted: label,
		components: candidateDict,
	}
}

/**
 * Builds up to five deduplicated alternative suggestions for `CONFIRM` and `ABSTAIN` projections.
 *
 * Excludes OpenStreetMap-sourced candidates whenever `allowOSM` is false.
 */
export function buildStandardizedSuggestions(params: {
	result: GeocodeResult
	action: StandardizationAction
	inputDict: ComponentDict
	country: string
	requestedStandard: PostalStandard
	allowOSM: boolean
	rankerDecision?: StandardizedRankerDecision | null
	proposed?: {
		readonly label: string
		readonly formatted: string
		readonly components: ComponentDict
		readonly basis: StandardizationBasis
		readonly reason: string
		readonly source: string | null
		readonly score?: number
	} | null
}): StandardizedSuggestion[] {
	const { result, action, inputDict, country, requestedStandard, allowOSM, rankerDecision, proposed } = params

	if (action !== StandardizationAction.Confirm && action !== StandardizationAction.Abstain) {
		return []
	}

	const suggestions: StandardizedSuggestion[] = []
	const seen = new Set<string>()

	const pushSuggestion = (entry: StandardizedSuggestion): void => {
		if (suggestions.length >= MAX_STANDARDIZED_SUGGESTIONS) return

		if (!allowOSM && isOSMIdentifierOrSource(entry.source)) return

		const key = entry.formatted.trim().toLowerCase().replaceAll(/\s+/gu, " ")

		if (!key || seen.has(key)) return

		seen.add(key)
		suggestions.push(entry)
	}

	if (rankerDecision && rankerDecision.result.ranked.length) {
		const topScore = rankerDecision.result.ranked[0]!.calibratedConfidence

		for (const scored of rankerDecision.result.ranked) {
			if (suggestions.length >= MAX_STANDARDIZED_SUGGESTIONS) break

			const inputCand = rankerDecision.candidates[scored.index]

			if (!inputCand) continue

			const explicitSource = rankerDecision.sourceByID?.get(inputCand.id) ?? null
			const source = inferCandidateSource(inputCand.id, explicitSource)

			if (!allowOSM && (isOSMIdentifierOrSource(inputCand.id) || isOSMIdentifierOrSource(source))) {
				continue
			}

			const rendered = formatSuggestionForCandidate({
				name: inputCand.name,
				tagOrPlacetype: inputCand.placetype ?? (result.street ? "street" : "locality"),
				countryCode: inputCand.countryCode ?? result.countryCode,
				postcode: inputCand.postcode,
				inputDict,
				fallbackCountry: country,
				requestedStandard,
			})

			const basis: StandardizationBasis =
				inputCand.placetype === "address_point"
					? "address_point"
					: inputCand.placetype === "street"
						? "street"
						: "admin"

			pushSuggestion({
				label: rendered.label,
				formatted: rendered.formatted,
				...(rendered.components ? { components: rendered.components } : {}),
				score: Number(scored.calibratedConfidence.toFixed(6)),
				marginToTop: Math.max(0, Number((topScore - scored.calibratedConfidence).toFixed(6))),
				basis,
				reason: rankerDecision.result.decisionReason,
				...(source != null ? { source } : {}),
			})
		}
	}

	if (proposed && (allowOSM || !isOSMIdentifierOrSource(proposed.source))) {
		pushSuggestion({
			label: proposed.label,
			formatted: proposed.formatted,
			components: proposed.components,
			...(proposed.score != null ? { score: proposed.score, marginToTop: 0 } : {}),
			basis: proposed.basis,
			reason: proposed.reason,
			...(proposed.source != null ? { source: proposed.source } : {}),
		})
	}

	const numericScores = result.candidates
		.map((cand) => (typeof cand.score === "number" && Number.isFinite(cand.score) ? cand.score : null))
		.filter((score): score is number => score != null)

	const topNumericScore = numericScores.length ? Math.max(...numericScores) : null
	const fallbackReason = action === StandardizationAction.Abstain ? "abstain_candidate" : "confirm_candidate"

	for (const cand of result.candidates) {
		if (suggestions.length >= MAX_STANDARDIZED_SUGGESTIONS) break

		if (!allowOSM && isOSMGeocodeCandidate(cand, result)) continue

		const source = inferCandidateSource(cand.placeID, null)

		if (!allowOSM && isOSMIdentifierOrSource(source)) continue

		const rendered = formatSuggestionForCandidate({
			name: cand.name,
			tagOrPlacetype: cand.tag === "street" || cand.placetype === "street" ? "street" : cand.placetype || cand.tag,
			countryCode: cand.countryCode ?? result.countryCode,
			inputDict,
			fallbackCountry: country,
			requestedStandard,
		})

		const basis: StandardizationBasis = cand.tag === "street" || cand.placetype === "street" ? "street" : "admin"
		const hasScore = typeof cand.score === "number" && Number.isFinite(cand.score)

		pushSuggestion({
			label: rendered.label,
			formatted: rendered.formatted,
			...(rendered.components ? { components: rendered.components } : {}),
			...(hasScore ? { score: cand.score! } : {}),
			...(hasScore && topNumericScore != null
				? { marginToTop: Math.max(0, Number((topNumericScore - cand.score!).toFixed(6))) }
				: {}),
			basis,
			reason: fallbackReason,
			...(source != null ? { source } : {}),
		})
	}

	return suggestions
}

function deriveUnmutatedComponentMatchGrades(
	stdInputComponents: ComponentDict,
	baseGrades?: Partial<Record<ComponentTag, ComponentMatchGrade>>,
	unmatchedTags?: ReadonlySet<ComponentTag>
): Partial<Record<ComponentTag, ComponentMatchGrade>> {
	const grades: Partial<Record<ComponentTag, ComponentMatchGrade>> = {}

	for (const tag of Object.keys(stdInputComponents) as ComponentTag[]) {
		if (unmatchedTags?.has(tag)) {
			grades[tag] = ComponentMatchGrade.Unmatched
		} else if (baseGrades?.[tag] === ComponentMatchGrade.Verified) {
			grades[tag] = ComponentMatchGrade.Verified
		} else {
			grades[tag] = ComponentMatchGrade.Unmatched
		}
	}

	return grades
}

/**
 * Demotes a deterministic `FIX` projection to `CONFIRM` after a calibrated ranker veto.
 *
 * Preserves caller components un-mutated and records `vetoed_by_ranker`.
 * Appends `low_distinguishability_margin` when applicable and populates `suggestions[]`.
 */
export function buildRankerVetoedProjection(params: {
	result: GeocodeResult
	inputDict: ComponentDict
	stdInput: ReturnType<typeof runStandardization>
	stdCanonical: ReturnType<typeof runStandardization>
	finalFormatted: string
	finalSingleLine: string
	fallbackLabel: string
	basis: StandardizationBasis
	country: string
	requestedStandard: PostalStandard
	allowOSMStandardization: boolean
	sourceTextDisagreement: boolean
	disputed?: boolean
	componentMatchGrades?: Partial<Record<ComponentTag, ComponentMatchGrade>>
	recordSource: StandardizedRecordSource
	projectionIssues: readonly StandardizedProjectionIssue[]
	rankerDecision: StandardizedRankerDecision
}): StandardizedAddressProjection {
	const {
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
	} = params

	const vetoIssues: StandardizedProjectionIssue[] = [
		...stdInput.issues,
		...projectionIssues,
		{
			code: "vetoed_by_ranker",
			message: `Calibrated ranker vetoed automatic FIX (action=${rankerDecision.result.action}, reason=${rankerDecision.result.decisionReason}).`,
		},
	]

	if (rankerDecision.result.decisionReason === "low_distinguishability_margin") {
		vetoIssues.push({
			code: "low_distinguishability_margin",
			message: `Top-1 and top-2 calibrated probabilities fell within the distinguishability margin (margin=${rankerDecision.result.calibratedMarginToSecond.toFixed(4)}).`,
		})
	}

	const unmutatedFormattingChanges: FormattingChange[] = stdInput.changes.map((change) => ({
		field: change.field,
		from: change.before,
		to: change.after,
		reason: change.reason,
	}))

	const formattedInputFields = new Set<ComponentTag>(stdInput.changes.map((change) => change.field))
	const unmutatedProvenance: Partial<Record<ComponentTag, FieldProvenanceKind>> = {}

	for (const tag of Object.keys(stdInput.components) as ComponentTag[]) {
		unmutatedProvenance[tag] = formattedInputFields.has(tag) ? "formatted" : "input"
	}

	const unmutatedLines = stdInput.lines.length ? stdInput.lines : fallbackLabel ? [fallbackLabel] : []
	const unmutatedFormatted = stdInput.formatted.trim() ? stdInput.formatted : fallbackLabel
	const unmutatedSingleLine = stdInput.singleLine.trim() ? stdInput.singleLine : fallbackLabel

	const suggestions = buildStandardizedSuggestions({
		result,
		action: StandardizationAction.Confirm,
		inputDict,
		country,
		requestedStandard,
		allowOSM: allowOSMStandardization,
		rankerDecision,
		proposed: {
			label: finalSingleLine,
			formatted: finalFormatted,
			components: stdCanonical.components,
			basis,
			reason:
				rankerDecision.result.decisionReason === "low_distinguishability_margin"
					? "low_distinguishability_margin"
					: "vetoed_by_ranker",
			source: recordSource.source,
		},
	})

	return {
		action: StandardizationAction.Confirm,
		basis,
		components: stdInput.components,
		formatted: unmutatedFormatted,
		single_line: unmutatedSingleLine,
		lines: unmutatedLines,
		standard: stdInput.resolvedStandard,
		field_provenance: unmutatedProvenance,
		componentMatchGrades: deriveUnmutatedComponentMatchGrades(stdInput.components, componentMatchGrades),
		corrections: [],
		formatting_changes: unmutatedFormattingChanges,
		issues: vetoIssues,
		source_text_disagreement: sourceTextDisagreement,
		...(disputed ? { disputed: true } : {}),
		record_source: recordSource,
		...(suggestions.length ? { suggestions } : {}),
	}
}

/**
 * Demotes a disputed address-point `FIX` projection to `CONFIRM` without mutating caller components.
 *
 * Preserves caller components un-mutated, records `disputed_source_coordinates`,
 * and surfaces the proposed canonical standardization in `suggestions[]`.
 */
export function buildDisputedCoordinateProjection(params: {
	result: GeocodeResult
	inputDict: ComponentDict
	stdInput: ReturnType<typeof runStandardization>
	stdCanonical: ReturnType<typeof runStandardization>
	finalFormatted: string
	finalSingleLine: string
	fallbackLabel: string
	basis: StandardizationBasis
	country: string
	requestedStandard: PostalStandard
	allowOSMStandardization: boolean
	sourceTextDisagreement: boolean
	componentMatchGrades?: Partial<Record<ComponentTag, ComponentMatchGrade>>
	recordSource: StandardizedRecordSource
	projectionIssues: readonly StandardizedProjectionIssue[]
	rankerDecision?: StandardizedRankerDecision | null
}): StandardizedAddressProjection {
	const {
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
		rankerDecision,
	} = params

	const unmutatedFormattingChanges: FormattingChange[] = stdInput.changes.map((change) => ({
		field: change.field,
		from: change.before,
		to: change.after,
		reason: change.reason,
	}))

	const formattedInputFields = new Set<ComponentTag>(stdInput.changes.map((change) => change.field))
	const unmutatedProvenance: Partial<Record<ComponentTag, FieldProvenanceKind>> = {}

	for (const tag of Object.keys(stdInput.components) as ComponentTag[]) {
		unmutatedProvenance[tag] = formattedInputFields.has(tag) ? "formatted" : "input"
	}

	const unmutatedLines = stdInput.lines.length ? stdInput.lines : fallbackLabel ? [fallbackLabel] : []
	const unmutatedFormatted = stdInput.formatted.trim() ? stdInput.formatted : fallbackLabel
	const unmutatedSingleLine = stdInput.singleLine.trim() ? stdInput.singleLine : fallbackLabel

	const suggestions = buildStandardizedSuggestions({
		result,
		action: StandardizationAction.Confirm,
		inputDict,
		country,
		requestedStandard,
		allowOSM: allowOSMStandardization,
		rankerDecision: rankerDecision ?? null,
		proposed: {
			label: finalSingleLine,
			formatted: finalFormatted,
			components: stdCanonical.components,
			basis,
			reason: "disputed_source_coordinates",
			source: recordSource.source,
		},
	})

	return {
		action: StandardizationAction.Confirm,
		basis,
		components: stdInput.components,
		formatted: unmutatedFormatted,
		single_line: unmutatedSingleLine,
		lines: unmutatedLines,
		standard: stdInput.resolvedStandard,
		field_provenance: unmutatedProvenance,
		componentMatchGrades: deriveUnmutatedComponentMatchGrades(stdInput.components, componentMatchGrades),
		corrections: [],
		formatting_changes: unmutatedFormattingChanges,
		issues: [...stdInput.issues, ...projectionIssues],
		source_text_disagreement: sourceTextDisagreement,
		disputed: true,
		record_source: recordSource,
		...(suggestions.length ? { suggestions } : {}),
	}
}

/**
 * Demotes an unfollowed postcode disagreement to `CONFIRM` without mutating caller components.
 *
 * Preserves the caller's stated postcode and suggests the matched register record in `suggestions[]`.
 */
export function buildUnfollowedPostcodeProjection(params: {
	result: GeocodeResult
	inputDict: ComponentDict
	stdInput: ReturnType<typeof runStandardization>
	stdCanonical: ReturnType<typeof runStandardization>
	finalFormatted: string
	finalSingleLine: string
	fallbackLabel: string
	basis: StandardizationBasis
	country: string
	requestedStandard: PostalStandard
	allowOSMStandardization: boolean
	sourceTextDisagreement: boolean
	disputed?: boolean
	componentMatchGrades?: Partial<Record<ComponentTag, ComponentMatchGrade>>
	recordSource: StandardizedRecordSource
	projectionIssues: readonly StandardizedProjectionIssue[]
	registerPostcode: string
	rankerDecision?: StandardizedRankerDecision | null
}): StandardizedAddressProjection {
	const {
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
		registerPostcode,
		rankerDecision,
	} = params

	const unmutatedFormattingChanges: FormattingChange[] = stdInput.changes.map((change) => ({
		field: change.field,
		from: change.before,
		to: change.after,
		reason: change.reason,
	}))

	const formattedInputFields = new Set<ComponentTag>(stdInput.changes.map((change) => change.field))
	const unmutatedProvenance: Partial<Record<ComponentTag, FieldProvenanceKind>> = {}

	for (const tag of Object.keys(stdInput.components) as ComponentTag[]) {
		unmutatedProvenance[tag] = formattedInputFields.has(tag) ? "formatted" : "input"
	}

	const unmutatedLines = stdInput.lines.length ? stdInput.lines : fallbackLabel ? [fallbackLabel] : []
	const unmutatedFormatted = stdInput.formatted.trim() ? stdInput.formatted : fallbackLabel
	const unmutatedSingleLine = stdInput.singleLine.trim() ? stdInput.singleLine : fallbackLabel
	const statedPostcode = inputDict.postcode?.trim() ?? ""

	const postcodeIssue: StandardizedProjectionIssue = {
		code: "postcode_unfollowed",
		field: "postcode",
		message: `Stated postcode "${statedPostcode}" disagreed with matched register postcode "${registerPostcode}" and was preserved un-mutated.`,
	}

	const suggestions = buildStandardizedSuggestions({
		result,
		action: StandardizationAction.Confirm,
		inputDict,
		country,
		requestedStandard,
		allowOSM: allowOSMStandardization,
		rankerDecision: rankerDecision ?? null,
		proposed: {
			label: finalSingleLine,
			formatted: finalFormatted,
			components: stdCanonical.components,
			basis,
			reason: "postcode_unfollowed",
			source: recordSource.source,
		},
	})

	return {
		action: StandardizationAction.Confirm,
		basis,
		components: stdInput.components,
		formatted: unmutatedFormatted,
		single_line: unmutatedSingleLine,
		lines: unmutatedLines,
		standard: stdInput.resolvedStandard,
		field_provenance: unmutatedProvenance,
		componentMatchGrades: deriveUnmutatedComponentMatchGrades(
			stdInput.components,
			componentMatchGrades,
			new Set<ComponentTag>(["postcode"])
		),
		corrections: [],
		formatting_changes: unmutatedFormattingChanges,
		issues: [...stdInput.issues, ...projectionIssues, postcodeIssue],
		source_text_disagreement: sourceTextDisagreement,
		...(disputed ? { disputed: true } : {}),
		record_source: recordSource,
		...(suggestions.length ? { suggestions } : {}),
	}
}

/**
 * Demotes an automatic `FIX` projection to non-mutating `CONFIRM` when a work budget
 * truncated lookup or recovery reads before candidate uniqueness was established.
 */
export function buildIncompleteBudgetProjection(params: {
	result: GeocodeResult
	inputDict: ComponentDict
	stdInput: ReturnType<typeof runStandardization>
	stdCanonical: ReturnType<typeof runStandardization>
	finalFormatted: string
	finalSingleLine: string
	fallbackLabel: string
	basis: StandardizationBasis
	country: string
	requestedStandard: PostalStandard
	allowOSMStandardization: boolean
	sourceTextDisagreement: boolean
	disputed?: boolean
	componentMatchGrades?: Partial<Record<ComponentTag, ComponentMatchGrade>>
	recordSource: StandardizedRecordSource
	projectionIssues: readonly StandardizedProjectionIssue[]
	rankerDecision?: StandardizedRankerDecision | null
}): StandardizedAddressProjection {
	const {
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
	} = params

	const unmutatedFormattingChanges: FormattingChange[] = stdInput.changes.map((change) => ({
		field: change.field,
		from: change.before,
		to: change.after,
		reason: change.reason,
	}))

	const formattedInputFields = new Set<ComponentTag>(stdInput.changes.map((change) => change.field))
	const unmutatedProvenance: Partial<Record<ComponentTag, FieldProvenanceKind>> = {}

	for (const tag of Object.keys(stdInput.components) as ComponentTag[]) {
		unmutatedProvenance[tag] = formattedInputFields.has(tag) ? "formatted" : "input"
	}

	const unmutatedLines = stdInput.lines.length ? stdInput.lines : fallbackLabel ? [fallbackLabel] : []
	const unmutatedFormatted = stdInput.formatted.trim() ? stdInput.formatted : fallbackLabel
	const unmutatedSingleLine = stdInput.singleLine.trim() ? stdInput.singleLine : fallbackLabel

	const budgetIssue: StandardizedProjectionIssue = {
		code: "incomplete_work_budget",
		message:
			"Work budget stopped candidate lookup or recovery before uniqueness was established; automatic FIX was downgraded to CONFIRM.",
	}

	const suggestions = buildStandardizedSuggestions({
		result,
		action: StandardizationAction.Confirm,
		inputDict,
		country,
		requestedStandard,
		allowOSM: allowOSMStandardization,
		rankerDecision: rankerDecision ?? null,
		proposed: {
			label: finalSingleLine,
			formatted: finalFormatted,
			components: stdCanonical.components,
			basis,
			reason: "incomplete_work_budget",
			source: recordSource.source,
		},
	})

	return {
		action: StandardizationAction.Confirm,
		basis,
		components: stdInput.components,
		formatted: unmutatedFormatted,
		single_line: unmutatedSingleLine,
		lines: unmutatedLines,
		standard: stdInput.resolvedStandard,
		field_provenance: unmutatedProvenance,
		componentMatchGrades: deriveUnmutatedComponentMatchGrades(stdInput.components, componentMatchGrades),
		corrections: [],
		formatting_changes: unmutatedFormattingChanges,
		issues: [...stdInput.issues, ...projectionIssues, budgetIssue],
		source_text_disagreement: sourceTextDisagreement,
		...(disputed ? { disputed: true } : {}),
		record_source: recordSource,
		...(suggestions.length ? { suggestions } : {}),
	}
}

/**
 * Builds a non-mutating `CONFIRM` projection that preserves the caller's written fields,
 * provenance, and unverified markers while placing the canonical candidate in `suggestions[]`.
 */
export function buildNonMutatingConfirmProjection(params: {
	result: GeocodeResult
	inputDict: ComponentDict
	stdInput: ReturnType<typeof runStandardization>
	stdCanonical: ReturnType<typeof runStandardization>
	finalFormatted: string
	finalSingleLine: string
	fallbackLabel: string
	basis: StandardizationBasis
	country: string
	requestedStandard: PostalStandard
	allowOSMStandardization: boolean
	sourceTextDisagreement: boolean
	disputed?: boolean
	confirmReason: string
	baseProvenance: Partial<Record<ComponentTag, FieldProvenanceKind>>
	componentMatchGrades?: Partial<Record<ComponentTag, ComponentMatchGrade>>
	recordSource: StandardizedRecordSource
	projectionIssues: readonly StandardizedProjectionIssue[]
	rankerDecision?: StandardizedRankerDecision | null
}): StandardizedAddressProjection {
	const {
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
		confirmReason,
		baseProvenance,
		componentMatchGrades,
		recordSource,
		projectionIssues,
		rankerDecision,
	} = params

	const unmutatedFormattingChanges: FormattingChange[] = stdInput.changes.map((change) => ({
		field: change.field,
		from: change.before,
		to: change.after,
		reason: change.reason,
	}))

	const formattedInputFields = new Set<ComponentTag>(stdInput.changes.map((change) => change.field))
	const unmutatedProvenance: Partial<Record<ComponentTag, FieldProvenanceKind>> = {}

	for (const tag of Object.keys(stdInput.components) as ComponentTag[]) {
		const baseKind = baseProvenance[tag]

		if (baseKind === "unverified" || baseKind === "verified") {
			unmutatedProvenance[tag] = baseKind
		} else {
			unmutatedProvenance[tag] = formattedInputFields.has(tag) ? "formatted" : "input"
		}
	}

	const unmutatedLines = stdInput.lines.length ? stdInput.lines : fallbackLabel ? [fallbackLabel] : []
	const unmutatedFormatted = stdInput.formatted.trim() ? stdInput.formatted : fallbackLabel
	const unmutatedSingleLine = stdInput.singleLine.trim() ? stdInput.singleLine : fallbackLabel

	const suggestions = buildStandardizedSuggestions({
		result,
		action: StandardizationAction.Confirm,
		inputDict,
		country,
		requestedStandard,
		allowOSM: allowOSMStandardization,
		rankerDecision: rankerDecision ?? null,
		proposed: {
			label: finalSingleLine,
			formatted: finalFormatted,
			components: stdCanonical.components,
			basis,
			reason: confirmReason,
			source: recordSource.source,
		},
	})

	return {
		action: StandardizationAction.Confirm,
		basis,
		components: stdInput.components,
		formatted: unmutatedFormatted,
		single_line: unmutatedSingleLine,
		lines: unmutatedLines,
		standard: stdInput.resolvedStandard,
		field_provenance: unmutatedProvenance,
		componentMatchGrades: deriveUnmutatedComponentMatchGrades(stdInput.components, componentMatchGrades),
		corrections: [],
		formatting_changes: unmutatedFormattingChanges,
		issues: [...stdInput.issues, ...projectionIssues],
		source_text_disagreement: sourceTextDisagreement,
		...(disputed ? { disputed: true } : {}),
		record_source: recordSource,
		...(suggestions.length ? { suggestions } : {}),
	}
}
