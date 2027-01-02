// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The rung fires on the recorded contradiction — a letter-digit postcode span at ≥0.9 shape
 *   confidence with only misread-family nodes wholly inside it — and on no other input.
 *   Every veto case must stay byte-identical.
 */

import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, it } from "vitest"

import { repairPostcodeContradiction } from "#geocode/rewrites/postcode-repair"

function node(tag: string, value: string, start: number, end: number): AddressNode {
	return { tag: tag as AddressNode["tag"], value, start, end, confidence: 0.5, children: [] }
}

function tree(raw: string, roots: AddressNode[]): AddressTree {
	return { raw, roots }
}

function tags(t: AddressTree): string[] {
	return t.roots.map((n) => `${n.tag}:${n.value}`).toSorted()
}

describe("repairPostcodeContradiction (#1735)", () => {
	it("repairs the recorded KT2 6AB misread into a postcode node", () => {
		const t = tree("KT2 6AB", [node("street", "KT2", 0, 3), node("house_number", "6AB", 4, 7)])
		const repaired = repairPostcodeContradiction(t, computeQueryShape("KT2 6AB"))

		expect(repaired).toBe(true)
		expect(tags(t)).toEqual(["postcode:KT2 6AB"])
		expect(t.roots[0]!.metadata).toMatchObject({ repaired: "postcode_shape_contradiction" })
	})

	it("leaves a digit-led form alone, because it can be a house number and a direction", () => {
		const t = tree("1012 AB", [node("house_number", "1012", 0, 4), node("street", "AB", 5, 7)])

		expect(repairPostcodeContradiction(t, computeQueryShape("1012 AB"))).toBe(false)
	})

	it("never overwrites short unit or highway tokens matching small alphanumeric postcode grammars", () => {
		const lot = tree("9807 RATTLER Ridge LOT6, KINGSTON, OK 73439", [
			node("house_number", "9807", 0, 4),
			node("street", "RATTLER", 5, 12),
			node("street_suffix", "Ridge", 13, 18),
			node("unit", "LOT6", 19, 23),
			node("locality", "KINGSTON", 25, 33),
			node("region", "OK", 35, 37),
			node("postcode", "73439", 38, 43),
		])

		expect(repairPostcodeContradiction(lot, computeQueryShape(lot.raw))).toBe(false)
		expect(tags(lot)).toContain("unit:LOT6")

		const hwy = tree("4433 West US56 Highway BURLINGAME KS", [
			node("house_number", "4433", 0, 4),
			node("street_prefix", "West", 5, 9),
			node("street", "US56", 10, 14),
			node("street_suffix", "Highway", 15, 22),
			node("locality", "BURLINGAME", 23, 33),
			node("region", "KS", 34, 36),
		])

		expect(repairPostcodeContradiction(hwy, computeQueryShape(hwy.raw))).toBe(false)
		expect(tags(hwy)).toContain("street:US56")
	})

	it("repairs the suffixed form and leaves the country node alone", () => {
		const t = tree("RM10 8AB, UK", [
			node("street", "RM10", 0, 4),
			node("house_number", "8AB", 5, 8),
			node("country", "UK", 10, 12),
		])

		expect(repairPostcodeContradiction(t, computeQueryShape("RM10 8AB, UK"))).toBe(true)
		expect(tags(t)).toEqual(["country:UK", "postcode:RM10 8AB"])
	})

	it("never fires when the span already carries a postcode node", () => {
		const t = tree("KT2 6AB", [node("postcode", "KT2 6AB", 0, 7)])

		expect(repairPostcodeContradiction(t, computeQueryShape("KT2 6AB"))).toBe(false)
		expect(tags(t)).toEqual(["postcode:KT2 6AB"])
	})

	it("is vetoed by a non-misread node overlapping the span", () => {
		// A locality reading over the span means the parse holds a plausible alternative rather than a misread.
		const t = tree("KT2 6AB", [node("locality", "KT2 6AB", 0, 7)])

		expect(repairPostcodeContradiction(t, computeQueryShape("KT2 6AB"))).toBe(false)
	})

	it("is vetoed by a misread node extending beyond the format span", () => {
		const t = tree("KT2 6AB Lane", [node("street", "KT2 6AB Lane", 0, 12)])

		expect(repairPostcodeContradiction(t, computeQueryShape("KT2 6AB Lane"))).toBe(false)
		expect(tags(t)).toEqual(["street:KT2 6AB Lane"])
	})

	it("does not consume five-digit formats — 12345 Main St keeps its house number", () => {
		const t = tree("12345 Main St", [
			node("house_number", "12345", 0, 5),
			node("street", "Main", 6, 10),
			node("street_suffix", "St", 11, 13),
		])

		expect(repairPostcodeContradiction(t, computeQueryShape("12345 Main St"))).toBe(false)
		expect(tags(t)).toEqual(["house_number:12345", "street:Main", "street_suffix:St"])
	})

	it("repairs the PO-area misread without touching a real PO Box", () => {
		const po = tree("PO33 4DE", [node("po_box", "PO33 4DE", 0, 8)])

		expect(repairPostcodeContradiction(po, computeQueryShape("PO33 4DE"))).toBe(true)
		expect(tags(po)).toEqual(["postcode:PO33 4DE"])

		// A PO Box surface has no letter-digit postcode span, so the format check never opens.
		const box = tree("PO Box 123", [node("po_box", "PO Box 123", 0, 10)])

		expect(repairPostcodeContradiction(box, computeQueryShape("PO Box 123"))).toBe(false)
		expect(tags(box)).toEqual(["po_box:PO Box 123"])
	})

	it("never eats a US house number + directional — the nl_postcode collision that removed NL from the set", () => {
		const t = tree("3215 SE Clinton St, Portland OR", [
			node("house_number", "3215", 0, 4),
			node("street", "SE Clinton", 5, 15),
			node("street_suffix", "St", 16, 18),
			node("locality", "Portland", 20, 28),
			node("region", "OR", 29, 31),
		])

		expect(repairPostcodeContradiction(t, computeQueryShape("3215 SE Clinton St, Portland OR"))).toBe(false)
		expect(tags(t)).toContain("house_number:3215")
	})

	it("is idempotent through the alternate-register retry", () => {
		const t = tree("KT2 6AB", [node("street", "KT2", 0, 3), node("house_number", "6AB", 4, 7)])
		const shape = computeQueryShape("KT2 6AB")

		expect(repairPostcodeContradiction(t, shape)).toBe(true)
		expect(repairPostcodeContradiction(t, shape)).toBe(false)
		expect(tags(t)).toEqual(["postcode:KT2 6AB"])
	})
})
