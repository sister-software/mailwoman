// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The country one parse is read as and the placetype-pair prior selection for a parse.
 */

import type { ParseOpts } from "#classifier/options"
import type { PlacetypePairPriorOpts } from "#placetype/pair-prior"

/**
 * The country a parse's tree resolves containment for: the caller's stated country,
 * or the locale classifier's confident country when the caller states none.
 */
export function containmentCountry(
	localeCountry: { country: string; confidence: number } | null,
	declaredCountry: string | null | undefined
): string | null {
	return declaredCountry?.trim().toUpperCase() || localeCountry?.country || null
}

/**
 * The placetype-pair prior options a parse applies.
 *
 * `"inherit"` (the default) takes `configured`, `"off"` takes none.
 * An options object replaces `configured`.
 */
export function parsePairPrior(
	configured: PlacetypePairPriorOpts | undefined,
	opts: Pick<ParseOpts, "placetypePair"> | undefined
): PlacetypePairPriorOpts | undefined {
	const selection = opts?.placetypePair ?? "inherit"

	return selection === "inherit" ? configured : selection === "off" ? undefined : selection
}
