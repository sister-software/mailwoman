// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The bare form of an admin-area name, per country, for countries whose names include a unit suffix.
 */

import { stripAdminSuffix, stripChomeSuffix } from "#jp/address-unit"

/**
 * Strips a trailing chōme block designator (`日本橋本石町 １丁目` → `日本橋本石町`) when present,
 * keeping the district's `町` suffix intact.
 *
 * Otherwise strips a trailing admin-unit suffix (`渋谷区` → `渋谷`, `東京都` → `東京`).
 */
function stripJapaneseUnitSuffix(name: string): string {
	const withoutChome = stripChomeSuffix(name)

	return withoutChome !== name ? withoutChome : stripAdminSuffix(name)
}

/**
 * Returns the name a place is written under without its trailing unit suffix, keyed by ISO 3166-1 alpha-2.
 *
 * A Japanese address may omit a ward, city, prefecture, or chōme suffix: `渋谷` for `渋谷区`,
 * `東京` for `東京都`, and `日本橋本石町` for `日本橋本石町 １丁目` or `日本橋本石町一丁目`.
 * A country is listed here only when its names include the suffix as a separate written unit.
 * A country absent from the table has no bare form.
 */
export const BARE_ADMIN_NAME: Readonly<Record<string, (name: string) => string>> = {
	JP: stripJapaneseUnitSuffix,
}

/**
 * The fewest characters a bare name may keep.
 *
 * A one-character remainder, such as `港` from `港区`, can be the ordinary word for port rather than a place.
 */
export const BARE_ADMIN_NAME_MIN_LENGTH = 2

/**
 * The bare form of `name` in `country`, or `null` when the country has no bare form
 * or the name keeps its suffix.
 */
export function bareAdminName(country: string, name: string): string | null {
	const bare = BARE_ADMIN_NAME[country.toUpperCase()]?.(name)

	if (!bare || bare === name || [...bare].length < BARE_ADMIN_NAME_MIN_LENGTH) return null

	return bare
}
