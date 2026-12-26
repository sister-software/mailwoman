// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The live Stripe addresses the site links to: Payment Links and tier-scoped billing portals.
 *
 *   The agreement version, the support address and the printed prices are vendor-neutral
 *   and belong to `@mailwoman/license/product`.
 */

import { SHOP_IDS } from "#shop/ids"

/**
 * Pro monthly Payment Link.
 */
export const PAYMENT_LINK_PRO_MONTHLY = SHOP_IDS.live.paymentLinks["pro-monthly-v1"] ?? ""

/**
 * Pro yearly Payment Link.
 */
export const PAYMENT_LINK_PRO_YEARLY = SHOP_IDS.live.paymentLinks["pro-yearly-v1"] ?? ""

/**
 * Business monthly Payment Link.
 */
export const PAYMENT_LINK_BUSINESS_MONTHLY = SHOP_IDS.live.paymentLinks["business-monthly-v1"] ?? ""

/**
 * Business yearly Payment Link.
 */
export const PAYMENT_LINK_BUSINESS_YEARLY = SHOP_IDS.live.paymentLinks["business-yearly-v1"] ?? ""

/**
 * Pro Customer Portal login URL.
 */
export const BILLING_PORTAL_URL_PRO = SHOP_IDS.live.portalURLs?.pro ?? SHOP_IDS.live.portalURL

/**
 * Business Customer Portal login URL.
 */
export const BILLING_PORTAL_URL_BUSINESS = SHOP_IDS.live.portalURLs?.business ?? SHOP_IDS.live.portalURL

/**
 * Legacy monthly Payment Link retained until Issue 3 migrates `<BuyLicense />`.
 */
export const PAYMENT_LINK_MONTHLY = SHOP_IDS.live.paymentLinks["commercial-monthly-v1"] ?? ""

/**
 * Legacy yearly Payment Link retained until Issue 3 migrates `<BuyLicense />`.
 */
export const PAYMENT_LINK_YEARLY = SHOP_IDS.live.paymentLinks["commercial-yearly-v1"] ?? ""

/**
 * The default Customer Portal login page.
 */
export const BILLING_PORTAL_URL = SHOP_IDS.live.portalURL
