// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import type { ReactNode } from "react"

import { buildParsePayload } from "#pipeline/copy"

import { CopyButton } from "../../common/CopyButton.tsx"
import { KindBadge } from "../../common/KindBadge.tsx"
import { CandidatePicker } from "../../pipeline/CandidatePicker.tsx"
import { ComponentTable } from "../../pipeline/ComponentTable.tsx"
import { MatchTable, type WOFLinkTarget } from "../../pipeline/MatchTable.tsx"
import { type PlaceHierarchyStep, ResolvedPlace } from "../../pipeline/ResolvedPlace.tsx"

export interface ResultPanelProps {
	result: ParseResult
	/**
	 * The selected candidate (falls back to the first), used for the resolved-place detail + copy payload.
	 */
	selectedCandidate: ResolvedPlaceView | null
	selectedCandidateIndex: number
	onSelectCandidate: (index: number) => void
	/**
	 * Ancestors of `selectedCandidate` ordered from parent upward for WOF hierarchy traversal.
	 */
	ancestors?: ReadonlyArray<PlaceHierarchyStep>
	/**
	 * Intercepts plain primary clicks on WOF match and hierarchy links to query that feature in place.
	 */
	onOpenTarget?: (target: WOFLinkTarget) => void
	/**
	 * Host-injected heavy visualizers (span highlight, tree, timing, …), rendered from the result.
	 */
	extras?: (result: ParseResult) => ReactNode
	/**
	 * Host-injected no-resolve diagnostic, rendered when no place resolved.
	 */
	failure?: (result: ParseResult) => ReactNode
	/**
	 * Host-injected fallback diagnostic rendered inside `ResolvedPlace` on coarser hits.
	 */
	fallbackDiagnostic?: (place: ResolvedPlaceView, result: ParseResult) => ReactNode
}

/**
 * The composed result block for the geocoder demo.
 */
export function ResultPanel({
	result,
	selectedCandidate,
	selectedCandidateIndex,
	onSelectCandidate,
	ancestors,
	onOpenTarget,
	extras,
	failure,
	fallbackDiagnostic,
}: ResultPanelProps): ReactNode {
	return (
		<div className="mw-result">
			<div className="mw-result__header">
				<h2>Parsed components</h2>
				<CopyButton
					value={() => buildParsePayload(result, selectedCandidate)}
					label="Copy JSON"
					copiedLabel="✓ Copied"
				/>
			</div>

			{result.kindResult ? <KindBadge kindResult={result.kindResult} /> : null}

			{extras ? extras(result) : null}

			<ComponentTable nodes={result.nodes} />

			{result.matches?.length ? (
				<>
					<h2>Gazetteer matches</h2>
					<MatchTable matches={result.matches} onOpenTarget={onOpenTarget} />
				</>
			) : null}

			{selectedCandidate ? (
				<>
					<ResolvedPlace
						place={selectedCandidate}
						ancestors={ancestors}
						onOpenTarget={onOpenTarget}
						fallbackNote={fallbackDiagnostic?.(selectedCandidate, result)}
					/>
					{result.candidates.length > 1 ? (
						<CandidatePicker
							candidates={result.candidates}
							selectedIndex={selectedCandidateIndex}
							onSelect={onSelectCandidate}
						/>
					) : null}
				</>
			) : failure ? (
				failure(result)
			) : null}
		</div>
	)
}
