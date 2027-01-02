// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   Singapore designators in English, Chinese and Malay: the block, the `#floor-unit` number
 *   and the relation words that a Singapore address or query uses.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/sgpEn.pdf UPU Singapore addressing profile}
 * @see {@link https://en.wiktionary.org/wiki/附近 Wiktionary 附近}
 * @see {@link https://en.wiktionary.org/wiki/旁边 Wiktionary 旁边}
 * @see {@link https://en.wiktionary.org/wiki/对面 Wiktionary 对面}
 * @see {@link https://en.wiktionary.org/wiki/dekat Wiktionary dekat}
 * @see {@link https://en.wiktionary.org/wiki/post_office_box Wiktionary post office box (translations)}
 * @see {@link https://en.wiktionary.org/wiki/near Wiktionary near (translations)}
 * @see {@link https://en.wiktionary.org/wiki/me Wiktionary me}
 * @see {@link https://en.wiktionary.org/wiki/我 Wiktionary 我}
 * @see {@link https://en.wiktionary.org/wiki/saya Wiktionary saya}
 */

import { type PostalDesignatorTable, WIKTIONARY } from "#designators/concepts"
import { EN_LATN_DESIGNATORS, MS_LATN_DESIGNATORS, ZH_HANS_DESIGNATORS } from "#designators/language-lexicons"

const UPU_SINGAPORE = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/sgpEn.pdf"

/**
 * Singapore's designator rows, each carrying the published list it was checked against.
 */
export const SG_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "SG",
	rows: [
		{
			spelling: "Blk",
			abbreviations: ["Block"],
			script: "Latn",
			position: "prefix",
			concept: "block",
			language: "en",
			source: UPU_SINGAPORE,
		},
		{
			spelling: "#",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "unit",
			language: "en",
			source: UPU_SINGAPORE,
		},
		{
			spelling: "-",
			abbreviations: ["–"],
			script: "Latn",
			position: "infix",
			concept: "unit",
			language: "en",
			source: UPU_SINGAPORE,
		},
		ZH_HANS_DESIGNATORS.near!,
		ZH_HANS_DESIGNATORS.beside!,
		ZH_HANS_DESIGNATORS.opposite!,
		MS_LATN_DESIGNATORS.near_dekat!,
		{
			spelling: "邮政信箱",
			abbreviations: [],
			script: "Hans",
			position: "prefix",
			concept: "post_office_box",
			language: "zh",
			source: `${WIKTIONARY}post_office_box#Translations`,
		},
		EN_LATN_DESIGNATORS.near_near_3!,
		EN_LATN_DESIGNATORS.near_asker_near_me!,
		ZH_HANS_DESIGNATORS.near_asker!,
		MS_LATN_DESIGNATORS.near_asker_dekat_saya!,
	],
}
