// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"
import { flag, text } from "#release-kit/operations/inputs"
import { runOGCETS } from "#release-kit/release/ogc-ets"

/**
 * `release.ogc-ets` — executes OGC's TEAM Engine `ets-ogcapi-features10` suite
 * against `mailwoman serve --serve-items` via Podman or Docker.
 */
export const ogcETSOperation = defineOperation({
	id: "release.ogc-ets",
	description:
		"Run OGC TEAM Engine ets-ogcapi-features10 against mailwoman serve --serve-items (use --fixture for synthetic CI databases).",
	effect: OperationEffect.LocalWrite,
	options: {
		port: { type: "string" },
		out: { type: "string" },
		iut: { type: "string" },
		image: { type: "string" },
		"poi-db": { type: "string" },
		fixture: { type: "boolean" },
		runtime: { type: "string" },
	},
	inputSchema: z
		.object({
			port: text,
			out: text,
			iut: text,
			image: text,
			"poi-db": text,
			fixture: flag,
			runtime: z.enum(["podman", "docker"]).optional(),
		})
		.strict(),
	outputSchema: z.object({
		iut: z.string(),
		image: z.string(),
		runtime: z.enum(["podman", "docker"]),
		report: z.string(),
		total: z.number(),
		passed: z.number(),
		failed: z.number(),
		skipped: z.number(),
	}),
	run: async (input, context) => {
		const summary = await runOGCETS({
			...(input.port ? { port: input.port } : {}),
			...(input.out ? { out: input.out } : {}),
			...(input.iut ? { iut: input.iut } : {}),
			...(input.image ? { image: input.image } : {}),
			...(input["poi-db"] ? { poiDB: input["poi-db"] } : {}),
			fixture: input.fixture,
			...(input.runtime ? { runtime: input.runtime } : {}),
			log: context.log,
		})

		return {
			iut: summary.iut,
			image: summary.image,
			runtime: summary.runtime,
			report: summary.report,
			total: summary.total,
			passed: summary.passed,
			failed: summary.failed,
			skipped: summary.skipped,
		}
	},
})
