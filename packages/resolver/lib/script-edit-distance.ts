// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Script-aware Damerau-Levenshtein edit distance helpers delegating to `@mailwoman/match/comparators`.
 *
 * Decomposes Korean Hangul syllables into NFD Jamo before scoring so single-Jamo typos
 * (`곰` vs `공`, `강남` vs `강담`) count as one Jamo edit rather than a full-syllable substitution.
 */

import { decomposeHangulJamo } from "@mailwoman/codex/names/script-folds"
import { damerauLevenshtein } from "@mailwoman/match/comparators"

/**
 * Computes normalized script-aware edit distance in `[0, 1]` over Unicode code points.
 */
export function scriptAwareNormalizedEditDistance(a: string, b: string): number {
	const left = decomposeHangulJamo(a)
	const right = decomposeHangulJamo(b)
	const longest = Math.max(Array.from(left).length, Array.from(right).length)

	if (longest === 0) return 0

	return damerauLevenshtein(left, right) / longest
}
