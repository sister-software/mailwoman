// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { describe, expect, it } from "vitest"

import { classifyWOFName, detectNameScript, parseStoredNameMatch, selectStrongerNameMatch } from "#schema/name-variant"

describe("detectNameScript", () => {
	it("detects script from text and honors compatible BCP 47 and WOF script subtags", () => {
		expect(detectNameScript("ニューヨーク", "jpn")).toBe("Kana")
		expect(detectNameScript("東京", "jpn")).toBe("Hani")
		expect(detectNameScript("金龍酒家", "zh-Hant")).toBe("Hant")
		expect(detectNameScript("金龙酒家", "zho_hans")).toBe("Hans")
		expect(detectNameScript("金龍酒家", "zh")).toBe("Hani")
		expect(detectNameScript("金龍酒家", "zho_tw")).toBe("Hani")
		expect(detectNameScript("Beograd", "sr-Latn")).toBe("Latn")
		expect(detectNameScript("Beograd", "srp_lat")).toBe("Latn")
		expect(detectNameScript("Москва", "rus_cyr")).toBe("Cyrl")
		expect(detectNameScript("Москва", "rus")).toBe("Cyrl")
		expect(detectNameScript("New York", "eng")).toBe("Latn")
		expect(detectNameScript("Sin-ka-pho", "zho_min_nan")).toBe("Latn")
		expect(detectNameScript("10036", "eng")).toBeNull()
	})

	it("falls back to text script when an explicit tag script disagrees with the surface", () => {
		expect(detectNameScript("Tokyo", "ja-Kana")).toBe("Latn")
	})
})

describe("classifyWOFName", () => {
	it("distinguishes official preferred names, non-official exonyms, and variants", () => {
		expect(
			classifyWOFName({ name: "New York", language: "eng", privateuse: "preferred", official: 1, country: "US" })
		).toEqual({
			script: "Latn",
			kind: NameKind.Preferred,
			attestation: EpistemicStatus.Designated,
		})

		expect(
			classifyWOFName({ name: "ニューヨーク", language: "jpn", privateuse: "preferred", official: 0, country: "US" })
		).toEqual({
			script: "Kana",
			kind: NameKind.Exonym,
			attestation: EpistemicStatus.Observed,
		})

		expect(
			classifyWOFName({ name: "Lion City", language: "eng", privateuse: "colloquial", official: 0, country: "SG" })
		).toEqual({
			script: "Latn",
			kind: NameKind.Variant,
			attestation: EpistemicStatus.Observed,
		})
	})
})

describe("selectStrongerNameMatch and parseStoredNameMatch", () => {
	it("ranks designated ahead of observed and derived, and refuses empty legacy rows", () => {
		const derived = { kind: NameKind.Variant, attestation: EpistemicStatus.Derived, script: "Latn" }
		const observed = { kind: NameKind.Exonym, attestation: EpistemicStatus.Observed, script: "Kana" }
		const designated = { kind: NameKind.Preferred, attestation: EpistemicStatus.Designated, script: "Latn" }

		expect(selectStrongerNameMatch(derived, observed)).toEqual(observed)
		expect(selectStrongerNameMatch(observed, designated)).toEqual(designated)
		expect(parseStoredNameMatch("", "", "")).toBeNull()
		expect(parseStoredNameMatch(null, null, "Latn")).toBeNull()
		expect(parseStoredNameMatch("exonym", "observed", "Kana")).toEqual(observed)
	})
})
