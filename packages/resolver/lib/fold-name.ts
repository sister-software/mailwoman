// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   One shared script-preserving name fold for the resolver's commune reconciliation,
 *   the street tier's locality comparison, region coherence and span-rescore's key guards.
 *
 *   Its own module because those would otherwise import each other for it.
 */

import { foldMultilingualKey } from "@mailwoman/codex/names/normalize"

/**
 * Case-, width-, and Latin-diacritic-insensitive fold that preserves every Unicode script.
 *
 * Strips Latin combining marks and folds special Latin letters (`Łódź` → `lodz`, `Straße` → `strasse`).
 * Preserves non-Latin letters, digits, and script marks (`東京`, `ニューヨーク`, `Москва`, `金龍酒家`).
 */
export function foldName(s: string): string {
	return foldMultilingualKey(s, { hanMode: "none", stripPunctuation: true })
}
