// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests for the structural-validity checker.
 *
 *   Trees are built through the real `buildAddressTree` so containment matches production, except the
 *   illegal-edge case, hand-constructed because the builder only produces legal edges by design.
 */

import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { describe, expect, test } from "vitest"

import { buildAddressTree } from "#decoder/build-tree"
import { validateTree } from "#decoder/validate-tree"
import { tok } from "#test/decoder-fixtures"

function node(tag: AddressNode["tag"], value: string, children: AddressNode[] = []): AddressNode {
	return { tag, value, start: 0, end: value.length, confidence: 1, children }
}

describe("validateTree", () => {
	test("a coherent address with a proper anchor chain is valid", () => {
		const tree = buildAddressTree("100 Main St", [
			tok("100", 0, 3, "B-house_number"),
			tok("Main", 4, 8, "B-street"),
			tok("St", 9, 11, "I-street"),
		])

		const v = validateTree(tree)
		expect(v.valid).toBe(true)
		expect(v.violations).toHaveLength(0)
	})

	test("a house_number under a numbered settlement is valid in a country the codex lists", () => {
		const tree = buildAddressTree(
			"10, Parcelles Assainies, Dakar",
			[
				tok("10", 0, 2, "B-house_number"),
				tok("Parcelles", 4, 13, "B-dependent_locality"),
				tok("Assainies", 14, 23, "I-dependent_locality"),
				tok("Dakar", 25, 30, "B-locality"),
			],
			{ country: "SN" }
		)

		expect(validateTree(tree).violations).toEqual([])
	})

	test("a house_number with no street anywhere is a stranded dependent", () => {
		const tree = buildAddressTree("100 Springfield", [
			tok("100", 0, 3, "B-house_number"),
			tok("Springfield", 4, 15, "B-locality"),
		])

		const v = validateTree(tree)
		expect(v.valid).toBe(false)
		expect(v.violations.some((x) => x.type === "stranded-dependent" && x.tag === "house_number")).toBe(true)
	})

	test("a dependent_locality with no locality is stranded", () => {
		const tree = buildAddressTree("Williamsburg", [tok("Williamsburg", 0, 12, "B-dependent_locality")])
		const v = validateTree(tree)
		expect(v.violations.some((x) => x.type === "stranded-dependent" && x.tag === "dependent_locality")).toBe(true)
	})

	test("a geographic container standing alone is NOT flagged (postcode-only is valid)", () => {
		const tree = buildAddressTree("90210", [tok("90210", 0, 5, "B-postcode")])
		const v = validateTree(tree)
		expect(v.valid).toBe(true)
	})

	test("a lone locality (container) is not flagged", () => {
		const tree = buildAddressTree("Chicago", [tok("Chicago", 0, 7, "B-locality")])
		expect(validateTree(tree).valid).toBe(true)
	})

	test("an illegal containment edge is detected", () => {
		// Hand-built: house_number isn't in `PARENT_OF[postcode]`, so nesting a postcode under one is an illegal edge.
		const tree = {
			raw: "x",
			roots: [node("house_number", "100", [node("postcode", "90210")])],
		}

		const v = validateTree(tree)
		expect(v.violations.some((x) => x.type === "illegal-edge" && x.tag === "postcode")).toBe(true)
	})

	test("a unit anchored by a VENUE is valid — the sub-venue case the interface used to omit", () => {
		// `Terminal 5, Heathrow Airport, Hounslow, TW6 2GA` parses to exactly this shape
		// and is a conditional pass on the board, so a `venue` must anchor a `unit`.
		const tree = {
			raw: "Terminal 5, Heathrow Airport, Hounslow",
			roots: [node("venue", "Heathrow Airport"), node("unit", "Terminal 5"), node("locality", "Hounslow")],
		}

		expect(validateTree(tree).valid).toBe(true)
	})

	test("a unit with NO anchor of any kind is still stranded", () => {
		// The wider interface must preserve this check: a unit has no other component to belong to by itself.
		const tree = { raw: "Terminal 5", roots: [node("unit", "Terminal 5")] }

		expect(validateTree(tree).violations.some((x) => x.type === "stranded-dependent" && x.tag === "unit")).toBe(true)
	})

	test("a Japanese block-addressed house_number anchored by district or block is valid", () => {
		const tree = buildAddressTree("東京都渋谷区神宮前4-12-10", [
			tok("東京都", 0, 3, "B-prefecture"),
			tok("渋谷区", 3, 6, "B-municipality"),
			tok("神宮前", 6, 9, "B-district"),
			tok("4-12-10", 9, 16, "B-house_number"),
		])

		expect(validateTree(tree).violations).toEqual([])
	})

	test("a dependent_locality anchoring a Chinese locality_unit under region is valid", () => {
		const tree = buildAddressTree("逊克二分场四队, Heilongjiang, China", [
			tok("逊克", 0, 2, "B-dependent_locality"),
			tok("二分场四队", 2, 7, "B-locality_unit"),
			tok("Heilongjiang", 9, 21, "B-region"),
			tok("China", 23, 28, "B-country"),
		])

		expect(validateTree(tree).violations).toEqual([])
	})
})
