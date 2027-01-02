// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Browser-, Worker-, and Node-safe SymSpell 1-delete and skeleton candidate filtering helpers
 * shared by the SQLite and byte-range candidate lookups.
 */

import { allowsScriptEdit1Recovery } from "@mailwoman/codex/names/script-folds"
import { jaroWinkler, levenshteinSimilarity, oneEditDistance } from "@mailwoman/match/comparators"
import { weightedEditSimilarity } from "@mailwoman/match/weighted-edit"

import { firstCodePoint } from "#candidate/del1/keys"
import { CANDIDATE_SKEL_MAX_MATCHED_KEYS } from "#candidate/skel/keys"
import type { NameKey } from "#labels/street/normalize"

/**
 * Maximum number of verified 1-edit `name_key` candidates returned by a `candidate_del1` probe.
 */
export const DEL1_MAX_MATCHED_KEYS = 128

/**
 * Combined Jaro-Winkler / normalized Levenshtein word similarity in `[0, 1]`.
 */
export function wordFuzzySimilarity(a: string, b: string): number {
	return Math.max(jaroWinkler(a, b), levenshteinSimilarity(a, b))
}

/**
 * Counts space-separated words in a folded name key.
 */
export function wordCount(key: string): number {
	return key ? key.split(" ").length : 0
}

/**
 * Builds an FTS5 trigram `OR` query string for `s`.
 */
export function ftsTrigramQuery(s: string): string {
	const grams = new Set<string>()

	for (let i = 0; i + 3 <= s.length; i++) {
		const g = s.slice(i, i + 3)

		if (/^[\p{L}\p{N} ]{3}$/u.test(g)) {
			grams.add(g)
		}
	}

	return [...grams].map((g) => `"${g}"`).join(" OR ")
}

/**
 * Filters raw `candidate_del1` rows with script and 1-edit guards, then caps and ranks
 * by fuzzy and weighted edit similarity.
 */
export function filterAndRankDel1NameKeys(
	hits: ReadonlyArray<{ readonly name_key: string }>,
	nameKey: NameKey,
	hasCountryEvidence: boolean,
	queryKeyFold: (key: NameKey) => NameKey
): string[] {
	const queryFirst = firstCodePoint(nameKey)
	const matched = new Set<string>()

	for (const hit of hits) {
		const nk = queryKeyFold(String(hit.name_key) as NameKey)

		if (nk === nameKey || matched.has(nk)) continue

		if (!allowsScriptEdit1Recovery(nameKey, nk)) continue

		if (oneEditDistance(nameKey, nk) > 1) continue

		if (!hasCountryEvidence && firstCodePoint(nk) !== queryFirst) continue

		matched.add(nk)
	}

	const keys = [...matched]

	if (keys.length <= DEL1_MAX_MATCHED_KEYS) return keys

	return keys
		.map((nk) => ({ nk, s: Math.max(wordFuzzySimilarity(nameKey, nk), weightedEditSimilarity(nameKey, nk)) }))
		.toSorted((a, b) => b.s - a.s)
		.slice(0, DEL1_MAX_MATCHED_KEYS)
		.map((h) => h.nk)
}

/**
 * Deduplicates and ranks `candidate_skel` rows, abstaining past {@link CANDIDATE_SKEL_MAX_MATCHED_KEYS}.
 */
export function filterSkeletonNameKeys(
	hits: ReadonlyArray<{ readonly name_key: string }>,
	nameKey: NameKey,
	queryKeyFold: (key: NameKey) => NameKey
): string[] {
	if (hits.length > CANDIDATE_SKEL_MAX_MATCHED_KEYS) return []

	const matched = new Set<string>()

	for (const hit of hits) {
		const nk = queryKeyFold(String(hit.name_key) as NameKey)

		if (nk === nameKey || matched.has(nk)) continue

		matched.add(nk)
	}

	return [...matched]
		.map((nk) => ({ nk, s: weightedEditSimilarity(nameKey, nk) }))
		.toSorted((left, right) => right.s - left.s)
		.map((entry) => entry.nk)
}
