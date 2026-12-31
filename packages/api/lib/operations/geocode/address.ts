// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stampedResponseSchema } from "@mailwoman/api-kit/engine-stamp"
import { APIErrorSchema } from "@mailwoman/api-kit/error"
import { type APIOperation, type APIOperationSchema, Ref } from "@mailwoman/api-kit/operation"
import { DataAttributionSchema } from "@mailwoman/api-kit/osm"
import { POSTAL_STANDARDS } from "@mailwoman/codex/address/standardize"
import { AddressTreeSchema } from "@mailwoman/core/decoder"
import {
	AddressPositionPreferenceSchema,
	GeocodeProfile,
	GeocodeProfileSchema,
	GeocodeResultSchema,
} from "@mailwoman/core/geocode"
import { InputModeSelectionSchema } from "@mailwoman/core/pipeline"
import { z } from "zod"

import { MAX_ADDRESS_LENGTH, MAX_BIAS_POINTS } from "#input-limits"
import { GeocoderUnavailableErrorSchema } from "#operations/errors"
import { GeocodingTag } from "#operations/tags"
import { SupportTargetSchema } from "#support"

/**
 * A point the resolver prefers candidates near, such as the center of the map a person is looking at.
 */
export const GeocodeBiasPointSchema = z
	.object({
		lat: z.number().min(-90).max(90),
		lon: z.number().min(-180).max(180),
		/**
		 * How strongly this point pulls, relative to the request's other points.
		 *
		 * @defaultValue 1
		 */
		weight: z.number().positive().max(1).optional(),
	})
	.meta({ id: "GeocodeBiasPoint", description: "A point the resolver prefers candidates near." })

export type GeocodeBiasPoint = z.infer<typeof GeocodeBiasPointSchema>

/**
 * A place that scopes every lookup of a request, such as the borough or country the caller already knows.
 */
export const GeocodeParentSchema = z
	.object({
		/**
		 * The Who's On First id of the parent place.
		 */
		id: z.number().int().positive(),
		/**
		 * How the parent acts.
		 *
		 * `hard` keeps only places whose lineage agrees with the parent: places inside it,
		 * the parent and its ancestors.
		 * `soft` ranks the places inside it first and prefers its country,
		 * so a much larger place elsewhere can still answer.
		 */
		scope: z.enum(["hard", "soft"]).default("hard"),
	})
	.meta({ id: "GeocodeParent", description: "A place that scopes every lookup of the request." })

export type GeocodeParent = z.infer<typeof GeocodeParentSchema>

/**
 * The request body of {@link GeocodeAddressOperation}.
 */
export const GeocodeRequestSchema = z
	.object({
		address: z.string().max(MAX_ADDRESS_LENGTH),
		input_mode: InputModeSelectionSchema.default("auto"),
		/**
		 * Points the resolver prefers candidates near, such as a map viewport's center and the device location.
		 *
		 * Bias reorders candidates of comparable rank.
		 * It doesn't move a coordinate or add a candidate.
		 */
		bias: z.array(Ref(GeocodeBiasPointSchema)).max(MAX_BIAS_POINTS).default([]),
		/**
		 * A place that scopes every lookup, or null for none.
		 *
		 * A hard parent's excluded places are listed in `candidates` with `outsideScope`.
		 * An id the gazetteer doesn't hold fails the request.
		 */
		parent: Ref(GeocodeParentSchema).nullable().default(null),
		/**
		 * Whether the response includes the decoded address tree, the tree `POST /parse` returns.
		 *
		 * A caller that renders spans and confidences sets it and sends one request instead of two.
		 */
		include_tree: z.boolean().default(false),
		/**
		 * The reading the caller expects, an outcome kind such as `natural.mountain`.
		 *
		 * It orders the candidates that satisfy it first and removes none.
		 * When the text decided another answer, the response lists the `outcome_hint_unsatisfied` advisory.
		 */
		outcome_hint: z.string().optional(),
		/**
		 * The outcome kinds the caller admits.
		 *
		 * A place is admissible when it satisfies one of them, and a filter that admits zero
		 * places answers zero places with the `outcome_filter_empty` advisory.
		 * An id outside the vocabulary, or a hint the filter excludes, fails the request.
		 */
		outcome_filter: z.array(z.string()).optional(),
		/**
		 * Whether to include ranked address-point `positions` candidates on the response.
		 */
		include_positions: z.boolean().default(false),
		/**
		 * Preferred address-point placement class (`entrance`, `rooftop`, `parcel`, `access`)
		 * when multiple candidate positions share one key.
		 */
		position_preference: AddressPositionPreferenceSchema.optional(),
		/**
		 * Response profile: `functional` (default) resolves spatial grid references.
		 *
		 * Under `legal`, bare spatial grid references withhold coordinates.
		 */
		profile: GeocodeProfileSchema.default(GeocodeProfile.Functional),
		/**
		 * Opt-in flag enabling OpenStreetMap-assisted field standardization.
		 *
		 * Defaults to `false`, is refused under `MAILWOMAN_DATA_POLICY=no-share-alike`
		 * and `MAILWOMAN_DATA_POLICY=strict`, and is excluded from default `POST /batch`.
		 */
		allow_osm_standardization: z.boolean().default(false),
		/**
		 * Attach the additive `standardized` projection with canonical register fields,
		 * postal formatting, provenance, and field corrections onto the response.
		 *
		 * Defaults to `false` so single-hit lookups perform zero `detail.db` reads.
		 */
		include_standardized: z.boolean().default(false),
		/**
		 * Postal standardization profile (`national`, `usps-pub28`, `afnor-nf-z-10-011`, `din-5008`, `upu-s42`)
		 * applied when `include_standardized` is true.
		 */
		postal_standard: z.enum(POSTAL_STANDARDS).optional(),
		/**
		 * Attach a router-neutral `access_hint` derived from placement positions and street metadata.
		 */
		include_access_hint: z.boolean().default(false),
		/**
		 * Optional router dialect (`valhalla`, `graphhopper`, or `osrm`) for `access_hint.router_payload`.
		 */
		access_hint_router: z.enum(["valhalla", "graphhopper", "osrm"]).optional(),
	})
	.meta({ id: "GeocodeRequest" })

