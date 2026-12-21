// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact top-to-bottom SVG sequence flow for vertical pipelines and narrow viewports.
 *
 * Places BIO roles along the top axis and address words down the left axis.
 */

import type { KeyboardEvent, ReactNode } from "react"

import { cx } from "#common/cx"
import type { ProjectedTrellis, TrellisDecodeResult } from "#pipeline/viterbi/engine"
import { humanizeBIOTag } from "#pipeline/viterbi/readings"

const VERTICAL_TOKEN_COL_WIDTH = 104
const VERTICAL_ROLE_SPACING = 88
const VERTICAL_NODE_WIDTH = 72
const VERTICAL_NODE_HEIGHT = 28
const VERTICAL_ROW_SPACING = 48
const VERTICAL_HEADER_HEIGHT = 28
const VERTICAL_PADDING_RIGHT = 12
const VERTICAL_PADDING_BOTTOM = 10
const MIN_FIT_RATIO = 0.1
const MAX_FIT_RATIO = 1
const FIT_INNER_WIDTH = 52
const BLOCKED_STUB_FRACTION = 0.44

function verticalCubic(x1: number, y1: number, x2: number, y2: number): string {
	const dy = (y2 - y1) * 0.5

	return `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`
}

export interface VerticalDecodeFlowProps {
	readonly projected: ProjectedTrellis
	readonly result: TrellisDecodeResult
	readonly previewedPath?: readonly number[] | null
	readonly previewIsBlocked?: boolean
	readonly selectedCoord?: { readonly tokenIndex: number; readonly tagIndex: number } | null
	readonly onSelectCell?: (tokenIndex: number, tagIndex: number) => void
}

/**
 * Renders tokens flowing top-to-bottom across plain-English role columns.
 */
