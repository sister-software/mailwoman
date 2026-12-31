// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file `walkNodes` yields document order, so a `find` over it and the flat component map name the same span when a tag
 *   occurs twice — as in `Village of Fae, Camino Real, Carmel-By-The-Sea, CA 93921`, whose two `venue` spans put the second in the slot and the first in the map.
 */

import { describe, expect, test } from "vitest"

import {
	collectNodes,
	decodeAsJSON,
	orderedShapeOf,
	orderedShapeOfTree,
	orderedShapeTagsOfTree,
	parseCountryShapeKey,
	SHAPE_SEPARATOR,
	shapeKeyOf,
	slotNodes,
	walkNodes,
} from "#decoder"
import { buildAddressTree } from "#decoder/build-tree"
import { tok } from "#test/decoder-fixtures"

const RAW = "Village of Fae, Camino Real, Carmel-By-The-Sea, CA 93921"

function twoVenueTokens() {
	return [
		tok("Village", 0, 7, "B-venue"),
		tok("of", 8, 10, "I-venue"),
		tok("Fae", 11, 14, "I-venue"),
		tok("Camino", 16, 22, "B-venue"),
		tok("Real", 23, 27, "I-venue"),
		tok("Carmel-By-The-Sea", 29, 46, "B-locality"),
		tok("CA", 48, 50, "B-region"),
		tok("93921", 51, 56, "B-postcode"),
	]
}

describe("walkNodes", () => {
	test("yields siblings in text order, parent before children", () => {
		const tree = buildAddressTree(RAW, twoVenueTokens())
		const starts = [...walkNodes(tree.roots)].map((n) => n.start)

		for (const root of tree.roots) {
			for (const child of root.children) {
				expect(starts.indexOf(root.start)).toBeLessThan(starts.indexOf(child.start))
			}
		}

		const rootStarts = tree.roots.map((n) => n.start)
		const rootOrderInWalk = starts.filter((s) => rootStarts.includes(s))
		expect(rootOrderInWalk).toEqual(rootStarts.toSorted((a, b) => a - b))
	})

	test("the first same-tag span in the walk is the one the flat component map keeps", () => {
		const tree = buildAddressTree(RAW, twoVenueTokens())
		const firstVenue = collectNodes(tree.roots, (n) => n.tag === "venue")[0]!

		expect(firstVenue.value).toBe("Village of Fae")
		expect(decodeAsJSON(tree).venue).toBe("Village of Fae")
	})
})

describe("slotNodes", () => {
	test("a grounded span outranks an earlier ungrounded span of the same tag; ungrounded pairs keep text order", () => {
		const raw = "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038, India"

		const tree = buildAddressTree(raw, [
			tok("12", 0, 2, "B-house_number"),
			tok("MG", 3, 5, "B-street"),
			tok("Road", 6, 10, "B-street_suffix"),
			tok("Indiranagar", 12, 23, "B-dependent_locality"),
			tok("Bengaluru", 25, 34, "B-locality"),
			tok("Karnataka", 36, 45, "B-locality"),
			tok("560038", 46, 52, "B-postcode"),
			tok("India", 54, 59, "B-country"),
		])

		const localities = collectNodes(tree.roots, (n) => n.tag === "locality")
		expect(localities.map((n) => n.value)).toEqual(["Bengaluru", "Karnataka"])

		expect(slotNodes(tree.roots).find((n) => n.tag === "locality")?.value).toBe("Bengaluru")
		expect(decodeAsJSON(tree).locality).toBe("Bengaluru")

		localities[1]!.lat = 15.3
		localities[1]!.lon = 75.7
		localities[1]!.placeID = "wof:85688457"
		expect(slotNodes(tree.roots).find((n) => n.tag === "locality")?.value).toBe("Karnataka")
		expect(decodeAsJSON(tree).locality).toBe("Karnataka")

		expect(decodeAsJSON(tree, { includeDropped: true }).dropped).toEqual([
			{ tag: "locality", value: "Bengaluru", kept: "Karnataka" },
		])
	})

	test("a resolution-tier stamp grounds a span the same way a coordinate does", () => {
		const raw = "Bar 1802, 22 Rue Pascal, 75005 Paris, France"

		const tree = buildAddressTree(raw, [
			tok("Bar", 0, 3, "B-venue"),
			tok("1802", 4, 8, "B-house_number"),
			tok("22", 10, 12, "B-house_number"),
			tok("Rue", 13, 16, "B-street"),
			tok("Pascal", 17, 23, "I-street"),
			tok("75005", 25, 30, "B-postcode"),
			tok("Paris", 31, 36, "B-locality"),
			tok("France", 38, 44, "B-country"),
		])

		const numbers = collectNodes(tree.roots, (n) => n.tag === "house_number")
		expect(numbers.map((n) => n.value)).toEqual(["1802", "22"])
		expect(decodeAsJSON(tree).house_number).toBe("1802")

		numbers[1]!.metadata = { resolution_tier: "address_point" }
		expect(slotNodes(tree.roots).find((n) => n.tag === "house_number")?.value).toBe("22")
		expect(decodeAsJSON(tree).house_number).toBe("22")
	})
})

