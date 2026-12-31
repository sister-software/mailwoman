// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Presentation panels for {@link ViterbiTrellis}: the competing readings leaderboard
 * and the opt-in Viterbi DP transition inspector table.
 */

import type { ReactNode } from "react"

import { cx } from "#common/cx"
import type { TrellisDPCell } from "#pipeline/viterbi/engine"
import type { CompetingReading, CompetingReadingStatus } from "#pipeline/viterbi/readings"

/**
 * Minimum prior adjustment shown in score breakdowns.
 *
 * Scores render to two decimal places, so deltas at or below `0.01` display as `+0.00`.
 */
export const MIN_VISIBLE_PRIOR_DELTA = 0.01

/**
 * Formats a finite score to two decimal places with an optional leading `+`, or `−∞` for masked cells.
 */
export function formatTrellisScore(value: number, signed = true): string {
	if (!Number.isFinite(value)) return "−∞"

	const fixed = value.toFixed(2)

	if (signed && value >= 0) return `+${fixed}`

	return fixed
}

function statusBadgeLabel(status: CompetingReadingStatus): string {
	switch (status) {
		case "winner":
			return "Chosen reading"
		case "invalid-winner":
			return "Invalid winner"
		case "blocked":
			return "Blocked by grammar"
		case "valid-alternative":
			return "Best valid reading"
		case "runner-up":
			return "Runner-up"
	}
}

export interface CompetingReadingsPanelProps {
	readonly readings: readonly CompetingReading[]
	readonly anyPriorBoost: boolean
	readonly showMath: boolean
	readonly priorSummary: string
	readonly hoveredReadingID: string | null
	readonly onHoverReading: (id: string | null) => void
}

/**
 * Renders the stacked Competing Readings leaderboard with relative strength bars and hover path previews.
 */
export function CompetingReadingsPanel({
	readings,
	anyPriorBoost,
	showMath,
	priorSummary,
	hoveredReadingID,
	onHoverReading,
}: CompetingReadingsPanelProps): ReactNode {
	return (
		<section className="mw-trellis__section" aria-label="Competing readings">
			<div className="mw-trellis__section-head">
				<h3 className="mw-trellis__section-title">Competing readings</h3>
				<div className="mw-trellis__legend" aria-hidden="true">
					<span className="mw-trellis__legend-item">
						<span className="mw-trellis__swatch mw-trellis__swatch--word" />
						Word clues
					</span>
					{anyPriorBoost ? (
						<span className="mw-trellis__legend-item">
							<span className="mw-trellis__swatch mw-trellis__swatch--prior" />
							Context clues
						</span>
					) : null}
				</div>
			</div>

			<ol className="mw-trellis__leaderboard">
				{readings.map((reading) => (
					<li
						key={reading.id}
						className={cx(
							"mw-trellis__reading",
							reading.status === "winner" && "mw-trellis__reading--winner",
							reading.status === "blocked" && "mw-trellis__reading--blocked",
							reading.status === "invalid-winner" && "mw-trellis__reading--invalid",
							hoveredReadingID === reading.id && "mw-trellis__reading--hovered"
						)}
						onMouseEnter={() => onHoverReading(reading.id)}
						onMouseLeave={() => onHoverReading(hoveredReadingID === reading.id ? null : hoveredReadingID)}
					>
						<div className="mw-trellis__reading-main">
							<div className="mw-trellis__reading-meta">
								<span
									className={cx(
										"mw-trellis__reading-badge",
										reading.status === "winner" && "mw-trellis__reading-badge--winner",
										(reading.status === "blocked" || reading.status === "invalid-winner") &&
											"mw-trellis__reading-badge--blocked"
									)}
								>
									{statusBadgeLabel(reading.status)}
								</span>
								<span className="mw-trellis__reading-kind">{reading.classification.label}</span>
								{showMath ? (
									<span className="mw-trellis__reading-score">
										Σ {formatTrellisScore(reading.totalScore)}
										{Math.abs(reading.priorScore) > MIN_VISIBLE_PRIOR_DELTA
											? ` (${formatTrellisScore(reading.wordScore)} words, ${formatTrellisScore(reading.priorScore)} ${priorSummary})`
											: ""}
									</span>
								) : null}
							</div>

							<div className="mw-trellis__reading-spans">
								{reading.segments.map((segment, index) => (
									<span
										key={`${reading.id}-seg-${index}`}
										className={cx(
											"mw-trellis__inline-span",
											segment.isOutside && "mw-trellis__inline-span--outside",
											segment.isBroken && "mw-trellis__inline-span--broken"
										)}
									>
										<strong>{segment.text}</strong>
										<span>{segment.role}</span>
									</span>
								))}
							</div>

							{reading.blockReason ? <p className="mw-trellis__reading-reason">{reading.blockReason}</p> : null}
						</div>

						<div className="mw-trellis__bar-col" aria-hidden="true">
							<div className="mw-trellis__bar-track">
								<div
									className={cx(
										"mw-trellis__bar-word",
										(reading.status === "blocked" || reading.status === "invalid-winner") &&
											"mw-trellis__bar-word--blocked"
									)}
									style={{ width: `${reading.wordSharePercent}%` }}
								/>
								{reading.priorSharePercent > 0 ? (
									<div className="mw-trellis__bar-prior" style={{ width: `${reading.priorSharePercent}%` }} />
								) : null}
							</div>
						</div>
					</li>
				))}
			</ol>
		</section>
	)
}

export interface TrellisInspectorPanelProps {
	readonly token: string
	readonly cell: TrellisDPCell
}

/**
 * Renders the opt-in Viterbi DP transition breakdown table for one inspected lattice cell.
 */
export function TrellisInspectorPanel({ token, cell }: TrellisInspectorPanelProps): ReactNode {
	return (
		<aside className="mw-trellis__inspector" aria-label="Node score breakdown">
			<div className="mw-trellis__inspector-head">
				<strong>
					t={cell.tokenIndex} “{token}”
				</strong>
				<span className="mw-trellis__inspector-tag">{cell.tag}</span>
			</div>
			<p className="mw-trellis__inspector-meta">
				Logit {formatTrellisScore(cell.logit)}
				{Math.abs(cell.priorDelta) > MIN_VISIBLE_PRIOR_DELTA
					? ` · Prior ${formatTrellisScore(cell.priorDelta)} → Emission ${formatTrellisScore(cell.emission)}`
					: ` · Emission ${formatTrellisScore(cell.emission)}`}
			</p>
			<table className="mw-trellis__table">
				<thead>
					<tr>
						<th>From</th>
						<th>Prev V</th>
						<th>Mask</th>
						<th>Total</th>
						<th>Status</th>
					</tr>
				</thead>
				<tbody>
					{cell.incoming.map((candidate) => (
						<tr
							key={`cand-${candidate.prevTagIndex}`}
							className={cx(
								candidate.isWinner && "mw-trellis__row--winner",
								candidate.isMasked && "mw-trellis__row--masked"
							)}
						>
							<td>{candidate.prevTagLabel}</td>
							<td>{formatTrellisScore(candidate.prevScore)}</td>
							<td>{candidate.isMasked ? "−∞" : "0"}</td>
							<td>{formatTrellisScore(candidate.total)}</td>
							<td>{candidate.isMasked ? "BIO-masked" : candidate.isWinner ? "Winner" : "Pruned"}</td>
						</tr>
					))}
				</tbody>
			</table>
		</aside>
	)
}
