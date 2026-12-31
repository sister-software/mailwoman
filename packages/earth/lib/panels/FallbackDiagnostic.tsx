// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Concise fallback diagnosis strip rendered inside `ResolvedPlace` whenever retrieval resolves
 *   to a coarser gazetteer place (`place.tier === null`), separating parser familiarity from
 *   permissive reference-data availability and offering a one-click jump to `Coverage · diagnostic`.
 */

import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import type { PlaceHierarchyStep } from "@mailwoman/react/pipeline/ResolvedPlace"
import type { ReactNode } from "react"

import {
	formatPostcodeGrain,
	jurisdictionSummaryByNameOrCode,
	type MatchedJurisdictionSummary,
} from "./jurisdictions-summary.ts"

import styles from "./jurisdiction-inspector.module.css"

export interface FallbackDiagnosticProps {
	place: ResolvedPlaceView
	result: ParseResult
	ancestors: ReadonlyArray<PlaceHierarchyStep>
	onShowCoverageMap: () => void
}

function resolveCountrySummary(
	place: ResolvedPlaceView,
	result: ParseResult,
	ancestors: ReadonlyArray<PlaceHierarchyStep>
): MatchedJurisdictionSummary | null {
	if (place.placetype === "country") {
		const direct = jurisdictionSummaryByNameOrCode(place.name)

		if (direct) return direct
	}

	const countryAncestor = ancestors.find((step) => step.placetype === "country")

	if (countryAncestor) {
		const fromAncestor = jurisdictionSummaryByNameOrCode(countryAncestor.name)

		if (fromAncestor) return fromAncestor
	}

	const countryNode = result.nodes.find((node) => node.tag === "country" && typeof node.value === "string")

	if (countryNode && typeof countryNode.value === "string") {
		return jurisdictionSummaryByNameOrCode(countryNode.value)
	}

	return null
}

const ONE_MILLION = 1_000_000
const ONE_THOUSAND = 1000

/**
 * Local-script gazetteer coverage share below which the fallback strip warns about non-Latin gaps.
 */
const LOW_LOCAL_SCRIPT_SHARE_THRESHOLD = 0.7

function formatCompactCount(n: number): string {
	if (n >= ONE_MILLION) return `${(n / ONE_MILLION).toFixed(1)}M`

	if (n >= ONE_THOUSAND) return `${Math.round(n / ONE_THOUSAND)}K`

	return n.toLocaleString()
}

/**
 * Explains why a gazetteer fallback stopped at its resolved tier and links to the diagnostic overlay.
 */
export function FallbackDiagnostic({
	place,
	result,
	ancestors,
	onShowCoverageMap,
}: FallbackDiagnosticProps): ReactNode {
	if (place.tier !== null) return null

	const matched = resolveCountrySummary(place, result, ancestors)

	if (!matched) return null

	const { iso2, summary } = matched
	const parts: string[] = []

	const ceilingLabel = place.placetype === "postalcode" ? "postcode" : place.placetype

	parts.push(`Fallback: ${ceilingLabel}`)

	if (summary.parser_familiarity === "familiar") {
		parts.push(`Parser familiar (${iso2}, ${formatCompactCount(summary.street_draws)} street rows)`)
	} else if (summary.parser_familiarity === "thin") {
		parts.push(`Parser street grammar thin (${iso2}, ${formatCompactCount(summary.street_draws)} street rows)`)
	} else {
		parts.push(`Parser unfamiliar (${iso2}, admin-only training)`)
	}

	if (summary.rooftop_layer) {
		parts.push("Permissive rooftop layer published")
	} else if (summary.street_layer) {
		parts.push(`Street network active · postcode grain: ${formatPostcodeGrain(summary.postcode_grain)}`)
	} else if (summary.data_blocker_note) {
		parts.push(summary.data_blocker_note)
	} else if (summary.postcode_grain !== "none") {
		parts.push(`Postcode grain: ${formatPostcodeGrain(summary.postcode_grain)}`)
	} else {
		parts.push("Admin gazetteer only")
	}

	if (typeof summary.local_script_share === "number" && summary.local_script_share < LOW_LOCAL_SCRIPT_SHARE_THRESHOLD) {
		parts.push(`Local-script gazetteer coverage ${Math.round(summary.local_script_share * 100)}%`)
	}

	return (
		<div className={styles.fallbackStrip}>
			<span className={styles.fallbackText}>{parts.join(" · ")}.</span>
			<button type="button" className={styles.fallbackButton} onClick={onShowCoverageMap}>
				Show coverage map
			</button>
		</div>
	)
}
