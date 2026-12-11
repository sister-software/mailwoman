// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Ethiopian postal and dual-regime addressing designators in English (`Latn`) and Amharic (`Ethi`).
 *
 * Covers delivery services, kebele, woreda, sub-city, house numbers, blocks, buildings, and floors.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/ethEn.pdf UPU Ethiopia addressing description (2002-7)}
 */

import type { PostalDesignatorRow, PostalDesignatorTable } from "#designators/concepts"

const UPU_PAS_SOURCE = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/ethEn.pdf"

const english = { script: "Latn", language: "en", source: UPU_PAS_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

const amharic = { script: "Ethi", language: "am", source: UPU_PAS_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

/**
 * The designator rows for Ethiopia across Latin and Ge'ez scripts.
 *
 * @public
 */
export const ET_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "ET",
	rows: [
		{
			...english,
			spelling: "P.O. Box",
			abbreviations: ["PO Box", "POB"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...amharic,
			spelling: "ፖ.ሳ.ቁ",
			abbreviations: ["ፖስታ ሳጥን ቁጥር"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...english,
			spelling: "House No",
			abbreviations: ["House No.", "H.No", "H. No."],
			position: "prefix",
			concept: "number_sign",
		},
		{
			...amharic,
			spelling: "የቤት ቁጥር",
			abbreviations: ["ቤት ቁ."],
			position: "prefix",
			concept: "number_sign",
		},
		{
			...english,
			spelling: "Kebele",
			abbreviations: ["K.", "Keb."],
			position: "prefix",
			concept: "block_numbering",
			partOfStreetLine: true,
		},
		{
			...amharic,
			spelling: "ቀበሌ",
			abbreviations: [],
			position: "prefix",
			concept: "block_numbering",
			partOfStreetLine: true,
		},
		{
			...english,
			spelling: "Woreda",
			abbreviations: ["Wereda", "W."],
			position: "prefix",
			concept: "block_numbering",
			partOfStreetLine: true,
		},
		{
			...amharic,
			spelling: "ወረዳ",
			abbreviations: [],
			position: "prefix",
			concept: "block_numbering",
			partOfStreetLine: true,
		},
		{
			...english,
			spelling: "Sub-City",
			abbreviations: ["Sub City", "Kifle Ketema"],
			position: "suffix",
			concept: "block",
			partOfStreetLine: true,
		},
		{
			...amharic,
			spelling: "ክፍለ ከተማ",
			abbreviations: [],
			position: "suffix",
			concept: "block",
			partOfStreetLine: true,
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
			spelling: "Building",
			abbreviations: ["Bldg"],
			position: "suffix",
			concept: "building",
		},
		{
			...english,
			spelling: "Floor",
			abbreviations: ["Fl", "Fl."],
			position: "prefix",
			concept: "floor",
		},
	],
}
