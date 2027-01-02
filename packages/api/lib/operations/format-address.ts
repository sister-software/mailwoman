// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stampedResponseSchema } from "@mailwoman/api-kit/engine-stamp"
import { APIErrorSchema } from "@mailwoman/api-kit/error"
import { type APIOperation, type APIOperationSchema, Ref } from "@mailwoman/api-kit/operation"
import { POSTAL_STANDARDS, STANDARDIZATION_ISSUE_CODES } from "@mailwoman/codex/address/standardize"
import { z } from "zod"

import { FormattingTag } from "#operations/tags"

/**
 * One component's value.
 *
 * Repeatable tags, such as a street with two names, arrive as an array.
 */
const ComponentValueSchema = z.union([z.string(), z.array(z.string())])

const PostalStandardSchema = z
	.enum(POSTAL_STANDARDS)
	.meta({ id: "PostalStandard", description: "Postal standardization profile." })

const FormatIssueSchema = z
	.object({
		code: z.enum(STANDARDIZATION_ISSUE_CODES),
		message: z.string(),
		field: z.string().optional(),
		line: z.number().int().positive().optional(),
		maxLength: z.number().int().positive().optional(),
		actualLength: z.number().int().positive().optional(),
		maxLines: z.number().int().positive().optional(),
		actualLines: z.number().int().positive().optional(),
	})
	.meta({ id: "FormatIssue", description: "One standardization constraint violation or diagnostic." })

/**
 * The request body of {@link FormatAddressOperation}.
 *
 * A route collapses array values to their first span, because the formatter takes one string per tag.
 */
export const FormatRequestSchema = z
	.object({
		components: z.record(z.string(), ComponentValueSchema),
		country: z.string(),
		standard: PostalStandardSchema.optional().meta({
			description:
				"Postal standardization profile (`national`, `usps-pub28`, `afnor-nf-z-10-011`, `din-5008`, `upu-s42`).",
		}),
		includeS42Elements: z.boolean().optional().meta({
			description: "Include the UPU S42 / ISO 19160-4 `U40.*` element projection in `s42Elements`.",
		}),
		options: z.looseObject({}).default({}).meta({ description: "Formatter options." }),
	})
	.meta({ id: "FormatRequest" })

export type FormatRequest = z.infer<typeof FormatRequestSchema>

/**
 * Rendered postal address string, envelope lines, and optional standard diagnostics
 * (ISO 19160-4 presentation and UPU S42 projection).
 */
export const FormatResponseSchema = z
	.object({
		formatted: z.string(),
		lines: z.array(z.string()).meta({ description: "Rendered envelope lines in print order." }),
		standard: PostalStandardSchema.optional().meta({
			description: "Effective postal standardization profile applied when `standard` was requested.",
		}),
		issues: z.array(FormatIssueSchema).optional().meta({
			description: "Standardization diagnostics such as line-length or line-count overflows.",
		}),
		s42Elements: z.record(z.string(), z.string()).optional().meta({
			description: "UPU S42 / ISO 19160-4 `U40.*` element projection when requested or under `upu-s42`.",
		}),
	})
	.meta({
		id: "FormatResponse",
		description: "The rendered postal address and optional UPU S42 projection (ISO 19160-4 presentation).",
	})

export type FormatResponse = z.infer<typeof FormatResponseSchema>

/**
 * {@link FormatResponseSchema} with the engine stamp a route attaches.
 */
export const StampedFormatResponseSchema = stampedResponseSchema(FormatResponseSchema, "StampedFormatResponse")

const FormatAddress = {
	operationId: "formatAddress",
	summary: "Render address components into country-specific postal lines and optional UPU S42 elements",
	tags: [FormattingTag.name],
	body: Ref(FormatRequestSchema),
	response: {
		200: StampedFormatResponseSchema,
		400: APIErrorSchema.meta({ description: "Invalid request body." }),
	},
} as const satisfies APIOperationSchema

/**
 * `POST /format`: render components into an address string.
 */
export const FormatAddressOperation = {
	method: "POST",
	pathname: "/format",
	schema: FormatAddress,
} as const satisfies APIOperation

export type FormatAddressOperation = typeof FormatAddressOperation
