// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Matches a query to the support target it falls inside, so a response can tell the caller
 * which tested resolution depth Mailwoman maintains for that country and script.
 *
 * A query falls inside a target when its country matches the target's country
 * and its letters are written in the target's input script or embedded name scripts.
 * The repository check `support-targets` selects each target's gauntlet evidence with the same test.
 */

import { type SupportTarget, supportTargetsFor, SUPPORT_DEPTHS } from "@mailwoman/codex/support"
import { isScriptCode, isWrittenInScript } from "@mailwoman/registry/iso15924/codes"
import type { BCP47 } from "@mailwoman/registry/types"
import { z } from "zod"

/**
 * The script subtag of a target's input tag, or `null` when the tag states none.
 *
 * The `support-targets` check holds every input tag canonical with an explicit
 * script subtag, so this reads the subtag directly.
 * That keeps the 8,276-row language table out of a bundle that reads support targets.
 */
export function targetInputScript(target: SupportTarget): BCP47.ScriptCode | null {
	return target.input.split("-").find(isScriptCode) ?? null
}

/**
 * Whether `text` is written the way a support target covers: in its input script,
 * with its embedded name scripts accepted.
 */
export function textFitsTarget(text: string, target: SupportTarget): boolean {
	const script = targetInputScript(target)

	if (!script) return false

	return isWrittenInScript(text, script, target.embeddedNameScripts as readonly BCP47.ScriptCode[])
}

/**
 * The support target a query in `country` falls inside, or `null` when none covers it.
 *
 * A `null` country, such as a geocode that resolved no country, falls inside no target.
 */
export function supportTargetFor(text: string, country: string | null): SupportTarget | null {
	if (!country) return null

	return supportTargetsFor(country.toUpperCase()).find((target) => textFitsTarget(text, target)) ?? null
}

/**
 * The support target a response reports: the country, input, and tested depth for the query.
 */
export const SupportTargetSchema = z
	.object({
		country: z.string(),
		input: z.string(),
		embeddedNameScripts: z.array(z.string()),
		depth: z.enum(SUPPORT_DEPTHS),
	})
	.meta({
		id: "SupportTarget",
		description:
			"The support target the query falls inside. Inside `depth`, Mailwoman tests resolution and treats misses as bugs; below it, deeper components may return unresolved. Informational only, subject to the license disclaimer rather than a warranty or SLA.",
	})

export type ReportedSupportTarget = z.infer<typeof SupportTargetSchema>

/**
 * The support field a geocode response holds for `country`: the matched support target, or `null`.
 */
export function reportSupport(text: string, country: string | null): ReportedSupportTarget | null {
	const target = supportTargetFor(text, country)

	if (!target) return null

	return {
		country: target.country,
		input: target.input,
		embeddedNameScripts: [...target.embeddedNameScripts],
		depth: target.depth,
	}
}
