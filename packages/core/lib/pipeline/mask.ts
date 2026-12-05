// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Computes a structural mask string from a {@link QueryShapeLite}.
 *
 * A mask reduces each token to its character class symbol and keeps digit run lengths up to six characters.
 * It collapses consecutive equal `+`-suffixed symbols except `9+`, and inserts `,`
 * when a token crosses a segment boundary.
 */

import type { QueryShapeLite } from "#pipeline/types"
import { codePointLength } from "#strings/code-points"

const MAX_EXPLICIT_DIGIT_LENGTH = 6

const COLLAPSIBLE_SYMBOLS: ReadonlySet<string> = new Set(["A+", "X+", "C+", "K+", "R+"])

function tokenSymbol(tokenClass: string, body: string): string {
	switch (tokenClass) {
		case "digit": {
			const length = codePointLength(body)

			return length >= 1 && length <= MAX_EXPLICIT_DIGIT_LENGTH ? "9".repeat(length) : "9+"
		}

		case "alpha":
			return "A+"

		case "mixed":
			return "X+"

		case "cjk":
			return "C+"

		case "cyrillic":
			return "K+"

		case "arabic":
			return "R+"

		case "punct":
			return body

		default:
			return "X+"
	}
}

function segmentIndexForOffset(
	segments: NonNullable<QueryShapeLite["segments"]>,
	offset: number,
	hint: number
): number | null {
	for (let index = hint; index < segments.length; index++) {
		const segment = segments[index]!

		if (segment.span && offset >= segment.span.start && offset < segment.span.end) {
			return segment.index
		}
	}

	for (let index = 0; index < hint && index < segments.length; index++) {
		const segment = segments[index]!

		if (segment.span && offset >= segment.span.start && offset < segment.span.end) {
			return segment.index
		}
	}

	return null
}

/**
 * Returns the structural mask of `shape`, or `null` when `shape.tokenClasses`
 * or `shape.segments` is `null`.
 *
 * Symbols are separated by single spaces:
 *
 * - `digit` of 1 to 6 characters becomes `9` repeated once per character.
 *   Seven or more characters becomes `9+`.
 * - `alpha`, `mixed`, `cjk`, `cyrillic`, and `arabic` become `A+`, `X+`, `C+`, `K+`, and `R+`.
 * - `punct` keeps its own token text.
 * - Consecutive equal `+`-suffixed symbols collapse to one, except `9+`.
 * - A token whose segment differs from the previous token's segment is preceded by `,`.
 */
export function queryShapeMask(shape: Pick<QueryShapeLite, "tokenClasses" | "segments">): string | null {
	const { tokenClasses, segments } = shape

	if (tokenClasses == null || segments == null) return null

	if (!tokenClasses.length) return ""

	const symbols: string[] = []
	let previousSegment: number | null = null
	let segmentCursor = 0

	for (const token of tokenClasses) {
		const currentSegment = segmentIndexForOffset(segments, token.span.start, segmentCursor)

		if (currentSegment != null) {
			while (segmentCursor < segments.length && segments[segmentCursor]!.index < currentSegment) {
				segmentCursor++
			}

			if (previousSegment != null && currentSegment !== previousSegment) {
				symbols.push(",")
			}

			previousSegment = currentSegment
		}

		const symbol = tokenSymbol(token.class, token.span.body)

		if (symbols.length && symbols.at(-1) === symbol && COLLAPSIBLE_SYMBOLS.has(symbol)) {
			continue
		}

		symbols.push(symbol)
	}

	return symbols.join(" ")
}
