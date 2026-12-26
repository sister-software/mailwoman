// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The published platform plans: their codes, tiers, billing intervals, prices, and the grace period
 *   a purchased key remains valid after its paid period.
 *
 *   The license worker's provisioner sends these prices to Stripe and the site prints them, so a card
 *   can never advertise a number the checkout doesn't charge. The Stripe object IDs for each plan stay in
 *   the worker (`@mailwoman/license-worker/shop/ids`).
 */

/**
 * Days past the paid period's end a purchased key stays valid.
 */
export const GRACE_DAYS = 14

/**
 * Active self-service commercial tiers sold at checkout.
 */
export const ACTIVE_SHOP_TIERS = ["pro", "business"] as const

export type ActiveShopTier = (typeof ACTIVE_SHOP_TIERS)[number]

/**
 * All tiers recognized by the plan catalog, including retired legacy plans retained for renewal fulfillment.
 */
export type ShopTier = ActiveShopTier | "legacy-commercial"

/**
 * Active plan codes provisioned with Payment Links and displayed on the site.
 *
 * A plan code is also the Stripe Price lookup key.
 */
export const ACTIVE_SHOP_PLAN_CODES = [
	"pro-monthly-v1",
	"pro-yearly-v1",
	"business-monthly-v1",
	"business-yearly-v1",
] as const

export type ActiveShopPlanCode = (typeof ACTIVE_SHOP_PLAN_CODES)[number]

/**
 * Retired plan codes retained in the worker catalog so existing subscriptions continue renewing.
 */
export const LEGACY_SHOP_PLAN_CODES = ["commercial-monthly-v1", "commercial-yearly-v1"] as const

export type LegacyShopPlanCode = (typeof LEGACY_SHOP_PLAN_CODES)[number]

/**
 * Every plan code as a non-empty tuple, the shape a zod enum takes.
 *
 * A plan code is also the Stripe Price lookup key.
 */
export const SHOP_PLAN_CODES = [...ACTIVE_SHOP_PLAN_CODES, ...LEGACY_SHOP_PLAN_CODES] as const

export type ShopPlanCode = (typeof SHOP_PLAN_CODES)[number]

export interface ShopPlan {
	code: ShopPlanCode
	tier: ShopTier
	displayName: string
	interval: "month" | "year"
	/**
	 * In the currency's minor unit: cents.
	 */
	unitAmount: number
	currency: "usd"
	legacy?: boolean
}

export interface ActiveShopPlan extends ShopPlan {
	code: ActiveShopPlanCode
	tier: ActiveShopTier
	legacy?: false
}

/**
 * Active self-service plans rendered on `/pricing` and `/license` and provisioned with active Payment Links.
 */
export const ACTIVE_SHOP_PLANS: readonly ActiveShopPlan[] = [
	{
		code: "pro-monthly-v1",
		tier: "pro",
		displayName: "Mailwoman Pro (monthly)",
		interval: "month",
		unitAmount: 2500,
		currency: "usd",
	},
	{
		code: "pro-yearly-v1",
		tier: "pro",
		displayName: "Mailwoman Pro (yearly)",
		interval: "year",
		unitAmount: 24_000,
		currency: "usd",
	},
	{
		code: "business-monthly-v1",
		tier: "business",
		displayName: "Mailwoman Business (monthly)",
		interval: "month",
		unitAmount: 45_000,
		currency: "usd",
	},
	{
		code: "business-yearly-v1",
		tier: "business",
		displayName: "Mailwoman Business (yearly)",
		interval: "year",
		unitAmount: 450_000,
		currency: "usd",
	},
]

/**
 * Retired plans retained for existing renewal fulfillment and test compatibility.
 */
export const LEGACY_SHOP_PLANS: readonly ShopPlan[] = [
	{
		code: "commercial-monthly-v1",
		tier: "legacy-commercial",
		displayName: "Mailwoman Commercial (monthly, legacy)",
		interval: "month",
		unitAmount: 25_000,
		currency: "usd",
		legacy: true,
	},
	{
		code: "commercial-yearly-v1",
		tier: "legacy-commercial",
		displayName: "Mailwoman Commercial (yearly, legacy)",
		interval: "year",
		unitAmount: 240_000,
		currency: "usd",
		legacy: true,
	},
]

/**
 * Every plan known to the platform, active and legacy.
 */
