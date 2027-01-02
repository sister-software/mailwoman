// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   The designators a Swiss address uses, in German, French and Italian: the Postfach
 *   and case postale, the floors of each language, and the relation words of a query.
 *
 *   The Italian casella postale reads from the Italian Wikipedia article,
 *   and the Romansh forms have no row.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/cheEn.pdf UPU, Switzerland addressing sheet}
 * @see {@link https://www.post.ch/de/briefe-versenden/adressieren-und-gestalten/sendungen-richtig-adressieren Swiss Post, Sendungen richtig adressieren}
 * @see {@link https://en.wiktionary.org/wiki/in_der_Nähe Wiktionary, in der Nähe}
 * @see {@link https://en.wiktionary.org/wiki/bei Wiktionary, bei}
 * @see {@link https://en.wiktionary.org/wiki/neben Wiktionary, neben}
 * @see {@link https://en.wiktionary.org/wiki/gegenüber Wiktionary, gegenüber}
 * @see {@link https://en.wiktionary.org/wiki/près_de Wiktionary, près de}
 * @see {@link https://en.wiktionary.org/wiki/à_côté_de Wiktionary, à côté de}
 * @see {@link https://en.wiktionary.org/wiki/en_face_de Wiktionary, en face de}
 * @see {@link https://en.wiktionary.org/wiki/vicino Wiktionary, vicino}
 * @see {@link https://en.wiktionary.org/wiki/accanto Wiktionary, accanto}
 * @see {@link https://it.wikipedia.org/wiki/Casella_postale Wikipedia, Casella postale}
 * @see {@link https://en.wiktionary.org/wiki/apartment#Translations Wiktionary, apartment, translations}
 * @see {@link https://en.wiktionary.org/wiki/Whg. Wiktionary, Whg.}
 * @see {@link https://en.wiktionary.org/wiki/building#Translations Wiktionary, building, translations}
 * @see {@link https://en.wiktionary.org/wiki/entrance#Translations Wiktionary, entrance, translations}
 * @see {@link https://en.wiktionary.org/wiki/Aufgang Wiktionary, Aufgang}
 * @see {@link https://en.wiktionary.org/wiki/opposite#Translations Wiktionary, opposite, translations}
 * @see {@link https://en.wiktionary.org/wiki/moi Wiktionary, moi}
 * @see {@link https://en.wiktionary.org/wiki/meiner Wiktionary, meiner}
 * @see {@link https://en.wiktionary.org/wiki/me Wiktionary, me}
 */

import {
	designatorRowsFromLevels,
	type PostalDesignatorTable,
	WIKTIONARY,
	LEVEL_LEXICON_SOURCE,
} from "#designators/concepts"
import { DE_LATN_DESIGNATORS, FR_LATN_DESIGNATORS, IT_LATN_DESIGNATORS } from "#designators/language-lexicons"
import { DE_LEVEL_DESIGNATORS, FR_LEVEL_DESIGNATORS, IT_LEVEL_DESIGNATORS } from "#designators/level-semantics"

const UPU_SWITZERLAND = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/cheEn.pdf"

const SWISS_POST_ADDRESSING =
	"https://www.post.ch/de/briefe-versenden/adressieren-und-gestalten/sendungen-richtig-adressieren"

const DE = { script: "Latn", language: "de" } as const
const FR = { script: "Latn", language: "fr" } as const
const IT = { script: "Latn", language: "it" } as const

/**
 * Swiss postal designators.
 */
export const CH_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "CH",
	rows: [
		// Delivery services.
		{
			...DE,
			spelling: "Postfach",
			abbreviations: [],
			position: "prefix",
			concept: "post_office_box",
			source: SWISS_POST_ADDRESSING,
		},
		{
			...FR,
			spelling: "Case postale",
			abbreviations: [],
			position: "prefix",
			concept: "post_office_box",
			source: UPU_SWITZERLAND,
		},
		// Floors.
		...designatorRowsFromLevels(DE_LEVEL_DESIGNATORS, { ...DE, source: LEVEL_LEXICON_SOURCE }),
		...designatorRowsFromLevels(FR_LEVEL_DESIGNATORS, { ...FR, source: LEVEL_LEXICON_SOURCE }),
		...designatorRowsFromLevels(IT_LEVEL_DESIGNATORS, { ...IT, source: LEVEL_LEXICON_SOURCE }),
		// Relation words in a query, German.
		DE_LATN_DESIGNATORS.near_in_der_nahe_von!,
		DE_LATN_DESIGNATORS.near_bei!,
		DE_LATN_DESIGNATORS.beside_neben!,
		DE_LATN_DESIGNATORS.opposite_gegenuber!,
		// Relation words in a query, French.
		FR_LATN_DESIGNATORS.near_pres_de!,
		FR_LATN_DESIGNATORS.beside_a_cote_de!,
		FR_LATN_DESIGNATORS.opposite_en_face_de!,
		// Relation words in a query, Italian.
		IT_LATN_DESIGNATORS.near_vicino_a!,
		IT_LATN_DESIGNATORS.beside_accanto_a!,
		// Delivery services and premise words added from the language's own references.
		{
			...IT,
			spelling: "Casella postale",
			abbreviations: ["C.P."],
			position: "prefix",
			concept: "post_office_box",
			source: "https://it.wikipedia.org/wiki/Casella_postale",
		},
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
		IT_LATN_DESIGNATORS.opposite_di_fronte_a!,
		// Near the asker.
		FR_LATN_DESIGNATORS.near_asker_pres_de_moi!,
		DE_LATN_DESIGNATORS.near_asker_in_meiner_nahe!,
		IT_LATN_DESIGNATORS.near_asker_vicino_a_me!,
	],
}
