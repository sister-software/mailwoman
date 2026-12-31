// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Mongolian postal and dual-regime addressing designators in Mongolian Cyrillic (`Cyrl`),
 * Mongolian Latin (`Latn`), and English (`Latn`), read from Mongol Post's UPU S42 SAFD.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/s42/mngEn.pdf UPU S42 Mongolia SAFD (approved 2018-9)}
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/mngEn.pdf UPU Mongolia addressing description (2019-1)}
 */

import type { PostalDesignatorRow, PostalDesignatorTable } from "#designators/concepts"

const UPU_S42_SOURCE = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/s42/mngEn.pdf"

const mnCyrl = { script: "Cyrl", language: "mn", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

const mnLatn = { script: "Latn", language: "mn", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

const enLatn = { script: "Latn", language: "en", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

/**
 * The designator rows for Mongolia across Cyrillic and Latin spellings.
 *
 * @public
 */
export const MN_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "MN",
	rows: [
		{
			...mnCyrl,
			spelling: "Шуудангийн хайрцаг",
			abbreviations: ["Ш/х", "Шуудангийнхайрцаг"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...enLatn,
			spelling: "PO Box",
			abbreviations: ["P.Box", "Post box", "POB"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...mnCyrl,
			spelling: "өөрөө хүлээн авагч",
			abbreviations: [],
			position: "standalone",
			concept: "poste_restante",
		},
		{
			...enLatn,
			spelling: "poste restante",
			abbreviations: [],
			position: "standalone",
			concept: "poste_restante",
		},
		{
			...mnCyrl,
			spelling: "барилга",
			abbreviations: ["байр", "байрны"],
			position: "suffix",
			concept: "building",
		},
		{
			...mnLatn,
			spelling: "barilga",
			abbreviations: ["bair", "bairn"],
			position: "suffix",
			concept: "building",
		},
		{
			...mnCyrl,
			spelling: "цамхаг",
			abbreviations: [],
			position: "suffix",
			concept: "tower",
		},
		{
			...enLatn,
			spelling: "tower",
			abbreviations: [],
			position: "suffix",
			concept: "tower",
		},
		{
			...mnCyrl,
			spelling: "хороолол",
			abbreviations: [],
			position: "suffix",
			concept: "block",
			partOfStreetLine: true,
		},
		{
			...mnLatn,
			spelling: "khoroolol",
			abbreviations: [],
			position: "suffix",
			concept: "block",
			partOfStreetLine: true,
		},
		{
			...mnCyrl,
			spelling: "хороо",
			abbreviations: [],
			position: "suffix",
			concept: "block_numbering",
			partOfStreetLine: true,
		},
		{
			...mnLatn,
			spelling: "khoroo",
			abbreviations: ["horoo"],
			position: "suffix",
			concept: "block_numbering",
			partOfStreetLine: true,
		},
		{
			...mnCyrl,
			spelling: "давхар",
			abbreviations: ["шал"],
			position: "suffix",
			concept: "floor",
		},
		{
			...enLatn,
			spelling: "floor",
			abbreviations: ["shal"],
			position: "prefix",
			concept: "floor",
		},
		{
			...mnCyrl,
			spelling: "тоот",
			abbreviations: [],
			position: "suffix",
			concept: "door",
		},
		{
			...mnLatn,
			spelling: "toot",
			abbreviations: ["door", "court"],
			position: "suffix",
			concept: "door",
		},
	],
}
