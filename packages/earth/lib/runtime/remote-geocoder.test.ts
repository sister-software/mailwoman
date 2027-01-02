// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { GeocodeResponse } from "@mailwoman/api/operations/geocode/address"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { afterEach, describe, expect, it, vi } from "vitest"

import { candidatesFromGeocode, RemoteGeocoderError, remoteGeocode } from "#runtime/remote-geocoder"

const API = new URL("https://api.test/")

const TREE: AddressTree = {
	raw: "Springfield",
	roots: [{ tag: "locality", value: "Springfield", start: 0, end: 11, confidence: 0.97, children: [] }],
}

/**
 * A geocode response for `Springfield` that resolved the Illinois city, with Massachusetts as the runner-up.
 */
function springfield(overrides: Partial<GeocodeResponse> = {}): GeocodeResponse {
	return {
		input: "Springfield",
		components: { locality: "Springfield" },
		dropped_components: null,
		unfollowed_components: null,
		lat: 39.7817,
		lon: -89.6501,
		resolution_tier: "locality",
		epistemic_status: "designated",
		derivation: null,
		entity: null,
		rooftop: null,
		coordinate_source: null,
		uncertainty_m: null,
		locality: "Springfield",
		region: null,
		postcode: null,
		house_number: null,
		street: null,
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: "US",
		hierarchy: [],
		candidates: [
			{
				name: "Springfield",
				tag: "locality",
				lat: 39.7817,
				lon: -89.6501,
				countryCode: "US",
				placeID: "wof:85940429",
				score: 6.3,
			},
			{
				name: "Springfield",
				tag: "locality",
				lat: 42.1015,
				lon: -72.5898,
				countryCode: "US",
				placeID: "wof:85950361",
				score: null,
			},
		],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: null,
		authoritative: null,
		tree: TREE,
		...overrides,
	} as GeocodeResponse
}

afterEach(() => {
	vi.unstubAllGlobals()
})

describe("remoteGeocode", () => {
	it("sends one geocode request with the bias and the tree option, and renders spans from the returned tree", async () => {
		const requests: Array<{ url: string; body: unknown }> = []

		vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
			requests.push({ url: url.toString(), body: tryParsingJSON(String(init.body)) })

			return Response.json(springfield())
		})

		const bias = [{ lat: 42.1, lon: -72.6, weight: 1 }]
		const { result } = await remoteGeocode(API, "Springfield", bias, { onStage: () => {} })

		expect(requests).toEqual([
			{ url: "https://api.test/geocode", body: { address: "Springfield", bias, include_tree: true } },
		])

		expect(result.nodes).toEqual([{ tag: "locality", value: "Springfield", confidence: 0.97, start: 0, end: 11 }])
		expect(result.resolved?.name).toBe("Springfield")
	})

	it("refuses a response that omits the requested tree", async () => {
		vi.stubGlobal("fetch", async () => Response.json(springfield({ tree: null })))

		await expect(remoteGeocode(API, "Springfield", [], { onStage: () => {} })).rejects.toBeInstanceOf(
			RemoteGeocoderError
		)
	})

	it("forwards include_standardized and postal_standard and surfaces response.standardized on ParseResult", async () => {
		const requests: Array<{ url: string; body: unknown }> = []

		const standardized = {
			action: "ACCEPT" as const,
			basis: "admin" as const,
			components: { locality: "SPRINGFIELD" },
			formatted: "SPRINGFIELD",
			single_line: "SPRINGFIELD",
			lines: ["SPRINGFIELD"],
			standard: "usps-pub28" as const,
			field_provenance: { locality: "verified" as const },
			corrections: [],
			formatting_changes: [],
			issues: [],
			source_text_disagreement: false,
			record_source: { source: "whosonfirst", license: "CC0-1.0", obligations: [] },
		}

		vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
			requests.push({ url: url.toString(), body: tryParsingJSON(String(init.body)) })

			return Response.json(springfield({ standardized }))
		})

		const { result } = await remoteGeocode(API, "Springfield", [], {
			onStage: () => {},
			includeStandardized: true,
			postalStandard: "usps-pub28",
		})

		expect(requests).toEqual([
			{
				url: "https://api.test/geocode",
				body: {
					address: "Springfield",
					bias: [],
					include_tree: true,
					include_standardized: true,
					postal_standard: "usps-pub28",
				},
			},
		])

		expect(result.standardized).toEqual(standardized)
	})
})

describe("candidatesFromGeocode", () => {
	it("keeps each candidate's resolver score and leaves an unscored runner-up null", () => {
		expect(candidatesFromGeocode(springfield()).map((candidate) => [candidate.id, candidate.score])).toEqual([
			[85_940_429, 6.3],
			[85_950_361, null],
		])
	})

	it("scores a street-tier answer null, because the gazetteer did not rank its point", () => {
		const [answer] = candidatesFromGeocode(
			springfield({
				resolution_tier: "address_point",
				house_number: "1",
				street: "Main St",
				lat: 39.8,
				lon: -89.64,
			})
		)

		expect(answer).toMatchObject({ id: 0, name: "1 Main St", score: null, tier: "address_point" })
	})

	it("keeps a street-centroid answer distinct from admin WOF candidates with id 0 and uncertaintyM", () => {
		const candidates = candidatesFromGeocode(
			springfield({
				resolution_tier: "street",
				house_number: "55",
				street: "Old Oak Common Lane",
				lat: 51.519,
				lon: -0.244,
				uncertainty_m: 140,
			})
		)

		expect(candidates[0]).toMatchObject({
			id: 0,
			name: "55 Old Oak Common Lane",
			placetype: "street",
			score: null,
			tier: null,
			uncertaintyM: 140,
		})

		expect(candidates[1]?.id).toBe(85_940_429)
	})

	it("projects a standalone digipin tier as a non-gazetteer point with id 0 and null score", () => {
		const candidates = candidatesFromGeocode(
			springfield({
				input: "39J-49L-L8T4",
				resolution_tier: "digipin",
				lat: 28.622788,
				lon: 77.213033,
				uncertainty_m: 3,
				candidates: [],
			})
		)

		expect(candidates).toEqual([
			{
				id: 0,
				name: "39J-49L-L8T4",
				placetype: "digipin",
				lat: 28.622788,
				lon: 77.213033,
				score: null,
				bbox: null,
				tier: null,
				uncertaintyM: 3,
			},
		])
	})
})
