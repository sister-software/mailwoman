// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Internal helper for trimming whitespace off UTF-16 character ranges.
 */

import type { TextSpan } from "#types"

/**
 * Trims surrounding whitespace from the half-open range `[start, end)` in `text`
 * and returns a {@link TextSpan}, or `null` when the trimmed range is empty.
 */
export function trimmedTextSpan(text: string, start: number, end: number): TextSpan | null {
	let lo = start
	let hi = end

	while (lo < hi && /\s/u.test(text[lo]!)) {
		lo++
	}

	while (hi > lo && /\s/u.test(text[hi - 1]!)) {
		hi--
	}

	if (lo >= hi) return null

	return { start: lo, end: hi, body: text.slice(lo, hi) }
}
