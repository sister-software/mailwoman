// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it, vi } from "vitest"

import {
	katakanaPhoneticProvider,
	proposeNarrowedTranscriptions,
	TranscriptionCache,
	type TranscriptionProvider,
} from "#transcription"

describe("katakanaPhoneticProvider", () => {
	const MANHATTAN_10036_STREETS = [
		"Broadway",
		"Wall Street",
		"Madison Avenue",
		"W 42nd St",
		"W 45th St",
		"7th Ave",
		"8th Ave",
		"Times Sq",
	]

	it("proposes Broadway for ブロードウェイ and halfwidth ﾌﾞﾛｰﾄﾞｳｪｲ inside postcode:10036 with full derivation fields", () => {
		const candidates = katakanaPhoneticProvider.propose({
			original: "ブロードウェイ",
			script: "Kana",
			targetScript: "Latn",
			searchedWithin: "postcode:10036",
			areaNames: MANHATTAN_10036_STREETS,
		})

		expect(candidates).toEqual([
			{
				original: "ブロードウェイ",
				candidate: "Broadway",
				mechanism: "katakana-phonetic-match",
				provider: "mailwoman:katakana-phonetic",
				searchedWithin: "postcode:10036",
			},
		])

		const halfwidth = katakanaPhoneticProvider.propose({
			original: "ﾌﾞﾛｰﾄﾞｳｪｲ",
			script: "Kana",
			targetScript: "Latn",
			searchedWithin: "postcode:10036",
			areaNames: MANHATTAN_10036_STREETS,
		})

		expect(halfwidth[0]?.candidate).toBe("Broadway")

		const wallStreet = katakanaPhoneticProvider.propose({
			original: "ウォールストリート",
			script: "Kana",
			targetScript: "Latn",
			searchedWithin: "postcode:10005",
			areaNames: MANHATTAN_10036_STREETS,
		})

		expect(wallStreet[0]?.candidate).toBe("Wall Street")

		expect(
			katakanaPhoneticProvider.propose({
				original: "Broadway",
				script: "Latn",
				targetScript: "Latn",
				searchedWithin: "postcode:10036",
				areaNames: MANHATTAN_10036_STREETS,
			})
		).toEqual([])
	})

	it("refuses unnarrowed requests when searchedWithin is empty", () => {
		expect(
			katakanaPhoneticProvider.propose({
				original: "ブロードウェイ",
				script: "Kana",
				targetScript: "Latn",
				searchedWithin: "",
				areaNames: MANHATTAN_10036_STREETS,
			})
		).toEqual([])
	})

	it("caches derivations in memory per (searchedWithin, script, provider, original)", () => {
		const cache = new TranscriptionCache(4)
		const proposeSpy = vi.fn(katakanaPhoneticProvider.propose)
		const provider: TranscriptionProvider = { name: "test-provider", propose: proposeSpy }

		const req = {
			original: "ブロードウェイ",
			script: "Kana",
			targetScript: "Latn",
			searchedWithin: "postcode:10036",
			areaNames: MANHATTAN_10036_STREETS,
		}

		const first = proposeNarrowedTranscriptions(req, { provider, cache })
		const second = proposeNarrowedTranscriptions(req, { provider, cache })

		expect(first).toHaveLength(1)
		expect(second).toEqual(first)
		expect(proposeSpy).toHaveBeenCalledTimes(1)
	})
})
