// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * India postal, premise, unit, floor, and spatial-relation designators in English and Hindi.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/indEn.pdf UPU India addressing profile}
 */

import type { PostalDesignatorTable } from "#designators/concepts"

const UPU_INDIA = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/indEn.pdf"

/**
 * India's designator rows, checked against India Post's UPU addressing description.
 */
export const IN_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "IN",
	rows: [
		{
			spelling: "Post Box",
			abbreviations: ["P.O. Box", "PO Box", "PB"],
			script: "Latn",
			position: "prefix",
			concept: "post_office_box",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Post Bag",
			abbreviations: ["P.B."],
			script: "Latn",
			position: "prefix",
			concept: "private_bag",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Flat",
			abbreviations: ["Flt"],
			script: "Latn",
			position: "prefix",
			concept: "apartment",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Apartment",
			abbreviations: ["Apt"],
			script: "Latn",
			position: "prefix",
			concept: "apartment",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Shop",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "unit",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Office",
			abbreviations: ["Off"],
			script: "Latn",
			position: "prefix",
			concept: "office",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Door No",
			abbreviations: ["D.No", "D No"],
			script: "Latn",
			position: "prefix",
			concept: "door",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "House No",
			abbreviations: ["H.No", "H No"],
			script: "Latn",
			position: "prefix",
			concept: "number_sign",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Plot No",
			abbreviations: ["Plot"],
			script: "Latn",
			position: "prefix",
			concept: "number_sign",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Block",
			abbreviations: ["Blk"],
			script: "Latn",
			position: "prefix",
			concept: "block",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Tower",
			abbreviations: [],
			script: "Latn",
			position: "prefix",
			concept: "tower",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Bhavan",
			abbreviations: ["Bhawan"],
			script: "Latn",
			position: "suffix",
			concept: "building",
			language: "hi",
			source: UPU_INDIA,
		},
		{
			spelling: "Floor",
			abbreviations: ["Flr", "UG", "LG", "GF", "FF"],
			script: "Latn",
			position: "suffix",
			concept: "floor",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Ground Floor",
			abbreviations: ["Gr Flr", "Gr. Floor"],
			script: "Latn",
			position: "standalone",
			concept: "ground_floor",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Near",
			abbreviations: ["Nr"],
			script: "Latn",
			position: "prefix",
			concept: "near",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Opposite",
			abbreviations: ["Opp"],
			script: "Latn",
			position: "prefix",
			concept: "opposite",
			language: "en",
			source: UPU_INDIA,
		},
		{
			spelling: "Beside",
			abbreviations: ["Adjacent", "Adj"],
			script: "Latn",
			position: "prefix",
			concept: "beside",
			language: "en",
			source: UPU_INDIA,
		},
	],
}
