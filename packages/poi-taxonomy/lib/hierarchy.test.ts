// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	buildOvertureRollupAncestry,
	resolveAggregationCategory,
	selectDomainParentCategory,
	selectImmediateParentCategory,
} from "#hierarchy"
import { getPOICategory } from "#lookup"

describe("POI taxonomy rollup hierarchy helpers", () => {
	test("selects domain peer parent and immediate parent for chinese_restaurant", () => {
		const chinese = getPOICategory("chinese_restaurant")

		expect(chinese).not.toBeNull()
		expect(selectDomainParentCategory(chinese!)).toBe("restaurant")
		expect(selectImmediateParentCategory(chinese!)).toBe("asian_restaurant")
	})

	test("buildOvertureRollupAncestry maps chinese_restaurant to itself and all hierarchy ancestors", () => {
		const ancestry = buildOvertureRollupAncestry()
		const chineseTargets = ancestry.get("chinese_restaurant")

		expect(chineseTargets).toBeDefined()
		expect(chineseTargets).toContain("chinese_restaurant")
		expect(chineseTargets).toContain("asian_restaurant")
		expect(chineseTargets).toContain("restaurant")
		expect(chineseTargets).toContain("eat_and_drink")
	})

	test("resolveAggregationCategory resolves exact ids and natural phrases", () => {
		const byID = resolveAggregationCategory("chinese_restaurant")
		expect(byID?.category.id).toBe("chinese_restaurant")
		expect(byID?.parentCategoryID).toBe("restaurant")
		expect(byID?.immediateParentCategoryID).toBe("asian_restaurant")

		const byPhrase = resolveAggregationCategory("Chinese restaurants")
		expect(byPhrase?.category.id).toBe("chinese_restaurant")

		expect(resolveAggregationCategory("not_a_real_category_xyz")).toBeNull()
	})
})
