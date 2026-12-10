// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it, vi } from "vitest"

import {
	classifyAutocompleteQuery,
	runAutocompleteRouter,
	type AutocompleteRouterAdapters,
	type UnifiedAutocompleteSuggestion,
} from "#autocomplete"

describe("classifyAutocompleteQuery", () => {
	it("classifies crossings including empty second prefix and trailing place hints", () => {
		expect(classifyAutocompleteQuery("Astor Ct &")).toEqual({
			shape: "crossing",
			raw: "Astor Ct &",
			firstStreet: "Astor Ct",
			secondPrefix: "",
			placeHint: null,
		})

		expect(classifyAutocompleteQuery("Dietz Ave & Ast, Lake Grove")).toEqual({
			shape: "crossing",
			raw: "Dietz Ave & Ast, Lake Grove",
			firstStreet: "Dietz Ave",
			secondPrefix: "Ast",
			placeHint: "Lake Grove",
		})

		expect(classifyAutocompleteQuery("Main St and Oak")).toEqual({
			shape: "crossing",
			raw: "Main St and Oak",
			firstStreet: "Main St",
			secondPrefix: "Oak",
			placeHint: null,
		})
	})

	it("classifies leading and trailing house-number + street prefixes", () => {
		expect(classifyAutocompleteQuery("1600 Penn")).toEqual({
			shape: "address",
			raw: "1600 Penn",
			houseNumber: "1600",
			streetPrefix: "Penn",
			placeHint: null,
			trailingNumber: false,
		})

		expect(classifyAutocompleteQuery("350 5th Ave, New Y")).toEqual({
			shape: "address",
			raw: "350 5th Ave, New Y",
			houseNumber: "350",
			streetPrefix: "5th Ave",
			placeHint: "New Y",
			trailingNumber: false,
		})

		expect(classifyAutocompleteQuery("Straußstraße 2")).toEqual({
			shape: "address",
			raw: "Straußstraße 2",
			houseNumber: "2",
			streetPrefix: "Straußstraße",
			placeHint: null,
			trailingNumber: true,
		})
	})

	it("classifies numeric and alphanumeric postcode prefixes", () => {
		expect(classifyAutocompleteQuery("11755")).toEqual({
			shape: "postcode",
			raw: "11755",
			postcodePrefix: "11755",
		})

		expect(classifyAutocompleteQuery("SW1A")).toEqual({
			shape: "postcode",
			raw: "SW1A",
			postcodePrefix: "SW1A",
		})

		expect(classifyAutocompleteQuery("100-0001")).toEqual({
			shape: "postcode",
			raw: "100-0001",
			postcodePrefix: "100-0001",
		})
	})

	it("classifies comma-separated place/street queries and general text", () => {
		expect(classifyAutocompleteQuery("Astor Ct, Lake G")).toEqual({
			shape: "comma",
			raw: "Astor Ct, Lake G",
			left: "Astor Ct",
			right: "Lake G",
		})

		expect(classifyAutocompleteQuery("rue de")).toEqual({
			shape: "general",
			raw: "rue de",
			text: "rue de",
			looksLikeStreet: true,
		})

		expect(classifyAutocompleteQuery("東京")).toEqual({
			shape: "general",
			raw: "東京",
			text: "東京",
			looksLikeStreet: false,
		})
	})
})

describe("runAutocompleteRouter", () => {
	it("routes crossings through the crossings adapter and preserves ODbL provenance", async () => {
		const crossingsSpy = vi.fn(async () => ({
			suggestions: [
				{
					id: 10,
					value: "Astor Ct & Dietz Ave",
					label: "Astor Ct & Dietz Ave, Lake Grove, NY, US",
					kind: "intersection" as const,
					placetype: "intersection",
					country: "US",
					lat: 40.8585,
					lon: -73.1185,
					score: 6,
					source: "openstreetmap",
					fromOSM: true,
				},
			],
			usesOSM: true,
		}))

		const adapters: AutocompleteRouterAdapters = {
			places: async () => [
				{
					id: 85_978_479,
					value: "Lake Grove, New York, US",
					label: "Lake Grove, New York, US",
					kind: "place",
					placetype: "locality",
					country: "US",
					lat: 40.86,
					lon: -73.12,
					score: 4,
				},
			],
			crossings: crossingsSpy,
		}

		const result = await runAutocompleteRouter("Astor Ct & Die, Lake Grove", adapters)

		expect(result.shape).toBe("crossing")
		expect(result.usesOSM).toBe(true)
		expect(result.suggestions[0]?.kind).toBe("intersection")

		expect(crossingsSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				firstStreet: "Astor Ct",
				secondPrefix: "Die",
				places: [85_978_479],
			})
		)
	})

	it("merges prominent landmarks ahead of rural villages on general queries and skips OSM POIs when refuseODbL is set", async () => {
		const poisSpy = vi.fn(async () => ({ suggestions: [], usesOSM: false }))

		const adapters: AutocompleteRouterAdapters = {
			places: async (): Promise<UnifiedAutocompleteSuggestion[]> => [
				{
					id: 1,
					value: "Eiffel, ZA",
					label: "Eiffel, ZA",
					kind: "place",
					placetype: "locality",
					country: "ZA",
					lat: -29,
					lon: 25,
					score: 1.5,
				},
			],
			landmarks: async () => ({
				suggestions: [
					{
						id: 243,
						value: "Eiffel Tower, FR",
						label: "Eiffel Tower, FR",
						kind: "landmark",
						placetype: "venue",
						country: "FR",
						lat: 48.8583,
						lon: 2.2945,
						score: 6.5,
						source: "wikidata",
						fromOSM: false,
					},
				],
			}),
			pois: poisSpy,
		}

		const result = await runAutocompleteRouter("Eiffel", adapters, { refuseODbL: true })

		expect(result.shape).toBe("general")
		expect(result.usesOSM).toBe(false)
		expect(result.suggestions[0]?.label).toBe("Eiffel Tower, FR")
		expect(poisSpy).not.toHaveBeenCalled()
	})
})