export const ALL_SHOP_PLANS: readonly ShopPlan[] = [...ACTIVE_SHOP_PLANS, ...LEGACY_SHOP_PLANS]

/**
 * Alias of {@linkcode ALL_SHOP_PLANS} retained for existing callers.
 */
export const SHOP_PLANS: readonly ShopPlan[] = ALL_SHOP_PLANS

/**
 * One formatter serves the site, so every printed figure comes from the same
 * {@linkcode ALL_SHOP_PLANS} entry.
 */
function formatAmount(cents: number, currency: string): string {
	return new Intl.NumberFormat("en-US", {
		style: "currency",
		currency: currency.toUpperCase(),
		maximumFractionDigits: 0,
	}).format(cents / 100)
}

/**
 * The plan with a code.
 *
 * @throws When the catalog has no such plan.
 */
export function shopPlan(code: ShopPlanCode): ShopPlan {
	const plan = ALL_SHOP_PLANS.find((candidate) => candidate.code === code)

	if (!plan) throw new Error(`No shop plan for ${code}`)

	return plan
}

/**
 * Active plans belonging to a given tier.
 */
export function activePlansForTier(tier: ActiveShopTier): readonly ActiveShopPlan[] {
	return ACTIVE_SHOP_PLANS.filter((plan) => plan.tier === tier)
}

const PRO_MONTHLY_PLAN = shopPlan("pro-monthly-v1")
const PRO_YEARLY_PLAN = shopPlan("pro-yearly-v1")
const BUSINESS_MONTHLY_PLAN = shopPlan("business-monthly-v1")
const BUSINESS_YEARLY_PLAN = shopPlan("business-yearly-v1")
const LEGACY_MONTHLY_PLAN = shopPlan("commercial-monthly-v1")
const LEGACY_YEARLY_PLAN = shopPlan("commercial-yearly-v1")

/**
 * Pro monthly headline price, e.g. `$25`.
 */
export const PRICE_PRO_MONTHLY = formatAmount(PRO_MONTHLY_PLAN.unitAmount, PRO_MONTHLY_PLAN.currency)

/**
 * Pro yearly headline price, e.g. `$240`.
 */
export const PRICE_PRO_YEARLY = formatAmount(PRO_YEARLY_PLAN.unitAmount, PRO_YEARLY_PLAN.currency)

/**
 * Pro yearly as an effective monthly rate, e.g. `$20`.
 */
export const PRICE_PRO_YEARLY_PER_MONTH = formatAmount(
	Math.round(PRO_YEARLY_PLAN.unitAmount / 12),
	PRO_YEARLY_PLAN.currency
)

/**
 * Business monthly headline price, e.g. `$450`.
 */
export const PRICE_BUSINESS_MONTHLY = formatAmount(BUSINESS_MONTHLY_PLAN.unitAmount, BUSINESS_MONTHLY_PLAN.currency)

/**
 * Business yearly headline price, e.g. `$4,500`.
 */
export const PRICE_BUSINESS_YEARLY = formatAmount(BUSINESS_YEARLY_PLAN.unitAmount, BUSINESS_YEARLY_PLAN.currency)

/**
 * Business yearly as an effective monthly rate, e.g. `$375`.
 */
export const PRICE_BUSINESS_YEARLY_PER_MONTH = formatAmount(
	Math.round(BUSINESS_YEARLY_PLAN.unitAmount / 12),
	BUSINESS_YEARLY_PLAN.currency
)

/**
 * Legacy monthly headline price retained until Issue 3 migrates docs consumers atomically.
 */
export const PRICE_MONTHLY = formatAmount(LEGACY_MONTHLY_PLAN.unitAmount, LEGACY_MONTHLY_PLAN.currency)

/**
 * Legacy yearly headline price retained until Issue 3 migrates docs consumers atomically.
 */
export const PRICE_YEARLY = formatAmount(LEGACY_YEARLY_PLAN.unitAmount, LEGACY_YEARLY_PLAN.currency)

/**
 * Legacy yearly effective monthly rate retained until Issue 3 migrates docs consumers atomically.
 */
export const PRICE_YEARLY_PER_MONTH = formatAmount(
	Math.round(LEGACY_YEARLY_PLAN.unitAmount / 12),
	LEGACY_YEARLY_PLAN.currency
)
