// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressTree } from "@mailwoman/core/decoder"
import { createRequestContext } from "@mailwoman/core/pipeline"
import {
	EMPTY_PLACE_FIELDS,
	type AddressPointLookup,
	type RegionDatabases,
	type ResolvedPlace,
	type ResolveOpts,
	type Resolver,
	type ResolverBackend,
	type StreetCentroidLookup,
} from "@mailwoman/core/resolver"
import { createWOFResolver } from "@mailwoman/resolver"
import { describe, expect, test, vi } from "vitest"

import { geocodeAddress, type GeocodeClassifier } from "#geocode"

function fakeClassifier(tree: AddressTree): GeocodeClassifier {
	return { parse: vi.fn(async () => tree) }
}

function captureResolver(): { resolver: Resolver; seen: ResolveOpts[] } {
	const seen: ResolveOpts[] = []

	const resolver: Resolver = {
		resolveTree: vi.fn(async (tree, opts) => {
			seen.push(opts ?? {})

			return tree
		}),
		artifactCoverage: null,
	}

	return { resolver, seen }
}

const emptyTree: AddressTree = { raw: "x", roots: [] }

const sentinel = (): AddressPointLookup => ({ find: vi.fn(() => null) })
const banLookup = sentinel()
const osmLookup = sentinel()
const frRegister = (c: string): RegionDatabases => (c === "fr" ? { addressPoints: banLookup } : {})

