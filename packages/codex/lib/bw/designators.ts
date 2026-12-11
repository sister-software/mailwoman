// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Botswana postal and dual-regime addressing designators in English: delivery services,
 * legacy plot and portion markers, blocks, buildings, and sub-premise units.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/s42/bwaEn.pdf UPU S42 Botswana SAFD (approved 2014-11)}
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/bwaEn.pdf UPU Botswana addressing description (2004-9)}
 */

import type { PostalDesignatorRow, PostalDesignatorTable } from "#designators/concepts"

const UPU_S42_SOURCE = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/s42/bwaEn.pdf"
const UPU_PAS_SOURCE = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/bwaEn.pdf"

const englishS42 = { script: "Latn", language: "en", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

/**
 * The designator rows for Botswana, checked against BotswanaPost's UPU S42 SAFD and UPU PAS sheet.
 *
 * @public
 */
export const BW_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "BW",
	rows: [
		{
			...englishS42,
			spelling: "PO Box",
			abbreviations: ["P.O. Box", "P O BOX", "POB"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			script: "Latn",
			language: "en",
			source: UPU_PAS_SOURCE,
			spelling: "Private Bag",
			abbreviations: ["P/Bag", "P BAG"],
			position: "prefix",
			concept: "private_bag",
		},
		{
			...englishS42,
			spelling: "Plot",
			abbreviations: ["Plot No.", "Plot No"],
			position: "prefix",
			concept: "block_numbering",
			partOfStreetLine: true,
		},
		{
			...englishS42,
			spelling: "Portion",
			abbreviations: [],
			position: "prefix",
			concept: "block_numbering",
			partOfStreetLine: true,
		},
		{
			...englishS42,
			spelling: "Block",
			abbreviations: ["Blk"],
			position: "prefix",
			concept: "block",
			partOfStreetLine: true,
		},
		{
			...englishS42,
			spelling: "Building",
			abbreviations: ["Bldg"],
			position: "suffix",
			concept: "building",
		},
		{
			...englishS42,
			spelling: "Unit",
			abbreviations: [],
			position: "prefix",
			concept: "unit",
		},
		{
			...englishS42,
			spelling: "Suite",
			abbreviations: ["Ste"],
			position: "prefix",
			concept: "suite",
		},
	],
}
