// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	detectRankerScript,
	extractRankerFeatureMatrix,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4,
} from "#ranking/learned-ranker"
import {
	classifyGeographicSpanScript,
	classifyMixedScriptProfile,
	CorrectionFixAuthorizationReason,
	evaluateCorrectionFixAuthorization,
	MixedScriptProfile,
	UTS39RestrictionLevel,
} from "#ranking/learned-ranker/script"

describe("ranking/learned-ranker/script", () => {
	it("classifies geographic delivery-point spans independently of venue, building_name, attention, and trailing UPU country lines", () => {
		// English venue in TW (`17 > 11` Latin letters in raw input) classifies as Han on geographic spans.
		const twStation = classifyGeographicSpanScript({
			components: {
				venue: "HSR Hsinchu Station",
				postcode: "302",
				prefecture: "新竹縣",
				locality: "竹北市",
				street: "高鐵七路",
				house_number: "6號",
			},
			countryCode: "TW",
			fallbackText: "HSR Hsinchu Station 302新竹縣竹北市高鐵七路6號",
		})

		expect(twStation.script).toBe("Han")
		expect(twStation.iso15924).toBe("Hani")
		expect(twStation.source).toBe("geographic_spans")
		expect(twStation.disambiguatedByCountry).toBe(false)

		// English venue + building_name in JP classifies as Japanese on pure-kanji delivery spans.
		const roppongi = classifyGeographicSpanScript({
			components: {
				venue: "Roppongi Hills",
				building_name: "森タワー",
				prefecture: "東京都",
				municipality: "港区",
				dependent_locality: "六本木",
				block: "6-10-1",
			},
			countryCode: "JP",
			fallbackText: "Roppongi Hills 森タワー 東京都港区六本木6-10-1",
		})

		expect(roppongi.script).toBe("Japanese")
		expect(roppongi.iso15924).toBe("Jpan")
		expect(roppongi.source).toBe("geographic_spans")
		expect(roppongi.disambiguatedByCountry).toBe(true)

		const starbucksJP = classifyGeographicSpanScript({
			components: {
				venue: "Starbucks Coffee",
				prefecture: "東京都",
				municipality: "渋谷区",
				dependent_locality: "宇田川町",
				block: "21-6",
			},
			countryCode: "JP",
			fallbackText: "Starbucks Coffee 東京都渋谷区宇田川町21-6",
		})

		expect(starbucksJP.script).toBe("Japanese")
		expect(starbucksJP.iso15924).toBe("Jpan")
		expect(starbucksJP.disambiguatedByCountry).toBe(true)

		// Chinese restaurant venue in a Western country classifies as Latin and ignores CJK venue length.
		const sfRestaurant = classifyGeographicSpanScript({
			components: {
				venue: "金龍酒家廣東海鮮大酒樓",
				house_number: "123",
				street: "Main St",
				locality: "San Francisco",
				region: "CA",
				postcode: "94108",
			},
			countryCode: "US",
			fallbackText: "金龍酒家廣東海鮮大酒樓 123 Main St, San Francisco, CA 94108",
		})

		expect(sfRestaurant.script).toBe("Latin")
		expect(sfRestaurant.iso15924).toBe("Latn")
		expect(sfRestaurant.source).toBe("geographic_spans")
		expect(sfRestaurant.spans).toEqual(["Main St", "San Francisco", "CA"])
	})

	it("disambiguates pure-kanji JP spans to Japanese and strips trailing UPU uppercase country lines on fallback", () => {
		// Pure-kanji JP address with zero kana disambiguates to Japanese when countryCode is JP.
		const pureKanjiJP = classifyGeographicSpanScript({
			components: {
				prefecture: "東京都",
				municipality: "渋谷区",
				dependent_locality: "道玄坂",
				block: "1-2-3",
			},
			countryCode: "JP",
			fallbackText: "東京都渋谷区道玄坂1-2-3",
		})

		expect(pureKanjiJP.script).toBe("Japanese")
		expect(pureKanjiJP.iso15924).toBe("Jpan")
		expect(pureKanjiJP.disambiguatedByCountry).toBe(true)

		// Native JP address with trailing UPU uppercase country (parsed country span excluded).
		const upuJapanParsed = classifyGeographicSpanScript({
			components: {
				prefecture: "東京都",
				municipality: "渋谷区",
				dependent_locality: "道玄坂",
				block: "1-2-3",
				country: "JAPAN",
			},
			countryCode: "JP",
			fallbackText: "東京都渋谷区道玄坂1-2-3, JAPAN",
		})

		expect(upuJapanParsed.script).toBe("Japanese")
		expect(upuJapanParsed.source).toBe("geographic_spans")

		// Fallback path with no parsed geographic spans strips trailing `, JAPAN` and infers JP.
		const upuJapanFallback = classifyGeographicSpanScript({
			components: {},
			countryCode: null,
			fallbackText: "東京都渋谷区道玄坂1-2-3, JAPAN",
		})

		expect(upuJapanFallback.script).toBe("Japanese")
		expect(upuJapanFallback.iso15924).toBe("Jpan")
		expect(upuJapanFallback.source).toBe("fallback_text")
		expect(upuJapanFallback.disambiguatedByCountry).toBe(true)

		// Native TW address with trailing UPU uppercase country classifies as Han.
		const upuTaiwanFallback = classifyGeographicSpanScript({
			components: {},
			countryCode: "TW",
			fallbackText: "臺北市信義區市府路1號, TAIWAN",
		})

		expect(upuTaiwanFallback.script).toBe("Han")
		expect(upuTaiwanFallback.iso15924).toBe("Hani")
		expect(upuTaiwanFallback.source).toBe("fallback_text")
		expect(upuTaiwanFallback.disambiguatedByCountry).toBe(false)

		// Katakana with U+30FC (`ー`, Script=Common, Script_Extensions={Hira,Kana}) classifies as Japanese.
		const nyKatakana = classifyGeographicSpanScript({
			components: { locality: "ニューヨーク市" },
			countryCode: "US",
			fallbackText: "ニューヨーク市",
		})

		expect(nyKatakana.script).toBe("Japanese")
		expect(nyKatakana.iso15924).toBe("Jpan")
		expect(nyKatakana.disambiguatedByCountry).toBe(false)

		// English Latin visitor in Japan stays Latin.
		const jpLatin = classifyGeographicSpanScript({
			components: { locality: "Shibuya", region: "Tokyo", country: "Japan" },
			countryCode: "JP",
			fallbackText: "Shibuya, Tokyo, Japan",
		})

		expect(jpLatin.script).toBe("Latin")
		expect(jpLatin.iso15924).toBe("Latn")
	})

	it("classifies UTS #39 Section 5.2 mixed-script profiles and flags intra-token Latn+Cyrl and Latn+Grek homoglyphs", () => {
		// Single-script strings (including Jpan with U+30FC prolonged sound mark).
		expect(classifyMixedScriptProfile("123 Main St, San Francisco, CA 94108")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.SingleScript,
			restrictionLevel: UTS39RestrictionLevel.SingleScript,
			homoglyphSuspectTokens: [],
		})

		expect(classifyMixedScriptProfile("ニューヨーク市")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.SingleScript,
			restrictionLevel: UTS39RestrictionLevel.SingleScript,
			homoglyphSuspectTokens: [],
		})

		// UTS #39 Highly Restrictive cross-token Latn + Jpan / Kore / Hanb -> expected_multilingual.
		expect(classifyMixedScriptProfile("Roppongi Hills 森タワー 東京都港区六本木6-10-1")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.ExpectedMultilingual,
			restrictionLevel: UTS39RestrictionLevel.HighlyRestrictive,
			homoglyphSuspectTokens: [],
		})

		expect(classifyMixedScriptProfile("HSR Hsinchu Station 302新竹縣竹北市高鐵七路6號")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.ExpectedMultilingual,
			restrictionLevel: UTS39RestrictionLevel.HighlyRestrictive,
			homoglyphSuspectTokens: [],
		})

		expect(classifyMixedScriptProfile("Starbucks 서울특별시 강남구")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.ExpectedMultilingual,
			restrictionLevel: UTS39RestrictionLevel.HighlyRestrictive,
			homoglyphSuspectTokens: [],
		})

		// UTS #39 Moderately Restrictive cross-token Latn + Arab / Deva / Thai -> expected_multilingual.
		expect(classifyMixedScriptProfile("Hilton, القاهرة, EGYPT")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.ExpectedMultilingual,
			restrictionLevel: UTS39RestrictionLevel.ModeratelyRestrictive,
			homoglyphSuspectTokens: [],
		})

		expect(classifyMixedScriptProfile("Hotel Delhi नई दिल्ली, INDIA")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.ExpectedMultilingual,
			restrictionLevel: UTS39RestrictionLevel.ModeratelyRestrictive,
			homoglyphSuspectTokens: [],
		})

		expect(classifyMixedScriptProfile("Hilton Bangkok กรุงเทพมหานคร 10200, THAILAND")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.ExpectedMultilingual,
			restrictionLevel: UTS39RestrictionLevel.ModeratelyRestrictive,
			homoglyphSuspectTokens: [],
		})

		// Cross-token Latin venue or UPU country beside Cyrillic or Greek delivery lines stays normal.
		expect(classifyMixedScriptProfile("Starbucks, Москва, Тверская улица, 12, RUSSIA")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.ExpectedMultilingual,
			restrictionLevel: UTS39RestrictionLevel.MinimallyRestrictive,
			homoglyphSuspectTokens: [],
		})

		expect(classifyMixedScriptProfile("Hilton, Αθήνα, GREECE")).toMatchObject({
			mixedScriptProfile: MixedScriptProfile.ExpectedMultilingual,
			restrictionLevel: UTS39RestrictionLevel.MinimallyRestrictive,
			homoglyphSuspectTokens: [],
		})

		// Intra-token Latn + Cyrl (`Mоscow` with Cyrillic `о` U+043E) flags homoglyph_suspect.
		const cyrillicHomoglyph = classifyMixedScriptProfile("123 M\u043Escow St, ID 83843")

		expect(cyrillicHomoglyph.mixedScriptProfile).toBe(MixedScriptProfile.HomoglyphSuspect)
		expect(cyrillicHomoglyph.restrictionLevel).toBe(UTS39RestrictionLevel.MinimallyRestrictive)
		expect(cyrillicHomoglyph.homoglyphSuspectTokens).toEqual(["M\u043Escow"])

		// Intra-token Latn + Cyrl (`Аthens` with Cyrillic `А` U+0410) and Latn + Grek (`Αthens` with Greek `Α` U+0391).
		const cyrillicAthens = classifyMixedScriptProfile("\u0410thens, GA")

		expect(cyrillicAthens.mixedScriptProfile).toBe(MixedScriptProfile.HomoglyphSuspect)
		expect(cyrillicAthens.homoglyphSuspectTokens).toEqual(["\u0410thens"])

		const greekAthens = classifyMixedScriptProfile("\u0391thens, GR")

		expect(greekAthens.mixedScriptProfile).toBe(MixedScriptProfile.HomoglyphSuspect)
		expect(greekAthens.homoglyphSuspectTokens).toEqual(["\u0391thens"])
	})

	it("evaluates (tier, country, inputScript) FIX authorization against support targets, CLDR scripts, and register coverage", () => {
		const latinOnly = new Set(["Latin"] as const)

		// US en-Latn address_point authorizes FIX.
		const usLatin = evaluateCorrectionFixAuthorization({
			tier: "address_point",
			countryCode: "US",
			inputScript: "Latin",
			allowedScripts: latinOnly,
			hasInstalledAddressRegister: true,
		})

		expect(usLatin.allowFix).toBe(true)
		expect(usLatin.reason).toBe(CorrectionFixAuthorizationReason.Authorized)
		expect(usLatin.matchedSupportTarget?.input).toBe("en-Latn")

		// US ja-Jpan katakana visitor refuses automatic FIX under default Latin allowlist.
		const usJa = evaluateCorrectionFixAuthorization({
			tier: "admin",
			countryCode: "US",
			inputScript: "Japanese",
			allowedScripts: latinOnly,
		})

		expect(usJa.allowFix).toBe(false)
		expect(usJa.reason).toBe(CorrectionFixAuthorizationReason.ScriptNotPromotedForFix)
		expect(usJa.matchedSupportTarget?.input).toBe("ja-Jpan")
		expect(usJa.matchedSupportTarget?.depth).toBe("locality")

		// Even if Japanese were permitted for admin, US ja-Jpan target depth is locality (not premise).
		const usJaPremise = evaluateCorrectionFixAuthorization({
			tier: "address_point",
			countryCode: "US",
			inputScript: "Japanese",
			allowedScripts: new Set(["Latin", "Japanese"] as const),
		})

		expect(usJaPremise.allowFix).toBe(false)
		expect(usJaPremise.reason).toBe(CorrectionFixAuthorizationReason.TargetDepthBelowPremise)

		// JP en-Latn visitor (`Shibuya, Tokyo, Japan`) refuses automatic FIX on both admin and premise tiers.
		const jpLatinAdmin = evaluateCorrectionFixAuthorization({
			tier: "admin",
			countryCode: "JP",
			inputScript: "Latin",
			allowedScripts: latinOnly,
		})

		expect(jpLatinAdmin.allowFix).toBe(false)
		expect(jpLatinAdmin.reason).toBe(CorrectionFixAuthorizationReason.CountryScriptNotSupportedForFix)
		expect(jpLatinAdmin.matchedSupportTarget).toBeNull()

		const jpLatinPremise = evaluateCorrectionFixAuthorization({
			tier: "address_point",
			countryCode: "JP",
			inputScript: "Latin",
			allowedScripts: latinOnly,
		})

		expect(jpLatinPremise.allowFix).toBe(false)
		expect(jpLatinPremise.reason).toBe(CorrectionFixAuthorizationReason.CountryScriptNotSupportedForFix)

		// Latin country without an installed premise register refuses premise FIX while permitting admin.
		const uyNoRegisterPremise = evaluateCorrectionFixAuthorization({
			tier: "address_point",
			countryCode: "UY",
			inputScript: "Latin",
			allowedScripts: latinOnly,
			hasInstalledAddressRegister: false,
		})

		expect(uyNoRegisterPremise.allowFix).toBe(false)
		expect(uyNoRegisterPremise.reason).toBe(CorrectionFixAuthorizationReason.NoInstalledPremiseRegister)

		const uyNoRegisterAdmin = evaluateCorrectionFixAuthorization({
			tier: "admin",
			countryCode: "UY",
			inputScript: "Latin",
			allowedScripts: latinOnly,
			hasInstalledAddressRegister: false,
		})

		expect(uyNoRegisterAdmin.allowFix).toBe(true)
	})

	it("preserves detectRankerScript and schema v4 feature vectors for correction-ranker-v6 compatibility", () => {
		expect(detectRankerScript("15860 NE One Microsoft Way, Redmond WA")).toBe("Latin")
		expect(detectRankerScript("東京都渋谷区道玄坂1-2-3")).toBe("Han")

		const matrix = extractRankerFeatureMatrix(
			{ text: "Redmund", countryScope: "US", postcode: "98052" },
			[
				{
					id: "wof:redmond",
					name: "Redmond",
					placetype: "locality",
					countryCode: "US",
					baseScore: 5.2,
					population: 75_000,
					postcode: "98052",
				},
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4 }
		)

		expect(matrix.candidateFeatures[0]).toHaveLength(26)
		expect(matrix.candidateFeatures[0]?.[8]).toBe(1) // scriptMatch = 1 (Latin === Latin)
		expect(matrix.noMatchFeatures).toHaveLength(26)

		const v5Matrix = extractRankerFeatureMatrix(
			{ text: "Redmund", countryScope: "US", postcode: "98052" },
			[
				{
					id: "wof:redmond",
					name: "Redmond",
					placetype: "locality",
					countryCode: "US",
					baseScore: 5.2,
					population: 75_000,
					postcode: "98052",
				},
			],
			{ featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION }
		)

		expect(v5Matrix.candidateFeatures[0]).toHaveLength(31)
		expect(v5Matrix.candidateFeatures[0]?.slice(0, 26)).toEqual(matrix.candidateFeatures[0])
		expect(v5Matrix.noMatchFeatures).toHaveLength(31)
	})
})
