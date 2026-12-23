// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { expandQueryAliases, stripQuestionStopwords } from "#search/aliases"

describe("stripQuestionStopwords", () => {
	test("strips English question filler words while preserving content tokens", () => {
		expect(stripQuestionStopwords(["how", "does", "parsing", "work"])).toEqual(["parsing"])
		expect(stripQuestionStopwords(["what", "is", "the", "commercial", "license"])).toEqual(["commercial", "license"])
	})

	test("returns null for single-token queries, all-stopword queries, or queries with no stopwords", () => {
		expect(stripQuestionStopwords(["parsing"])).toBeNull()
		expect(stripQuestionStopwords(["how", "does", "it"])).toEqual(["it"])
		expect(stripQuestionStopwords(["how", "does", "work"])).toBeNull()
		expect(stripQuestionStopwords(["reverse", "geocode"])).toBeNull()
	})
})

describe("expandQueryAliases", () => {
	test("expands known single-token buyer and developer vocabulary", () => {
		expect(expandQueryAliases(["typescript", "sdk"])).toEqual(["typescript", "library"])
		expect(expandQueryAliases(["soc2"])).toEqual(["soc", "2"])
		expect(expandQueryAliases(["standardize", "address"])).toEqual(["normalize", "address"])
		expect(expandQueryAliases(["byod"])).toEqual(["bring", "your", "own"])
		expect(expandQueryAliases(["gdpr"])).toEqual(["sovereignty"])
	})

	test("expands known multi-token phrase aliases", () => {
		expect(expandQueryAliases(["fine", "tune"])).toEqual(["custom", "models"])
		expect(expandQueryAliases(["usps", "cass"])).toEqual(["address", "validation"])
		expect(expandQueryAliases(["rate", "limits"])).toEqual(["rate", "limit"])
		expect(expandQueryAliases(["quickstart"])).toEqual(["start", "install"])
		expect(expandQueryAliases(["k8s"])).toEqual(["kubernetes"])
	})

	test("returns null when no alias applies", () => {
		expect(expandQueryAliases(["reverse", "geocoding"])).toBeNull()
	})
})
