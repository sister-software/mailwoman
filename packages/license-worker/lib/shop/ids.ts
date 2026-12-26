// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Exposes the Stripe object IDs for each mode, stored in `ids.json` beside this file.
 *
 *   The provisioner writes `ids.json`.
 *   The worker reads the Price allowlist from that file.
 *
 *   The site and emails read Payment Links and per-tier portal URLs.
 *   All other code gets Stripe IDs from this module, so re-provisioning an account changes only `ids.json`.
 */

import {
	type ActiveShopPlanCode,
	type ActiveShopTier,
	type ShopPlanCode,
	shopPlan,
} from "@mailwoman/license/product/plans"

import ids from "#shop/ids.json" with { type: "json" }

/**
 * A Stripe API mode.
 */
export type ShopMode = "test" | "live"

/**
 * The Stripe object IDs for one mode.
 *
 * `prices` and `paymentLinks` are partial so the workspace typechecks
 * before live provisioning populates newly added plan codes.
 */
export interface ShopIDs {
	prices: Partial<Record<ShopPlanCode, string>>
	paymentLinks: Partial<Record<ShopPlanCode, string>>
	/**
	 * Per-tier Customer Portal login URLs (`pro`, `business`), isolating plan switching within each tier.
	 */
	portalURLs?: Partial<Record<ActiveShopTier, string>>
	/**
	 * Legacy Customer Portal login URL retained as fallback until all portals are provisioned.
	 */
	portalURL: string
}

/**
 * Stripe object IDs keyed by mode.
 */
export type ShopIDsByMode = Record<ShopMode, ShopIDs>

/**
 * The recorded Stripe object IDs from `ids.json`.
 */
export const SHOP_IDS: ShopIDsByMode = ids

/**
 * Returns the tier-scoped Billing Portal URL for a plan code in `mode`,
 * falling back to the legacy portal URL.
 */
export function billingPortalURLForPlan(planCode: string | null | undefined, mode: ShopMode): string {
	const section = SHOP_IDS[mode]

	if (planCode) {
		try {
			const plan = shopPlan(planCode as ShopPlanCode)

			if (plan.tier !== "legacy-commercial") {
				const tierURL = section.portalURLs?.[plan.tier]

				if (tierURL) return tierURL
			}
		} catch {
			// Unknown or pending plan code falls back to the recorded default portal URL.
		}
	}

	return section.portalURL
}

/**
 * Returns the next contents of `ids.json` after provisioning `mode`.
 *
 * Each ID in `answered` replaces the recorded ID.
 * An absent ID keeps its recorded value.
 */
export function withShopIDs(
	current: ShopIDsByMode,
	mode: ShopMode,
	answered: {
		prices: Partial<Record<ShopPlanCode, string>>
		paymentLinks: Partial<Record<ActiveShopPlanCode, string>>
		portalURLs?: Partial<Record<ActiveShopTier, string>>
		portalURL?: string
	}
): ShopIDsByMode {
	const section = current[mode]

	return {
		...current,
		[mode]: {
			prices: { ...section.prices, ...answered.prices },
			paymentLinks: { ...section.paymentLinks, ...answered.paymentLinks },
			...(section.portalURLs || answered.portalURLs
				? { portalURLs: { ...section.portalURLs, ...answered.portalURLs } }
				: {}),
			portalURL: answered.portalURL ?? section.portalURL,
		},
	}
}
