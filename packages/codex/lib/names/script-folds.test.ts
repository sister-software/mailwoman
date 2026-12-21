// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	decomposeHangulJamo,
	expandSaintAbbreviation,
	foldArabicPersian,
	foldJapaneseVariants,
	foldLatinNonNFKD,
} from "#names/script-folds"

describe("foldLatinNonNFKD", () => {
	it("folds non-NFKD Nordic, German, French, Polish, Turkish, and Vietnamese letters while preserving case", () => {
		expect(foldLatinNonNFKD("København")).toBe("Kobenhavn")
		expect(foldLatinNonNFKD("Øresund")).toBe("Oresund")
		expect(foldLatinNonNFKD("Abelvær")).toBe("Abelvaer")
		expect(foldLatinNonNFKD("Ærø")).toBe("AEro")
		expect(foldLatinNonNFKD("Cœur")).toBe("Coeur")
		expect(foldLatinNonNFKD("Œuvre")).toBe("OEuvre")
		expect(foldLatinNonNFKD("Diyarbakır")).toBe("Diyarbakir")
		expect(foldLatinNonNFKD("Łódź")).toBe("Lódź")
		expect(foldLatinNonNFKD("Đà Nẵng")).toBe("Dà Nẵng")
		expect(foldLatinNonNFKD("Reykjavík ð")).toBe("Reykjavík d")
		expect(foldLatinNonNFKD("Straße")).toBe("Strasse")
		expect(foldLatinNonNFKD("STRASSE ẞ")).toBe("STRASSE SS")
	})
})

describe("foldArabicPersian", () => {
	it("unifies Arabic hamza, alef-maqsura, taa-marbuta, harakat, tatweel, and Persian kaf/yeh", () => {
		expect(foldArabicPersian("الإسماعيلية")).toBe("الاسماعيليه")
		expect(foldArabicPersian("الاسماعيليه")).toBe("الاسماعيليه")
		expect(foldArabicPersian("الوادى الجديد")).toBe("الوادي الجديد")
		expect(foldArabicPersian("مُحَمَّد")).toBe("محمد")
		expect(foldArabicPersian("الـــرياض")).toBe("الرياض")
		expect(foldArabicPersian("ٱلرياض")).toBe("الرياض")
		// Persian kaf (U+06A9), Farsi yeh (U+06CC), alef madda, and heh-yeh (`ۀ`).
		expect(foldArabicPersian("کابل")).toBe("كابل")
		expect(foldArabicPersian("تهرانی")).toBe("تهراني")
		expect(foldArabicPersian("آبادان")).toBe("ابادان")
		expect(foldArabicPersian("نامۀ")).toBe("نامه")
	})
})

describe("foldJapaneseVariants", () => {
	it("maps kyūjitai kanji to shinjitai and unifies ヶ/ケ/が in place names", () => {
		expect(foldJapaneseVariants("櫻澤濱廣國區縣驛舊藝關鹽")).toBe("桜沢浜広国区県駅旧芸関塩")
		expect(foldJapaneseVariants("東京都澁谷區")).toBe("東京都渋谷区")
		expect(foldJapaneseVariants("髙﨑塚")).toBe("高崎塚")
		expect(foldJapaneseVariants("霞ヶ関")).toBe("霞が関")
		expect(foldJapaneseVariants("霞ケ関")).toBe("霞が関")
		expect(foldJapaneseVariants("霞が関")).toBe("霞が関")
		expect(foldJapaneseVariants("市ヶ谷")).toBe("市が谷")
		expect(foldJapaneseVariants("市ケ谷")).toBe("市が谷")
		// Regular katakana words containing ケ stay unchanged.
		expect(foldJapaneseVariants("ケニア")).toBe("ケニア")
		expect(foldJapaneseVariants("ケーキ")).toBe("ケーキ")
	})
})

describe("decomposeHangulJamo", () => {
	it("decomposes Hangul syllables into NFD Jamo while leaving Latin text intact", () => {
		const gangnam = decomposeHangulJamo("강남")
		const gannam = decomposeHangulJamo("간남")

		expect([...gangnam]).toHaveLength(6)
		expect([...gannam]).toHaveLength(6)
		// Only the first syllable's trailing jongseong differs (`ㅇ` vs `ㄴ`).
		let diffs = 0

		for (let i = 0; i < gangnam.length; i++) {
			if (gangnam[i] !== gannam[i]) {
				diffs++
			}
		}

		expect(diffs).toBe(1)
		expect(decomposeHangulJamo("Seoul 서울")).toBe(`Seoul ${"서울".normalize("NFD")}`)
	})
})

describe("expandSaintAbbreviation", () => {
	it("expands st/ste before letter-bearing proper names and leaves trailing St and numbered streets alone", () => {
		expect(expandSaintAbbreviation("St. Louis")).toBe("saint Louis")
		expect(expandSaintAbbreviation("St Charles")).toBe("saint Charles")
		expect(expandSaintAbbreviation("St-Étienne")).toBe("saint-Étienne")
		expect(expandSaintAbbreviation("Ste. Catherine")).toBe("sainte Catherine")
		expect(expandSaintAbbreviation("Fort St. John")).toBe("Fort saint John")
		expect(expandSaintAbbreviation("Main St")).toBe("Main St")
		expect(expandSaintAbbreviation("St 11")).toBe("St 11")
	})
})