export function VerticalDecodeFlow({
	projected,
	result,
	previewedPath = null,
	previewIsBlocked = false,
	selectedCoord = null,
	onSelectCell,
}: VerticalDecodeFlowProps): ReactNode {
	if (!projected.tokens.length || !projected.tags.length) return null

	const humanizedTags = projected.tags.map((bioTag) => humanizeBIOTag(bioTag, projected.tags))

	const svgWidth =
		VERTICAL_TOKEN_COL_WIDTH +
		(projected.tags.length - 1) * VERTICAL_ROLE_SPACING +
		VERTICAL_NODE_WIDTH +
		VERTICAL_PADDING_RIGHT

	const svgHeight =
		VERTICAL_HEADER_HEIGHT +
		(projected.tokens.length - 1) * VERTICAL_ROW_SPACING +
		VERTICAL_NODE_HEIGHT +
		VERTICAL_PADDING_BOTTOM

	const colCenterX = (tagIndex: number) =>
		VERTICAL_TOKEN_COL_WIDTH + VERTICAL_NODE_WIDTH / 2 + tagIndex * VERTICAL_ROLE_SPACING

	const rowCenterY = (tokenIndex: number) =>
		VERTICAL_HEADER_HEIGHT + VERTICAL_NODE_HEIGHT / 2 + tokenIndex * VERTICAL_ROW_SPACING

	const rowFitRatios = result.dp.map((column) => {
		const values = column.map((cell) => cell.emission)
		const maxVal = Math.max(...values)
		const minVal = Math.min(...values)
		const span = Math.max(1, maxVal - minVal)

		return column.map((cell) => MIN_FIT_RATIO + ((cell.emission - minVal) / span) * (MAX_FIT_RATIO - MIN_FIT_RATIO))
	})

	const handleKeyDown = (event: KeyboardEvent<SVGGElement>, tokenIndex: number, tagIndex: number) => {
		if ((event.key === "Enter" || event.key === " ") && onSelectCell) {
			event.preventDefault()
			onSelectCell(tokenIndex, tagIndex)
		}
	}

	return (
		<svg
			className="mw-vflow__svg"
			viewBox={`0 0 ${svgWidth} ${svgHeight}`}
			role="img"
			aria-label={`Vertical decode flow for ${projected.text}`}
		>
			{/* Role headers across the top */}
			{humanizedTags.map((human, tagIndex) => (
				<text
					key={`vhead-${projected.tags[tagIndex]}`}
					x={colCenterX(tagIndex)}
					y={18}
					textAnchor="middle"
					className="mw-vflow__col-header"
				>
					{human.isOutside ? "Skip" : human.label}
				</text>
			))}

			{/* Word labels down the left */}
			{projected.tokens.map((token, tokenIndex) => (
				<text
					key={`vtok-${tokenIndex}-${token}`}
					x={VERTICAL_TOKEN_COL_WIDTH - 12}
					y={rowCenterY(tokenIndex) + 4}
					textAnchor="end"
					className="mw-vflow__row-token"
				>
					{token}
				</text>
			))}

			{/* Vertical connections from token t-1 down to token t */}
			{result.dp.map((column, t) => {
				if (t === 0) return null

				const y1 = rowCenterY(t - 1) + VERTICAL_NODE_HEIGHT / 2
				const y2 = rowCenterY(t) - VERTICAL_NODE_HEIGHT / 2

				return column.map((cell) => {
					const x2 = colCenterX(cell.tagIndex)

					return cell.incoming.map((candidate) => {
						const x1 = colCenterX(candidate.prevTagIndex)

						const isOptimal = result.bestPath[t] === cell.tagIndex && result.bestPath[t - 1] === candidate.prevTagIndex

						const isPreview =
							previewedPath !== null &&
							t < previewedPath.length &&
							previewedPath[t] === cell.tagIndex &&
							previewedPath[t - 1] === candidate.prevTagIndex

						const isBlockedGreedy =
							candidate.isMasked &&
							result.greedyPath[t - 1] === candidate.prevTagIndex &&
							result.greedyPath[t] === cell.tagIndex

						if (candidate.isMasked && !isBlockedGreedy && !isPreview) {
							return null
						}

						if (isBlockedGreedy || (isPreview && candidate.isMasked)) {
							const stopX = x1 + (x2 - x1) * BLOCKED_STUB_FRACTION
							const stopY = y1 + (y2 - y1) * BLOCKED_STUB_FRACTION

							return (
								<g key={`vblock-${t}-${candidate.prevTagIndex}-${cell.tagIndex}`}>
									<line
										x1={x1}
										y1={y1}
										x2={stopX}
										y2={stopY}
										className="mw-trellis__edge mw-trellis__edge--blocked-stub"
									/>
									<line x1={stopX - 7} y1={stopY} x2={stopX + 7} y2={stopY} className="mw-trellis__edge-barrier" />
								</g>
							)
						}

						const edgeClass = isOptimal
							? "mw-trellis__edge--optimal"
							: isPreview
								? previewIsBlocked
									? "mw-trellis__edge--preview-blocked"
									: "mw-trellis__edge--preview"
								: candidate.isWinner
									? "mw-trellis__edge--backpointer"
									: "mw-trellis__edge--candidate"

						return (
							<path
								key={`vedge-${t}-${candidate.prevTagIndex}-${cell.tagIndex}`}
								d={verticalCubic(x1, y1, x2, y2)}
								className={cx("mw-trellis__edge", edgeClass)}
							/>
						)
					})
				})
			})}

			{/* Role cells for each token */}
			{result.dp.map((column, t) =>
				column.map((cell) => {
					const x = colCenterX(cell.tagIndex) - VERTICAL_NODE_WIDTH / 2
					const y = rowCenterY(t) - VERTICAL_NODE_HEIGHT / 2
					const onOptimal = result.bestPath[t] === cell.tagIndex
					const unreachable = !Number.isFinite(cell.score)

					const isSelected =
						selectedCoord !== null && selectedCoord.tokenIndex === t && selectedCoord.tagIndex === cell.tagIndex

					const fitWidth = Math.round((rowFitRatios[t]?.[cell.tagIndex] ?? MIN_FIT_RATIO) * FIT_INNER_WIDTH)

					return (
						<g
							key={`vnode-${t}-${cell.tagIndex}`}
							className={cx(
								"mw-trellis__node",
								onOptimal && "mw-trellis__node--optimal",
								isSelected && "mw-trellis__node--selected",
								unreachable && "mw-trellis__node--unreachable"
							)}
							role={onSelectCell ? "button" : undefined}
							tabIndex={onSelectCell ? 0 : undefined}
							aria-label={`${projected.tokens[t]} as ${humanizedTags[cell.tagIndex]!.label}`}
							onClick={onSelectCell ? () => onSelectCell(t, cell.tagIndex) : undefined}
							onKeyDown={onSelectCell ? (event) => handleKeyDown(event, t, cell.tagIndex) : undefined}
						>
							<rect
								x={x}
								y={y}
								width={VERTICAL_NODE_WIDTH}
								height={VERTICAL_NODE_HEIGHT}
								rx={7}
								className="mw-trellis__node-box"
							/>
							{unreachable ? (
								<text x={x + VERTICAL_NODE_WIDTH / 2} y={y + 18} textAnchor="middle" className="mw-vflow__locked">
									—
								</text>
							) : (
								<>
									<rect
										x={x + 10}
										y={y + 11}
										width={FIT_INNER_WIDTH}
										height={6}
										rx={3}
										className="mw-trellis__fit-track"
									/>
									<rect
										x={x + 10}
										y={y + 11}
										width={fitWidth}
										height={6}
										rx={3}
										className={cx("mw-trellis__fit-fill", onOptimal && "mw-trellis__fit-fill--optimal")}
									/>
								</>
							)}
						</g>
					)
				})
			)}
		</svg>
	)
}
