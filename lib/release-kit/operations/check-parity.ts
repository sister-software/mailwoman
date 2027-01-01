// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { flag } from "#release-kit/operations/inputs"
import { checkReleaseParity, type ParityCheck } from "#release-kit/release/check-parity"

const parityCheck: z.ZodType<ParityCheck> = z.object({
	name: z.string(),
	value: z.string(),
	ok: z.boolean(),
	expected: z.string(),
})

/**
 * `release.check-parity` — reads and makes no change.
 */
export const checkParity = defineOperation({
	id: "release.check-parity",
	description:
		"Compare the demo manifest and the docs releases matrix against npm latest and the shipped model card; --warn-only downgrades a mismatch to a warning.",
	effect: OperationEffect.Read,
	options: { "warn-only": { type: "boolean" } },
	inputSchema: z.object({ "warn-only": flag }).strict(),
	outputSchema: z.object({
		npmLatest: z.string(),
		cardModelVersion: z.string(),
		checks: z.array(parityCheck),
		drift: z.boolean(),
	}),
	run: (input, context) =>
		checkReleaseParity({ repoRoot: context.repoRoot, warnOnly: input["warn-only"], log: context.log }),
})
