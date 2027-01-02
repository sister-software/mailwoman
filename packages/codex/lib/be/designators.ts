// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   The designators a Belgian address uses, in Dutch, French and German: the Postbus
 *   and boîte postale, the box number literals `bus`, `bte` and `box`, the building,
 *   floor and room words, and the relation words of a query.
 *
 *   The bpost sheet lists `n°` and `nr` as marks that must not stand between
 *   a street number and its box number.
 *   The rows record them as number marks.
 *
 *   The German premise words have no row, because the sheet lists German thoroughfare types only.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/belEn.pdf UPU, Belgium addressing sheet}
 * @see {@link https://en.wiktionary.org/wiki/nabij Wiktionary, nabij}
 * @see {@link https://en.wiktionary.org/wiki/naast Wiktionary, naast}
 * @see {@link https://en.wiktionary.org/wiki/tegenover Wiktionary, tegenover}
 * @see {@link https://en.wiktionary.org/wiki/bij Wiktionary, bij}
 * @see {@link https://en.wiktionary.org/wiki/près_de Wiktionary, près de}
 * @see {@link https://en.wiktionary.org/wiki/à_côté_de Wiktionary, à côté de}
 * @see {@link https://en.wiktionary.org/wiki/en_face_de Wiktionary, en face de}
 * @see {@link https://en.wiktionary.org/wiki/dans Wiktionary, dans}
 * @see {@link https://en.wiktionary.org/wiki/in_der_Nähe Wiktionary, in der Nähe}
 * @see {@link https://en.wiktionary.org/wiki/bei Wiktionary, bei}
 * @see {@link https://en.wiktionary.org/wiki/neben Wiktionary, neben}
 * @see {@link https://en.wiktionary.org/wiki/gegenüber Wiktionary, gegenüber}
 * @see {@link https://en.wiktionary.org/wiki/buurt Wiktionary, buurt}
 * @see {@link https://en.wiktionary.org/wiki/moi Wiktionary, moi}
 * @see {@link https://en.wiktionary.org/wiki/meiner Wiktionary, meiner}
 */

import { designatorRowsFromLevels, type PostalDesignatorTable, LEVEL_LEXICON_SOURCE } from "#designators/concepts"
import { DE_LATN_DESIGNATORS, FR_LATN_DESIGNATORS, NL_LATN_DESIGNATORS } from "#designators/language-lexicons"
import { DE_LEVEL_DESIGNATORS, FR_LEVEL_DESIGNATORS, NL_LEVEL_DESIGNATORS } from "#designators/level-semantics"

const UPU_BELGIUM = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/belEn.pdf"

const NL = { script: "Latn", language: "nl" } as const
const FR = { script: "Latn", language: "fr" } as const
const DE = { script: "Latn", language: "de" } as const
const EN = { script: "Latn", language: "en" } as const

/**
 * Belgian postal designators.
 */
export const BE_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "BE",
	rows: [
		// Delivery services.
		{
			...NL,
			spelling: "Postbus",
			abbreviations: [],
			position: "prefix",
			concept: "post_office_box",
			source: UPU_BELGIUM,
		},
		{
			...FR,
			spelling: "Boîte postale",
			abbreviations: [],
			position: "prefix",
			concept: "post_office_box",
			source: UPU_BELGIUM,
		},
		// Premise, as the sheet writes `Gebouw A - Verdiep 3 - Kamer 8`.
		{
			...NL,
			spelling: "Gebouw",
			abbreviations: ["geb."],
			position: "prefix",
			concept: "building",
			source: UPU_BELGIUM,
		},
		// Sub-premise: the box number inside a building, and the room.
		{
			...NL,
			spelling: "bus",
			abbreviations: [],
			position: "prefix",
			concept: "unit",
			source: UPU_BELGIUM,
		},
		{
			...FR,
			spelling: "bte",
			abbreviations: [],
			position: "prefix",
			concept: "unit",
			source: UPU_BELGIUM,
		},
		{
			...EN,
			spelling: "box",
			abbreviations: [],
			position: "prefix",
			concept: "unit",
			source: UPU_BELGIUM,
		},
		{
			...NL,
			spelling: "Kamer",
			abbreviations: [],
			position: "prefix",
			concept: "room",
			source: UPU_BELGIUM,
		},
		// Floors: the shared lexicons, then the word the sheet writes that the Dutch lexicon lacks.
		...designatorRowsFromLevels(NL_LEVEL_DESIGNATORS, { ...NL, source: LEVEL_LEXICON_SOURCE }),
		...designatorRowsFromLevels(FR_LEVEL_DESIGNATORS, { ...FR, source: LEVEL_LEXICON_SOURCE }),
		...designatorRowsFromLevels(DE_LEVEL_DESIGNATORS, { ...DE, source: LEVEL_LEXICON_SOURCE }),
		{
			...NL,
			spelling: "Verdiep",
			abbreviations: [],
			position: "prefix",
			concept: "floor",
			source: UPU_BELGIUM,
		},
		// Number marks.
		{
			...FR,
			spelling: "n°",
			abbreviations: [],
			position: "prefix",
			concept: "number_sign",
			source: UPU_BELGIUM,
		},
		{
			...NL,
			spelling: "nr",
			abbreviations: [],
			position: "prefix",
			concept: "number_sign",
			source: UPU_BELGIUM,
		},
		// Relation words in a query, Dutch.
		NL_LATN_DESIGNATORS.near_nabij!,
		NL_LATN_DESIGNATORS.near_bij!,
		NL_LATN_DESIGNATORS.beside_naast!,
		NL_LATN_DESIGNATORS.opposite_tegenover!,
		// Relation words in a query, French.
		FR_LATN_DESIGNATORS.near_pres_de!,
		FR_LATN_DESIGNATORS.beside_a_cote_de!,
		FR_LATN_DESIGNATORS.opposite_en_face_de!,
		FR_LATN_DESIGNATORS.in_dans!,
		// Relation words in a query, German.
		DE_LATN_DESIGNATORS.near_in_der_nahe_von!,
		DE_LATN_DESIGNATORS.near_bei!,
		DE_LATN_DESIGNATORS.beside_neben!,
		DE_LATN_DESIGNATORS.opposite_gegenuber!,
		NL_LATN_DESIGNATORS.near_in_de_buurt_van!,
		// Near the asker.
		FR_LATN_DESIGNATORS.near_asker_pres_de_moi!,
		DE_LATN_DESIGNATORS.near_asker_in_meiner_nahe!,
	],
}
