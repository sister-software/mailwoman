// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { smokeTemplates } from "#release-kit/release/smoke/templates"

/**
 * `release.smoke-templates` — scaffolds every `create-mailwoman` template against packed local tarballs.
 */
export const smokeTemplatesOperation = defineOperation({
	id: "release.smoke-templates",
	description:
		"Pack all first-party template dependencies, scaffold every create-mailwoman starter template with no hoisting, and verify typecheck, build, and offline smoke scripts. Run after `yarn compile`.",
	effect: OperationEffect.LocalWrite,
	options: {},
	inputSchema: z.object({}).strict(),
	outputSchema: z.object({ packed: z.number(), templatesVerified: z.array(z.string()) }),
	run: (_input, context) => smokeTemplates({ repoRoot: context.repoRoot, log: context.log }),
})
