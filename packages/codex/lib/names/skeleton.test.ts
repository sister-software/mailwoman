// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { isEligibleSkeleton, placeSkeleton, streetSkeleton } from "#names/skeleton"

describe("streetSkeleton and placeSkeleton multilingual coverage", () => {
	it("DE: unifies umlaut, digraph, and ß/ss variants", () => {
		expect(streetSkeleton("Müller", "de")).toBe(streetSkeleton("Mueller", "de"))
		expect(streetSkeleton("Kurfürsten", "de")).toBe(streetSkeleton("Kurfuersten", "de"))
		expect(streetSkeleton("Goethe", "de")).toBe(streetSkeleton("Göthe", "de"))
		expect(placeSkeleton("Düsseldorf")).toBe(placeSkeleton("Duesseldorf"))
		expect(placeSkeleton("Köln")).toBe(placeSkeleton("Koeln"))
		expect(placeSkeleton("Göttingen")).toBe(placeSkeleton("Goettingen"))
	})

	it("NO/SE: unifies ø/oe/o, æ/ae/a, and å/aa/a variants", () => {
		expect(streetSkeleton("Abelvær", "no")).toBe(streetSkeleton("Abelvaer", "no"))
		expect(placeSkeleton("København")).toBe(placeSkeleton("Koebenhavn"))
		expect(placeSkeleton("København")).toBe(placeSkeleton("Kobenhavn"))
		expect(placeSkeleton("Tromsø")).toBe(placeSkeleton("Tromsoe"))
		expect(placeSkeleton("Ålesund")).toBe(placeSkeleton("Aalesund"))
		expect(placeSkeleton("Malmö")).toBe(placeSkeleton("Malmoe"))
	})

	it("FR: unifies œ/oe, st/saint, ste/sainte, ph/f, and silent h", () => {
		expect(streetSkeleton("Cœur", "fr")).toBe(streetSkeleton("Coeur", "fr"))
		expect(streetSkeleton("St-Germain", "fr")).toBe(streetSkeleton("Saint Germain", "fr"))
		expect(streetSkeleton("Ste-Catherine", "fr")).toBe(streetSkeleton("Sainte Catherine", "fr"))
		expect(streetSkeleton("Philippe", "fr")).toBe(streetSkeleton("Filipe", "fr"))
		expect(placeSkeleton("St-Étienne")).toBe(placeSkeleton("Saint-Etienne"))
		expect(placeSkeleton("St. Louis")).toBe(placeSkeleton("Saint Louis"))
	})

	it("ES: unifies b/v, s/c/z, ll/y, ph/f, and silent h", () => {
		expect(streetSkeleton("Valdivia", "es")).toBe(streetSkeleton("Baldivia", "es"))
		expect(streetSkeleton("Sevilla", "es")).toBe(streetSkeleton("Sebiya", "es"))
		expect(streetSkeleton("Zaragoza", "es")).toBe(streetSkeleton("Saragosa", "es"))
		expect(streetSkeleton("Alhambra", "es")).toBe(streetSkeleton("Alambra", "es"))
		expect(streetSkeleton("Castellana", "es")).toBe(streetSkeleton("Casteyana", "es"))
		expect(streetSkeleton("Valencia", "es")).toBe(streetSkeleton("Balensia", "es"))
	})

	it("PL: unifies ż/rz, ó/u, ch/h, and ł/l", () => {
		expect(streetSkeleton("Żwirki", "pl")).toBe(streetSkeleton("Rzwirki", "pl"))
		expect(streetSkeleton("Kraków", "pl")).toBe(streetSkeleton("Krakuw", "pl"))
		expect(streetSkeleton("Chorzów", "pl")).toBe(streetSkeleton("Horzuw", "pl"))
		expect(streetSkeleton("Łódź", "pl")).toBe(streetSkeleton("Ludz", "pl"))
		expect(placeSkeleton("Łódź")).toBe(placeSkeleton("Lodz"))
	})

	it("IN: unifies maarg/marg, chowk/chauk, v/w, and aspirated consonants", () => {
		expect(streetSkeleton("Mahatma Gandhi Maarg", "in")).toBe(streetSkeleton("Mahatma Gandhi Marg", "in"))
		expect(streetSkeleton("Chandni Chowk", "in")).toBe(streetSkeleton("Chandni Chauk", "in"))
		expect(streetSkeleton("Vasant Vihar", "in")).toBe(streetSkeleton("Wasant Wihar", "in"))
		expect(streetSkeleton("Mahatma Gandhi", "in")).toBe(streetSkeleton("Mahatma Gandi", "in"))
		expect(placeSkeleton("Chandni Chowk")).toBe(placeSkeleton("Chandni Chauk"))
	})

	it("JP: unifies kyūjitai/shinjitai, ヶ/ケ/が, and kana script variants", () => {
		expect(streetSkeleton("霞ヶ関", "ja")).toBe(streetSkeleton("霞が関", "ja"))
		expect(streetSkeleton("霞ケ関", "ja")).toBe(streetSkeleton("霞が関", "ja"))
		expect(placeSkeleton("澁谷區")).toBe(placeSkeleton("渋谷区"))
		expect(placeSkeleton("櫻澤")).toBe(placeSkeleton("桜沢"))
	})

	it("KO: decomposes Hangul to NFD Jamo and unifies ㅐ/ㅔ vowel variants", () => {
		expect(streetSkeleton("개포", "ko")).toBe(streetSkeleton("게포", "ko"))
		expect(placeSkeleton("강남 구")).toBe(placeSkeleton("강남구"))
		expect(isEligibleSkeleton(placeSkeleton("강남"))).toBe(true)
	})

	it("AR/FA: unifies Arabic and Persian letter and diacritic variants", () => {
		expect(streetSkeleton("الإسماعيلية", "ar")).toBe(streetSkeleton("الاسماعيليه", "ar"))
		expect(placeSkeleton("الوادى الجديد")).toBe(placeSkeleton("الوادي الجديد"))
		expect(placeSkeleton("تهرانی")).toBe(placeSkeleton("تهراني"))
		expect(placeSkeleton("کابل")).toBe(placeSkeleton("كابل"))
	})

	it("enforces minimum skeleton length eligibility across scripts", () => {
		expect(isEligibleSkeleton("")).toBe(false)
		expect(isEligibleSkeleton("abc")).toBe(false)
		expect(isEligibleSkeleton("abcd")).toBe(true)
		expect(isEligibleSkeleton("渋")).toBe(false)
		expect(isEligibleSkeleton("渋谷")).toBe(true)
	})
})
