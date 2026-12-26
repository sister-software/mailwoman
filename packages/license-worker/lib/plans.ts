// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The closed plan catalog.
 *
 * A Price outside the catalog mints no license.
 * `shop/ids.json` provides Price IDs by environment Stripe mode because sandbox
 * and production use different Stripe objects for the same plans.
 */

import { ALL_SHOP_PLANS, GRACE_DAYS, type ShopPlanCode, type ShopTier } from "@mailwoman/license/product/plans"

import type { LicenseWorkerEnv } from "#env"
import { SHOP_IDS } from "#shop/ids"

export interface CommercialPlan {
	code: ShopPlanCode
	tier: ShopTier
	stripePriceID: string
	scope: "all"
	terms: "LicenseRef-Commercial"
	graceDays: typeof GRACE_DAYS
}

export function planCatalog(env: LicenseWorkerEnv): readonly CommercialPlan[] {
	const { prices } = SHOP_IDS[env.liveMode ? "live" : "test"]
	const plans: CommercialPlan[] = []

	for (const plan of ALL_SHOP_PLANS) {
		const stripePriceID = prices[plan.code]

		if (!stripePriceID) continue

		plans.push({
			code: plan.code,
			tier: plan.tier,
			stripePriceID,
			scope: "all",
			terms: "LicenseRef-Commercial",
			graceDays: GRACE_DAYS,
		})
	}

	return plans
}

export function planForPrice(env: LicenseWorkerEnv, priceID: string): CommercialPlan | null {
	return planCatalog(env).find((plan) => plan.stripePriceID === priceID) ?? null
}
