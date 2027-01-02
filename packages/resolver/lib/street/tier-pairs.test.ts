// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The street tiers probe `(street, house_number)` pairs nearest-first and stamp the pair the register answered
 *   for. `Bar 1802, 22 Rue Pascal, 75005 Paris, France` parses two house numbers; `22` sits beside `Rue Pascal`, so it
 *   is probed first. When the register has it, `22` is the number the result names.
 */

import type { BIOLabel } from "@mailwoman/codex/component"
import { buildAddressTree, collectNodes } from "@mailwoman/core/decoder"
import type { DecoderToken } from "@mailwoman/core/decoder/types"
import type { AddressPointLookup } from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test } from "vitest"

import {
	applyAddressPoint,
	applyAddressPointStreetCentroid,
	applyStreetCentroid,
	blockAddressNumberPairs,
	streetNumberPairs,
} from "#street"

function tok(piece: string, start: number, end: number, label: BIOLabel): DecoderToken {
	return { piece, start, end, label, confidence: 0.9 }
}

const RAW = "Bar 1802, 22 Rue Pascal, 75005 Paris, France"

function barTree() {
	return buildAddressTree(RAW, [
		tok("Bar", 0, 3, "B-venue"),
		tok("1802", 4, 8, "B-house_number"),
		tok("22", 10, 12, "B-house_number"),
		tok("Rue", 13, 16, "B-street"),
		tok("Pascal", 17, 23, "I-street"),
		tok("75005", 25, 30, "B-postcode"),
		tok("Paris", 31, 36, "B-locality"),
		tok("France", 38, 44, "B-country"),
	])
}

describe("streetNumberPairs", () => {
	test("orders the house number written beside the street first", () => {
		const pairs = streetNumberPairs(barTree().roots)

		expect(pairs.map((pair) => `${pair.houseNumber.value} ${pair.street.value}`)).toEqual([
			"22 Rue Pascal",
			"1802 Rue Pascal",
		])
	})
})