describe("orderedShapeOf and orderedShapeOfTree parity", () => {
	test("training span_tags and nested Western AddressTree produce identical ordered shapes", () => {
		const raw = "123 Main St, Springfield, IL 62701"
		const spanTags = ["house_number", "street", "street_suffix", "locality", "region", "postcode"] as const

		const tree = buildAddressTree(raw, [
			tok("123", 0, 3, "B-house_number"),
			tok("Main", 4, 8, "B-street"),
			tok("St", 9, 11, "B-street_suffix"),
			tok("Springfield", 13, 24, "B-locality"),
			tok("IL", 26, 28, "B-region"),
			tok("62701", 29, 34, "B-postcode"),
		])

		expect(orderedShapeTagsOfTree(tree)).toEqual([...spanTags])
		expect(orderedShapeOfTree(tree)).toBe(orderedShapeOf(spanTags))

		expect(orderedShapeOfTree(tree)).toBe(
			`house_number${SHAPE_SEPARATOR}street${SHAPE_SEPARATOR}street_suffix${SHAPE_SEPARATOR}locality${SHAPE_SEPARATOR}region${SHAPE_SEPARATOR}postcode`
		)
	})

	test("postcode preceding locality preserves source order even when attached under locality", () => {
		const raw = "22 Rue Pascal, 75005 Paris, France"
		const spanTags = ["house_number", "street_prefix", "street", "postcode", "locality", "country"] as const

		const tree = buildAddressTree(raw, [
			tok("22", 0, 2, "B-house_number"),
			tok("Rue", 3, 6, "B-street_prefix"),
			tok("Pascal", 7, 13, "B-street"),
			tok("75005", 15, 20, "B-postcode"),
			tok("Paris", 21, 26, "B-locality"),
			tok("France", 28, 34, "B-country"),
		])

		expect(orderedShapeTagsOfTree(tree)).toEqual([...spanTags])
		expect(orderedShapeOfTree(tree)).toBe(orderedShapeOf(spanTags))
	})

	test("preserves repeated component tags in source order", () => {
		const tree = buildAddressTree(RAW, twoVenueTokens())
		const spanTags = ["venue", "venue", "locality", "region", "postcode"] as const

		expect(orderedShapeTagsOfTree(tree)).toEqual([...spanTags])
		expect(orderedShapeOfTree(tree)).toBe(orderedShapeOf(spanTags))
	})

	test("matches CJK coarse-to-fine span_tags order", () => {
		const raw = "東京都渋谷区道玄坂1-2-3"
		const spanTags = ["prefecture", "municipality", "district", "block", "house_number"] as const

		const tree = buildAddressTree(
			raw,
			[
				tok("東京都", 0, 3, "B-prefecture"),
				tok("渋谷区", 3, 6, "B-municipality"),
				tok("道玄坂", 6, 9, "B-district"),
				tok("1-2", 9, 12, "B-block"),
				tok("3", 13, 14, "B-house_number"),
			],
			{ country: "JP" }
		)

		expect(orderedShapeTagsOfTree(tree)).toEqual([...spanTags])
		expect(orderedShapeOfTree(tree)).toBe(orderedShapeOf(spanTags))
	})

	test("returns null for empty span arrays and empty trees", () => {
		expect(orderedShapeOf([])).toBeNull()
		expect(orderedShapeTagsOfTree({ raw: "", roots: [] })).toEqual([])
		expect(orderedShapeOfTree({ raw: "", roots: [] })).toBeNull()
		expect(orderedShapeOfTree(null)).toBeNull()
	})

	test("shapeKeyOf and parseCountryShapeKey round-trip canonical country-shape keys", () => {
		const key = shapeKeyOf("US", ["house_number", "street", "locality"])

		expect(key).toBe("US|house_number -> street -> locality")

		expect(parseCountryShapeKey(key)).toEqual({
			country: "US",
			shape: "house_number -> street -> locality",
		})

		expect(parseCountryShapeKey("fr|postcode -> locality")).toEqual({
			country: "FR",
			shape: "postcode -> locality",
		})

		expect(parseCountryShapeKey("US|")).toBeNull()
		expect(parseCountryShapeKey("|locality")).toBeNull()
		expect(parseCountryShapeKey("no-separator")).toBeNull()
	})
})
