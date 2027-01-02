// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * SymSpell 1-delete and multilingual skeleton key-matching helpers for {@link WOFCandidateTableLookup}.
 */

import { isShortHanJapaneseToken } from "@mailwoman/codex/names/script-folds"
import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import type { DatabaseClient } from "@mailwoman/sqlite/client"

import { CANDIDATE_DEL1_MAX_LENGTH, CANDIDATE_DEL1_TABLE, del1Keys } from "#candidate/del1/keys"
import { filterAndRankDel1NameKeys, filterSkeletonNameKeys } from "#candidate/lookup/fuzzy/pure"
import type { CandidateDatabase } from "#candidate/schema"
import { candidateSkelKey } from "#candidate/skel/keys"
import type { NameKey } from "#labels/street/normalize"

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

	return filterAndRankDel1NameKeys(hits, nameKey, hasCountryEvidence, queryKeyFold)
}

/**
 * Probes `candidate_skel` for skeleton matches and abstains past `CANDIDATE_SKEL_MAX_MATCHED_KEYS`.
 */
export function matchSkeletonNameKeys(
	skelProbe: ReturnType<DatabaseClient["prepare"]>,
	queryKeyFold: (key: NameKey) => NameKey,
	nameKey: NameKey
): string[] {
	const skel = candidateSkelKey(nameKey)

	if (!skel) return []

	const hits = allRows<{ name_key: string }>(skelProbe, skel)

	return filterSkeletonNameKeys(hits, nameKey, queryKeyFold)
}
