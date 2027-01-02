// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest"

import { lowerBound } from "#collections/binary-search"

describe("collections/binary-search", () => {
	const items = ["alpha", "beta", "delta", "gamma"]

	it("finds insertion point with lowerBound", () => {
		expect(lowerBound(items, "a")).toBe(0)
		expect(lowerBound(items, "beta")).toBe(1)
		expect(lowerBound(items, "charlie")).toBe(2)
		expect(lowerBound(items, "zeta")).toBe(4)
	})
})
