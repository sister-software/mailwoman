// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	allowsScriptEdit1Recovery,
	decomposeHangulJamo,
	expandSaintAbbreviation,
	foldArabicPersian,
	foldHanVariants,
	foldJapaneseVariants,
	foldLatinNonNFKD,
	isShortHanJapaneseToken,
	MIN_HAN_JAPANESE_EDIT1_LENGTH,
	scriptAwareEditDistance,
	scriptAwareNormalizedEditDistance,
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

describe("foldHanVariants", () => {
	it("folds Traditional Chinese and Taiwan-variant addresses to canonical Simplified forms", () => {
		expect(foldHanVariants("廣州市")).toBe("广州市")
		expect(foldHanVariants("臺北市")).toBe("台北市")
		expect(foldHanVariants("新竹縣竹北市高鐵七路")).toBe("新竹县竹北市高铁七路")
		expect(foldHanVariants("臺灣高雄市鹽埕區")).toBe("台湾高雄市盐埕区")
		expect(foldHanVariants("武漢市漢陽區")).toBe("武汉市汉阳区")
		expect(foldHanVariants("東門學區")).toBe("东门学区")
		expect(foldHanVariants("中華民國")).toBe("中华民国")
	})

	it("merges one-to-many Traditional variants consistently and stays strictly idempotent", () => {
		expect(foldHanVariants("臺")).toBe("台")
		expect(foldHanVariants("台")).toBe("台")
		expect(foldHanVariants("檯")).toBe("台")
		expect(foldHanVariants("後")).toBe("后")
		expect(foldHanVariants("后")).toBe("后")
		expect(foldHanVariants("裡")).toBe("里")
		expect(foldHanVariants("裏")).toBe("里")
		expect(foldHanVariants("里")).toBe("里")
		expect(foldHanVariants("乾")).toBe("干")
		expect(foldHanVariants("幹")).toBe("干")
		expect(foldHanVariants("干")).toBe("干")
		expect(foldHanVariants(foldHanVariants("新竹縣竹北市高鐵七路"))).toBe("新竹县竹北市高铁七路")
		// Leaves non-Han strings untouched.
		expect(foldHanVariants("Main St 123")).toBe("Main St 123")
	})

	it("stays completely separate from foldJapaneseVariants", () => {
		expect(foldHanVariants("龍")).toBe("龙")
		expect(foldJapaneseVariants("龍")).toBe("竜")
		expect(foldHanVariants("廣")).toBe("广")
		expect(foldJapaneseVariants("廣")).toBe("広")
		expect(foldHanVariants("縣")).toBe("县")
		expect(foldJapaneseVariants("縣")).toBe("県")
		expect(foldHanVariants("鐵")).toBe("铁")
		expect(foldJapaneseVariants("鐵")).toBe("鉄")
		// Japanese kana place-name folding doesn't run in foldHanVariants.
		expect(foldHanVariants("霞ヶ関")).toBe("霞ヶ関")
		expect(foldJapaneseVariants("霞ヶ関")).toBe("霞が関")
	})
})

describe("Han and Japanese 1-4 character edit-1 refusal", () => {
	it("refuses raw edit-1 recovery on 1-4 character Han and Japanese names", () => {
		expect(MIN_HAN_JAPANESE_EDIT1_LENGTH).toBe(5)
		expect(isShortHanJapaneseToken("東京")).toBe(true)
		expect(isShortHanJapaneseToken("高鐵七路")).toBe(true)
		expect(isShortHanJapaneseToken("新竹縣竹北市")).toBe(false)
		expect(isShortHanJapaneseToken("York")).toBe(false)
		expect(isShortHanJapaneseToken("강남")).toBe(false)

		expect(allowsScriptEdit1Recovery("東京", "東北")).toBe(false)
		expect(allowsScriptEdit1Recovery("大阪", "大垣")).toBe(false)
		expect(allowsScriptEdit1Recovery("台東", "台西")).toBe(false)
		expect(allowsScriptEdit1Recovery("北京", "北海")).toBe(false)
		expect(allowsScriptEdit1Recovery("高鐵七路", "高鐵八路")).toBe(false)
		expect(allowsScriptEdit1Recovery("高鐵七路", "高鐵七路段")).toBe(false)
		expect(allowsScriptEdit1Recovery("渋谷区", "渋川区")).toBe(false)
	})

	it("permits 5+ character Han/Japanese tokens, Latin tokens, and Korean Hangul tokens", () => {
		expect(allowsScriptEdit1Recovery("新竹縣竹北市高鐵七路", "新竹縣竹北市高鐵八路")).toBe(true)
		expect(allowsScriptEdit1Recovery("東京都渋谷区", "東京都渋川区")).toBe(true)
		expect(allowsScriptEdit1Recovery("Redmund", "Redmond")).toBe(true)
		expect(allowsScriptEdit1Recovery("강남", "강담")).toBe(true)
	})
})

describe("scriptAwareEditDistance and scriptAwareNormalizedEditDistance", () => {
	it("measures Korean Hangul edit distance at the NFD Jamo level", () => {
		expect(scriptAwareEditDistance("곰", "공")).toBe(1)
		expect(scriptAwareNormalizedEditDistance("곰", "공")).toBeCloseTo(1 / 3, 6)

		expect(scriptAwareEditDistance("강남", "강담")).toBe(1)
		expect(scriptAwareNormalizedEditDistance("강남", "강담")).toBeCloseTo(1 / 6, 6)

		expect(scriptAwareEditDistance("강남", "부산")).toBe(5)
		expect(scriptAwareNormalizedEditDistance("강남", "부산")).toBeCloseTo(5 / 6, 6)
	})

	it("preserves exact code-point Damerau-Levenshtein distance for Latin and Han strings", () => {
		expect(scriptAwareEditDistance("Redmund", "Redmond")).toBe(1)
		expect(scriptAwareNormalizedEditDistance("Redmund", "Redmond")).toBeCloseTo(1 / 7, 6)
		expect(scriptAwareEditDistance("Aucklnad", "Auckland")).toBe(1)
		expect(scriptAwareEditDistance("Redmond", "Redmond")).toBe(0)
		expect(scriptAwareNormalizedEditDistance("Redmond", "Redmond")).toBe(0)
		expect(scriptAwareEditDistance("강남", "부산", { maxDistance: 2 })).toBe(3)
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
