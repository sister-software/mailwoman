// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { bareAdminName } from "#country/bare-admin-names"

describe("bareAdminName", () => {
	it("drops a Japanese ward, city or prefecture suffix", () => {
		expect(bareAdminName("JP", "渋谷区")).toBe("渋谷")
		expect(bareAdminName("JP", "大阪市")).toBe("大阪")
		expect(bareAdminName("JP", "東京都")).toBe("東京")
	})

	it("drops a Japanese chōme suffix while preserving the chō name", () => {
		expect(bareAdminName("JP", "日本橋本石町一丁目")).toBe("日本橋本石町")
		expect(bareAdminName("JP", "日本橋本石町 １丁目")).toBe("日本橋本石町")
		expect(bareAdminName("JP", "日本橋本石町1丁目")).toBe("日本橋本石町")
		expect(bareAdminName("JP", "長沢五丁目")).toBe("長沢")
	})

	it("keeps Hokkaido whole, and refuses lone chōme, non-trailing chōme, or one-character remainders", () => {
		expect(bareAdminName("JP", "北海道")).toBeNull()
		expect(bareAdminName("JP", "港区")).toBeNull()
		expect(bareAdminName("JP", "１丁目")).toBeNull()
		expect(bareAdminName("JP", "一丁目")).toBeNull()
		expect(bareAdminName("JP", "桜 １丁目")).toBeNull()
		expect(bareAdminName("JP", "南郷13丁目駅")).toBeNull()
	})

	it("answers null for a country without a bare form", () => {
		expect(bareAdminName("US", "Brooklyn")).toBeNull()
	})
})
