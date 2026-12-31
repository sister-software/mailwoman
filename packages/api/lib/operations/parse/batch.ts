// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stampedResponseSchema } from "@mailwoman/api-kit/engine-stamp"
import { APIErrorSchema } from "@mailwoman/api-kit/error"
import { type APIOperation, type APIOperationSchema, Ref } from "@mailwoman/api-kit/operation"
import { InputModeSelectionSchema } from "@mailwoman/core/pipeline"
import { z } from "zod"

import { MAX_ADDRESS_LENGTH } from "#input-limits"
import { NotImplementedErrorSchema } from "#operations/errors"
import { BatchRowErrorSchema } from "#operations/geocode/batch"
import { ParseResponseSchema } from "#operations/parse/address"
import { ParsingTag } from "#operations/tags"

/**
 * The request body of {@link ParseBatchOperation}.
 */
export const ParseBatchRequestSchema = z
	.object({
		// The `batchMax` cap bounds the number of rows that arrive.
		// This bounds how large each row may be, so one request cannot send 500 unbounded bodies.
		addresses: z.array(z.string().max(MAX_ADDRESS_LENGTH)),
		debug: z.boolean().default(false),
		/**
		 * The register for every row.
		 *
		 * @defaultValue `"formatted"`, matching `POST /batch` because batch rows are records.
		 */
		input_mode: InputModeSelectionSchema.default("formatted"),
	})
	.meta({ id: "ParseBatchRequest" })

export type ParseBatchRequest = z.infer<typeof ParseBatchRequestSchema>

/**
 * One batch parse row: a parsed address or the row's isolated error.
 */
export const ParseBatchRowSchema = z.union([Ref(ParseResponseSchema), Ref(BatchRowErrorSchema)])

export type ParseBatchRow = z.infer<typeof ParseBatchRowSchema>

/**
 * One parsed address or error slot per input address, in input order.
 */
export const ParseBatchResponseSchema = z.object({ results: z.array(ParseBatchRowSchema) }).meta({
	id: "ParseBatchResponse",
	description: "One parsed result or row error per input address, in input order.",
})

export type ParseBatchResponse = z.infer<typeof ParseBatchResponseSchema>

/**
 * {@link ParseBatchResponseSchema} with the engine stamp a route attaches.
 */
export const StampedParseBatchResponseSchema = stampedResponseSchema(
	ParseBatchResponseSchema,
	"StampedParseBatchResponse"
)

const ParseBatch = {
	operationId: "parseBatch",
	summary: "Parse a batch of addresses",
	tags: [ParsingTag.name],
	body: Ref(ParseBatchRequestSchema),
	response: {
		200: StampedParseBatchResponseSchema,
		400: APIErrorSchema.meta({ description: "The body must be `{ addresses: string[] }`." }),
		413: APIErrorSchema.meta({ description: "`addresses.length` exceeds the configured batch cap." }),
		501: NotImplementedErrorSchema,
	},
} as const satisfies APIOperationSchema

/**
 * `POST /parse/batch`: parse a list of addresses, isolating each row's failure.
 */
export const ParseBatchOperation = {
	method: "POST",
	pathname: "/parse/batch",
	schema: ParseBatch,
} as const satisfies APIOperation

export type ParseBatchOperation = typeof ParseBatchOperation
