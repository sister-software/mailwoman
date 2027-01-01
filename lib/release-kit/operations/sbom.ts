// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { text } from "#release-kit/operations/inputs"
import { generateSBOM } from "#release-kit/release/sbom"

/**
 * `release.sbom` — writes inside the checkout or the data root.
 *
 * Listed in `registry.ts`; the description on the operation is what `mwops` prints.
 */
export const sbom = defineOperation({
	id: "release.sbom",
	description:
		"Generate SPDX 2.3 + CycloneDX 1.5 SBOMs for the PUBLISHED mailwoman package (--version, default: the workspace version) into docs/static/sbom (--out).",
	effect: OperationEffect.LocalWrite,
	options: { version: { type: "string" }, out: { type: "string", short: "o" } },
	inputSchema: z.object({ version: text, out: text }).strict(),
	outputSchema: z.object({ version: z.string(), spdxPath: z.string(), cdxPath: z.string(), dependencies: z.number() }),
	run: (input, context) =>
		generateSBOM({
			repoRoot: context.repoRoot,
			...(input.version ? { version: input.version } : {}),
			...(input.out ? { out: input.out } : {}),
			log: context.log,
		}),
})
