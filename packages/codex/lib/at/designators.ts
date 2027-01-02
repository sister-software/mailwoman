// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   The designators an Austrian address uses: the Postfach, floors, and the relation words of a query.
 *   The floor and relation words are the German ones.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/autEn.pdf UPU, Austria addressing sheet}
 * @see {@link https://en.wiktionary.org/wiki/in_der_Nähe Wiktionary, in der Nähe}
 * @see {@link https://en.wiktionary.org/wiki/bei Wiktionary, bei}
 * @see {@link https://en.wiktionary.org/wiki/neben Wiktionary, neben}
 * @see {@link https://en.wiktionary.org/wiki/gegenüber Wiktionary, gegenüber}
 * @see {@link https://en.wiktionary.org/wiki/apartment#Translations Wiktionary, apartment, translations}
 * @see {@link https://en.wiktionary.org/wiki/Whg. Wiktionary, Whg.}
 * @see {@link https://en.wiktionary.org/wiki/building#Translations Wiktionary, building, translations}
 * @see {@link https://en.wiktionary.org/wiki/entrance#Translations Wiktionary, entrance, translations}
 * @see {@link https://en.wiktionary.org/wiki/Aufgang Wiktionary, Aufgang}
 * @see {@link https://en.wiktionary.org/wiki/Stiege Wiktionary, Stiege}
 * @see {@link https://en.wiktionary.org/wiki/meiner Wiktionary, meiner}
 */

import {
	designatorRowsFromLevels,
	type PostalDesignatorTable,
	WIKTIONARY,
	LEVEL_LEXICON_SOURCE,
} from "#designators/concepts"
import { DE_LATN_DESIGNATORS } from "#designators/language-lexicons"
import { DE_LEVEL_DESIGNATORS } from "#designators/level-semantics"

const UPU_AUSTRIA = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/autEn.pdf"

const DE = { script: "Latn", language: "de" } as const

/**
 * Austrian postal designators.
 */
export const AT_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "AT",
	rows: [
		// Delivery services.
		{
			...DE,
			spelling: "Postfach",
			abbreviations: [],
			position: "prefix",
			concept: "post_office_box",
			source: UPU_AUSTRIA,
		},
		// Floors.
		...designatorRowsFromLevels(DE_LEVEL_DESIGNATORS, { ...DE, source: LEVEL_LEXICON_SOURCE }),
		// Relation words in a query.
		DE_LATN_DESIGNATORS.near_in_der_nahe_von!,
		DE_LATN_DESIGNATORS.near_bei!,
		DE_LATN_DESIGNATORS.beside_neben!,
		DE_LATN_DESIGNATORS.opposite_gegenuber!,
		// Premise and sub-premise.
		{
			...DE,
			spelling: "Wohnung",
			abbreviations: ["Whg."],
			position: "prefix",
			concept: "apartment",
			source: `${WIKTIONARY}apartment#Translations and ${WIKTIONARY}Whg.`,
		},
		DE_LATN_DESIGNATORS.building_gebaude!,
		DE_LATN_DESIGNATORS.entrance_eingang!,
		DE_LATN_DESIGNATORS.staircase_aufgang!,
		{
			...DE,
			spelling: "Stiege",
			abbreviations: [],
			position: "prefix",
			concept: "staircase",
			source: `${WIKTIONARY}Stiege`,
		},
		// Near the asker.
		DE_LATN_DESIGNATORS.near_asker_in_meiner_nahe!,
	],
}
