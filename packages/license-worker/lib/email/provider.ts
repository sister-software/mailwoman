// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The worker asks an email provider to deliver a license message under the invoice id.
 *
 *   The provider uses that id as the idempotency key.
 *   Resend deduplicates a retried send after a failed ledger write.
 *
 *   Cloudflare's binding can deliver that retry twice.
 *   The ledger's `email_state` is what keeps the window to that one crash.
 */

import type { LicenseIntent } from "@mailwoman/license/product/token"

export interface LicenseEmail {
	to: string
	licensee: string
	token: string
	lid: string
	issued: string
	expires: string
	/**
	 * The agreement version the license was bought under.
	 *
	 * The message links its page.
	 * A declared token accepted no agreement and reads `null`.
	 */
	agreement: string | null
	/**
	 * The route that issued the token.
	 *
	 * A message about a token minted before intents existed has none.
	 */
	intent?: LicenseIntent
	/**
	 * The plan code this commercial license was bought under (for example `pro-monthly-v1`).
	 */
	planCode?: string
	/**
	 * Tier-scoped Customer Portal URL for managing this subscription.
	 */
	portalURL?: string
	/**
	 * Optional PO number or cost center captured at checkout for corporate expense records.
	 */
	poOrCostCenter?: string
	/**
	 * Present while the plaintext refresh secret is pending.
	 *
	 * The first claim reads and clears it.
	 * A resend before that claim therefore includes the secret.
	 */
	refreshSecret: string | null
}

export interface EmailProvider {
	send(message: LicenseEmail, idempotencyKey: string): Promise<{ messageID: string }>
}
