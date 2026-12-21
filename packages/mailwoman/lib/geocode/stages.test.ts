// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressTree } from "@mailwoman/core/decoder"
import { runStage } from "@mailwoman/core/pipeline"
import type { AddressPointLookup, ResolveOpts, Resolver } from "@mailwoman/core/resolver"
import { describe, expect, it } from "vitest"

import { rooftopResolveStage } from "#geocode/stages"

function sampleStreetTree(): AddressTree {
	return {
		raw: "Schmitzweg 109, 13437 Berlin",
		roots: [
			{ tag: "street", value: "Schmitzweg", start: 0, end: 10, confidence: 1, children: [] },
			{ tag: "house_number", value: "109", start: 11, end: 14, confidence: 1, children: [] },
			{ tag: "postcode", value: "13437", start: 16, end: 21, confidence: 1, children: [] },
			{ tag: "locality", value: "Berlin", start: 22, end: 28, confidence: 1, children: [] },
		],
	}
}

describe("rooftopResolveStage whole-country regionDatabases fallback", () => {
	it("consults regionDatabases by ISO 3166-1 country code when regionSubdivision is null", async () => {
		const seenLookups: Array<AddressPointLookup | undefined> = []

		const countryLookup: AddressPointLookup = {
			find: () => ({
				lat: 52.5852,
				lon: 13.33845,
				source: "openstreetmap:de",
				release: "2026-10-26",
				localityNorm: null,
				postcode: "13437",
			}),
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree, opts) => {
				seenLookups.push(opts?.addressPoints)

				return {
					...tree,
					roots: tree.roots.map((node) =>
						node.tag === "locality" ? { ...node, lat: 52.52, lon: 13.4, metadata: { resolver_country: "DE" } } : node
					),
				}
			},
		}

		const opts: ResolveOpts = {}

		const stage = rooftopResolveStage({
			resolver,
			opts,
			preResolveCountry: null,
			regionSubdivision: null,
			regionAddressPoints: null,
			regionDatabases: (key) => (key === "DE" ? { addressPoints: countryLookup } : {}),
			streetHints: [],
		})

		await runStage(stage, sampleStreetTree(), {
			timing: {},
			faults: [],
			trace: null,
			detail: false,
			signal: new AbortController().signal,
		})

		// Pass 1 had no pre-resolve country.
		// Pass 2 resolved DE and picked the whole-country layer.
		expect(seenLookups).toEqual([undefined, countryLookup])
	})

	it("attaches national address points on pass 2 for a Japanese block-addressed tree without a street node", async () => {
		const seenLookups: Array<AddressPointLookup | undefined> = []

		const nlLookup: AddressPointLookup = { find: () => null }

		const jpLookup: AddressPointLookup = {
			find: () => ({
				lat: 35.337069,
				lon: 136.850966,
				source: "overture:OpenAddresses/Japanese Ministry of Land, Infrastructure and Transport",
				release: "2026-06-17.0",
				localityNorm: "愛知県江南市",
				postcode: null,
			}),
		}

		const jpTree: AddressTree = {
			raw: "愛知県江南市東野町河原55-7",
			roots: [
				{
					tag: "prefecture",
					value: "愛知県",
					start: 0,
					end: 3,
					confidence: 1,
					children: [
						{
							tag: "municipality",
							value: "江南市",
							start: 3,
							end: 6,
							confidence: 1,
							children: [
								{
									tag: "district",
									value: "東野町河原",
									start: 6,
									end: 11,
									confidence: 1,
									children: [{ tag: "house_number", value: "55-7", start: 11, end: 15, confidence: 1, children: [] }],
								},
							],
						},
					],
				},
			],
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree, opts) => {
				seenLookups.push(opts?.addressPoints)

				return {
					...tree,
					roots: tree.roots.map((node) => ({
						...node,
						lat: 35.18,
						lon: 136.9,
						metadata: { resolver_country: "JP" },
					})),
				}
			},
		}

		const opts: ResolveOpts = {}

		const stage = rooftopResolveStage({
			resolver,
			opts,
			preResolveCountry: "nl",
			regionSubdivision: null,
			regionAddressPoints: null,
			nationalDatabases: (country) => {
				if (country === "nl") return { addressPoints: nlLookup }

				if (country === "jp") return { addressPoints: jpLookup }

				return {}
			},
			streetHints: [],
		})

		await runStage(stage, jpTree, {
			timing: {},
			faults: [],
			trace: null,
			detail: false,
			signal: new AbortController().signal,
		})

		expect(seenLookups).toEqual([nlLookup, jpLookup])
	})

	it("attaches national address points on pass 2 for an unnumbered Japanese district centroid lookup", async () => {
		const seenLookups: Array<AddressPointLookup | undefined> = []

		const jpLookup: AddressPointLookup = {
			find: () => null,
			findStreetCentroid: () => ({
				lat: 34.3877,
				lon: 133.3045,
				uncertaintyM: 250,
				source: "overture:jp",
				release: "2026-06-17.0",
			}),
		}

		const unnumberedTree: AddressTree = {
			raw: "広島県福山市沼隈町大字常石",
			roots: [
				{ tag: "prefecture", value: "広島県", start: 0, end: 3, confidence: 1, children: [] },
				{ tag: "municipality", value: "福山市", start: 3, end: 6, confidence: 1, children: [] },
				{ tag: "district", value: "沼隈町大字常石", start: 6, end: 13, confidence: 1, children: [] },
			],
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree, opts) => {
				seenLookups.push(opts?.addressPoints)

				return {
					...tree,
					roots: tree.roots.map((node) =>
						node.tag === "prefecture"
							? { ...node, lat: 34.39, lon: 132.45, metadata: { resolver_country: "JP" } }
							: node
					),
				}
			},
		}

		const stage = rooftopResolveStage({
			resolver,
			opts: {},
			preResolveCountry: "cn",
			regionSubdivision: null,
			regionAddressPoints: null,
			nationalDatabases: (country) => (country === "jp" ? { addressPoints: jpLookup } : {}),
			streetHints: [],
		})

		await runStage(stage, unnumberedTree, {
			timing: {},
			faults: [],
			trace: null,
			detail: false,
			signal: new AbortController().signal,
		})

		expect(seenLookups).toEqual([undefined, jpLookup])
	})

	it("attaches national addressPoints on pass 2 when an unresolved locality sits beside a subregion without a street node (#3803)", async () => {
		const seenLookups: Array<AddressPointLookup | undefined> = []

		const italyLookup: AddressPointLookup = {
			find: () => null,
		}

		const unresolvedStreetTree: AddressTree = {
			raw: "Via Cave 3/d, Carvico, Monza E Della Brianza, Italy",
			roots: [
				{
					tag: "country",
					value: "Italy",
					start: 46,
					end: 51,
					confidence: 0.99,
					children: [
						{
							tag: "region",
							value: "Monza E Della Brianza",
							start: 23,
							end: 44,
							confidence: 0.95,
							children: [
								{
									tag: "subregion",
									value: "Carvico",
									start: 14,
									end: 21,
									confidence: 0.9,
									children: [
										{ tag: "locality", value: "Via Cave 3/d", start: 0, end: 12, confidence: 0.8, children: [] },
									],
								},
							],
						},
					],
				},
			],
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree, opts) => {
				seenLookups.push(opts?.addressPoints)

				return {
					...tree,
					roots: tree.roots.map((node) =>
						node.tag === "country"
							? { ...node, placeID: "wof:85633253", lat: 45, lon: 11, metadata: { resolver_country: "IT" } }
							: node
					),
				}
			},
		}

		const stage = rooftopResolveStage({
			resolver,
			opts: {},
			preResolveCountry: null,
			regionSubdivision: null,
			regionAddressPoints: null,
			nationalDatabases: (slug) => (slug === "it" ? { addressPoints: italyLookup } : {}),
			streetHints: [],
		})

		await runStage(stage, unresolvedStreetTree, {
			timing: {},
			faults: [],
			trace: null,
			detail: false,
			signal: new AbortController().signal,
		})

		expect(seenLookups).toEqual([undefined, italyLookup])
	})

	it("attaches a state address-point database on pass 2 from a locality's region ancestor when region is omitted", async () => {
		const seenLookups: Array<AddressPointLookup | undefined> = []

		const nyLookup: AddressPointLookup = {
			find: () => ({
				lat: 40.7483768,
				lon: -73.984854,
				source: "usgov-nad",
				release: "2026-11-21",
				localityNorm: "new york",
				postcode: "10001",
			}),
		}

		const nycTree: AddressTree = {
			raw: "350 5th ave, nyc",
			roots: [
				{
					tag: "locality",
					value: "nyc",
					start: 13,
					end: 16,
					confidence: 1,
					children: [
						{
							tag: "street",
							value: "5th",
							start: 4,
							end: 7,
							confidence: 1,
							children: [
								{ tag: "house_number", value: "350", start: 0, end: 3, confidence: 1, children: [] },
								{ tag: "street_suffix", value: "ave", start: 8, end: 11, confidence: 1, children: [] },
							],
						},
					],
				},
			],
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree, opts) => {
				seenLookups.push(opts?.addressPoints)

				return {
					...tree,
					roots: tree.roots.map((node) => ({
						...node,
						placeID: "wof:85977539",
						lat: 40.68295,
						lon: -73.9708,
						metadata: {
							resolver_country: "US",
							resolver_name: "New York",
							ancestors: [{ id: 85_688_543, placetype: "region", name: "New York" }],
						},
					})),
				}
			},
		}

		const stage = rooftopResolveStage({
			resolver,
			opts: {},
			preResolveCountry: null,
			regionSubdivision: null,
			regionAddressPoints: null,
			regionDatabases: (region) => (region === "US-NY" ? { addressPoints: nyLookup } : {}),
			streetHints: [],
		})

		await runStage(stage, nycTree, {
			timing: {},
			faults: [],
			trace: null,
			detail: false,
			signal: new AbortController().signal,
		})

		expect(seenLookups).toEqual([undefined, nyLookup])
	})

	it("prefers whole-country keyed regionDatabases ahead of legacy flat nationalDatabases for FR and NO", async () => {
		const seenLookups: Array<AddressPointLookup | undefined> = []

		const keyedFR: AddressPointLookup = {
			find: () => ({
				lat: 48.8566,
				lon: 2.3522,
				source: "ban:fr",
				release: "2026-11-17",
				localityNorm: "paris",
				postcode: "75004",
			}),
		}

		const legacyFlatFR: AddressPointLookup = {
			find: () => ({
				lat: 48.8566,
				lon: 2.3522,
				source: "ban:fr",
				release: "2026-09-06",
				localityNorm: "paris",
				postcode: "75004",
			}),
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (tree, opts) => {
				seenLookups.push(opts?.addressPoints)

				return {
					...tree,
					roots: tree.roots.map((node) =>
						node.tag === "locality"
							? { ...node, lat: 48.8566, lon: 2.3522, metadata: { resolver_country: "FR" } }
							: node
					),
				}
			},
		}

		const stage = rooftopResolveStage({
			resolver,
			opts: {},
			preResolveCountry: "fr",
			regionSubdivision: null,
			regionAddressPoints: null,
			regionDatabases: (key) => (key === "FR" ? { addressPoints: keyedFR } : {}),
			nationalDatabases: (slug) => (slug === "fr" ? { addressPoints: legacyFlatFR } : {}),
			streetHints: [],
		})

		await runStage(stage, sampleStreetTree(), {
			timing: {},
			faults: [],
			trace: null,
			detail: false,
			signal: new AbortController().signal,
		})

		expect(seenLookups).toEqual([keyedFR])
	})
})
