// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The identifying User-Agent strings the SEC edgar and FCC cores clients send.
 */

import { $private as corePrivate, liveEnv } from "@mailwoman/platform-node/env"
import { z } from "zod"

/**
 * Request identity for the filer crosswalk's upstream clients.
 *
 * Never log their values.
 */
export const PrivateFilerEnvSchema = z.object({
	SEC_EDGAR_USER_AGENT: z
		.string()
		.optional()
		.meta({
			title: "SEC EDGAR User-Agent",
			description: "Identifying User-Agent required for SEC EDGAR fair-access requests.",
			examples: ["Company Name AdminContact@domain.com"],
		}),
	/**
	 * Descriptive User-Agent for the FCC cores lookup (`filer/lib/sdk/cores-client.ts`).
	 *
	 * Optional in a way `SEC_EDGAR_USER_AGENT` isn't: SEC 403s a request that
	 * fails to identify itself, FCC doesn't.
	 * Falls back to `SEC_EDGAR_USER_AGENT` — the same contact address — when unset.
	 */
	FCC_CORES_USER_AGENT: z.string().optional().meta({
		title: "FCC CORES User-Agent",
		description:
			"Descriptive User-Agent used for FCC CORES requests; falls back to the SEC EDGAR User-Agent when unset.",
	}),
})

/**
 * Live filer credentials over core's.
 *
 * Never log their values.
 */
export const $private = liveEnv(PrivateFilerEnvSchema, corePrivate)
