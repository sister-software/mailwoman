// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The `mwdev_diff_parse` tool definition exposes the diff from `@mailwoman/core/decoder/parse-diff`.
 *   It presents the address as the unit a reader sees.
 */

import { diffParse, isChange, renderParseDiff } from "@mailwoman/core/decoder/parse-diff"
import { countProgress } from "@mailwoman/mcp/progress/notifier"
import { parseForGeocode } from "mailwoman/geocode/core"
import { z } from "zod"

import type { EngineConfig } from "#dev-mcp/engine/registry"
import {
	acquireTwoArms,
	type DevTool,
	type DevToolDeps,
	ENGINE_CONFIG_SCHEMA,
	RENDERED_DIFF_LIMIT,
	WITHOUT_PROGRESS,
} from "#dev-mcp/result/tool-kit"

export const diffParseTool = (deps: DevToolDeps): DevTool => ({
	name: "mwdev_diff_parse",
	description:
		"Diff two arms' PARSES of the same inputs, span by span, with the address in view. Unlike a component-map " +
		"comparison this tells the four events apart: a span RETAGGED onto its own text, a span that MOVED its " +
		"boundary, a span added or removed outright, and a same-answer CONFIDENCE slide. That distinction is not " +
		"cosmetic — `Ye Three Lords, 27 Minories, London EC3N 1DE` losing its venue reads as 'the locality changed' in " +
		"a map diff, when two spans were destroyed and a third was retagged onto the text of one. Carries per-span " +
		"confidence deltas, the locale-country call and its confidence, and each span's SOURCE, so a span that kept " +
		"its tag while losing its resolver backing is visible. Use this instead of eyeballing two component dumps.",
	inputSchema: z.object({
		inputs: z.array(z.string().min(1)).min(1).max(200).describe("Address strings to parse on both arms."),
		weights_cache: z
			.string()
			.optional()
			.describe(
				"Package-shaped candidate weights directory for arm B. Omit to compare two configs via `arm_a`/`arm_b` " +
					"of the shipped model instead; supplying neither this nor a config difference makes both arms identical."
			),
		arm_a: ENGINE_CONFIG_SCHEMA.optional().describe("Optional EngineConfig overrides for arm A (baseline)."),
		arm_b: ENGINE_CONFIG_SCHEMA.optional().describe("Optional EngineConfig overrides for arm B (candidate)."),
		locale: z.string().optional().describe("Locale for both arms, e.g. `en-GB`. Defaults to the production default."),
		changes_only: z
			.boolean()
			.optional()
			.describe("Omit inputs whose arms agree. Default true — an identical row is not a finding."),
	}),
	handler: async (args, { progress } = WITHOUT_PROGRESS) => {
		const inputs = args["inputs"] as string[]
		const weightsCache = args["weights_cache"] as string | undefined
		const armA = args["arm_a"] as EngineConfig | undefined
		const armB = args["arm_b"] as EngineConfig | undefined
		const locale = args["locale"] as string | undefined
		const changesOnly = args["changes_only"] !== false

		progress({ stage: "Starting the base and candidate engines" })
		using arms = await acquireTwoArms(deps.registry, { locale, weightsCache, armA, armB })

		if (arms.error) return arms.error

		const { base, candidate } = arms
		const diffs = []
		const diffed = countProgress(progress, "Parsing both arms", inputs.length)

		const parseTree = async (session: typeof base.session, input: string) =>
			session.parseDeps ? parseForGeocode(input, session.parseDeps) : (await session.geocode(input)).tree

		for (const input of inputs) {
			const treeA = await parseTree(base.session, input)
			const treeB = await parseTree(candidate.session, input)

			diffs.push(
				diffParse(input, treeA, treeB, {
					...(treeA?.localeCountry ? { before: treeA.localeCountry } : {}),
					...(treeB?.localeCountry ? { after: treeB.localeCountry } : {}),
				})
			)

			diffed()
		}

		const shown = changesOnly ? diffs.filter((d) => !d.identical) : diffs
		const rendered = shown.slice(0, RENDERED_DIFF_LIMIT).map((d) => renderParseDiff(d))

		// Which event dominates is the diagnosis.
		// A run whose changes are mostly `retagged` is mislabelling.
		// One whose changes are mostly `moved` has a boundary problem.
		// One that's mostly `confidence` hasn't decided anything yet.
		const events: Record<string, number> = {}

		for (const d of shown) {
			for (const s of d.spans.filter(isChange)) {
				events[s.kind] = (events[s.kind] ?? 0) + 1
			}
		}

		return {
			n_inputs: inputs.length,
			n_differing: diffs.filter((d) => !d.identical).length,
			arm_b: weightsCache ?? "(same weights as arm A)",
			events,
			rendered,
			...(shown.length > RENDERED_DIFF_LIMIT
				? {
						not_rendered: shown.length - RENDERED_DIFF_LIMIT,
						note: "Narrow the input set — past 40 you are comparing models, not reading addresses.",
					}
				: {}),
			diffs: shown,
			summary:
				`${diffs.filter((d) => !d.identical).length} of ${inputs.length} inputs parse differently. ` +
				(Object.keys(events).length
					? `Span events: ${Object.entries(events)
							.map(([k, v]) => `${k} ${v}`)
							.join(", ")}. `
					: "") +
				"A `retagged` majority is mislabelling; a `moved` majority is a boundary problem; a `confidence` " +
				"majority means the arms have not actually decided differently yet, and the row is one nudge from flipping.",
		}
	},
})
