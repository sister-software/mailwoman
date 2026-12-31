// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { ACTIVE_SHOP_PLAN_CODES, ACTIVE_SHOP_PLANS, ALL_SHOP_PLANS } from "#product/plans"

describe("product plans", () => {
	it("registers every active plan code in the catalog", () => {
		const activeCodes = new Set(ACTIVE_SHOP_PLANS.map((plan) => plan.code))

		for (const code of ACTIVE_SHOP_PLAN_CODES) {
			expect(activeCodes.has(code)).toBe(true)
		}

		expect(ALL_SHOP_PLANS.length).toBeGreaterThanOrEqual(ACTIVE_SHOP_PLANS.length)
	})
})
