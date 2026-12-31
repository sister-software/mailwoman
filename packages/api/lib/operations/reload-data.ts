// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { APIErrorSchema } from "@mailwoman/api-kit/error"
import type { APIOperation, APIOperationSchema } from "@mailwoman/api-kit/operation"
import { z } from "zod"

import { GeocoderUnavailableErrorSchema } from "#operations/errors"
import { MetaTag } from "#operations/tags"

/**
 * The versioned data switchover result: the new per-extract version map.
 */
export const ReloadResponseSchema = z
	.object({ reloaded: z.boolean(), versions: z.unknown() })
	.meta({ id: "ReloadResponse", description: "The versioned data switchover result." })

export type ReloadResponse = z.infer<typeof ReloadResponseSchema>

const ReloadData = {
	operationId: "reloadData",
	summary: "Reload versioned data extracts (deploy-only; check at ingress)",
	tags: [MetaTag.name],
	response: {
		200: ReloadResponseSchema,
		401: APIErrorSchema.meta({ description: "Valid reload token required." }),
		503: GeocoderUnavailableErrorSchema,
	},
} as const satisfies APIOperationSchema

/**
 * `POST /reload`: switch to the newest versioned data extracts.
 */
export const ReloadDataOperation = {
	method: "POST",
	pathname: "/reload",
	schema: ReloadData,
} as const satisfies APIOperation

export type ReloadDataOperation = typeof ReloadDataOperation
