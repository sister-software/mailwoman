// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { foldName } from "#fold-name"

describe("foldName", () => {
	it("preserves non-Latin scripts instead of emptying them", () => {
		expect(foldName("東京")).toBe("東京")
		expect(foldName("ニューヨーク")).toBe("ニューヨーク")
		expect(foldName("ブロードウェイ")).toBe("ブロードウェイ")
		expect(foldName("Москва")).toBe("москва")
		expect(foldName("서울특별시")).toBe("서울특별시")
		expect(foldName("金龍酒家, 12 Gerrard Street")).toBe("金龍酒家 12 gerrard street")
	})

	it("folds halfwidth katakana and fullwidth alphanumerics via NFKC", () => {
		expect(foldName("ﾆｭｰﾖｰｸ")).toBe("ニューヨーク")
		expect(foldName("１２　Ｇｅｒｒａｒｄ")).toBe("12 gerrard")
	})

	it("folds Latin diacritics and non-decomposing Latin letters without dropping them", () => {
		expect(foldName("Łódź")).toBe("lodz")
		expect(foldName("Besançon")).toBe("besancon")
		expect(foldName("København")).toBe("kobenhavn")
		expect(foldName("Đà Nẵng")).toBe("da nang")
		expect(foldName("Straße")).toBe("strasse")
		expect(foldName("Diyarbakır")).toBe("diyarbakir")
		expect(foldName("İstanbul")).toBe("istanbul")
	})

	it("normalizes punctuation and whitespace consistently with Latin comparisons", () => {
		expect(foldName("Saint-Denis")).toBe("saint denis")
		expect(foldName("St. John's")).toBe("st john s")
		expect(foldName("  New   York  ")).toBe("new york")
		expect(foldName("   ")).toBe("")
	})
})
