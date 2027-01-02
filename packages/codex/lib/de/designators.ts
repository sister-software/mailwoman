// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   The designators a German address uses: the Postfach, poste restante, floors,
 *   and the relation words of a query.
 *
 *   The `Postfach` row reads its source from the Deutsche Post rule in `postfach.ts`.
 *   The Packstation of the UPU sheet has no concept in the shared list, so it has no row.
 *
 * @see {@link https://www.deutschepost.de/de/b/briefumschlag-richtig-beschriften.html Deutsche Post, Briefumschlag richtig adressieren}
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/deuEn.pdf UPU, Germany addressing sheet}
 * @see {@link https://en.wiktionary.org/wiki/in_der_Nähe Wiktionary, in der Nähe}
 * @see {@link https://en.wiktionary.org/wiki/bei Wiktionary, bei}
 * @see {@link https://en.wiktionary.org/wiki/neben Wiktionary, neben}
 * @see {@link https://en.wiktionary.org/wiki/gegenüber Wiktionary, gegenüber}
 * @see {@link https://en.wiktionary.org/wiki/apartment#Translations Wiktionary, apartment, translations}
 * @see {@link https://en.wiktionary.org/wiki/Whg. Wiktionary, Whg.}
 * @see {@link https://en.wiktionary.org/wiki/building#Translations Wiktionary, building, translations}
 * @see {@link https://en.wiktionary.org/wiki/entrance#Translations Wiktionary, entrance, translations}
 * @see {@link https://en.wiktionary.org/wiki/Aufgang Wiktionary, Aufgang}
 * @see {@link https://en.wiktionary.org/wiki/meiner Wiktionary, meiner}
 */

import { DE_POSTFACH_RULES } from "#de/postfach"
import {
	designatorRowsFromLevels,
	type PostalDesignatorTable,
	WIKTIONARY,
	LEVEL_LEXICON_SOURCE,
} from "#designators/concepts"
import { DE_LATN_DESIGNATORS } from "#designators/language-lexicons"
import { DE_LEVEL_DESIGNATORS } from "#designators/level-semantics"

const UPU_GERMANY = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/deuEn.pdf"

const DE = { script: "Latn", language: "de" } as const

/**
 * German postal designators.
 */
export const DE_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "DE",
	rows: [
		// Delivery services.
		{
			...DE,
			spelling: DE_POSTFACH_RULES[0].designator,
			abbreviations: [],
			position: "prefix",
			concept: "post_office_box",
			source: DE_POSTFACH_RULES[0].citation.url,
		},
		{
			...DE,
			spelling: "Postlagernd",
			abbreviations: [],
			position: "standalone",
			concept: "poste_restante",
			source: UPU_GERMANY,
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
		// Near the asker.
		DE_LATN_DESIGNATORS.near_asker_in_meiner_nahe!,
	],
}
