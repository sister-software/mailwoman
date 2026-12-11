// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Tanzanian postal and dual-regime addressing designators in English and Swahili (`Latn`),
 * read from Tanzania Posts Corporation's UPU S42 SAFD and UPU PAS sheet.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/s42/tzaEn.pdf UPU S42 Tanzania SAFD (approved 2013-4, reviewed 2017-5)}
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/tzaEn.pdf UPU Tanzania addressing description (2013-6)}
 */

import type { PostalDesignatorRow, PostalDesignatorTable } from "#designators/concepts"

const UPU_S42_SOURCE = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/s42/tzaEn.pdf"

const english = { script: "Latn", language: "en", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

const swahili = { script: "Latn", language: "sw", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

/**
 * The designator rows for Tanzania across English and Swahili forms.
 *
 * @public
 */
export const TZ_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "TZ",
	rows: [
		{
			...english,
			spelling: "P.O. Box",
			abbreviations: ["P.O.Box", "PO Box"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...swahili,
			spelling: "S.L.P.",
			abbreviations: ["S.L.P", "Sanduku la Posta"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...english,
			spelling: "Private Bag",
			abbreviations: ["Private bag", "P/Bag"],
			position: "prefix",
			concept: "private_bag",
		},
		{
			...english,
			spelling: "Poste restante",
			abbreviations: [],
			position: "standalone",
			concept: "poste_restante",
		},
		{
			...english,
			spelling: "Block",
			abbreviations: ["Blk"],
			position: "prefix",
			concept: "block",
			partOfStreetLine: true,
		},
		{
			...english,
			spelling: "Plot",
			abbreviations: ["Plot No.", "Plot No"],
			position: "prefix",
			concept: "block_numbering",
			partOfStreetLine: true,
		},
		{
			...english,
			spelling: "Apt.",
			abbreviations: ["Apt", "Apt. No", "Flat", "Flats"],
			position: "prefix",
			concept: "apartment",
		},
		{
			...english,
			spelling: "Fl",
			abbreviations: ["Floor", "Fl."],
			position: "prefix",
			concept: "floor",
		},
		{
			...swahili,
			spelling: "Jumba",
			abbreviations: [],
			position: "prefix",
			concept: "building",
		},
		{
			...english,
			spelling: "House",
			abbreviations: ["Complex"],
			position: "suffix",
			concept: "building",
		},
	],
}
