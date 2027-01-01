// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * SymSpell 1-delete and multilingual skeleton key-matching helpers for {@link WOFCandidateTableLookup}.
 */

import { allowsScriptEdit1Recovery, isShortHanJapaneseToken } from "@mailwoman/codex/names/script-folds"
import { jaroWinkler, levenshteinSimilarity, oneEditDistance } from "@mailwoman/match/comparators"
import { weightedEditSimilarity } from "@mailwoman/match/weighted-edit"
import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

import { CANDIDATE_DEL1_MAX_LENGTH, CANDIDATE_DEL1_TABLE, del1Keys, firstCodePoint } from "#candidate/del1/keys"
import type { CandidateDatabase } from "#candidate/schema"
import { CANDIDATE_SKEL_MAX_MATCHED_KEYS, candidateSkelKey } from "#candidate/skel/keys"
import type { NameKey } from "#labels/street/normalize"

const DEL1_MAX_MATCHED_KEYS = 128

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
 * Probes `candidate_del1` in one sorted `del_key IN (...)` batch and returns verified
 * 1-edit `name_key` candidates, ranked by edit and weighted similarity when capped.
 */
export function matchDel1NameKeys(
	database: DatabaseClient<CandidateDatabase>,
	del1Probes: Map<number, ReturnType<DatabaseClient["prepare"]>>,
	queryKeyFold: (key: NameKey) => NameKey,
	nameKey: NameKey,
	hasCountryEvidence: boolean
): string[] {
	if (isShortHanJapaneseToken(nameKey)) return []

	const queryDelKeys = del1Keys(nameKey, CANDIDATE_DEL1_MAX_LENGTH + 1)

	if (!queryDelKeys.length) return []

	let stmt = del1Probes.get(queryDelKeys.length)

	if (!stmt) {
		const placeholders = queryDelKeys.map(() => "?").join(",")

		stmt = database.prepare(`SELECT DISTINCT name_key FROM ${CANDIDATE_DEL1_TABLE} WHERE del_key IN (${placeholders})`)
		del1Probes.set(queryDelKeys.length, stmt)
	}

	const hits = allRows<{ name_key: string }>(stmt, ...queryDelKeys)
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

	return (
		keys
			.map((nk) => ({ nk, s: Math.max(wordFuzzySimilarity(nameKey, nk), weightedEditSimilarity(nameKey, nk)) }))
			// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly-built array on a hot path
			.sort((a, b) => b.s - a.s)
			.slice(0, DEL1_MAX_MATCHED_KEYS)
			.map((h) => h.nk)
	)
}

/**
 * Probes `candidate_skel` for skeleton matches and abstains past {@link CANDIDATE_SKEL_MAX_MATCHED_KEYS}.
 */
export function matchSkeletonNameKeys(
	skelProbe: ReturnType<DatabaseClient["prepare"]>,
	queryKeyFold: (key: NameKey) => NameKey,
	nameKey: NameKey
): string[] {
	const skel = candidateSkelKey(nameKey)

	if (!skel) return []

	const hits = allRows<{ name_key: string }>(skelProbe, skel)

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
