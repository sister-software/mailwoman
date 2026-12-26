// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stampedResponseSchema } from "@mailwoman/api-kit/engine-stamp"
import { APIErrorSchema } from "@mailwoman/api-kit/error"
import { type APIOperation, type APIOperationSchema, Ref } from "@mailwoman/api-kit/operation"
import { DataAttributionSchema } from "@mailwoman/api-kit/osm"
import { POSTAL_STANDARDS, PostalStandard } from "@mailwoman/codex/address/standardize"
import { ComponentTagSchema } from "@mailwoman/core/decoder"
import { GeocodeResultSchema, ResolutionTierSchema, StandardizedAddressProjectionSchema } from "@mailwoman/core/geocode"
import { InputModeSelectionSchema } from "@mailwoman/core/pipeline"
import { z } from "zod"

import { MAX_ADDRESS_LENGTH } from "#input-limits"
import { GeocoderUnavailableErrorSchema } from "#operations/errors"
import { FormattingTag } from "#operations/tags"

const ComponentValueSchema = z.union([z.string(), z.array(z.string())])

const PostalStandardSchema = z
	.enum(POSTAL_STANDARDS)
	.meta({ id: "StandardizePostalStandard", description: "Postal standardization profile." })

/**
 * The request body of {@link StandardizeAddressOperation}.
 *
 * Accepts either a raw postal `address` string or a structured `components` dictionary.
 */
export const StandardizeRequestSchema = z
	.object({
		/**
		 * Raw postal address string to parse, verify against registers, and standardize.
		 * Provide either `address` or `components`.
		 */
		address: z.string().max(MAX_ADDRESS_LENGTH).optional(),
		/**
		 * Structured address component dictionary to verify against registers and standardize.
		 * Provide either `address` or `components`.
		 */
		components: z.record(z.string(), ComponentValueSchema).optional(),
		/**
		 * Optional ISO 3166-1 alpha-2 country hint for formatting or ambiguous inputs.
		 */
		country: z.string().optional(),
		/**
		 * Postal standardization profile (`national`, `usps-pub28`, `afnor-nf-z-10-011`, `din-5008`, `upu-s42`).
		 */
		postal_standard: PostalStandardSchema.default(PostalStandard.National),
		/**
		 * Input register (`auto`, `formatted`, `freeform`).
		 */
		input_mode: InputModeSelectionSchema.default("auto"),
		/**
		 * Opt-in flag enabling OpenStreetMap-assisted field standardization.
		 *
		 * Defaults to `false` and is refused (HTTP 403) under `MAILWOMAN_DATA_POLICY=no-share-alike`
		 * and `MAILWOMAN_DATA_POLICY=strict`.
		 */
		allow_osm_standardization: z.boolean().default(false),
	})
	.meta({ id: "StandardizeRequest" })

export type StandardizeRequest = z.infer<typeof StandardizeRequestSchema>

/**
 * The response body of {@link StandardizeAddressOperation}: standardized projection fields
 * alongside verbatim parsed components, coordinate metadata, and optional third-party attribution.
 */
export const StandardizeResponseSchema = StandardizedAddressProjectionSchema.extend({
	/**
	 * Raw input string (or rendered component input) that was standardized.
	 */
	input: z.string(),
	/**
	 * Verbatim parsed or supplied input components before standardization or correction.
	 */
	parsed_components: z.partialRecord(ComponentTagSchema, z.string()),
	/**
	 * Resolved uppercase ISO 3166-1 alpha-2 country code, or `null` when undetermined.
	 */
	countryCode: z.string().nullable(),
	lat: z.number().nullable(),
	lon: z.number().nullable(),
	resolution_tier: ResolutionTierSchema.nullable(),
	epistemic_status: GeocodeResultSchema.shape.epistemic_status.nullable(),
	/**
	 * Third-party attribution attached when `allow_osm_standardization: true` was explicitly
	 * requested and an attribution-required source contributed to the result.
	 */
	attribution: Ref(DataAttributionSchema).optional(),
}).meta({
	id: "StandardizeResponse",
	description: "Canonicalized and postal-standardized address with provenance, diffs, and action verdict.",
})

export type StandardizeResponse = z.infer<typeof StandardizeResponseSchema>

/**
 * The response an engine returns before the route attaches third-party attribution.
 */
export type EngineStandardizeResponse = Omit<StandardizeResponse, "attribution">

/**
 * {@link StandardizeResponseSchema} with the engine stamp a route attaches.
 */
export const StampedStandardizeResponseSchema = stampedResponseSchema(
	StandardizeResponseSchema,
	"StampedStandardizeResponse"
)

const StandardizeAddress = {
	operationId: "standardizeAddress",
	summary: "Verify and standardize an address string or component dictionary",
	tags: [FormattingTag.name],
	body: Ref(StandardizeRequestSchema),
	response: {
		200: StampedStandardizeResponseSchema,
		400: APIErrorSchema.meta({
			description: "Neither `address` nor non-empty `components` was provided, or the request body was invalid.",
		}),
		403: APIErrorSchema.meta({
			description: "OpenStreetMap-assisted field standardization was refused by the active MAILWOMAN_DATA_POLICY.",
		}),
		429: APIErrorSchema.meta({
			description: "Per-key rate limit or daily quota for OpenStreetMap-sourced results exceeded.",
		}),
		503: GeocoderUnavailableErrorSchema,
	},
} as const satisfies APIOperationSchema

/**
 * `POST /standardize`: verify and standardize an address string or component dictionary.
 */
export const StandardizeAddressOperation = {
	method: "POST",
	pathname: "/standardize",
	schema: StandardizeAddress,
} as const satisfies APIOperation

export type StandardizeAddressOperation = typeof StandardizeAddressOperation
