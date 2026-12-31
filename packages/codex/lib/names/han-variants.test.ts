// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { HAN_VARIANT_MAP } from "#names/han-variants"

describe("HAN_VARIANT_MAP", () => {
	it("contains single-codepoint non-identity mappings and is strictly idempotent", () => {
		expect(HAN_VARIANT_MAP.size).toBeGreaterThan(3000)

		for (const [source, target] of HAN_VARIANT_MAP) {
			expect(Array.from(source)).toHaveLength(1)
			expect(Array.from(target)).toHaveLength(1)
			expect(source).not.toBe(target)
			expect(HAN_VARIANT_MAP.has(target)).toBe(false)
		}
	})

	it("maps core Traditional Chinese and Taiwan-variant address codepoints to canonical Simplified forms", () => {
		expect(HAN_VARIANT_MAP.get("臺")).toBe("台")
		expect(HAN_VARIANT_MAP.get("檯")).toBe("台")
		expect(HAN_VARIANT_MAP.get("廣")).toBe("广")
		expect(HAN_VARIANT_MAP.get("國")).toBe("国")
		expect(HAN_VARIANT_MAP.get("縣")).toBe("县")
		expect(HAN_VARIANT_MAP.get("鐵")).toBe("铁")
		expect(HAN_VARIANT_MAP.get("後")).toBe("后")
		expect(HAN_VARIANT_MAP.get("裡")).toBe("里")
		expect(HAN_VARIANT_MAP.get("裏")).toBe("里")
		expect(HAN_VARIANT_MAP.get("乾")).toBe("干")
		expect(HAN_VARIANT_MAP.get("幹")).toBe("干")
		expect(HAN_VARIANT_MAP.get("灣")).toBe("湾")
		expect(HAN_VARIANT_MAP.get("東")).toBe("东")
		expect(HAN_VARIANT_MAP.get("漢")).toBe("汉")
		expect(HAN_VARIANT_MAP.get("陽")).toBe("阳")
		expect(HAN_VARIANT_MAP.get("門")).toBe("门")
		expect(HAN_VARIANT_MAP.get("學")).toBe("学")
		expect(HAN_VARIANT_MAP.get("區")).toBe("区")
		expect(HAN_VARIANT_MAP.get("龍")).toBe("龙")
		// Taiwan variants derived from reversed TWVariants.txt
		expect(HAN_VARIANT_MAP.get("著")).toBe("着")
		expect(HAN_VARIANT_MAP.get("簷")).toBe("檐")
		// Supplementary-plane CJK Extension pair decoded by Unicode code point
		expect(HAN_VARIANT_MAP.get("𰻞")).toBe("𰻝")
	})
})