describe("GeocodeAddress — national (BAN) rooftop tier wiring", () => {
	test("BAN wins over OSM for a non-US parse (consulted AHEAD of the OSM tier)", async () => {
		const { resolver, seen } = captureResolver()

		await geocodeAddress("12 rue de la Paix, Paris", {
			classifier: fakeClassifier(emptyTree),
			resolver,
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller" },
			nationalDatabases: frRegister,
			osmDatabases: (c) => (c === "fr" ? { addressPoints: osmLookup } : {}),
		})

		expect(seen[0]?.addressPoints).toBe(banLookup)
	})

	test("falls through to the OSM tier when no national register covers the country", async () => {
		const { resolver, seen } = captureResolver()

		await geocodeAddress("Hauptstraße 5, Berlin", {
			classifier: fakeClassifier(emptyTree),
			resolver,
			placeCountry: "none",
			defaultCountry: { country: "DE", source: "caller" },
			nationalDatabases: frRegister,
			osmDatabases: (c) => (c === "de" ? { addressPoints: osmLookup } : {}),
		})

		expect(seen[0]?.addressPoints).toBe(osmLookup)
	})

	const regionTree = (region: string): AddressTree => ({
		raw: "x",
		roots: [{ tag: "region", value: region, start: 0, end: region.length, confidence: 1, children: [] }],
	})

	test("a region's database outranks the national source of its own country, which is never consulted", async () => {
		const { resolver, seen } = captureResolver()
		const stateLookup = sentinel()
		const nationalDatabases = vi.fn((_c: string): RegionDatabases => ({ addressPoints: banLookup }))
		const databases = vi.fn((_subdivision: string | null): RegionDatabases => ({ addressPoints: stateLookup }))

		await geocodeAddress("350 5th Ave, New York, NY 10118", {
			classifier: fakeClassifier(regionTree("NY")),
			resolver,
			placeCountry: "none",
			defaultCountry: { country: "US", source: "caller" },
			databases,
			nationalDatabases,
		})

		expect(databases).toHaveBeenCalledWith("US-NY")
		expect(nationalDatabases).not.toHaveBeenCalled()
		expect(seen[0]?.addressPoints).toBe(stateLookup)
	})

	test("a region of another country ranks below the national source of the country the sources are picked for", async () => {
		const { resolver, seen } = captureResolver()
		const stateLookup = sentinel()

		// `MI` is a state of the United States for a tree with no resolved country, and the scope is France.
		await geocodeAddress("12 rue de la Paix, MI", {
			classifier: fakeClassifier(regionTree("MI")),
			resolver,
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller" },
			databases: () => ({ addressPoints: stateLookup }),
			nationalDatabases: frRegister,
		})

		expect(seen[0]?.addressPoints).toBe(banLookup)
	})

	test("Wires the street-centroid provider + FR hint for a non-US parse", async () => {
		const { resolver, seen } = captureResolver()
		const streetLookup: StreetCentroidLookup = { find: vi.fn(() => null) }

		await geocodeAddress("Place Bellecour, Lyon", {
			classifier: fakeClassifier(emptyTree),
			resolver,
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller" },
			nationalDatabases: (c) => (c === "fr" ? { streetCentroids: streetLookup } : {}),
		})

		expect(typeof seen[0]?.streetCentroids).toBe("function")
		expect(seen[0]?.streetCentroids?.("fr")).toBe(streetLookup)
		expect(seen[0]?.streetCentroids?.("de")).toBeNull()

		expect(seen[0]?.streetCountryHints).toContain("fr")
	})

	test("Absent nationalDatabases ⇒ no street-centroid tier (byte-stable,)", async () => {
		const { resolver, seen } = captureResolver()

		await geocodeAddress("Place Bellecour, Lyon", {
			classifier: fakeClassifier(emptyTree),
			resolver,
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller" },
		})

		expect(seen[0]?.streetCentroids).toBeUndefined()
		expect(seen[0]?.streetCountryHints).toBeUndefined()
	})

	test("Absent nationalDatabases ⇒ byte-stable: the OSM tier serves FR unchanged (pre- behavior)", async () => {
		const { resolver, seen } = captureResolver()

		await geocodeAddress("12 rue de la Paix, Paris", {
			classifier: fakeClassifier(emptyTree),
			resolver,
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller" },
			osmDatabases: (c) => (c === "fr" ? { addressPoints: osmLookup } : {}),
		})

		expect(seen[0]?.addressPoints).toBe(osmLookup)
	})

	test("switches from a foreign region DB to the resolved country's national DB when a shared region code resolves abroad (WA: US-WA -> AU)", async () => {
		const usWaLookup = sentinel()
		const auLookup = sentinel()
		const seen: ResolveOpts[] = []

		const parsed: AddressTree = {
			raw: "47 Renegade Way, Kingsley WA 6026",
			roots: [
				{
					tag: "region",
					value: "WA",
					start: 26,
					end: 28,
					confidence: 1,
					children: [
						{ tag: "locality", value: "Kingsley", start: 17, end: 25, confidence: 1, children: [] },
						{ tag: "postcode", value: "6026", start: 29, end: 33, confidence: 1, children: [] },
						{
							tag: "street",
							value: "Renegade Way",
							start: 3,
							end: 15,
							confidence: 1,
							children: [{ tag: "house_number", value: "47", start: 0, end: 2, confidence: 1, children: [] }],
						},
					],
				},
			],
		}

		const resolver: Resolver = {
			resolveTree: vi.fn(async (tree: AddressTree, opts?: ResolveOpts) => {
				seen.push({ ...opts })

				return {
					...tree,
					roots: tree.roots.map((root) => ({
						...root,
						lat: -31.82,
						lon: 115.8,
						metadata: {
							resolver_country: "AU",
							...(opts?.addressPoints === auLookup ? { resolution_tier: "address_point" } : {}),
						},
					})),
				}
			}),
			artifactCoverage: null,
		}

		await geocodeAddress(parsed.raw, {
			classifier: fakeClassifier(parsed),
			resolver,
			placeCountry: "none",
			databases: (sub) => (sub === "US-WA" ? { addressPoints: usWaLookup } : {}),
			nationalDatabases: (c) => (c === "au" ? { addressPoints: auLookup } : {}),
		})

		expect(seen).toHaveLength(2)
		expect(seen[0]?.addressPoints).toBe(usWaLookup)
		expect(seen[1]?.addressPoints).toBe(auLookup)
	})

	test("corroborates country by unique (postcode, street, number) hit when a village pulled a namesake in another country", async () => {
		const chLookup: AddressPointLookup = {
			find: vi.fn((query) =>
				query.postcode === "6951" && query.street === "I Persignán" && query.number === "4"
					? {
							lat: 46.09347,
							lon: 9.05418,
							source: "overture:ch/countrywide",
							release: "2026",
							localityNorm: "valcolla",
							postcode: "6951",
						}
					: null
			),
		}

		const dkLookup = sentinel()
		const seen: ResolveOpts[] = []

		const parsed: AddressTree = {
			raw: "I Persignán 4, 6951 Colla",
			roots: [
				{
					tag: "locality",
					value: "Colla",
					start: 20,
					end: 25,
					confidence: 1,
					children: [
						{ tag: "postcode", value: "6951", start: 15, end: 19, confidence: 1, children: [] },
						{
							tag: "street",
							value: "I Persignán",
							start: 0,
							end: 11,
							confidence: 1,
							children: [{ tag: "house_number", value: "4", start: 12, end: 13, confidence: 1, children: [] }],
						},
					],
				},
			],
		}

		const resolver: Resolver = {
			resolveTree: vi.fn(async (tree: AddressTree, opts?: ResolveOpts) => {
				seen.push({ ...opts })
				const countryCode = opts?.defaultCountry?.country ?? "FR"

				return {
					...tree,
					roots: tree.roots.map((root) => ({
						...root,
						lat: countryCode === "CH" ? 46.09347 : 43.3,
						lon: countryCode === "CH" ? 9.05418 : 5.4,
						metadata: {
							resolver_country: countryCode,
							...(opts?.addressPoints === chLookup ? { resolution_tier: "address_point" } : {}),
						},
					})),
				}
			}),
			artifactCoverage: null,
		}

		await geocodeAddress(parsed.raw, {
			classifier: fakeClassifier(parsed),
			resolver,
			placeCountry: "none",
			nationalDatabases: (c) =>
				c === "ch" ? { addressPoints: chLookup } : c === "dk" ? { addressPoints: dkLookup } : {},
		})

		const finalPass = seen.at(-1)

		expect(seen.length).toBeGreaterThanOrEqual(2)
		expect(finalPass?.addressPoints).toBe(chLookup)
		expect(finalPass?.defaultCountry?.country).toBe("CH")
		expect(finalPass?.hardCountry).toBe("CH")
	})

	test("abstains from postcode-rooftop corroboration when two countries match or caller pinned defaultCountry", async () => {
		const hit = {
			lat: 46,
			lon: 9,
			source: "s",
			release: "r",
			localityNorm: null,
			postcode: "6951",
		}

		const chLookup: AddressPointLookup = { find: vi.fn(() => hit) }
		const dkLookup: AddressPointLookup = { find: vi.fn(() => hit) }

		const parsed: AddressTree = {
			raw: "Main 4, 6951 Colla",
			roots: [
				{
					tag: "locality",
					value: "Colla",
					start: 13,
					end: 18,
					confidence: 1,
					children: [
						{ tag: "postcode", value: "6951", start: 8, end: 12, confidence: 1, children: [] },
						{
							tag: "street",
							value: "Main",
							start: 0,
							end: 4,
							confidence: 1,
							children: [{ tag: "house_number", value: "4", start: 5, end: 6, confidence: 1, children: [] }],
						},
					],
				},
			],
		}

		const ambiguous = captureResolver()

		await geocodeAddress(parsed.raw, {
			classifier: fakeClassifier(parsed),
			resolver: ambiguous.resolver,
			placeCountry: "none",
			nationalDatabases: (c) =>
				c === "ch" ? { addressPoints: chLookup } : c === "dk" ? { addressPoints: dkLookup } : {},
		})

		expect(ambiguous.seen).toHaveLength(1)

		const callerPinned = captureResolver()

		await geocodeAddress(parsed.raw, {
			classifier: fakeClassifier(parsed),
			resolver: callerPinned.resolver,
			placeCountry: "none",
			defaultCountry: { country: "FR", source: "caller" },
			nationalDatabases: (c) => (c === "ch" ? { addressPoints: chLookup } : {}),
		})

		expect(callerPinned.seen).toHaveLength(1)

		// A hard inferred scope stays inside its country on pass 1 so `no_match_in_country`
		// withholds it before pass 2 runs unscoped and corroborates the foreign national database.
		const hardInferredPasses: Array<{ country: string | null; addressPoints: AddressPointLookup | undefined }> = []

		const hardInferredResolver: Resolver = {
			resolveTree: vi.fn(async (tree: AddressTree, opts?: ResolveOpts) => {
				hardInferredPasses.push({
					country: opts?.defaultCountry?.country ?? null,
					addressPoints: opts?.addressPoints,
				})

				if (opts?.defaultCountry?.country === "US") return tree

				return {
					...tree,
					roots: tree.roots.map((root) => ({
						...root,
						lat: 46.09347,
						lon: 9.05418,
						metadata: {
							resolver_country: opts?.defaultCountry?.country ?? "FR",
							...(opts?.addressPoints === chLookup ? { resolution_tier: "address_point" } : {}),
						},
					})),
				}
			}),
			artifactCoverage: null,
		}

		const scopeTrace: Array<{ resolver: unknown; withheld: unknown }> = []

		await geocodeAddress(
			parsed.raw,
			{
				classifier: fakeClassifier(parsed),
				resolver: hardInferredResolver,
				placeCountry: "none",
				defaultCountry: { country: "US", source: "inferred", strength: "hard" },
				nationalDatabases: (c) => (c === "ch" ? { addressPoints: chLookup } : {}),
			},
			createRequestContext({
				trace: (record) => {
					if (record.kind === "country-scope") {
						scopeTrace.push({ resolver: record.resolver, withheld: record.withheld })
					}
				},
			})
		)

		expect(hardInferredPasses[0]?.country).toBe("US")
		expect(hardInferredPasses.at(-1)).toEqual({ country: "CH", addressPoints: chLookup })

		expect(scopeTrace.at(-1)).toEqual({
			resolver: null,
			withheld: { country: "US", reason: "no_match_in_country" },
		})
	})

	test("resolves a street centroid in one pass when the coarse placer guesses a different country", async () => {
		const seen: ResolveOpts[] = []

		const parsed: AddressTree = {
			raw: "Rue de Rivoli, Paris",
			roots: [
				{ tag: "street", value: "Rue de Rivoli", start: 0, end: 13, confidence: 1, children: [] },
				{ tag: "locality", value: "Paris", start: 15, end: 20, confidence: 1, children: [] },
			],
		}

		const frStreetLookup: StreetCentroidLookup = {
			find: vi.fn(() => ({ lat: 48.8566, lon: 2.3522, uncertaintyM: 80, source: "ban:fr", release: "2026" })),
		}

		const resolver: Resolver = {
			resolveTree: vi.fn(async (tree: AddressTree, opts?: ResolveOpts) => {
				seen.push({ ...opts })

				return {
					...tree,
					roots: tree.roots.map((root) =>
						root.tag === "locality"
							? { ...root, lat: 48.8566, lon: 2.3522, metadata: { resolver_country: "FR" } }
							: root
					),
				}
			}),
			artifactCoverage: null,
		}

		await geocodeAddress(parsed.raw, {
			classifier: fakeClassifier(parsed),
			resolver,
			placeCountry: () => ({ country: "US", confidence: 0.9, posterior: { US: 0.9 } }),
			nationalDatabases: (c) => (c === "fr" ? { streetCentroids: frStreetLookup } : {}),
			osmDatabases: () => ({}),
		})

		expect(seen).toHaveLength(1)
		expect(seen[0]?.streetCentroids?.("fr")).toBeDefined()
	})

	test("clears Taiwan's national address-point lookup before pass two on a Chinese address (tw -> CN)", async () => {
		const twLookup = sentinel()
		const seen: ResolveOpts[] = []

		const parsed: AddressTree = {
			raw: "云南省临沧市孟定农场三分场二队",
			roots: [
				{ tag: "region", value: "云南省", start: 0, end: 3, confidence: 1, children: [] },
				{ tag: "locality", value: "临沧市", start: 3, end: 6, confidence: 1, children: [] },
				{ tag: "dependent_locality", value: "孟定农场", start: 6, end: 10, confidence: 1, children: [] },
			],
		}

		const resolver: Resolver = {
			resolveTree: vi.fn(async (tree: AddressTree, opts?: ResolveOpts) => {
				seen.push({ ...opts })

				return {
					...tree,
					roots: tree.roots.map((root) =>
						root.tag === "locality" ? { ...root, lat: 23.88, lon: 100.08, metadata: { resolver_country: "CN" } } : root
					),
				}
			}),
			artifactCoverage: null,
		}

		await geocodeAddress(parsed.raw, {
			classifier: fakeClassifier(parsed),
			resolver,
			placeCountry: () => ({ country: "TW", confidence: 0.9, posterior: { TW: 0.9 } }),
			nationalDatabases: (c) => (c === "tw" ? { addressPoints: twLookup } : {}),
			osmDatabases: () => ({}),
		})

		expect(seen).toHaveLength(2)
		expect(seen[0]?.addressPoints).toBe(twLookup)
		expect(seen[1]?.addressPoints).toBeUndefined()
	})

	test("re-resolves without address points when a foreign national lookup stamped an address-point street centroid", async () => {
		const twLookup: AddressPointLookup = {
			find: vi.fn(() => null),
			findStreetCentroid: vi.fn(() => ({
				lat: 25.03,
				lon: 121.56,
				uncertaintyM: 120,
				source: "overture:tw",
				release: "2026",
			})),
		}

		const seen: ResolveOpts[] = []

		const parsed: AddressTree = {
			raw: "中山路 临沧市",
			roots: [
				{ tag: "street", value: "中山路", start: 0, end: 3, confidence: 1, children: [] },
				{ tag: "locality", value: "临沧市", start: 4, end: 7, confidence: 1, children: [] },
			],
		}

		const resolver: Resolver = {
			resolveTree: vi.fn(async (tree: AddressTree, opts?: ResolveOpts) => {
				seen.push({ ...opts })

				return {
					...tree,
					roots: tree.roots.map((root) =>
						root.tag === "street" && opts?.addressPoints === twLookup
							? {
									...root,
									metadata: {
										resolution_tier: "street",
										street_centroid_from_address_points: true,
										street_centroid: { lat: 25.03, lon: 121.56, source: "overture:tw", release: "2026" },
									},
								}
							: root.tag === "locality"
								? { ...root, lat: 23.88, lon: 100.08, metadata: { resolver_country: "CN" } }
								: root
					),
				}
			}),
			artifactCoverage: null,
		}

		const result = await geocodeAddress(parsed.raw, {
			classifier: fakeClassifier(parsed),
			resolver,
			placeCountry: () => ({ country: "TW", confidence: 0.9, posterior: { TW: 0.9 } }),
			nationalDatabases: (c) => (c === "tw" ? { addressPoints: twLookup } : {}),
			osmDatabases: () => ({}),
		})

		expect(seen).toHaveLength(2)
		expect(seen[0]?.addressPoints).toBe(twLookup)
		expect(seen[1]?.addressPoints).toBeUndefined()
		expect(result.resolution_tier).toBe("admin")
		expect(result.lat).toBe(23.88)
	})

	test("keeps exact SG and GB unit postcodes ahead of street centroids while letting rooftop and coarse-postcode street fallbacks win", async () => {
		const backendFor = (places: Record<string, ResolvedPlace[]>): ResolverBackend => ({
			findPlace: async (query) => places[`${query.placetype ?? ""}:${query.text.toLowerCase()}`] ?? [],
		})

		const streetCentroidSpy = vi.fn(() => ({
			lat: 1.32,
			lon: 103.86,
			uncertaintyM: 700,
			source: "openstreetmap:sg",
			release: "2026-10-26",
		}))

		const sgParsed: AddressTree = {
			raw: "83 Serangoon Rd, Singapore 217988",
			roots: [
				{
					tag: "street",
					value: "Serangoon Rd",
					start: 3,
					end: 15,
					confidence: 1,
					children: [{ tag: "house_number", value: "83", start: 0, end: 2, confidence: 1, children: [] }],
				},
				{ tag: "locality", value: "Singapore", start: 17, end: 26, confidence: 1, children: [] },
				{ tag: "postcode", value: "217988", start: 27, end: 33, confidence: 1, children: [] },
			],
		}

		const sgResolver = createWOFResolver(
			backendFor({
				"locality:singapore": [
					{
						...EMPTY_PLACE_FIELDS,
						id: 102_032_341,
						name: "Singapore",
						placetype: "locality",
						country: "SG",
						lat: 1.3669,
						lon: 103.8013,
						score: 6,
					},
				],
				"postalcode:217988": [
					{
						...EMPTY_PLACE_FIELDS,
						id: 24_201,
						name: "217988",
						placetype: "postalcode",
						country: "SG",
						lat: 1.3067342,
						lon: 103.8518154,
						score: 1,
					},
				],
			})
		)

		const sgRes = await geocodeAddress(sgParsed.raw, {
			classifier: fakeClassifier(sgParsed),
			resolver: sgResolver,
			placeCountry: "none",
			defaultCountry: { country: "SG", source: "caller" },
			osmStreetTable: (c) => (c === "sg" ? { find: streetCentroidSpy } : null),
		})

		expect(sgRes.resolution_tier).toBe("postcode")
		expect(sgRes.lat).toBeCloseTo(1.3067342, 6)
		expect(streetCentroidSpy).not.toHaveBeenCalled()

		const gbParsed: AddressTree = {
			raw: "17 Middle St, Yeovil W12 8PY",
			roots: [
				{
					tag: "street",
					value: "Middle St",
					start: 3,
					end: 12,
					confidence: 1,
					children: [{ tag: "house_number", value: "17", start: 0, end: 2, confidence: 1, children: [] }],
				},
				{ tag: "locality", value: "Yeovil", start: 14, end: 20, confidence: 1, children: [] },
				{ tag: "postcode", value: "W12 8PY", start: 21, end: 28, confidence: 1, children: [] },
			],
		}

		const gbResolver = createWOFResolver(
			backendFor({
				"locality:yeovil": [
					{
						...EMPTY_PLACE_FIELDS,
						id: 101_852_529,
						name: "Yeovil",
						placetype: "locality",
						country: "GB",
						lat: 50.9417,
						lon: -2.6379,
						score: 4,
					},
				],
				"postalcode:w12 8py": [
					{
						...EMPTY_PLACE_FIELDS,
						id: 9_700_000_076_313,
						name: "W128PY",
						placetype: "postalcode",
						country: "GB",
						lat: 50.94158,
						lon: -2.63077,
						score: 1,
					},
				],
			})
		)

		const gbStreetSpy = vi.fn(() => ({
			lat: 50.9429,
			lon: -2.6325,
			uncertaintyM: 250,
			source: "openstreetmap:gb",
			release: "2026-10-26",
		}))

		const gbUnitRes = await geocodeAddress(gbParsed.raw, {
			classifier: fakeClassifier(gbParsed),
			resolver: gbResolver,
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller" },
			osmStreetTable: (c) => (c === "gb" ? { find: gbStreetSpy } : null),
		})

		expect(gbUnitRes.resolution_tier).toBe("postcode")
		expect(gbUnitRes.lat).toBeCloseTo(50.94158, 5)
		expect(gbStreetSpy).not.toHaveBeenCalled()

		const gbRooftopRes = await geocodeAddress(gbParsed.raw, {
			classifier: fakeClassifier(gbParsed),
			resolver: gbResolver,
			placeCountry: "none",
			defaultCountry: { country: "GB", source: "caller" },
			osmDatabases: (c) =>
				c === "gb"
					? {
							addressPoints: {
								find: () => ({
									lat: 50.94162,
									lon: -2.63071,
									source: "openstreetmap:gb",
									release: "2026-10-26",
									localityNorm: "yeovil",
									postcode: "W12 8PY",
								}),
							},
						}
					: {},
			osmStreetTable: (c) => (c === "gb" ? { find: gbStreetSpy } : null),
		})

		expect(gbRooftopRes.resolution_tier).toBe("address_point")
		expect(gbRooftopRes.lat).toBeCloseTo(50.94162, 5)

		for (const [country, postcode, locality, street, raw, pcLat, pcLon, stLat, stLon] of [
			["GB", "SW1A", "London", "Whitehall", "10 Whitehall, London SW1A", 51.503, -0.127, 51.5045, -0.126],
			[
				"US",
				"90210",
				"Beverly Hills",
				"Rodeo Dr",
				"10 Rodeo Dr, Beverly Hills 90210",
				34.09,
				-118.41,
				34.069,
				-118.403,
			],
			["DE", "10115", "Berlin", "Friedrichstrasse", "10 Friedrichstrasse, 10115 Berlin", 52.53, 13.38, 52.525, 13.388],
			["FR", "75008", "Paris", "Rue Royale", "10 Rue Royale, 75008 Paris", 48.87, 2.31, 48.868, 2.323],
		] as const) {
			const parsed: AddressTree = {
				raw,
				roots: [
					{
						tag: "street",
						value: street,
						start: 3,
						end: 3 + street.length,
						confidence: 1,
						children: [{ tag: "house_number", value: "10", start: 0, end: 2, confidence: 1, children: [] }],
					},
					{ tag: "locality", value: locality, start: 20, end: 20 + locality.length, confidence: 1, children: [] },
					{ tag: "postcode", value: postcode, start: 30, end: 30 + postcode.length, confidence: 1, children: [] },
				],
			}

			const resolver = createWOFResolver(
				backendFor({
					[`locality:${locality.toLowerCase()}`]: [
						{
							...EMPTY_PLACE_FIELDS,
							id: 1001,
							name: locality,
							placetype: "locality",
							country,
							lat: pcLat,
							lon: pcLon,
							score: 5,
						},
					],
					[`postalcode:${postcode.toLowerCase()}`]: [
						{
							...EMPTY_PLACE_FIELDS,
							id: 2002,
							name: postcode,
							placetype: "postalcode",
							country,
							lat: pcLat,
							lon: pcLon,
							score: 1,
						},
					],
				})
			)

			const res = await geocodeAddress(raw, {
				classifier: fakeClassifier(parsed),
				resolver,
				placeCountry: "none",
				defaultCountry: { country, source: "caller" },
				osmStreetTable: (c) =>
					c === country.toLowerCase()
						? {
								find: () => ({
									lat: stLat,
									lon: stLon,
									uncertaintyM: 180,
									source: `openstreetmap:${c}`,
									release: "2026-10-26",
								}),
							}
						: null,
			})

			expect(res.resolution_tier, `${country} ${postcode}`).toBe("street")
			expect(res.lat, `${country} ${postcode}`).toBeCloseTo(stLat, 4)
		}
	})
})
