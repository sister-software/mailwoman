// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { flag, flagDefaultOn, list, text } from "#release-kit/operations/inputs"
import { blessPackages } from "#release-kit/release/bless-package"
import { assertPlanHolds } from "#release-kit/release/plan"

const blessedPackage = z.object({ name: z.string(), published: z.boolean(), trusted: z.boolean() })

/**
 * `release.bless-package` — writes to an external system and is reachable only
 * through the plan → execute interface.
 *
 * Listed in `registry.ts`; the description on the operation is what `mwops` prints.
 */
export const blessPackage = defineOperation({
	id: "release.bless-package",
	description:
		"First publish + trusted-publisher configuration for one or more workspaces (--dirs a,b) through the npm CLI's own 2FA handshake. Requires --plan <file>, or --allow-unplanned.",
	effect: OperationEffect.ExternalWrite,
	options: {
		dirs: { type: "string" },
		plan: { type: "string" },
		"allow-unplanned": { type: "boolean" },
		version: { type: "string" },
		file: { type: "string" },
		env: { type: "string" },
		provider: { type: "string" },
		trust: { type: "boolean" },
	},
	inputSchema: z
		.object({
			dirs: list,
			plan: text,
			"allow-unplanned": flag,
			version: text,
			file: z.string().default("publish.yml"),
			env: text,
			provider: z.string().default("github"),
			trust: flagDefaultOn,
		})
		.strict(),
	outputSchema: z.object({ blessed: z.array(blessedPackage), planDigest: z.string().nullable() }),
	async run(input, context) {
		let planDigest: string | null = null

		if (input.plan) {
			planDigest = (await assertPlanHolds(context.repoRoot, input.plan)).planDigest
			context.log(`bless-package: plan ${planDigest} holds`)
		} else if (input["allow-unplanned"]) {
			context.log(
				"bless-package: WARNING — blessing WITHOUT a release plan (--allow-unplanned). HEAD, version and artifact set are unverified against a sealed plan."
			)
		} else if (!context.dryRun) {
			throw new Error(
				"bless-package: refusing to publish without a plan. Pass --plan <file> written by `mwops release plan --json`, or --allow-unplanned."
			)
		}

		const report = await blessPackages({
			repoRoot: context.repoRoot,
			dirs: input.dirs,
			...(input.version ? { version: input.version } : {}),
			file: input.file,
			...(input.env ? { env: input.env } : {}),
			provider: input.provider,
			noTrust: !input.trust,
			dryRun: context.dryRun,
			log: context.log,
		})

		return { ...report, planDigest }
	},
})
