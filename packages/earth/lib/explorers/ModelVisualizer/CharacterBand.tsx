// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The character band: the traced text drawn one character at a time, each in the color of
 *   the label of the token covering it, with the token's confidence as the color's weight.
 *
 *   A character between tokens, such as the space SentencePiece folds into the next piece,
 *   is drawn plain, and a newline breaks the band's line.
 */

import type { TraceTokenLike } from "@mailwoman/browser-runtime/types"
import type { TokenizedPiece } from "@mailwoman/neural/input/byte-units"
import React, { useMemo } from "react"

import { characterBandCells, familyOrder, labelFamily, labelHue } from "./helpers.ts"

import styles from "./styles.module.css"

export interface CharacterBandProps {
	text: string
	tokens: readonly TraceTokenLike[]
	/**
	 * The model's label list.
	 * Its order fixes each family's hue.
	 */
	labels: readonly string[]
	/**
	 * Optional index-aligned pieces providing explicit boundary metadata when `tokens` omit it.
	 */
	pieces?: readonly TokenizedPiece[]
	/**
	 * Show explicit boundary markers (`␣`, `↵`, `‿`) when true, or plain spaces when false.
	 * Defaults to true.
	 */
	showBoundaryMarkers?: boolean
}

/**
 * Renders every character of `text` under the label of the token whose `[start, end)` span holds it.
 */
export function CharacterBand({
	text,
	tokens,
	labels,
	pieces,
	showBoundaryMarkers = true,
}: CharacterBandProps): React.JSX.Element {
	const order = useMemo(() => familyOrder(labels), [labels])

	const cells = useMemo(
		() => characterBandCells(text, tokens, { pieces, showBoundaryMarkers }),
		[text, tokens, pieces, showBoundaryMarkers]
	)

	return (
		<div className={styles.charBand} aria-label="Characters by label">
			{cells.map((cell, cellIndex) => {
				if (cell.kind === "break") {
					return <span key={`break-${cellIndex}`} className={styles.charBreak} />
				}

				if (cell.kind === "boundary") {
					return (
						<span
							key={`boundary-${cellIndex}`}
							className={styles.char}
							data-o=""
							data-boundary={cell.boundary}
							title={`${cell.boundary} boundary`}
						>
							{cell.glyph}
						</span>
					)
				}

				const { token, display } = cell
				const hue = token ? labelHue(token.label, order) : null

				if (!token || hue === null) {
					return (
						<span key={`char-${cellIndex}`} className={styles.char} data-o={token ? "" : undefined}>
							{display}
						</span>
					)
				}

				return (
					<span
						key={`char-${cellIndex}`}
						className={styles.char}
						data-family={labelFamily(token.label)}
						title={`${token.label} ${(token.confidence * 100).toFixed(0)}%`}
						style={{
							// The hue is the family.
							// The confidence sets how much of the family's color shows.
							backgroundColor: `hsl(${hue} 70% 50% / ${(0.2 + 0.6 * token.confidence).toFixed(2)})`,
						}}
					>
						{display}
					</span>
				)
			})}
		</div>
	)
}
