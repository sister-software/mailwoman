// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   The designators an Irish address uses: floors and the relation words of a query.
 *
 *   The An Post address sheet on the UPU site lists no delivery service, premise
 *   or unit word, so the table has no such row.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/irlEn.pdf UPU, Ireland addressing sheet}
 * @see {@link https://en.wiktionary.org/wiki/near Wiktionary, near}
 * @see {@link https://en.wiktionary.org/wiki/next_to Wiktionary, next to}
 * @see {@link https://en.wiktionary.org/wiki/beside Wiktionary, beside}
 * @see {@link https://en.wiktionary.org/wiki/opposite Wiktionary, opposite}
 * @see {@link https://en.wiktionary.org/wiki/in Wiktionary, in}
 * @see {@link https://en.wiktionary.org/wiki/at Wiktionary, at}
 * @see {@link https://en.wiktionary.org/wiki/on Wiktionary, on}
 * @see {@link https://www.anpost.com/Post-Parcels/Receiving/Rent-a-PO-Box An Post, Rent a PO Box}
 * @see {@link https://www.anpost.com/Terms-Conditions An Post, Terms and Conditions (Condition 24, PO Boxes)}
 * @see {@link https://en.wiktionary.org/wiki/me Wiktionary, me}
 */

import { designatorRowsFromLevels, type PostalDesignatorTable, LEVEL_LEXICON_SOURCE } from "#designators/concepts"
import { EN_LATN_DESIGNATORS } from "#designators/language-lexicons"
import { EN_LEVEL_DESIGNATORS } from "#designators/level-semantics"

const AN_POST_PO_BOX = "https://www.anpost.com/Post-Parcels/Receiving/Rent-a-PO-Box"
const AN_POST_TERMS = "https://www.anpost.com/Terms-Conditions"

const EN = { script: "Latn", language: "en" } as const

/**
 * Irish postal designators.
 */
export const IE_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "IE",
	rows: [
		// Floors.
		...designatorRowsFromLevels(EN_LEVEL_DESIGNATORS, { ...EN, source: LEVEL_LEXICON_SOURCE }),
		// Relation words in a query.
		EN_LATN_DESIGNATORS.near_near_2!,
		EN_LATN_DESIGNATORS.beside_next_to_2!,
		EN_LATN_DESIGNATORS.beside_beside!,
		EN_LATN_DESIGNATORS.opposite_opposite!,
		EN_LATN_DESIGNATORS.in_in_2!,
		EN_LATN_DESIGNATORS.at_at!,
		EN_LATN_DESIGNATORS.on_on!,
		// Delivery services.
		{
			...EN,
			spelling: "PO Box",
			abbreviations: [],
			position: "prefix",
			concept: "post_office_box",
			source: AN_POST_PO_BOX,
		},
		{
			...EN,
			spelling: "Private Bag",
			abbreviations: [],
			position: "prefix",
			concept: "private_bag",
			source: AN_POST_TERMS,
		},
		// Near the asker.
		EN_LATN_DESIGNATORS.near_asker_near_me_2!,
	],
}
