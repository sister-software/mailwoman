// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   Malaysia designators in Malay: the delivery service, premise, floor
 *   and relation words that a Malaysian address or query uses.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/mysEn.pdf UPU Malaysia addressing profile}
 * @see {@link https://en.wiktionary.org/wiki/menara Wiktionary menara}
 * @see {@link https://en.wiktionary.org/wiki/tingkat Wiktionary tingkat}
 * @see {@link https://en.wiktionary.org/wiki/dekat Wiktionary dekat}
 * @see {@link https://en.wiktionary.org/wiki/near Wiktionary near (translations)}
 * @see {@link https://en.wiktionary.org/wiki/me Wiktionary me}
 * @see {@link https://en.wiktionary.org/wiki/saya Wiktionary saya}
 */

import { type PostalDesignatorTable, WIKTIONARY } from "#designators/concepts"
import { EN_LATN_DESIGNATORS, MS_LATN_DESIGNATORS } from "#designators/language-lexicons"

const UPU_MALAYSIA = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/mysEn.pdf"

/**
 * Malaysia's designator rows, each carrying the published list it was checked against.
 */
export const MY_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "MY",
	rows: [
		{
			spelling: "Peti Surat",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "post_office_box",
			language: "ms",
			source: UPU_MALAYSIA,
		},
		{
			spelling: "Beg Berkunci",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "private_bag",
			language: "ms",
			source: UPU_MALAYSIA,
		},
		{
			spelling: "Menara",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "tower",
			language: "ms",
			source: `${WIKTIONARY}menara`,
		},
		{
			spelling: "Tingkat",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "floor",
			language: "ms",
			source: `${WIKTIONARY}tingkat`,
		},
		MS_LATN_DESIGNATORS.near_dekat!,
		EN_LATN_DESIGNATORS.near_near_3!,
		EN_LATN_DESIGNATORS.near_asker_near_me!,
		MS_LATN_DESIGNATORS.near_asker_dekat_saya!,
	],
}
