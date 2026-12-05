// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { isJapaneseAdminSuffix, stripAdminSuffix, stripChomeSuffix } from "#jp"

describe("isJapaneseAdminSuffix", () => {
	it("accepts a single admin-suffix kanji", () => {
		expect(isJapaneseAdminSuffix("都")).toBe(true)
		expect(isJapaneseAdminSuffix("市")).toBe(true)
		expect(isJapaneseAdminSuffix("区")).toBe(true)
	})

	it("rejects non-suffixes and multi-character input", () => {
		expect(isJapaneseAdminSuffix("X")).toBe(false)
		expect(isJapaneseAdminSuffix("東京都")).toBe(false) // a name rather than a lone suffix
		expect(isJapaneseAdminSuffix(123)).toBe(false)
	})
})

describe("stripAdminSuffix", () => {
	it("removes a trailing admin-suffix kanji from a place name", () => {
		expect(stripAdminSuffix("東京都")).toBe("東京")
		expect(stripAdminSuffix("大阪市")).toBe("大阪")
		expect(stripAdminSuffix("千代田区")).toBe("千代田")
	})

	it("leaves Hokkaido whole — its 道 is indivisible", () => {
		expect(stripAdminSuffix("北海道")).toBe("北海道")
	})

	it("leaves a name with no admin suffix untouched", () => {
		expect(stripAdminSuffix("渋谷")).toBe("渋谷")
		expect(stripAdminSuffix("")).toBe("")
	})
})

describe("stripChomeSuffix", () => {
	it("removes a trailing kanji or Arabic chōme suffix, with or without whitespace", () => {
		expect(stripChomeSuffix("日本橋本石町一丁目")).toBe("日本橋本石町")
		expect(stripChomeSuffix("日本橋本石町1丁目")).toBe("日本橋本石町")
		expect(stripChomeSuffix("日本橋本石町 1丁目")).toBe("日本橋本石町")
		expect(stripChomeSuffix("日本橋本石町 １丁目")).toBe("日本橋本石町")
		expect(stripChomeSuffix("日本橋本石町\u3000１丁目")).toBe("日本橋本石町")
		expect(stripChomeSuffix("北一条西 １１丁目")).toBe("北一条西")
		expect(stripChomeSuffix("長沢五丁目")).toBe("長沢")
		expect(stripChomeSuffix("二枚橋町北一丁目")).toBe("二枚橋町北")
		expect(stripChomeSuffix("東十二丁目")).toBe("東")
	})

	it("leaves lone chōme labels and non-chōme names untouched", () => {
		expect(stripChomeSuffix("１丁目")).toBe("１丁目")
		expect(stripChomeSuffix("1丁目")).toBe("1丁目")
		expect(stripChomeSuffix("一丁目")).toBe("一丁目")
		expect(stripChomeSuffix("十二丁目")).toBe("十二丁目")
		expect(stripChomeSuffix("南郷13丁目駅")).toBe("南郷13丁目駅")
		expect(stripChomeSuffix("（丁目なし）")).toBe("（丁目なし）")
		expect(stripChomeSuffix("南万丁目")).toBe("南万丁目")
		expect(stripChomeSuffix("渋谷区")).toBe("渋谷区")
		expect(stripChomeSuffix("日本橋本石町")).toBe("日本橋本石町")
		expect(stripChomeSuffix("")).toBe("")
	})
})
