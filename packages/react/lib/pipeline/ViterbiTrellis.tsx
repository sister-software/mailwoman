// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Interactive visualization of Mailwoman's BIO-masked Viterbi sequence decoder.
 *
 * Defaults to a plain-English competing-readings and path flow view.
 * An opt-in decoder math toggle reveals raw logits, priors, and Viterbi DP scores.
 */

import { type KeyboardEvent, type ReactNode, useId, useMemo, useState } from "react"

import { cx } from "#common/cx"
import {
	projectTrellisTrace,
	reconstructPathToCell,
	solveTrellis,
	type TrellisDPCell,
	type ViterbiTrellisTrace,
} from "#pipeline/viterbi/engine"
import {
	buildReadingSegments,
	classifyHypotheticalReading,
	type CompetingReading,
	describeBIOViolation,
	type HumanizedBIOTag,
	type HypotheticalClassification,
	humanizeBIOTag,
	humanizeCellAction,
	rankCompetingReadings,
	type ReadingSegment,
} from "#pipeline/viterbi/readings"

import {
	CompetingReadingsPanel,
	formatTrellisScore,
	MIN_VISIBLE_PRIOR_DELTA,
	TrellisInspectorPanel,
} from "./viterbi/TrellisPanels.tsx"

/**
 * Props for {@link ViterbiTrellis}.
 */
export interface ViterbiTrellisProps {
	/**
	 * Real `NeuralParseTrace` or structural mirror (`ParseTraceLike`) to decode and visualize.
	 */
	trace: ViterbiTrellisTrace
	/**
	 * Maximum BIO tag rows shown in the diagram.
	 *
	 * @defaultValue `5`
	 */
	maxTags?: number
	/**
	 * Maximum token columns shown in the diagram.
	 *
	 * @defaultValue `8`
	 */
	maxTokens?: number
	/**
	 * Opens the raw Viterbi DP lattice and score table immediately when true.
	 *
	 * @defaultValue `false`
	 */
	defaultShowMath?: boolean
	/**
	 * Optional extra CSS class on the outer container.
	 */
	className?: string
}

interface StageDescriptor {
	readonly id: string
	readonly label: string
	readonly activeUpToToken: number
	readonly showBacktrack: boolean
}

const SVG_TAG_LABEL_WIDTH = 132
const SVG_COL_SPACING = 178
const SVG_NODE_WIDTH = 118
const SVG_NODE_HEIGHT = 48
const SVG_ROW_SPACING = 70
const SVG_HEADER_HEIGHT = 44
const SVG_PADDING_BOTTOM = 20
const SVG_PADDING_RIGHT = 24
const SVG_OUTCOME_GAP = 18
const SVG_OUTCOME_COL_WIDTH = 172
const MAX_DETAILED_STEP_TOKENS = 4
const CONFLICT_BOOST_MARGIN = 2.4
const MIN_FIT_GAUGE_RATIO = 0.08
const MAX_FIT_GAUGE_RATIO = 1
const FIT_BAR_INNER_WIDTH = 94
const BLOCKED_STUB_RATIO = 0.42

function buildStages(tokens: readonly string[]): readonly StageDescriptor[] {
	if (tokens.length <= MAX_DETAILED_STEP_TOKENS) {
		return [
			{ id: "emissions", label: "Emissions", activeUpToToken: -1, showBacktrack: false },
			...tokens.map((token, index) => ({
				id: `step-${index}`,
				label: `t=${index} ${token}`,
				activeUpToToken: index,
				showBacktrack: false,
			})),
			{ id: "backtrack", label: "Backtrack", activeUpToToken: tokens.length - 1, showBacktrack: true },
		]
	}

	return [
		{ id: "emissions", label: "Emissions", activeUpToToken: -1, showBacktrack: false },
		{ id: "forward", label: "Forward pass", activeUpToToken: tokens.length - 1, showBacktrack: false },
		{ id: "backtrack", label: "Backtrack", activeUpToToken: tokens.length - 1, showBacktrack: true },
	]
}

