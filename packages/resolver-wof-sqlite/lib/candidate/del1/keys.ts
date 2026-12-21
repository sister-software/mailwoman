// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure, zero-dependency SymSpell 1-delete key helpers.
 *
 * The `candidate_del1` builder, native SQLite readers, and Worker range readers share them.
 */

/**
 * Name of the clustered `WITHOUT ROWID` SymSpell 1-delete index table.
 * It indexes prominent primary candidate names.
 */
export const CANDIDATE_DEL1_TABLE = "candidate_del1"

/**
 * Minimum Unicode code-point length indexed in {@link CANDIDATE_DEL1_TABLE}.
 *
 * Below four characters, single-character edits collide broadly across short names.
 */
const CANDIDATE_DEL1_MIN_LENGTH = 4

/**
 * Maximum Unicode code-point length indexed in {@link CANDIDATE_DEL1_TABLE}.
 *
 * Longer names fall back to `candidate_fts` and avoid excessive delete keys per entry.
 */
export const CANDIDATE_DEL1_MAX_LENGTH = 40

const HAS_LETTER_RE = /\p{L}/u

/**
 * Returns the first Unicode code point of `text`, or the empty string when `text` is empty.
 */
export function firstCodePoint(text: string): string {
	const cp = text.codePointAt(0)

	return typeof cp === "number" ? String.fromCodePoint(cp) : ""
}

/**
 * Computes the deduplicated SymSpell 1-delete key set (`{text} ∪ del1(text)`),
 * measured in Unicode code points.
 *
 * Returns an empty array when `text` contains no letter (skipping numeric postcodes)
 * or falls outside `[4, maxLength]` code points.
 */
export function del1Keys(text: string, maxLength = CANDIDATE_DEL1_MAX_LENGTH): string[] {
	if (!HAS_LETTER_RE.test(text)) return []

	const chars = Array.from(text)

	if (chars.length < CANDIDATE_DEL1_MIN_LENGTH || chars.length > maxLength) return []

	const seen = new Set<string>([text])

	for (let i = 0; i < chars.length; i++) {
		seen.add(chars.slice(0, i).join("") + chars.slice(i + 1).join(""))
	}

	// Lexicographical order keeps batched `WHERE del_key IN (...)` probes ascending on the B-tree.
	return [...seen].toSorted()
}
