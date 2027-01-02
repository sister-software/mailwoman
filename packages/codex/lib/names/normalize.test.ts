// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest"

import { foldForKey, foldMultilingualKey, normalizeAddressToken } from "#names/normalize"

describe("foldMultilingualKey", () => {
	it("folds Latin diacritics and non-NFKD letters", () => {
		expect(foldMultilingualKey("Café Straße Łódź København")).toBe("cafe strasse lodz kobenhavn")
		expect(foldMultilingualKey("Æther Œuvre ı Đurđevac Ð Þór ħ ŧ ŋ Ĳ")).toBe("aether oeuvre i durdevac d thor h t n ij")
	})

	it("strips combining marks attached to Latin letters without precomposed NFC forms", () => {
		expect(foldMultilingualKey("a\u0300\u0323e\u0301")).toBe("ae")
	})

	it("folds Japanese shinjitai and kana variants when hanMode is japanese", () => {
		expect(foldMultilingualKey("東京都澀谷區", { hanMode: "japanese" })).toContain("東京")
		expect(foldMultilingualKey("櫻ヶ丘", { hanMode: "japanese" })).toBe(
			foldMultilingualKey("桜ケ丘", { hanMode: "japanese" })
		)
	})

	it("folds traditional and simplified Han variants when hanMode is han", () => {
		expect(foldMultilingualKey("廣州", { hanMode: "han" })).toBe(foldMultilingualKey("广州", { hanMode: "han" }))
		expect(foldMultilingualKey("臺北市", { hanMode: "han" })).toBe(foldMultilingualKey("台北市", { hanMode: "han" }))
	})

	it("preserves Hangul syllables by default and decomposes to Jamo when requested", () => {
		const syllable = "서울"
		expect(foldMultilingualKey(syllable)).toBe("서울")
		expect(foldMultilingualKey(syllable, { decomposeHangul: true })).not.toBe("서울")
		expect(foldMultilingualKey(syllable, { decomposeHangul: true })).toBe(syllable.normalize("NFD"))
	})

	it("folds Arabic and Persian orthographic variants", () => {
		expect(foldMultilingualKey("القاهرة")).toBe(foldMultilingualKey("القاهره"))
		expect(foldMultilingualKey("تهران کافه")).toBe(foldMultilingualKey("تهران كافه"))
	})

	it("preserves Cyrillic, Greek, and non-Latin combining marks when stripping punctuation", () => {
		expect(foldMultilingualKey("Москва, Россия!", { stripPunctuation: true })).toBe("москва россия")
		expect(foldMultilingualKey("Αθήνα, Ελλάδα!", { stripPunctuation: true })).toBe("αθήνα ελλάδα")
		// Devanagari vowel signs (\p{M}) must survive stripPunctuation so words are not split apart.
		expect(foldMultilingualKey("दिल्ली, भारत!", { stripPunctuation: true })).toBe("दिल्ली भारत")
		// Thai combining vowel/tone marks (\p{M}) must survive stripPunctuation.
		expect(foldMultilingualKey("กรุงเทพฯ, ไทย!", { stripPunctuation: true })).toBe("กรุงเทพฯ ไทย")
	})

	it("expands leading saint abbreviations when requested", () => {
		expect(foldMultilingualKey("St. Paul", { expandSaint: true, stripPunctuation: true })).toBe("saint paul")
	})
})

describe("normalizeAddressToken", () => {
	it("lowercases and collapses whitespace", () => {
		expect(normalizeAddressToken("  Main   STREET ")).toBe("main street")
	})

	it("strips diacritics and folds non-NFKD Latin", () => {
		expect(normalizeAddressToken("Béziers")).toBe("beziers")
		expect(normalizeAddressToken("Cañon")).toBe("canon")
		expect(normalizeAddressToken("Straße")).toBe("strasse")
	})

	it("turns connective punctuation into spaces rather than deleting it", () => {
		expect(normalizeAddressToken("A & B")).toBe("a b")
		expect(normalizeAddressToken("King+Queen")).toBe("king queen")
	})

	it("drops other punctuation and preserves non-Latin scripts", () => {
		expect(normalizeAddressToken("St. Paul's, #4")).toBe("st pauls 4")
		expect(normalizeAddressToken("東京都渋谷区")).toBe("東京都渋谷区")
		expect(normalizeAddressToken("Москва")).toBe("москва")
	})

	it("returns empty for punctuation-only input", () => {
		expect(normalizeAddressToken("—.,!")).toBe("")
	})
})

describe("foldForKey", () => {
	it("supports ampersand: 'and' and dropPeriods", () => {
		expect(foldForKey("AT&T S.A.", { ampersand: "and", dropPeriods: true })).toBe("at and t sa")
		expect(foldForKey("A&B S.A.", { ampersand: "space" })).toBe("a b s a")
	})
})