function cubicPath(x1: number, y1: number, x2: number, y2: number): string {
	const dx = (x2 - x1) * 0.5

	return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
}

function buildSummaryText(params: {
	tokens: readonly string[]
	bestTags: readonly string[]
	bestIsBIOValid: boolean
	greedyTags: readonly string[]
	greedyIsBIOValid: boolean
	targetToken: string | null
	hasPriorDelta: boolean
	usePriors: boolean
}): string {
	const violationOnBest = describeBIOViolation(params.tokens, params.bestTags)
	const violationOnGreedy = describeBIOViolation(params.tokens, params.greedyTags)

	if (!params.bestIsBIOValid && violationOnBest) {
		return `Grammar lock is off: ${violationOnBest} Turn the grammar lock back on to enforce valid multi-word spans.`
	}

	if (!params.greedyIsBIOValid && violationOnGreedy && params.targetToken) {
		return `Even if “${params.targetToken}” looks like noise on its own, ${violationOnGreedy[0]!.toLowerCase()}${violationOnGreedy.slice(1)} The grammar lock blocks that word-by-word guess and keeps the full address intact.`
	}

	if (params.hasPriorDelta && !params.usePriors) {
		return "Context clues are off, so the decoder relies only on raw neural word scores. Turn them back on to include address-shape context."
	}

	if (params.hasPriorDelta) {
		return "Mailwoman scores the whole address at once, combining neural word clues, address-shape context, and grammar rules so multi-word names stay connected."
	}

	return "Mailwoman evaluates every valid combination of word roles together, choosing the highest-scoring reading that obeys address grammar."
}

interface FinalRowOutcome {
	readonly path: readonly number[] | null
	readonly classification: HypotheticalClassification | null
	readonly segments: readonly ReadingSegment[] | null
}

function buildCellCallout(params: {
	hoveredReading: CompetingReading | null
	inspectedCell: TrellisDPCell | null
	inspectedHuman: HumanizedBIOTag | null
	inspectedWord: string | null
	tokenCount: number
	usePriors: boolean
	bestLastTag: number | undefined
	finalOutcome: FinalRowOutcome | null
}): string | null {
	const { hoveredReading, inspectedCell, inspectedHuman, inspectedWord } = params

	if (hoveredReading) {
		const renderedSpans = hoveredReading.segments.map((segment) => `${segment.text} (${segment.role})`).join(" · ")

		return `Candidate path → ${hoveredReading.classification.label}: ${renderedSpans}. ${hoveredReading.classification.detail}`
	}

	if (!inspectedCell || !inspectedHuman || !inspectedWord) return null

	const unreachable = !Number.isFinite(inspectedCell.score)
	const hasPositivePrior = params.usePriors && inspectedCell.priorDelta > MIN_VISIBLE_PRIOR_DELTA

	if (unreachable) {
		return `“${inspectedWord}” can’t be ${inspectedHuman.label} here—no valid reading starts with a continuation.`
	}

	if (
		inspectedCell.tokenIndex === params.tokenCount - 1 &&
		params.finalOutcome?.classification &&
		params.finalOutcome.segments
	) {
		const renderedSpans = params.finalOutcome.segments.map((segment) => `${segment.text} (${segment.role})`).join(" · ")

		const prefix = params.bestLastTag === inspectedCell.tagIndex ? "Chosen path" : "Hypothetical path"

		return `${prefix} → ${params.finalOutcome.classification.label}: ${renderedSpans}. ${params.finalOutcome.classification.detail}`
	}

	if (inspectedHuman.isContinuation) {
		const blockedCount = inspectedCell.incoming.filter((candidate) => candidate.isMasked).length

		return `“${inspectedWord}” continues a ${inspectedHuman.shortRole.toLowerCase()} span${hasPositivePrior ? " (reinforced by address-shape context)" : ""}; ${blockedCount} invalid jump${blockedCount === 1 ? " is" : "s are"} blocked by the grammar lock.`
	}

	if (hasPositivePrior) {
		return `“${inspectedWord}” fits as ${inspectedHuman.label}, boosted by address-shape context clues.`
	}

	return `“${inspectedWord}” as ${inspectedHuman.label} is evaluated against every valid role for neighboring words.`
}

