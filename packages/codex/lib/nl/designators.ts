// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   The designators a Dutch address uses: the Postbus, building and room words,
 *   floors, and the relation words of a query.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/nldEn.pdf UPU, Netherlands addressing sheet}
 * @see {@link https://en.wiktionary.org/wiki/nabij Wiktionary, nabij}
 * @see {@link https://en.wiktionary.org/wiki/naast Wiktionary, naast}
 * @see {@link https://en.wiktionary.org/wiki/tegenover Wiktionary, tegenover}
 * @see {@link https://en.wiktionary.org/wiki/bij Wiktionary, bij}
 * @see {@link https://en.wiktionary.org/wiki/buurt Wiktionary, buurt}
 */

import { designatorRowsFromLevels, type PostalDesignatorTable, LEVEL_LEXICON_SOURCE } from "#designators/concepts"
import { NL_LATN_DESIGNATORS } from "#designators/language-lexicons"
import { NL_LEVEL_DESIGNATORS } from "#designators/level-semantics"

const UPU_NETHERLANDS = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/nldEn.pdf"

const NL = { script: "Latn", language: "nl" } as const

/**
 * Dutch postal designators.
 */
export const NL_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "NL",
	rows: [
		// Delivery services.
		{
			...NL,
			spelling: "Postbus",
			abbreviations: [],
			position: "prefix",
			concept: "post_office_box",
			source: UPU_NETHERLANDS,
		},
		// Premise and sub-premise, as the UPU sheet writes `Gebouw Westpoint Kamer 8 II`.
		{
			...NL,
			spelling: "Gebouw",
			abbreviations: [],
			position: "prefix",
			concept: "building",
			source: UPU_NETHERLANDS,
		},
		{
			...NL,
			spelling: "Kamer",
			abbreviations: [],
			position: "prefix",
			concept: "room",
			source: UPU_NETHERLANDS,
		},
		// Floors.
		...designatorRowsFromLevels(NL_LEVEL_DESIGNATORS, { ...NL, source: LEVEL_LEXICON_SOURCE }),
		// Relation words in a query.
		NL_LATN_DESIGNATORS.near_nabij!,
		NL_LATN_DESIGNATORS.near_bij!,
		NL_LATN_DESIGNATORS.beside_naast!,
		NL_LATN_DESIGNATORS.opposite_tegenover!,
		NL_LATN_DESIGNATORS.near_in_de_buurt_van!,
	],
}
