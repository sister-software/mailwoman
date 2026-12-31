// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Uzbekistan postal and dual-regime addressing designators in Uzbek Latin (`Latn`),
 * Uzbek Cyrillic (`Cyrl`), and Russian (`Cyrl` and `Latn`).
 * Read from Uzbekistan's UPU S42 SAFD.
 *
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/s42/uzbEn.pdf UPU S42 Uzbekistan SAFD (approved 2015-4, reviewed 2018-9)}
 * @see {@link https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/uzbEn.pdf UPU Uzbekistan addressing description (2019-7)}
 */

import type { PostalDesignatorRow, PostalDesignatorTable } from "#designators/concepts"

const UPU_S42_SOURCE = "https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/s42/uzbEn.pdf"

const uzLatn = { script: "Latn", language: "uz", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

const uzCyrl = { script: "Cyrl", language: "uz", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

const ruCyrl = { script: "Cyrl", language: "ru", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

const ruLatn = { script: "Latn", language: "ru", source: UPU_S42_SOURCE } as const satisfies Pick<
	PostalDesignatorRow,
	"script" | "language" | "source"
>

/**
 * The designator rows for Uzbekistan across Uzbek and Russian forms.
 *
 * @public
 */
export const UZ_POSTAL_DESIGNATORS: PostalDesignatorTable = {
	country: "UZ",
	rows: [
		{
			...uzLatn,
			spelling: "abonement pochta qutisi",
			abbreviations: ["a/q"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...ruCyrl,
			spelling: "абонементный ящик",
			abbreviations: ["а/я"],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...ruLatn,
			spelling: "a/ya",
			abbreviations: [],
			position: "prefix",
			concept: "post_office_box",
		},
		{
			...uzLatn,
			spelling: "Yo'qlab olinadigan",
			abbreviations: ["Yo’qlab olinadigan"],
			position: "standalone",
			concept: "poste_restante",
		},
		{
			...ruCyrl,
			spelling: "До востребования",
			abbreviations: [],
			position: "standalone",
			concept: "poste_restante",
		},
		{
			...ruLatn,
			spelling: "Do vostrebovaniya",
			abbreviations: [],
			position: "standalone",
			concept: "poste_restante",
		},
		{
			...uzLatn,
			spelling: "uy",
			abbreviations: [],
			position: "suffix",
			concept: "number_sign",
		},
		{
			...ruCyrl,
			spelling: "дом",
			abbreviations: ["д.", "д"],
			position: "prefix",
			concept: "number_sign",
		},
		{
			...ruLatn,
			spelling: "d.",
			abbreviations: ["d"],
			position: "prefix",
			concept: "number_sign",
		},
		{
			...uzLatn,
			spelling: "korpus",
			abbreviations: ["korp."],
			position: "suffix",
			concept: "building",
		},
		{
			...ruCyrl,
			spelling: "корпус",
			abbreviations: ["корп."],
			position: "suffix",
			concept: "building",
		},
		{
			...uzLatn,
			spelling: "xonadon",
			abbreviations: ["xon."],
			position: "suffix",
			concept: "apartment",
		},
		{
			...ruCyrl,
			spelling: "квартира",
			abbreviations: ["кв.", "кв"],
			position: "prefix",
			concept: "apartment",
		},
		{
			...ruLatn,
			spelling: "kv.",
			abbreviations: ["kv"],
			position: "prefix",
			concept: "apartment",
		},
		{
			...uzLatn,
			spelling: "ofis",
			abbreviations: [],
			position: "suffix",
			concept: "office",
		},
		{
			...ruCyrl,
			spelling: "офис",
			abbreviations: [],
			position: "prefix",
			concept: "office",
		},
		{
			...uzLatn,
			spelling: "mahalla",
			abbreviations: ["MFY"],
			position: "suffix",
			concept: "block",
			partOfStreetLine: true,
		},
		{
			...uzCyrl,
			spelling: "маҳалла",
			abbreviations: ["МФЙ"],
			position: "suffix",
			concept: "block",
			partOfStreetLine: true,
		},
	],
}
