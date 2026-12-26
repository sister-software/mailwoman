// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stampedResponseSchema } from "@mailwoman/api-kit/engine-stamp"
import { APIErrorSchema } from "@mailwoman/api-kit/error"
import { type APIOperation, type APIOperationSchema, Ref } from "@mailwoman/api-kit/operation"
import { z } from "zod"

import { MAX_REVERSE_LAYERS, MAX_REVERSE_LIMIT } from "#input-limits"
import { ReverseUnavailableErrorSchema } from "#operations/errors"
import { GeocodingTag } from "#operations/tags"

/**
 * How the deepest returned place was confirmed.
 *
 * `"polygon"` means the coordinate ray-cast inside the place's boundary polygon.
 * `"approximate"` means no polygon confirmed the deepest place, so centroid proximity decided it.
 */
export const ReverseContainmentSchema = z.enum(["polygon", "approximate"]).meta({
	id: "ReverseContainment",
	description:
		"How the deepest returned place was confirmed (`polygon` via boundary check, or `approximate` via centroid fallback).",
})

export type ReverseContainment = z.infer<typeof ReverseContainmentSchema>

/**
 * One administrative place in a reverse-geocoded containment hierarchy.
 */
export const ReversePlaceSchema = z
	.object({
		id: z.number().int(),
		name: z.string(),
		placetype: z.string(),
		country: z.string(),
		lat: z.number(),
		lon: z.number(),
		distanceKm: z.number().nullable(),
	})
	.meta({
		id: "ReversePlace",
		description: "One administrative place in the reverse-geocoded containment hierarchy.",
	})

export type ReversePlace = z.infer<typeof ReversePlaceSchema>

/**
 * The request body of {@link ReverseGeocodeOperation}.
 */
export const ReverseRequestSchema = z
	.object({
		lat: z.number().min(-90).max(90).meta({ description: "Latitude in WGS-84 decimal degrees (`-90` to `90`)." }),
		lon: z.number().min(-180).max(180).meta({ description: "Longitude in WGS-84 decimal degrees (`-180` to `180`)." }),
		layers: z.array(z.string().min(1)).max(MAX_REVERSE_LAYERS).optional().meta({
			description:
				'Restrict the returned hierarchy to these Who\'s On First placetypes, such as `["locality", "region", "country"]`.',
		}),
		limit: z
			.number()
			.int()
			.positive()
			.max(MAX_REVERSE_LIMIT)
			.optional()
			.meta({ description: "Maximum number of hierarchy entries to return, deepest-first." }),
	})
	.meta({ id: "ReverseRequest" })

export type ReverseRequest = z.infer<typeof ReverseRequestSchema>

/**
 * The containing administrative hierarchy for a WGS-84 coordinate, deepest-first.
 */
export const ReverseResponseSchema = z
	.object({
		lat: z.number(),
		lon: z.number(),
		containment: Ref(ReverseContainmentSchema),
		hierarchy: z.array(Ref(ReversePlaceSchema)),
	})
	.meta({
		id: "ReverseResponse",
		description: "The containing administrative hierarchy for a WGS-84 coordinate, deepest-first.",
	})

export type ReverseResponse = z.infer<typeof ReverseResponseSchema>

/**
 * {@link ReverseResponseSchema} with the engine stamp a route attaches.
 */
export const StampedReverseResponseSchema = stampedResponseSchema(ReverseResponseSchema, "StampedReverseResponse")

const ReverseGeocode = {
	operationId: "reverseGeocode",
	summary: "Reverse-geocode a coordinate (JSON body)",
	tags: [GeocodingTag.name],
	body: Ref(ReverseRequestSchema),
	response: {
		200: StampedReverseResponseSchema,
		400: APIErrorSchema.meta({ description: "Invalid or out-of-range coordinate, `layers`, or `limit`." }),
		503: ReverseUnavailableErrorSchema,
	},
} as const satisfies APIOperationSchema

/**
 * `POST /reverse`: resolve a WGS-84 coordinate in a JSON body to its administrative hierarchy.
 */
export const ReverseGeocodeOperation = {
	method: "POST",
	pathname: "/reverse",
	schema: ReverseGeocode,
} as const satisfies APIOperation

export type ReverseGeocodeOperation = typeof ReverseGeocodeOperation
