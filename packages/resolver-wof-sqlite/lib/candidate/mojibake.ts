// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Repairs single-character encoding mojibake inherited from upstream Who's On First and Quattroshapes records.
 */

/**
 * Matches the micro sign (`U+00B5`) when adjacent to a Latin letter.
 *
 * Quattroshapes imports of Central and Southeast European places decoded
 * lowercase `š` (`U+0161`) as `µ` (`U+00B5`).
 * That produced corrupted names such as `Niµ` (`Niš`), `Vrµac` (`Vršac`), `Duµanovac`
 * (`Dušanovac`), `Kolaµin` (`Kolašin`), `Viµegrad` (`Višegrad`), and `Santoµka` (`Santoška`).
 *
 * Greek lowercase mu uses `U+03BC`, so this pattern leaves Greek place names untouched.
 */
const SLAVIC_MICRO_SIGN = /(?<=\p{Script=Latin})\u00B5|\u00B5(?=\p{Script=Latin})/gu

/**
 * Replaces Latin-adjacent micro signs (`U+00B5`) with `š` (`U+0161`) in a candidate place name or alias.
 *
 * Returns the original string unchanged when it contains no micro sign.
 */
export function repairCandidateMojibake(name: string): string {
	if (!name.includes("\u00B5")) return name

	return name.replaceAll(SLAVIC_MICRO_SIGN, "š")
}