/**
 * Renders a calm, plain-English address decoding explorer with an opt-in Viterbi math view.
 */
export function ViterbiTrellis({
	trace,
	maxTags = 5,
	maxTokens = 8,
	defaultShowMath = false,
	className,
}: ViterbiTrellisProps): ReactNode {
	const sliderID = useId()

	const projected = useMemo(() => projectTrellisTrace(trace, { maxTags, maxTokens }), [trace, maxTags, maxTokens])

	const stages = useMemo(() => buildStages(projected.tokens), [projected.tokens])

	const [showMath, setShowMath] = useState(defaultShowMath)
	const [stageIndex, setStageIndex] = useState<number | null>(null)
	const [maskEnabled, setMaskEnabled] = useState(true)
	const [usePriors, setUsePriors] = useState(true)
	const [perturbationState, setPerturbationState] = useState<{ text: string; value: number } | null>(null)

	const [selectedCoord, setSelectedCoord] = useState<{ text: string; tokenIndex: number; tagIndex: number } | null>(
		null
	)

	const [hoveredReadingID, setHoveredReadingID] = useState<string | null>(null)

	const effectiveStageIndex =
		showMath && stageIndex !== null && stageIndex < stages.length ? stageIndex : Math.max(0, stages.length - 1)

	const activeStage = stages[effectiveStageIndex] ?? stages[0]!
	const target = projected.perturbationTarget

	const activePerturbationValue =
		target && perturbationState && perturbationState.text === projected.text ? perturbationState.value : null

	const sliderValue = activePerturbationValue ?? (target ? (usePriors ? target.baseEmission : target.baseLogit) : 0)
	const isPerturbed = activePerturbationValue !== null

	const activePerturbation = useMemo(
		() =>
			target && activePerturbationValue !== null
				? { tokenIndex: target.tokenIndex, tagIndex: target.tagIndex, value: activePerturbationValue }
				: null,
		[target, activePerturbationValue]
	)

	const result = useMemo(
		() => solveTrellis(projected, { maskEnabled, usePriors, perturbation: activePerturbation }),
		[projected, maskEnabled, usePriors, activePerturbation]
	)

	const competingReadings = useMemo(
		() => rankCompetingReadings(projected, result, { maskEnabled, usePriors, perturbation: activePerturbation }),
		[projected, result, maskEnabled, usePriors, activePerturbation]
	)

	const humanizedTags = useMemo(
		() => projected.tags.map((bioTag) => humanizeBIOTag(bioTag, projected.tags)),
		[projected.tags]
	)

	const cellActions = useMemo(
		() => projected.tags.map((bioTag) => humanizeCellAction(bioTag, projected.tags)),
		[projected.tags]
	)

	// Compute the exact best candidate path and hypothetical classification ending at each row of the final word.
	const finalRowOutcomes = useMemo(() => {
		const lastToken = projected.tokens.length - 1

		if (lastToken < 0) return []

		return projected.tags.map((_, tagIndex) => {
			const path = reconstructPathToCell(result.dp, lastToken, tagIndex)

			if (!path) {
				return { path: null, classification: null as HypotheticalClassification | null, segments: null }
			}

			const bioTags = path.map((row) => projected.tags[row]!)

			return {
				path,
				classification: classifyHypotheticalReading(projected.tokens, bioTags),
				segments: buildReadingSegments(projected.tokens, bioTags),
			}
		})
	}, [projected.tags, projected.tokens, result.dp])

	// Normalize column emissions to [0.08, 1] so the plain-English fit bars show relative word strength.
	const columnFitRatios = useMemo(
		() =>
			result.dp.map((column) => {
				const values = column.map((cell) => cell.emission)
				const maxVal = Math.max(...values)
				const minVal = Math.min(...values)
				const span = Math.max(1, maxVal - minVal)

				return column.map((cell) => {
					const ratio = (cell.emission - minVal) / span

					return MIN_FIT_GAUGE_RATIO + ratio * (MAX_FIT_GAUGE_RATIO - MIN_FIT_GAUGE_RATIO)
				})
			}),
		[result.dp]
	)

	const defaultTokenIndex =
		target && isPerturbed && target.tokenIndex + 1 < projected.tokens.length
			? target.tokenIndex + 1
			: Math.max(0, projected.tokens.length - 1)

	const defaultTagIndex = result.bestPath[defaultTokenIndex] ?? 0

	const inspectedToken =
		selectedCoord &&
		selectedCoord.text === projected.text &&
		selectedCoord.tokenIndex < projected.tokens.length &&
		selectedCoord.tagIndex < projected.tags.length
			? selectedCoord.tokenIndex
			: defaultTokenIndex

	const inspectedTag =
		selectedCoord &&
		selectedCoord.text === projected.text &&
		selectedCoord.tokenIndex < projected.tokens.length &&
		selectedCoord.tagIndex < projected.tags.length
			? selectedCoord.tagIndex
			: defaultTagIndex

	const inspectedCell: TrellisDPCell | null = result.dp[inspectedToken]?.[inspectedTag] ?? null

	if (!projected.tokens.length || !projected.tags.length) {
		return null
	}

	const showOutcomeColumn = !showMath && activeStage.showBacktrack

	const svgWidth =
		SVG_TAG_LABEL_WIDTH +
		(projected.tokens.length - 1) * SVG_COL_SPACING +
		SVG_NODE_WIDTH +
		(showOutcomeColumn ? SVG_OUTCOME_GAP + SVG_OUTCOME_COL_WIDTH : SVG_PADDING_RIGHT)

	const svgHeight = SVG_HEADER_HEIGHT + projected.tags.length * SVG_ROW_SPACING + SVG_PADDING_BOTTOM

	const hoveredReading = hoveredReadingID
		? (competingReadings.find((reading) => reading.id === hoveredReadingID) ?? null)
		: null

	const selectedCellPath =
		selectedCoord && selectedCoord.text === projected.text
			? reconstructPathToCell(result.dp, selectedCoord.tokenIndex, selectedCoord.tagIndex)
			: null

	const previewedPath =
		hoveredReading && hoveredReading.status !== "winner"
			? hoveredReading.path
			: selectedCellPath && selectedCoord && result.bestPath[selectedCoord.tokenIndex] !== selectedCoord.tagIndex
				? selectedCellPath
				: null

	const previewIsBlocked = hoveredReading ? !hoveredReading.isBIOValid : false

	const conflictValue = target
		? Number(Math.min(target.max, target.greedyFlipAt + CONFLICT_BOOST_MARGIN).toFixed(1))
		: null

	const handleToggleConflict = () => {
		if (!target || conflictValue === null) return

		if (isPerturbed) {
			setPerturbationState(null)
			setSelectedCoord(null)

			return
		}

		setPerturbationState({ text: projected.text, value: conflictValue })
		setStageIndex(stages.length - 1)

		const followToken = target.tokenIndex + 1

		if (followToken < projected.tokens.length) {
			setSelectedCoord({
				text: projected.text,
				tokenIndex: followToken,
				tagIndex: result.bestPath[followToken] ?? 0,
			})
		}
	}

	const handleReset = () => {
		setMaskEnabled(true)
		setUsePriors(true)
		setPerturbationState(null)
		setStageIndex(stages.length - 1)
		setSelectedCoord(null)
	}

	const handleNodeKeyDown = (event: KeyboardEvent<SVGGElement>, tokenIndex: number, tagIndex: number) => {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault()
			setSelectedCoord({ text: projected.text, tokenIndex, tagIndex })
		}
	}

	const columnCenterX = (t: number) => SVG_TAG_LABEL_WIDTH + SVG_NODE_WIDTH / 2 + t * SVG_COL_SPACING
	const rowCenterY = (y: number) => SVG_HEADER_HEIGHT + SVG_NODE_HEIGHT / 2 + y * SVG_ROW_SPACING

	const summaryText = buildSummaryText({
		tokens: projected.tokens,
		bestTags: result.bestTags,
		bestIsBIOValid: result.bestIsBIOValid,
		greedyTags: result.greedyTags,
		greedyIsBIOValid: result.greedyIsBIOValid,
		targetToken: target?.token ?? null,
		hasPriorDelta: projected.hasPriorDelta,
		usePriors,
	})

	const lastTokenIndex = projected.tokens.length - 1

	const cellCallout = buildCellCallout({
		hoveredReading,
		inspectedCell,
		inspectedHuman: inspectedCell ? (humanizedTags[inspectedCell.tagIndex] ?? null) : null,
		inspectedWord: inspectedCell ? (projected.tokens[inspectedCell.tokenIndex] ?? null) : null,
		tokenCount: projected.tokens.length,
		usePriors,
		bestLastTag: result.bestPath[lastTokenIndex],
		finalOutcome: inspectedCell ? (finalRowOutcomes[inspectedCell.tagIndex] ?? null) : null,
	})

	const priorSummary = projected.appliedPriors.length ? projected.appliedPriors.join(", ") : "priors"
	const anyPriorBoost = usePriors && competingReadings.some((reading) => reading.priorSharePercent > 0)

	return (
		<div className={cx("mw-trellis", className)} data-testid="viterbi-trellis">
			{/* Concise status and takeaway (avoids repeating the winning spans above Competing readings) */}
			<div className="mw-trellis__lead">
				<span
					className={cx(
						"mw-trellis__status-pill",
						result.bestIsBIOValid ? "mw-trellis__status-pill--valid" : "mw-trellis__status-pill--invalid"
					)}
				>
					{result.bestIsBIOValid ? "Valid address grammar" : "Invalid grammar"}
				</span>
				<p className="mw-trellis__takeaway">{summaryText}</p>
			</div>

			{/* Calm control strip: direct scenario test + OS-native checkboxes + corner math toggle */}
			<div className="mw-trellis__toolbar">
				<div className="mw-trellis__toolbar-group">
					{target ? (
						<button
							type="button"
							className={cx("mw-trellis__action", isPerturbed && "mw-trellis__action--active")}
							aria-pressed={isPerturbed}
							onClick={handleToggleConflict}
						>
							{isPerturbed ? `Restore “${target.token}”` : `What if “${target.token}” looks like noise?`}
						</button>
					) : null}

					<label className="mw-trellis__switch">
						<input type="checkbox" checked={maskEnabled} onChange={(event) => setMaskEnabled(event.target.checked)} />
						<span>Grammar lock</span>
					</label>

					{projected.hasPriorDelta ? (
						<label className="mw-trellis__switch">
							<input type="checkbox" checked={usePriors} onChange={(event) => setUsePriors(event.target.checked)} />
							<span>Context clues</span>
						</label>
					) : null}
				</div>

				<div className="mw-trellis__toolbar-right">
					{isPerturbed || !maskEnabled || !usePriors ? (
						<button type="button" className="mw-trellis__link-btn" onClick={handleReset}>
							Reset
						</button>
					) : null}
					<button
						type="button"
						className={cx("mw-trellis__mode-btn", showMath && "mw-trellis__mode-btn--active")}
						aria-pressed={showMath}
						onClick={() => setShowMath((current) => !current)}
					>
						{showMath ? "Hide decoder math" : "Show decoder math"}
					</button>
				</div>
			</div>

			<CompetingReadingsPanel
				readings={competingReadings}
				anyPriorBoost={anyPriorBoost}
				showMath={showMath}
				priorSummary={priorSummary}
				hoveredReadingID={hoveredReadingID}
				onHoverReading={setHoveredReadingID}
			/>

			{/* Opt-in engineer controls: stage stepper and emission slider */}
			{showMath ? (
				<div className="mw-trellis__math-controls">
					<div className="mw-trellis__stepper" role="group" aria-label="Viterbi decode stages">
						{stages.map((stage, index) => (
							<button
								key={stage.id}
								type="button"
								className={cx("mw-trellis__step-btn", index === effectiveStageIndex && "mw-trellis__step-btn--active")}
								aria-pressed={index === effectiveStageIndex}
								onClick={() => setStageIndex(index)}
							>
								{index + 1}. {stage.label}
							</button>
						))}
					</div>

					{target ? (
						<div className="mw-trellis__slider-row">
							<label htmlFor={sliderID} className="mw-trellis__slider-label">
								Override <code>{target.token}</code> <code>{target.tag}</code> emission:{" "}
								<strong>{formatTrellisScore(sliderValue)}</strong>
							</label>
							<input
								id={sliderID}
								type="range"
								className="mw-trellis__slider"
								min={target.min}
								max={target.max}
								step={target.step}
								value={sliderValue}
								onChange={(event) => {
									setPerturbationState({ text: projected.text, value: Number(event.target.value) })
									setStageIndex(stages.length - 1)
								}}
							/>
							<span className="mw-trellis__slider-hint">
								Word-by-word flips at {formatTrellisScore(target.greedyFlipAt)}
								{target.viterbiFlipAt !== null
									? ` · BIO-masked Viterbi switches at ${formatTrellisScore(target.viterbiFlipAt)}`
									: ""}
							</span>
						</div>
					) : null}
				</div>
			) : null}

			{/* Path flow / Viterbi lattice */}
			<section className="mw-trellis__section" aria-label={showMath ? "Viterbi lattice" : "How the words connect"}>
				<div className="mw-trellis__section-head">
					<h3 className="mw-trellis__section-title">
						{showMath ? "Viterbi lattice & scores" : "How the words connect"}
					</h3>
					<span className="mw-trellis__section-hint">
						{showMath
							? "Click any cell to inspect incoming transitions."
							: "Hover a competing reading or role to trace its hypothetical outcome."}
					</span>
				</div>

				<div className={cx("mw-trellis__workspace", showMath && "mw-trellis__workspace--split")}>
					<div className="mw-trellis__svg-wrap">
						<svg
							className="mw-trellis__svg"
							viewBox={`0 0 ${svgWidth} ${svgHeight}`}
							role="img"
							aria-label={`Viterbi decoding trellis for ${projected.text}`}
						>
							{/* Column headers */}
							{projected.tokens.map((token, t) => (
								<g key={`col-${t}`}>
									{showMath ? (
										<text x={columnCenterX(t)} y={14} textAnchor="middle" className="mw-trellis__col-index">
											t={t}
										</text>
									) : null}
									<text
										x={columnCenterX(t)}
										y={showMath ? 31 : 24}
										textAnchor="middle"
										className="mw-trellis__col-token"
									>
										{token}
									</text>
								</g>
							))}

							{showOutcomeColumn ? (
								<text
									x={columnCenterX(projected.tokens.length - 1) + SVG_NODE_WIDTH / 2 + SVG_OUTCOME_GAP + 14}
									y={24}
									textAnchor="start"
									className="mw-trellis__outcome-header"
								>
									Hypothetical reading
								</text>
							) : null}

							{/* Row labels */}
							{projected.tags.map((bioTag, y) => (
								<text
									key={`row-${bioTag}`}
									x={SVG_TAG_LABEL_WIDTH - 14}
									y={rowCenterY(y) + 4}
									textAnchor="end"
									className={cx("mw-trellis__row-label", showMath && "mw-trellis__row-label--mono")}
								>
									{showMath ? bioTag : humanizedTags[y]!.label}
								</text>
							))}

							{/* Connections between adjacent words */}
							{result.dp.map((column, t) => {
								if (t === 0 || t > activeStage.activeUpToToken) return null

								return column.map((cell) => {
									const x2 = columnCenterX(t) - SVG_NODE_WIDTH / 2
									const y2 = rowCenterY(cell.tagIndex)

									return cell.incoming.map((candidate) => {
										const x1 = columnCenterX(t - 1) + SVG_NODE_WIDTH / 2
										const y1 = rowCenterY(candidate.prevTagIndex)

										const isOptimalEdge =
											activeStage.showBacktrack &&
											result.bestPath[t] === cell.tagIndex &&
											result.bestPath[t - 1] === candidate.prevTagIndex

										const isPreviewEdge =
											previewedPath !== null &&
											t < previewedPath.length &&
											previewedPath[t] === cell.tagIndex &&
											previewedPath[t - 1] === candidate.prevTagIndex

										const isBlockedGreedyEdge =
											candidate.isMasked &&
											result.greedyPath[t - 1] === candidate.prevTagIndex &&
											result.greedyPath[t] === cell.tagIndex

										// Keep the plain-English canvas quiet by hiding unchallenged blocked jumps.
										if (!showMath && candidate.isMasked && !isBlockedGreedyEdge && !isPreviewEdge) {
											return null
										}

										if (isBlockedGreedyEdge || (isPreviewEdge && candidate.isMasked)) {
											const stopX = x1 + (x2 - x1) * BLOCKED_STUB_RATIO
											const stopY = y1 + (y2 - y1) * BLOCKED_STUB_RATIO

											return (
												<g key={`blocked-${t}-${candidate.prevTagIndex}-${cell.tagIndex}`}>
													<line
														x1={x1}
														y1={y1}
														x2={stopX}
														y2={stopY}
														className="mw-trellis__edge mw-trellis__edge--blocked-stub"
													/>
													<line
														x1={stopX}
														y1={stopY - 6}
														x2={stopX}
														y2={stopY + 6}
														className="mw-trellis__edge-barrier"
													/>
												</g>
											)
										}

										if (candidate.isMasked) {
											return (
												<path
													key={`mask-${t}-${candidate.prevTagIndex}-${cell.tagIndex}`}
													d={cubicPath(x1, y1, x2, y2)}
													className="mw-trellis__edge mw-trellis__edge--masked"
												/>
											)
										}

										const edgeClass = isOptimalEdge
											? "mw-trellis__edge--optimal"
											: isPreviewEdge
												? previewIsBlocked
													? "mw-trellis__edge--preview-blocked"
													: "mw-trellis__edge--preview"
												: candidate.isWinner
													? "mw-trellis__edge--backpointer"
													: "mw-trellis__edge--candidate"

										return (
											<path
												key={`edge-${t}-${candidate.prevTagIndex}-${cell.tagIndex}`}
												d={cubicPath(x1, y1, x2, y2)}
												className={cx("mw-trellis__edge", edgeClass)}
											/>
										)
									})
								})
							})}

							{/* Platform nodes */}
							{result.dp.map((column, t) => {
								const columnActive = t <= activeStage.activeUpToToken

								return column.map((cell) => {
									const x = columnCenterX(t) - SVG_NODE_WIDTH / 2
									const y = rowCenterY(cell.tagIndex) - SVG_NODE_HEIGHT / 2
									const onOptimalPath = activeStage.showBacktrack && result.bestPath[t] === cell.tagIndex
									const isSelected = t === inspectedToken && cell.tagIndex === inspectedTag
									const unreachable = columnActive && !Number.isFinite(cell.score)
									const hasDelta = Math.abs(cell.priorDelta) > MIN_VISIBLE_PRIOR_DELTA

									const fitWidth = Math.round(
										(columnFitRatios[t]?.[cell.tagIndex] ?? MIN_FIT_GAUGE_RATIO) * FIT_BAR_INNER_WIDTH
									)

									return (
										<g
											key={`node-${t}-${cell.tagIndex}`}
											className={cx(
												"mw-trellis__node",
												onOptimalPath && "mw-trellis__node--optimal",
												isSelected && "mw-trellis__node--selected",
												unreachable && "mw-trellis__node--unreachable"
											)}
											role="button"
											tabIndex={0}
											aria-label={`${projected.tokens[t]} as ${humanizedTags[cell.tagIndex]!.label}`}
											onClick={() => setSelectedCoord({ text: projected.text, tokenIndex: t, tagIndex: cell.tagIndex })}
											onMouseEnter={() =>
												setSelectedCoord({ text: projected.text, tokenIndex: t, tagIndex: cell.tagIndex })
											}
											onKeyDown={(event) => handleNodeKeyDown(event, t, cell.tagIndex)}
										>
											<rect
												x={x}
												y={y}
												width={SVG_NODE_WIDTH}
												height={SVG_NODE_HEIGHT}
												rx={8}
												className="mw-trellis__node-box"
											/>
											{showMath ? (
												<>
													<text x={x + 10} y={y + 19} className="mw-trellis__node-emission">
														E: {formatTrellisScore(cell.emission)}
														{hasDelta ? ` (${formatTrellisScore(cell.priorDelta)})` : ""}
													</text>
													<text x={x + 10} y={y + 37} className="mw-trellis__node-score">
														{columnActive ? `V: ${formatTrellisScore(cell.score)}` : "V: —"}
													</text>
												</>
											) : (
												<>
													<text x={x + 12} y={y + 20} className="mw-trellis__node-caption">
														{unreachable
															? "Not allowed here"
															: onOptimalPath
																? `✓ ${cellActions[cell.tagIndex]!}`
																: cellActions[cell.tagIndex]!}
													</text>
													<rect
														x={x + 12}
														y={y + 29}
														width={FIT_BAR_INNER_WIDTH}
														height={6}
														rx={3}
														className="mw-trellis__fit-track"
													/>
													<rect
														x={x + 12}
														y={y + 29}
														width={unreachable ? 0 : fitWidth}
														height={6}
														rx={3}
														className={cx("mw-trellis__fit-fill", onOptimalPath && "mw-trellis__fit-fill--optimal")}
													/>
												</>
											)}
										</g>
									)
								})
							})}

							{/* Hypothetical classification annotations at the end of each candidate path */}
							{showOutcomeColumn
								? finalRowOutcomes.map((outcome, tagIndex) => {
										if (!outcome.classification) return null

										const lastToken = projected.tokens.length - 1
										const startX = columnCenterX(lastToken) + SVG_NODE_WIDTH / 2 + 4
										const endX = startX + SVG_OUTCOME_GAP
										const y = rowCenterY(tagIndex)
										const isWinnerRow = result.bestPath[lastToken] === tagIndex
										const isFocusedRow = inspectedToken === lastToken && inspectedTag === tagIndex

										return (
											<g
												key={`outcome-${tagIndex}`}
												className={cx(
													"mw-trellis__outcome-node",
													isWinnerRow && "mw-trellis__outcome-node--winner",
													isFocusedRow && "mw-trellis__outcome-node--focused"
												)}
												role="button"
												tabIndex={0}
												aria-label={`Hypothetical reading ending in ${humanizedTags[tagIndex]!.label}: ${outcome.classification.label}`}
												onClick={() => setSelectedCoord({ text: projected.text, tokenIndex: lastToken, tagIndex })}
												onMouseEnter={() => setSelectedCoord({ text: projected.text, tokenIndex: lastToken, tagIndex })}
												onKeyDown={(event) => handleNodeKeyDown(event, lastToken, tagIndex)}
											>
												<line x1={startX} y1={y} x2={endX} y2={y} className="mw-trellis__outcome-tick" />
												<text x={endX + 8} y={y + 4} textAnchor="start" className="mw-trellis__outcome-label">
													{outcome.classification.label}
												</text>
											</g>
										)
									})
								: null}
						</svg>
					</div>

					{showMath && inspectedCell ? (
						<TrellisInspectorPanel token={projected.tokens[inspectedCell.tokenIndex]!} cell={inspectedCell} />
					) : null}
				</div>

				{!showMath && cellCallout ? <p className="mw-trellis__callout">{cellCallout}</p> : null}
			</section>

			{projected.truncatedTokens > 0 ? (
				<p className="mw-trellis__footnote">
					Showing the first {projected.tokens.length} words ({projected.truncatedTokens} more omitted for readability).
				</p>
			) : null}
		</div>
	)
}
