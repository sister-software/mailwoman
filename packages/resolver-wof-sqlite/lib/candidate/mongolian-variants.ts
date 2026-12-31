// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Stages standard Latin (`kh`) transliteration aliases for Mongolian place names recorded with ISO-9 `x` and apostrophes.
 */

import { EpistemicStatus, NameKind } from "@mailwoman/evidence"

import type { PlaceAttrs, StageRow } from "#candidate/place-attrs"
import { normalizeLocalityForKey } from "#labels/street/normalize"
import { detectNameScript } from "#schema/name-variant"

/**
 * Matches ASCII or typographic apostrophes used in ISO-9 Mongolian Latin transliterations (`o'`, `u'`).
 */
const MONGOLIAN_APOSTROPHE = /['\u2018\u2019\u02BC]/gu

/**
 * Converts a Mongolian ISO-9 Latin place name into standard English and Mongol
 * Post transliteration (`kh`, bare vowel).
 *
 * ISO-9 records use `x` for Cyrillic `х` and apostrophes for fronted vowels (`o'`, `u'`).
 * Examples include `Bayanzu'rx` (`Bayanzurkh`), `Su'xbaatar` (`Sukhbaatar`), `Xan-Uul` (`Khan-Uul`),
 * `Nalaix` (`Nalaikh`), `Songinoxairxan` (`Songinokhairkhan`), and `Bagaxangai` (`Bagakhangai`).
 *
 * Returns `null` when the name contains no `x` or `X` character.
 */
export function mongolianLatinVariant(name: string): string | null {
	if (!/[xX]/u.test(name)) return null

	const stripped = name.replaceAll(MONGOLIAN_APOSTROPHE, "")
	const transliterated = stripped.replaceAll("X", "Kh").replaceAll("x", "kh")

	return transliterated === name ? null : transliterated
}

/**
 * Stages derived Latin `kh` variant rows for Mongolian places recorded in ISO-9 `x` spelling.
 *
 * @returns The number of alias rows staged.
 */
export function stageMongolianLatinVariants(ctx: {
	attrs: Map<number, PlaceAttrs>
	iso2ByID: Map<number, string>
	stageRow: StageRow
	tx: { exec(sql: string): void }
}): number {
	let staged = 0

	ctx.tx.exec("BEGIN")

	for (const [sid, a] of ctx.attrs) {
		const iso2 = ctx.iso2ByID.get(a.cid)

		// country-branch: WOF stores Mongolian divisions in ISO-9 x/apostrophe Latin while Mongol Post uses kh.
		if (iso2 !== "MN") continue

		const variant = mongolianLatinVariant(a.name)

		if (!variant) continue

		const key = normalizeLocalityForKey(variant)

		if (!key || key === a.pkey) continue

		ctx.stageRow(key, a, sid, 0, {
			script: detectNameScript(key),
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Derived,
		})

		staged++
	}

	ctx.tx.exec("COMMIT")

	return staged
}
