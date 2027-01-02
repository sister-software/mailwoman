// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	EMPTY_PLACE_FIELDS,
	type AddressPointLookup,
	type ResolvedPlace,
	type Resolver,
} from "@mailwoman/core/resolver"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { corroborateLocalityByStreet } from "#geocode/scope/street-locality"

function makeBeaumontTree(): AddressTree {
	return {
		raw: "Chemin des Ecureuils 5, Beaumont",
		roots: [
			{
				tag: "locality",
				value: "Beaumont",
				start: 24,
				end: 32,
				confidence: 0.9,
				lat: 30.085,
				lon: -94.145,
				children: [
					{
						tag: "street",
						value: "Chemin des Ecureuils",
						start: 0,
						end: 20,
						confidence: 0.9,
						children: [
							{
								tag: "house_number",
								value: "5",
								start: 21,
								end: 22,
								confidence: 0.9,
								children: [],
							},
						],
					},
				],
				metadata: { resolver_country: "US", resolver_name: "Beaumont" },
			},
		],
	}
}

describe("corroborateLocalityByStreet", () => {
	it("repicks a cross-country namesake locality when a unique candidate holds the street", async () => {
		const tree = makeBeaumontTree()

		const beaumontBE: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: "101748001",
			name: "Beaumont",
			placetype: "locality",
			country: "BE",
			lat: 50.236,
			lon: 4.236,
			score: 3.8,
			exactMatch: true,
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (t) => t,
			findPlace: async () => [beaumontBE],
		}

		const beLookup: AddressPointLookup = {
			find: async (q) =>
				q.street === "Chemin des Ecureuils" && q.number === "5"
					? {
							lat: 50.22335,
							lon: 4.29532,
							source: "overture:be",
							release: "2026-11-18.0",
							localityNorm: "beaumont",
							postcode: "6500",
						}
					: null,
		}

		const res = await corroborateLocalityByStreet({
			tree,
			resolved: tree,
			opts: {},
			resolver,
			rooftopFor: (cc) => (cc === "BE" ? { lookup: beLookup, source: "national" } : null),
			regionAddressPoints: null,
			regionCountry: null,
		})

		expect(res).toEqual({ country: "BE", tier: "address_point", source: "national" })
		expect(tree.roots[0]!.metadata?.["resolver_country"]).toBe("BE")
		expect(tree.roots[0]!.children[0]!.metadata?.["resolution_tier"]).toBe("address_point")
	})

	it("abstains when two distant namesake localities both hold the queried street", async () => {
		const tree = makeBeaumontTree()

		const candA: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: "1",
			name: "Beaumont",
			placetype: "locality",
			country: "FR",
			lat: 45.75,
			lon: 3.09,
			score: 4,
			exactMatch: true,
		}

		const candB: ResolvedPlace = {
			...EMPTY_PLACE_FIELDS,
			id: "2",
			name: "Beaumont",
			placetype: "locality",
			country: "BE",
			lat: 50.24,
			lon: 4.24,
			score: 3.8,
			exactMatch: true,
		}

		const resolver: Resolver = {
			artifactCoverage: null,
			resolveTree: async (t) => t,
			findPlace: async () => [candA, candB],
		}

		const matchNear = (lat: number, lon: number): AddressPointLookup => ({
			find: async () => ({
				lat,
				lon,
				source: "test",
				release: "1",
				localityNorm: "beaumont",
				postcode: null,
			}),
		})

		const res = await corroborateLocalityByStreet({
			tree,
			resolved: tree,
			opts: {},
			resolver,
			rooftopFor: (cc) =>
				cc === "FR"
					? { lookup: matchNear(45.751, 3.091), source: "national" }
					: cc === "BE"
						? { lookup: matchNear(50.236, 4.236), source: "national" }
						: null,
			regionAddressPoints: null,
			regionCountry: null,
		})

		expect(res).toBeNull()
		expect(tree.roots[0]!.metadata?.["resolver_country"]).toBe("US")
	})
})