describe("applyAddressPoint", () => {
	test("probes the nearest pair first and stamps the number the register answered for", async () => {
		const tree = barTree()
		const probed: string[] = []

		const lookup: AddressPointLookup = {
			find(query) {
				probed.push(query.number)

				return query.number === "22"
					? { lat: 48.84, lon: 2.35, source: "test", release: "r", localityNorm: null, postcode: null }
					: null
			},
		} as AddressPointLookup

		await applyAddressPoint(tree.roots, lookup)

		expect(probed).toEqual(["22"])

		const numbers = collectNodes(tree.roots, (n) => n.tag === "house_number")
		expect(numbers.find((n) => n.value === "22")?.metadata?.["resolution_tier"]).toBe("address_point")
		expect(numbers.find((n) => n.value === "1802")?.metadata).toBeUndefined()
	})

	test("falls through to the next pair when the nearest one is not in the register", async () => {
		const tree = barTree()
		const probed: string[] = []

		const lookup: AddressPointLookup = {
			find(query) {
				probed.push(query.number)

				return query.number === "1802"
					? { lat: 48.84, lon: 2.35, source: "test", release: "r", localityNorm: null, postcode: null }
					: null
			},
		} as AddressPointLookup

		await applyAddressPoint(tree.roots, lookup)

		expect(probed).toEqual(["22", "1802"])
	})

	test("carries the region and subregion spans beside the locality, for a register scoped by that pair", async () => {
		const raw = "台北市中正區重慶南路一段122號"

		const tree = buildAddressTree(raw, [
			tok("台北市", 0, 3, "B-region"),
			tok("中正區", 3, 6, "B-subregion"),
			tok("重慶南路一段", 6, 12, "B-street"),
			tok("122號", 12, 16, "B-house_number"),
		])

		const queries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		const lookup: AddressPointLookup = {
			find(query) {
				queries.push(query)

				return { lat: 25.0399658, lon: 121.5124584, source: "test", release: "r", localityNorm: null, postcode: null }
			},
		} as AddressPointLookup

		await applyAddressPoint(tree.roots, lookup)

		expect(queries).toHaveLength(1)

		expect(queries[0]).toMatchObject({
			street: "重慶南路一段",
			number: "122號",
			region: "台北市",
			subregion: "中正區",
		})

		expect(queries[0]?.locality).toBeNull()
		expect(queries[0]?.postcode).toBeNull()
	})

	test("splits Indonesian No./no. house numbers out of absorbed street spans during rooftop lookup", async () => {
		const cases = [
			{
				raw: "Gang Aneka No. 19, Desa Limbung, Indonesia",
				street: "Gang Aneka No. 19",
				locality: "Desa Limbung",
				expectStreet: "Gang Aneka",
				expectNumber: "19",
			},
			{
				raw: "BTP Blok L No. 436, Makassar 90245, Indonesia",
				street: "BTP Blok L No. 436",
				locality: "Makassar",
				expectStreet: "BTP Blok L",
				expectNumber: "436",
			},
			{
				raw: "Jalan Ahmad Akuan no.337, Kotabumi 34514, Indonesia",
				street: "Jalan Ahmad Akuan no.337",
				locality: "Kotabumi",
				expectStreet: "Jalan Ahmad Akuan",
				expectNumber: "337",
			},
		]

		for (const item of cases) {
			const streetNode: AddressNode = {
				tag: "street",
				value: item.street,
				start: 0,
				end: item.street.length,
				confidence: 0.9,
				children: [],
			}

			const roots: AddressNode[] = [
				{
					tag: "country" as const,
					value: "Indonesia",
					start: item.raw.length - 9,
					end: item.raw.length,
					confidence: 0.99,
					metadata: { resolver_country: "ID" },
					children: [
						{
							tag: "locality" as const,
							value: item.locality,
							start: item.street.length + 2,
							end: item.street.length + 2 + item.locality.length,
							confidence: 0.95,
							metadata: { resolver_country: "ID" },
							children: [streetNode],
						},
					],
				},
			]

			const queries: Array<{ street: string; number: string }> = []

			const lookup: AddressPointLookup = {
				find(query) {
					queries.push({ street: query.street, number: query.number })

					return {
						lat: -0.143029,
						lon: 109.411279,
						source: "openstreetmap",
						release: "r",
						localityNorm: null,
						postcode: null,
					}
				},
			} as AddressPointLookup

			await applyAddressPoint(roots, lookup)

			expect(queries).toEqual([{ street: item.expectStreet, number: item.expectNumber }])
			expect(streetNode.value).toBe(item.expectStreet)
			expect(streetNode.metadata?.["resolution_tier"]).toBe("address_point")
			expect(collectNodes(roots, (n) => n.tag === "house_number").map((n) => n.value)).toEqual([item.expectNumber])
		}
	})

	test("strips trailing nomor/No. and merges partial prefixes before parsed Indonesian house numbers", async () => {
		const rawNomor = "Jalan Teuku Umar nomor 57, Batam 29443, Indonesia"

		const nomorStreet = {
			tag: "street" as const,
			value: "Jalan Teuku Umar nomor",
			start: 0,
			end: 22,
			confidence: 0.9,
			children: [],
		}

		const nomorHouse = {
			tag: "house_number" as const,
			value: "57",
			start: 23,
			end: 25,
			confidence: 0.9,
			children: [],
		}

		const nomorRoots = [
			{
				tag: "country" as const,
				value: "Indonesia",
				start: rawNomor.length - 9,
				end: rawNomor.length,
				confidence: 0.99,
				metadata: { resolver_country: "ID" },
				children: [nomorStreet, nomorHouse],
			},
		]

		const nomorQueries: Array<{ street: string; number: string }> = []

		await applyAddressPoint(nomorRoots, {
			find(query) {
				nomorQueries.push({ street: query.street, number: query.number })

				return { lat: 1.13, lon: 104.01, source: "openstreetmap", release: "r", localityNorm: null, postcode: null }
			},
		} as AddressPointLookup)

		expect(nomorQueries).toEqual([{ street: "Jalan Teuku Umar", number: "57" }])
		expect(nomorStreet.value).toBe("Jalan Teuku Umar")

		const partialStreet = {
			tag: "street" as const,
			value: "Kompleks Puri Indah Blok D No. d",
			start: 0,
			end: 32,
			confidence: 0.9,
			children: [],
		}

		const partialHouse = {
			tag: "house_number" as const,
			value: "17",
			start: 33,
			end: 35,
			confidence: 0.9,
			children: [],
		}

		const partialRoots = [
			{
				tag: "country" as const,
				value: "Indonesia",
				start: 40,
				end: 49,
				confidence: 0.99,
				metadata: { resolver_country: "ID" },
				children: [partialStreet, partialHouse],
			},
		]

		const partialQueries: Array<{ street: string; number: string }> = []

		await applyAddressPoint(partialRoots, {
			find(query) {
				partialQueries.push({ street: query.street, number: query.number })

				return { lat: -5.14, lon: 119.45, source: "openstreetmap", release: "r", localityNorm: null, postcode: null }
			},
		} as AddressPointLookup)

		expect(partialQueries).toEqual([{ street: "Kompleks Puri Indah Blok D", number: "d 17" }])
		expect(partialStreet.value).toBe("Kompleks Puri Indah Blok D")
		expect(partialHouse.value).toBe("d 17")
	})

	test("keeps No. inside non-Indonesian street names such as US numbered routes", () => {
		const usRoots = [
			{
				tag: "country" as const,
				value: "USA",
				start: 20,
				end: 23,
				confidence: 0.99,
				metadata: { resolver_country: "US" },
				children: [
					{
						tag: "street" as const,
						value: "County Road No. 5",
						start: 0,
						end: 17,
						confidence: 0.9,
						children: [],
					},
				],
			},
		]

		expect(streetNumberPairs(usRoots)).toEqual([])
	})

	test("strips Indonesian No. <N> tails before probing street centroids", () => {
		const streetNode: AddressNode = {
			tag: "street",
			value: "Gang Aneka No. 19",
			start: 0,
			end: 17,
			confidence: 0.9,
			children: [],
		}

		const roots: AddressNode[] = [
			{
				tag: "country" as const,
				value: "Indonesia",
				start: 33,
				end: 42,
				confidence: 0.99,
				metadata: { resolver_country: "ID" },
				children: [
					{
						tag: "locality" as const,
						value: "Desa Limbung",
						start: 19,
						end: 31,
						confidence: 0.95,
						metadata: { resolver_country: "ID" },
						children: [streetNode],
					},
				],
			},
		]

		const probed: string[] = []

		applyStreetCentroid(
			roots,
			"Gang Aneka No. 19, Desa Limbung, Indonesia",
			() => ({
				find(query) {
					probed.push(query.street)

					return query.street === "Gang Aneka"
						? { lat: -0.143029, lon: 109.411279, source: "openstreetmap", release: "r", uncertaintyM: 120 }
						: null
				},
			}),
			["id"]
		)

		expect(probed).toEqual(["Gang Aneka"])
		expect(streetNode.metadata?.["resolution_tier"]).toBe("street")
	})

	test("pairs district and block with house_number on Japanese block addresses and stamps block granularity", async () => {
		const raw = "愛知県半田市鴉根町二丁目12-7"

		const tree = buildAddressTree(raw, [
			tok("愛知県", 0, 3, "B-prefecture"),
			tok("半田市", 3, 6, "B-municipality"),
			tok("鴉根町", 6, 9, "B-district"),
			tok("二丁目", 9, 12, "B-block"),
			tok("12-7", 12, 16, "B-house_number"),
		])

		const pairs = blockAddressNumberPairs(tree.roots)

		expect(pairs).toHaveLength(1)
		expect(pairs[0]?.surface).toBe("鴉根町二丁目")
		expect(pairs[0]?.houseNumber.value).toBe("12-7")

		const queries: Array<Parameters<AddressPointLookup["find"]>[0]> = []

		const lookup: AddressPointLookup = {
			find(query) {
				queries.push(query)

				return {
					lat: 34.8921,
					lon: 136.9352,
					source: "overture:OpenAddresses/Japanese Ministry of Land, Infrastructure and Transport",
					release: "2026-06-17.0",
					localityNorm: "愛知県半田市",
					postcode: null,
				}
			},
		}

		await applyAddressPoint(tree.roots, lookup)

		expect(queries).toHaveLength(1)

		expect(queries[0]).toMatchObject({
			street: "鴉根町二丁目",
			number: "12-7",
			region: "愛知県",
			subregion: "半田市",
			locality: null,
		})

		const district = collectNodes(tree.roots, (n) => n.tag === "district")[0]
		const houseNumber = collectNodes(tree.roots, (n) => n.tag === "house_number")[0]

		expect(district?.metadata?.["resolution_tier"]).toBe("address_point")
		expect((district?.metadata?.["address_point"] as { granularity?: string } | undefined)?.granularity).toBe("block")
		expect(houseNumber?.metadata?.["resolution_tier"]).toBe("address_point")
	})

	test("does not pair dependent_locality and house_number on a streetless tree outside a block hierarchy", () => {
		const tree = buildAddressTree("123 Brooklyn, NY", [
			tok("123", 0, 3, "B-house_number"),
			tok("Brooklyn", 4, 12, "B-dependent_locality"),
			tok("NY", 14, 16, "B-region"),
		])

		expect(blockAddressNumberPairs(tree.roots)).toEqual([])
	})

	test("resolves unnumbered Japanese district and chōme centroids via findStreetCentroid", async () => {
		const raw = "山梨県大月市御太刀二丁目"

		const tree = buildAddressTree(raw, [
			tok("山梨県", 0, 3, "B-prefecture"),
			tok("大月市", 3, 6, "B-municipality"),
			tok("御太刀", 6, 9, "B-district"),
			tok("二丁目", 9, 12, "B-block"),
		])

		const queries: Array<Parameters<NonNullable<AddressPointLookup["findStreetCentroid"]>>[0]> = []

		const lookup: AddressPointLookup = {
			find: () => null,
			findStreetCentroid(query) {
				queries.push(query)

				return { lat: 35.612, lon: 138.943, uncertaintyM: 120, source: "overture:jp", release: "2026-06-17.0" }
			},
		}

		await applyAddressPointStreetCentroid(tree.roots, lookup)

		expect(queries).toEqual([{ street: "御太刀二丁目", region: "山梨県", subregion: "大月市" }])

		const district = collectNodes(tree.roots, (n) => n.tag === "district")[0]

		expect(district?.metadata?.["resolution_tier"]).toBe("street")
		expect(district?.metadata?.["street_centroid_from_address_points"]).toBe(true)
	})
})
