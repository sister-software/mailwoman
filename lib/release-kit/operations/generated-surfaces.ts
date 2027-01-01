// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { releaseGeneratedSurfaces } from "#release-kit/release/generated-surfaces"

const surfaceState = z.object({ file: z.string(), changed: z.boolean() })

/**
 * `release.generated-surfaces` — writes inside the checkout or the data root.
 *
 * Listed in `registry.ts`; the description on the operation is what `mwops` prints.
 */
export const generatedSurfaces = defineOperation({
	id: "release.generated-surfaces",
	description:
		"Regenerate every version-stamped generated document (the man page, the docs CLI reference) after a version bump. Requires a compiled tree.",
	effect: OperationEffect.LocalWrite,
	options: {},
	inputSchema: z.object({}).strict(),
	outputSchema: z.object({ surfaces: z.array(surfaceState) }),
	async run(_input, context) {
		return { surfaces: await releaseGeneratedSurfaces(context.repoRoot, context.log) }
	},
})
