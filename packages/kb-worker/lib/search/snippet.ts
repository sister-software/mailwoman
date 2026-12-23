// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The excerpt a search hit displays, with character ranges matching query tokens.
 *
 * The match is a case-insensitive substring scan that highlights text without affecting ranking.
 */

/**
 * Maximum characters included in one hit excerpt.
 */
export const SNIPPET_LENGTH = 160

/**
 * Context characters preserved before the first match.
 */
const LEAD = 40

function needles(tokens: readonly string[]): string[] {
	return tokens
		.map((token) => token.replaceAll(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase())
		.filter((token) => token !== "")
}

/**
 * Builds a bounded excerpt and sorted `[start, end]` highlight ranges for `content`.
 */
export function snippet(
	content: string,
	tokens: readonly string[]
): { snippet: string; highlights: [start: number, end: number][] } {
	const lower = content.toLowerCase()
	const terms = needles(tokens)
	const first = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0)
	const anchor = first.length ? Math.min(...first) : 0
	const start = Math.max(0, Math.min(anchor - LEAD, content.length - SNIPPET_LENGTH))
	const text = content.slice(start, start + SNIPPET_LENGTH)
	const window = text.toLowerCase()
	const highlights: [number, number][] = []

	for (const term of terms) {
		for (let index = window.indexOf(term); index >= 0; index = window.indexOf(term, index + term.length)) {
			highlights.push([index, index + term.length])
		}
	}

	highlights.sort((a, b) => a[0] - b[0])

	return { snippet: text, highlights }
}
