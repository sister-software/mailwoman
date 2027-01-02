// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   Egyptian postal designators: the delivery service in English and the premise,
 *   sub-premise, floor and relation words in Arabic.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/egyEn.pdf UPU Egypt addressing sheet (Egypt Post)}
 * @see {@link https://en.wiktionary.org/wiki/near Wiktionary: near (translations)}
 * @see {@link https://en.wiktionary.org/wiki/مبنى Wiktionary: مبنى}
 * @see {@link https://en.wiktionary.org/wiki/شقة Wiktionary: شقة}
 * @see {@link https://en.wiktionary.org/wiki/طابق Wiktionary: طابق}
 * @see {@link https://en.wiktionary.org/wiki/قرب Wiktionary: قرب}
 * @see {@link https://en.wiktionary.org/wiki/بجانب Wiktionary: بجانب}
 */

import type { PostalDesignatorTable } from "#designators/concepts"
import { AR_ARAB_DESIGNATORS } from "#designators/language-lexicons"

/**
 * The designator rows for Egypt, each carrying the published list it was read from.
 */
export const EG_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "EG",
	rows: [
		AR_ARAB_DESIGNATORS.near!,
		{
			spelling: "P. O. Box",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "post_office_box",
			language: "en",
			source: "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/egyEn.pdf",
		},
		AR_ARAB_DESIGNATORS.building!,
		AR_ARAB_DESIGNATORS.apartment!,
		AR_ARAB_DESIGNATORS.floor!,
		AR_ARAB_DESIGNATORS.near_2!,
		AR_ARAB_DESIGNATORS.beside!,
	],
}
