// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { flag } from "#release-kit/operations/inputs"
import { prepareReleaseVersion } from "#release-kit/release/prepare-version"

/**
 * Defines the `release.prepare-version` operation.
 *
 * It writes the resolved release version into the checkout's package manifests and release config.
 *
 * A dry run behaves like `--check-only`, resolving and validating the version without writing.
 */
export const prepareVersion = defineOperation({
	id: "release.prepare-version",
	description:
		"Write the target version (patch|minor|major|x.y.z) into the root package.json, every release workspace, and release.config.json without running git or npm. --check-only resolves and validates without writing.",
	effect: OperationEffect.LocalWrite,
	options: { version: { type: "string" }, "check-only": { type: "boolean" } },
	inputSchema: z
		.object({
			version: z.string({ error: "--version is required (patch | minor | major | x.y.z)" }),
			"check-only": flag,
		})
		.strict(),
	outputSchema: z.object({
		currentVersion: z.string(),
		resolvedVersion: z.string(),
		filesWritten: z.number(),
	}),
	run: (input, context) =>
		prepareReleaseVersion({
			repoRoot: context.repoRoot,
			version: input.version,
			checkOnly: input["check-only"] || context.dryRun,
			log: context.log,
		}),
})
