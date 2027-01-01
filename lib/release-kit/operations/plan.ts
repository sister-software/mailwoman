// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { computeReleasePlan, type ReleasePlanDestinations, type ReleasePlanPackage } from "#release-kit/release/plan"

const planPackage: z.ZodType<ReleasePlanPackage> = z.object({
	workspace: z.string(),
	name: z.string(),
	version: z.string(),
})

const planDestinations: z.ZodType<ReleasePlanDestinations> = z.object({ npmRegistry: z.string(), hfBase: z.string() })

const planSchema = z.object({
	gitHead: z.string(),
	version: z.string(),
	packages: z.array(planPackage),
	artifacts: z.array(
		z.object({
			workspace: z.string(),
			filename: z.string(),
			origin: z.enum(["hf", "repo"]),
			base: z.string().nullable(),
			expectedMD5: z.string().nullable(),
		})
	),
	destinations: planDestinations,
	planDigest: z.string(),
})

/**
 * `release.plan` — reads and makes no change.
 */
export const plan = defineOperation({
	id: "release.plan",
	description:
		"Describe what a release of this checkout publishes — HEAD, version, packages, weights artifacts, destinations — sealed under a digest that publish-workspace and bless-package re-verify.",
	effect: OperationEffect.Read,
	options: {},
	inputSchema: z.object({}),
	outputSchema: planSchema,
	run: (_input, context) => computeReleasePlan(context.repoRoot),
})
