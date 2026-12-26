// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { APIOperation, APIOperationSchema } from "@mailwoman/api-kit/operation"
import { z } from "zod"

import { MetaTag } from "#operations/tags"

/**
 * Per-capability operational readiness state.
 */
export const CapabilityStatusSchema = z
	.enum(["ready", "degraded", "disabled"])
	.meta({ id: "CapabilityStatus", description: "Operational state for one API capability." })

export type CapabilityStatus = z.infer<typeof CapabilityStatusSchema>

/**
 * Structured readiness snapshot returned by `GET /ready`.
 *
 * Reports per-capability state, active policy refusals, and layer vintages without host paths.
 */
export const ReadyResponseSchema = z
	.strictObject({
		status: z.enum(["ready", "degraded"]),
		capabilities: z.record(z.string(), CapabilityStatusSchema),
		data_policy: z.string().nullable(),
		policy_refusals: z.array(z.string()),
		layers: z.record(z.string(), z.string()),
	})
	.meta({
		id: "ReadyResponse",
		description: "Per-capability readiness, active data-policy refusals, and loaded layer vintages.",
	})

export type ReadyResponse = z.infer<typeof ReadyResponseSchema>

const RetrieveReady = {
	operationId: "retrieveReady",
	summary: "Capability readiness",
	tags: [MetaTag.name],
	response: {
		200: ReadyResponseSchema,
		503: ReadyResponseSchema,
	},
} as const satisfies APIOperationSchema

/**
 * `GET /ready`: report per-capability readiness, active policy refusals, and loaded layer vintages.
 */
export const RetrieveReadyOperation = {
	method: "GET",
	pathname: "/ready",
	schema: RetrieveReady,
} as const satisfies APIOperation

export type RetrieveReadyOperation = typeof RetrieveReadyOperation
