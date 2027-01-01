// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { flag, text } from "#release-kit/operations/inputs"
import { generateCSAF } from "#release-kit/release/csaf"

/**
 * `release.csaf` — writes OASIS CSAF 2.0 advisories and provider metadata under `docs/static/`.
 *
 * Listed in `registry.ts`.
 * Run on demand when publishing a security advisory or baseline review.
 */
export const csaf = defineOperation({
	id: "release.csaf",
	description:
		"Generate OASIS CSAF 2.0 advisory artifacts, SHA-256/SHA-512 checksums, directory indices, and provider-metadata.json.",
	effect: OperationEffect.LocalWrite,
	options: {
		version: { type: "string" },
		id: { type: "string" },
		date: { type: "string" },
		"list-on-aggregators": { type: "boolean" },
		"sync-only": { type: "boolean" },
	},
	inputSchema: z
		.object({
			version: text,
			id: text,
			date: text,
			"list-on-aggregators": flag,
			"sync-only": flag,
		})
		.strict(),
	outputSchema: z.object({
		version: z.string(),
		advisoryPath: z.string().nullable(),
		providerMetadataPath: z.string(),
		advisories: z.array(z.string()),
	}),
	run: (input, context) =>
		generateCSAF({
			repoRoot: context.repoRoot,
			...(input.version ? { version: input.version } : {}),
			...(input.id ? { advisoryID: input.id } : {}),
			...(input.date ? { releaseDate: input.date } : {}),
			...(input["list-on-aggregators"] ? { listOnAggregators: true } : {}),
			...(input["sync-only"] ? { syncOnly: true } : {}),
			log: context.log,
		}),
})
