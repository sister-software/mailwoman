// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   Saudi postal designators: the delivery service and office in English and the premise,
 *   sub-premise, floor and relation words in Arabic.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/sauEn.pdf UPU Saudi Arabia addressing sheet (Saudi Post)}
 * @see {@link https://splonline.com.sa/ar/po-box/ Saudi Post: صناديق البريد العادية}
 * @see {@link https://en.wiktionary.org/wiki/near Wiktionary: near (translations)}
 * @see {@link https://en.wiktionary.org/wiki/مبنى Wiktionary: مبنى}
 * @see {@link https://en.wiktionary.org/wiki/شقة Wiktionary: شقة}
 * @see {@link https://en.wiktionary.org/wiki/طابق Wiktionary: طابق}
 * @see {@link https://en.wiktionary.org/wiki/قرب Wiktionary: قرب}
 * @see {@link https://en.wiktionary.org/wiki/بجانب Wiktionary: بجانب}
 */

import type { PostalDesignatorRow, PostalDesignatorTable } from "#designators/concepts"
import { AR_ARAB_DESIGNATORS } from "#designators/language-lexicons"

const UPU_SOURCE = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/sauEn.pdf"

const arabic = { script: "Arab", language: "ar" } as const satisfies Pick<PostalDesignatorRow, "script" | "language">

/**
 * The designator rows for Saudi Arabia, each carrying the published list it was read from.
 */
export const SA_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "SA",
	rows: [
		{
			...arabic,
			spelling: "صندوق البريد",
			abbreviations: ["ص.ب"],
			position: "prefix",
			concept: "post_office_box",
			source: "https://splonline.com.sa/ar/po-box/",
		},
		AR_ARAB_DESIGNATORS.near!,
		{
			spelling: "P.O. Box",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "post_office_box",
			language: "en",
			source: UPU_SOURCE,
		},
		{
			spelling: "Office",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "office",
			language: "en",
			source: UPU_SOURCE,
		},
		AR_ARAB_DESIGNATORS.building!,
		AR_ARAB_DESIGNATORS.apartment!,
		AR_ARAB_DESIGNATORS.floor!,
		AR_ARAB_DESIGNATORS.near_2!,
		AR_ARAB_DESIGNATORS.beside!,
	],
}
