// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { APIErrorSchema } from "@mailwoman/api-kit/error"
import type { APIOperation, APIOperationSchema } from "@mailwoman/api-kit/operation"
import { z } from "zod"

import { ReverseUnavailableErrorSchema } from "#operations/errors"
import { StampedReverseResponseSchema } from "#operations/reverse/point"
import { GeocodingTag } from "#operations/tags"

/**
 * The query string of {@link ReverseGeocodeQueryOperation}.
 */
export const ReverseQuerySchema = z.object({
	lat: z.string().optional().meta({ description: "Latitude in WGS-84 decimal degrees (`-90` to `90`)." }),
	lon: z.string().optional().meta({ description: "Longitude in WGS-84 decimal degrees (`-180` to `180`)." }),
	layers: z.string().optional().meta({
		description: "Comma-separated layers (`admin`, `poi`, or WOF placetypes such as `locality,region,country`).",
	}),
	limit: z
		.string()
		.optional()
		.meta({ description: "Maximum number of hierarchy entries or POI hits to return (`1` to `64`)." }),
	radius: z
		.string()
		.optional()
		.meta({ description: "Search radius in meters for nearest-POI reverse lookups (`1` to `5000`)." }),
})

const ReverseGeocodeQuery = {
	operationId: "reverseGeocodeQuery",
	summary: "Reverse-geocode a coordinate (query string)",
	tags: [GeocodingTag.name],
	querystring: ReverseQuerySchema,
	response: {
		200: StampedReverseResponseSchema,
		400: APIErrorSchema.meta({
			description: "Missing or out-of-range `lat`/`lon`, or invalid `layers`/`limit`/`radius`.",
		}),
		403: APIErrorSchema.meta({ description: "Active `MAILWOMAN_DATA_POLICY` refuses the requested layer." }),
		429: APIErrorSchema.meta({ description: "OpenStreetMap per-key rate limit or daily quota exceeded." }),
		503: ReverseUnavailableErrorSchema,
	},
} as const satisfies APIOperationSchema

/**
 * `GET /reverse`: resolve a WGS-84 coordinate in the query string to its administrative hierarchy.
 */
export const ReverseGeocodeQueryOperation = {
	method: "GET",
	pathname: "/reverse",
	schema: ReverseGeocodeQuery,
} as const satisfies APIOperation

export type ReverseGeocodeQueryOperation = typeof ReverseGeocodeQueryOperation
