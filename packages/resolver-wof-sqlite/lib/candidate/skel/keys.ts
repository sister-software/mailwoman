// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure, zero-SQLite helpers for the `candidate_skel` (`name_skel`) phonetic/orthographic index.
 *
 * Shared by the Node builder/reader and browser/Worker range readers.
 */

import { isEligibleSkeleton, placeSkeleton } from "@mailwoman/codex/names/skeleton"

/**
 * Name of the clustered `WITHOUT ROWID` multilingual skeleton index table in `candidate.db`.
 */
export const CANDIDATE_SKEL_TABLE = "candidate_skel"

/**
 * Maximum matched `name_key` rows read from one `candidate_skel` bucket before abstaining
 * to prevent truncated or overly broad phonetic buckets from producing false matches.
 */
export const CANDIDATE_SKEL_MAX_MATCHED_KEYS = 64

const HAS_LETTER_RE = /\p{L}/u

/**
 * Computes the indexed `name_skel` key for `nameKey`.
 *
 * Returns `null` when `nameKey` holds no letters or yields a short skeleton.
 */
export function candidatePlaceSkeleton(nameKey: string): string | null {
	if (!HAS_LETTER_RE.test(nameKey)) return null

	const skel = placeSkeleton(nameKey)

	return isEligibleSkeleton(skel) ? skel : null
}
