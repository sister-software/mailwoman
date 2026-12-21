// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure, zero-SQLite registry and query-key composer for `candidate_key_fold`.
 *
 * Shared by the Node builder/reader (`candidate/key-fold.ts`) and browser/Worker
 * range readers (`@mailwoman/resolver-wof-wasm/httpvfs/resolver`).
 */

import { type NameKey, withArabicLetterVariantsFolded } from "#labels/street/normalize"

/**
 * The table that lists the folds applied to the artifact's `name_key` column, one row per fold.
 * An artifact without it applies none.
 */
export const CANDIDATE_KEY_FOLD_TABLE = "candidate_key_fold"

/**
 * The folds a candidate build can apply on top of `normalizeLocalityForKey`.
 */
export const CandidateKeyFold = {
	/**
	 * {@link withArabicLetterVariantsFolded}: hamza, madda, tatweel, and vowel marks dropped,
	 * `ٱ` written `ا`, `ى`/`ی`/`ے` written `ي`, `ة`/`ە`/`ہ` written `ه`, `ک` written `ك`.
	 */
	ArabicLetterVariants: "arabic-letter-variants",
} as const

export type CandidateKeyFold = (typeof CandidateKeyFold)[keyof typeof CandidateKeyFold]

/**
 * The key function of each fold, and the GLOB that selects the keys it can change.
 */
export const CANDIDATE_KEY_FOLD_SPECS: Readonly<
	Record<CandidateKeyFold, { fold: (key: NameKey) => NameKey; glob: string }>
> = {
	[CandidateKeyFold.ArabicLetterVariants]: { fold: withArabicLetterVariantsFolded, glob: "*[؀-ۿ]*" },
}

/**
 * Builds the query-key fold function for the fold names read from {@link CANDIDATE_KEY_FOLD_TABLE}.
 *
 * Returns the identity function when `foldNames` is empty.
 * Throws when an artifact records a fold name this reader doesn't implement.
 */
export function composeCandidateKeyFold(foldNames: readonly string[]): (key: NameKey) => NameKey {
	if (!foldNames.length) return (key) => key

	const folds = foldNames.map((name) => {
		const known = CANDIDATE_KEY_FOLD_SPECS[name as CandidateKeyFold]

		if (!known) throw new Error(`candidate.db records the key fold ${name}, which this reader doesn't implement`)

		return known.fold
	})

	return (key) => {
		let folded = key

		for (const fold of folds) {
			folded = fold(folded)
		}

		return folded
	}
}
