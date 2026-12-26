// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Defines the schema used by the claim route and published in its OpenAPI document.
 *
 * The success page and rehearsal use this schema for their responses.
 * TypeScript types are inferred from it.
 */

import { z } from "zod"

/**
 * The lifecycle states are `pending` until the first invoice is paid, `revoked`
 * after a full refund or dispute.
 * The state becomes `issued` once the token is minted.
 */
export const ClaimResponseSchema = z.discriminatedUnion("status", [
	z.object({ status: z.literal("pending") }),
	z.object({ status: z.literal("revoked") }),
	z.object({
		status: z.literal("issued"),
		token: z.string(),
		lid: z.string(),
		licensee: z.string(),
		issued: z.string(),
		expires: z.string(),
		plan: z.string().optional(),
		portal_url: z.string().optional(),
		refresh_secret: z.string().optional(),
	}),
])

export type ClaimResponse = z.infer<typeof ClaimResponseSchema>

export type IssuedClaim = Extract<ClaimResponse, { status: "issued" }>

/**
 * Returns `null` for a body that doesn't match the schema, so a 200 whose fields are missing is no claim.
 */
export function parseClaimResponse(body: unknown): ClaimResponse | null {
	const parsed = ClaimResponseSchema.safeParse(body)

	return parsed.success ? parsed.data : null
}
