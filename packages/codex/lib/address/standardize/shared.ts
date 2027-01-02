// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Shared recording and line-extraction helpers for the postal standardizers.
 */

import type { AddressRendering, ComponentDict } from "#address/render"
import type { ComponentTag } from "#component"

/**
 * One field rewrite applied during standardization.
 *
 * @public
 */
export interface StandardizationChange {
	readonly field: ComponentTag
	readonly before: string
	readonly after: string
	readonly reason: string
}

/**
 * Creates a component dictionary paired with a change recorder that writes
 * non-empty normalized values and records every trimmed rewrite.
 */
export function createStandardizationRecorder(): {
	readonly out: ComponentDict
	readonly changes: StandardizationChange[]
	readonly record: (field: ComponentTag, before: string, after: string, reason: string) => void
} {
	const out: ComponentDict = {}
	const changes: StandardizationChange[] = []

	const record = (field: ComponentTag, before: string, after: string, reason: string): void => {
		if (after) {
			out[field] = after
		}

		if (before.trim() !== after) {
			changes.push({ field, before: before.trim(), after, reason })
		}
	}

	return { out, changes, record }
}

/**
 * Splits a rendered address into trimmed, non-empty envelope lines.
 */
export function linesFromRendering(rendering: AddressRendering, collapseWhitespace = false): string[] {
	const rawLines: string[] = []
	let current: string[] = []

	for (const piece of rendering.pieces) {
		if (piece.tag === null && piece.text === "\n") {
			const joined = current.join("")

			rawLines.push((collapseWhitespace ? joined.replaceAll(/\s+/gu, " ") : joined).trim())
			current = []

			continue
		}

		current.push(piece.text)
	}

	if (current.length) {
		const joined = current.join("")

		rawLines.push((collapseWhitespace ? joined.replaceAll(/\s+/gu, " ") : joined).trim())
	}

	return rawLines.filter((line) => line.length > 0)
}