export type GeocodeRequest = z.infer<typeof GeocodeRequestSchema>

/**
 * Router-neutral access-point handoff projection derived when `include_access_hint` is true.
 */
export const RoutableAccessHintSchema = z
	.object({
		routablePoint: z.object({ lat: z.number(), lon: z.number() }),
		displayPoint: z.object({ lat: z.number(), lon: z.number() }),
		approachStreet: z.string().nullable(),
		sideOfStreet: z.enum(["left", "right", "either"]),
		accessKind: z.enum(["curb", "entrance", "dock", "terminal", "rooftop_fallback"]),
		provenance: z.string(),
		router_payload: z.record(z.string(), z.unknown()).optional(),
	})
	.meta({
		id: "RoutableAccessHint",
		description: "Router-neutral access-point projection derived from placement positions and street metadata.",
	})

export type RoutableAccessHintResponse = z.infer<typeof RoutableAccessHintSchema>

/**
 * The response body of {@link GeocodeAddressOperation}: one geocoded address,
 * with its decoded tree when the request asked for it.
 */
export const GeocodeResponseSchema = GeocodeResultSchema.extend({
	/**
	 * The decoded address tree the coordinate was resolved from.
	 *
	 * It is null unless the request set `include_tree`.
	 */
	tree: Ref(AddressTreeSchema).nullable(),
	/**
	 * The support target the query falls inside, matched on the resolved country and the query's script.
	 *
	 * It is null when no target covers the query, such as a country Mailwoman lists
	 * no target for or text in a script no target names.
	 * A null value places the result outside tested support targets, and the result may still be right.
	 */
	support: Ref(SupportTargetSchema).nullable(),
	/**
	 * Third-party attribution attached when the coordinate or its corroboration uses
	 * an attribution-required source, such as OpenStreetMap.
	 */
	attribution: Ref(DataAttributionSchema).optional(),
	/**
	 * Optional router-neutral access-point hint attached only when `include_access_hint` is true.
	 */
	access_hint: Ref(RoutableAccessHintSchema).nullable().optional(),
}).meta({
	id: "GeocodeResponse",
	description: "One geocoded address, with its decoded tree when the request asked for it.",
})

export type GeocodeResponse = z.infer<typeof GeocodeResponseSchema>

/**
 * The geocode an engine returns: the response before the route matches its support promise.
 */
export type EngineGeocodeResponse = Omit<GeocodeResponse, "support" | "attribution" | "access_hint">

/**
 * {@link GeocodeResponseSchema} with the engine stamp a route attaches.
 */
export const StampedGeocodeResponseSchema = stampedResponseSchema(GeocodeResponseSchema, "StampedGeocodeResponse")

const GeocodeAddress = {
	operationId: "geocodeAddress",
	summary: "Geocode an address to coordinates",
	tags: [GeocodingTag.name],
	body: Ref(GeocodeRequestSchema),
	response: {
		200: StampedGeocodeResponseSchema,
		400: APIErrorSchema.meta({
			description: "`address` is required, or the request's outcome fields were refused.",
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
 * `POST /geocode`: geocode one address.
 */
export const GeocodeAddressOperation = {
	method: "POST",
	pathname: "/geocode",
	schema: GeocodeAddress,
} as const satisfies APIOperation

export type GeocodeAddressOperation = typeof GeocodeAddressOperation
