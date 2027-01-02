// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared locale-scope matching rule for locale-restricted vocabularies
 * (variant aliases, POI taxonomy synonyms, and activity lexicon phrases).
 */

/**
 * How a record's locale scope met the locale a query was read under.
 *
 * - `unscoped` — the record declares no locales and answers under any.
 * - `exact` — the query's locale tag is one the record declares.
 * - `language` — only the language subtag agrees.
 *   Weaker on purpose: a regional phrasing reached through its language by
 *   itself is a guess about the region.
 */
export type LocaleScope = "unscoped" | "exact" | "language"

/**
 * One locale-scoped record matched under one locale.
 */
export interface LocaleScopeMatch {
	scope: LocaleScope
	/**
	 * `1` for `unscoped` and `exact`, `0.5` for `language`.
	 */
	confidence: number
}

/**
 * Decides how a locale-scoped record answers under a detected locale.
 *
 * - `unscoped` (confidence 1) when the record declares no locales at all.
 * - `exact` (confidence 1) when the detected locale is one the record declares.
 * - `language` (confidence 0.5) when only the language subtag agrees.
 * - `null` for every scoped record when the locale is unknown.
 */
export function resolveLocaleScope(
	locales: ReadonlyArray<string> | null | undefined,
	locale: string | undefined
): LocaleScopeMatch | null {
	if (!locales) return { scope: "unscoped", confidence: 1 }

	if (!locale) return null

	if (locales.includes(locale)) return { scope: "exact", confidence: 1 }

	const language = locale.split(/[-_]/)[0]

	if (locales.some((tag) => tag.split(/[-_]/)[0] === language)) return { scope: "language", confidence: 0.5 }

	return null
}
