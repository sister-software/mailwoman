// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Kyrgyzstan postal and dual-regime addressing designators in Kyrgyz (`Cyrl`),
 * Russian (`Cyrl`), and English (`Latn`): delivery services, microdistricts,
 * house numbers, buildings, apartments, and floors.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/kgzEn.pdf UPU Kyrgyzstan addressing description (2019-3)}
 */

import type { PostalDesignatorRow, PostalDesignatorTable } from "#designators/concepts"

const UPU_PAS_SOURCE = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/kgzEn.pdf"

const english = { script: "Latn", language: "en", source: UPU_PAS_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

const kyrgyz = { script: "Cyrl", language: "ky", source: UPU_PAS_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

const russian = { script: "Cyrl", language: "ru", source: UPU_PAS_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

/**
 * The designator rows for Kyrgyzstan across Kyrgyz, Russian, and English forms.
 *
 * @public
 */
export const KG_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "KG",
	rows: [
		{
			...english,
			spelling: "P.O. Box",
			abbreviations: ["PO Box", "POB"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...russian,
			spelling: "абонентский ящик",
			abbreviations: ["а/я"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...kyrgyz,
			spelling: "абоненттик куту",
			abbreviations: ["а/к"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...english,
			spelling: "apt.",
			abbreviations: ["apt", "apartment"],
			position: "prefix",
			concept: "apartment",
		},
		{
			...russian,
			spelling: "квартира",
			abbreviations: ["кв.", "кв"],
			position: "prefix",
			concept: "apartment",
		},
		{
			...kyrgyz,
			spelling: "батир",
			abbreviations: ["бат."],
			position: "prefix",
			concept: "apartment",
		},
		{
			...russian,
			spelling: "дом",
			abbreviations: ["д.", "д"],
			position: "prefix",
			concept: "number_sign",
		},
		{
			...kyrgyz,
			spelling: "үй",
			abbreviations: [],
			position: "suffix",
			concept: "number_sign",
		},
		{
			...russian,
			spelling: "микрорайон",
			abbreviations: ["мкр.", "мкр", "м-н"],
			position: "prefix",
			concept: "block",
			partOfStreetLine: true,
		},
		{
			...kyrgyz,
			spelling: "кичи району",
			abbreviations: ["кичи район", "к/р"],
			position: "suffix",
			concept: "block",
			partOfStreetLine: true,
		},
		{
			...russian,
			spelling: "корпус",
			abbreviations: ["корп.", "к."],
			position: "prefix",
			concept: "building",
		},
		{
			...russian,
			spelling: "этаж",
			abbreviations: ["эт."],
			position: "suffix",
			concept: "floor",
		},
		{
			...kyrgyz,
			spelling: "кабат",
			abbreviations: [],
			position: "suffix",
			concept: "floor",
		},
	],
}
