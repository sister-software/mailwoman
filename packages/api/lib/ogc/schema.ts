// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Zod schemas, media types and conformance class URIs for the OGC API surface.
 *
 *   The shapes follow the `landingPage`, `confClasses` and `link` schemas of OGC
 *   API Common Part 1 (OGC 19-072), and the `collections` and `collectionDesc`
 *   schemas of OGC API Common Part 2 (OGC 20-024).
 *   The `/search` response follows PDOK's Location API, for which OGC publishes no schema.
 *
 *   Each schema is registered as a component, so the API definition references it by name.
 */

import { z } from "@hono/zod-openapi"
import { BBoxSchema, featureCollectionSchema, featureSchema } from "@mailwoman/api-kit/geo"
import {
	AddressPlacementSchema,
	AddressPositionSchema,
	GeocodeProfileSchema,
	GeocodeResultKindSchema,
} from "@mailwoman/core/geocode"
import { ADDRESS_POSITION_PREFERENCES } from "@mailwoman/core/resolver"

import { OGCCollectionID } from "#ogc/collections"

/**
 * The media types this surface serves, keyed by their role.
 */
export const OGCMediaType = {
	JSON: "application/json",
	GeoJSON: "application/geo+json",
	HTML: "text/html",
	OpenAPI30: "application/vnd.oai.openapi+json;version=3.0",
} as const

export type OGCMediaType = (typeof OGCMediaType)[keyof typeof OGCMediaType]

/**
 * The values the `f` query parameter accepts on every resource.
 */
export const OGCFormat = {
	JSON: "json",
	HTML: "html",
} as const

export type OGCFormat = (typeof OGCFormat)[keyof typeof OGCFormat]

/**
 * The link relations the landing page emits.
 *
 * OGC API Common identifies the conformance relation by URI.
 * PDOK's Location API emits both the URI and the short name, and the landing page does the same.
 */
export const OGCLinkRelation = {
	Self: "self",
	Alternate: "alternate",
	ServiceDesc: "service-desc",
	ServiceDoc: "service-doc",
	Conformance: "conformance",
	OGCConformance: "http://www.opengis.net/def/rel/ogc/1.0/conformance",
	Data: "data",
	OGCData: "http://www.opengis.net/def/rel/ogc/1.0/data",
	Search: "search",
	Items: "items",
	Next: "next",
	Collection: "collection",
	License: "license",
	Via: "via",
} as const

export type OGCLinkRelation = (typeof OGCLinkRelation)[keyof typeof OGCLinkRelation]

const COMMON_PART_1 = "http://www.opengis.net/spec/ogcapi-common-1/1.0/conf"

const COMMON_PART_2 = "https://www.opengis.net/spec/ogcapi-common-2/1.0/conf"

const FEATURES_PART_1 = "http://www.opengis.net/spec/ogcapi-features-1/1.0/conf"

/**
 * The OGC API conformance classes this surface implements.
 *
 * Each one is declared only because a route serves what its requirements ask for:
 *
 * - `core`: HTTP 1.1, and a 400 for an unknown query parameter or an invalid `f` value.
 * - `landing-page`: `GET /` with API definition and conformance links, `GET /conformance`, `GET /api`.
 * - `json`: the landing page, conformance declaration and collections as `application/json`.
 * - `html`: the same resources as HTML5 carrying every link as an `<a>`.
 * - `oas30`: an OpenAPI 3.0 document as `service-desc` and its HTML form as `service-doc`.
 * - `collections` (Common Part 2): `GET /collections` linked from the landing page as `data`,
 *   `GET /collections/{collectionId}` for every listed id, each with `self` and `alternate` links.
 * - `json` (Common Part 2): `/collections` and `/collections/{collectionId}` as `application/json`.
 * - `html` (Common Part 2): `/collections` and `/collections/{collectionId}` as HTML5,
 *   carrying every link as an `<a>`.
 * - Features Part 1 `core`: `GET /collections/{collectionId}/items` with `limit`,
 *   `bbox` and `datetime`, and `GET /collections/{collectionId}/items/{featureId}`,
 *   for each collection whose description lists an `items` link.
 * - Features Part 1 `geojson`: both items resources as `application/geo+json`.
 * - Features Part 1 `html`: both items resources as HTML5, every link an `<a>`.
 * - Features Part 1 `oas30`: the OpenAPI 3.0 definition declares both items resources and their parameters.
 */
export const OGCConformanceClass = {
	Core: `${COMMON_PART_1}/core`,
	LandingPage: `${COMMON_PART_1}/landing-page`,
	JSON: `${COMMON_PART_1}/json`,
	HTML: `${COMMON_PART_1}/html`,
	OAS30: `${COMMON_PART_1}/oas30`,
	Collections: `${COMMON_PART_2}/collections`,
	CollectionsJSON: `${COMMON_PART_2}/json`,
	CollectionsHTML: `${COMMON_PART_2}/html`,
	FeaturesCore: `${FEATURES_PART_1}/core`,
	FeaturesGeoJSON: `${FEATURES_PART_1}/geojson`,
	FeaturesHTML: `${FEATURES_PART_1}/html`,
	FeaturesOAS30: `${FEATURES_PART_1}/oas30`,
} as const

export type OGCConformanceClass = (typeof OGCConformanceClass)[keyof typeof OGCConformanceClass]

/**
 * A link object from OGC API Common's `link.yaml`.
 */
export const OGCLinkSchema = z
	.object({
		href: z.string(),
		rel: z.string(),
		type: z.string().optional(),
		title: z.string().optional(),
	})
	.openapi("OGCLink")

export type OGCLink = z.infer<typeof OGCLinkSchema>

/**
 * A URI template link object from OGC API Common / DGGS (`linkTemplate.yaml`).
 */
export const OGCLinkTemplateSchema = z
	.object({
		uriTemplate: z.string(),
		rel: z.string(),
		type: z.string().optional(),
		title: z.string().optional(),
	})
	.openapi("OGCLinkTemplate")

export type OGCLinkTemplate = z.infer<typeof OGCLinkTemplateSchema>

/**
 * The landing page from OGC API Common's `landingPage.yaml`.
 */
export const OGCLandingPageSchema = z
	.object({
		title: z.string(),
		description: z.string(),
		links: z.array(OGCLinkSchema),
	})
	.openapi("OGCLandingPage")

export type OGCLandingPage = z.infer<typeof OGCLandingPageSchema>

/**
 * The conformance declaration from OGC API Common's `confClasses.yaml`.
 */
export const OGCConformanceSchema = z
	.object({
		conformsTo: z.array(z.string()),
		links: z.array(OGCLinkSchema).optional(),
	})
	.openapi("OGCConformance")

export type OGCConformance = z.infer<typeof OGCConformanceSchema>

/**
 * The CRS84 coordinate reference system: WGS 84 longitude and latitude, in that order.
 */
export const OGC_CRS84 = "http://www.opengis.net/def/crs/OGC/1.3/CRS84"

/**
 * A collection's extent, from OGC API Features Part 1's `extent.yaml`.
 */
export const OGCExtentSchema = z
	.object({
		spatial: z.object({
			bbox: z.array(BBoxSchema),
			crs: z.literal(OGC_CRS84),
		}),
	})
	.openapi("OGCExtent")

export type OGCExtent = z.infer<typeof OGCExtentSchema>

const formatParameter = z.enum([OGCFormat.JSON, OGCFormat.HTML]).optional().openapi({
	description: "The response encoding. Without it the `Accept` header decides, and JSON is the default.",
})

/**
 * The query every resource accepts.
 *
 * The object is strict because OGC API Common's core class answers 400 to a query
 * parameter the API definition doesn't name.
 */
export const OGCFormatQuerySchema = z.object({ f: formatParameter }).strict()

/**
 * One collection description, from OGC API Common Part 2's `collectionDesc.yaml`.
 *
 * `id` and `links` are the two members the schema requires.
 * A collection that serves `/collections/{collectionId}/items` adds `itemType`,
 * the `items` link and the `extent` OGC API Features Part 1 describes.
 * Another collection omits all three.
 */
export const OGCCollectionSchema = z
	.object({
		id: z.string(),
		title: z.string(),
		description: z.string(),
		links: z.array(OGCLinkSchema),
		attribution: z.string().optional().openapi({
			description:
				"A short credit for the data, present when a layer's license requires attribution. OGC API Common Part 2 defines the member.",
		}),
		itemType: z.literal("feature").optional(),
		extent: OGCExtentSchema.optional(),
		geometryDimension: z.literal(0).openapi({ description: "Every feature in the collection is a point." }),
		version: z.number().int().openapi({
			description: "The collection version, the value `/search` takes in `<collectionId>[version]`, as on PDOK.",
		}),
	})
	.openapi("OGCCollection")

export type OGCCollection = z.infer<typeof OGCCollectionSchema>

/**
 * The collections list, from OGC API Common Part 2's `collections.yaml`.
 */
export const OGCCollectionsSchema = z
	.object({
		links: z.array(OGCLinkSchema),
		collections: z.array(OGCCollectionSchema),
	})
	.openapi("OGCCollections")

export type OGCCollections = z.infer<typeof OGCCollectionsSchema>

/**
 * The path parameter of `/collections/{collectionId}`.
 */
export const OGCCollectionPathSchema = z.object({
	collectionId: z.string().openapi({ param: { name: "collectionId", in: "path" }, example: "addresses" }),
})

/**
 * Structured ISO 19160-1 aligned address components present on a `/search` match.
 *
 * Only components present in the parsed input or resolved record appear.
 * Absent components are omitted rather than populated with empty strings or null.
 *
 * @public
 */
export const OGCSearchComponentsSchema = z
	.object({
		house_number: z.string().optional().openapi({
			description: "ISO 19160-1 address number (building or plot number).",
		}),
		street: z.string().optional().openapi({
			description: "ISO 19160-1 thoroughfare name.",
		}),
		unit: z.string().optional().openapi({
			description: "ISO 19160-1 sub-address unit, suite, floor, or apartment identifier.",
		}),
		building_name: z.string().optional().openapi({
			description: "ISO 19160-1 building name.",
		}),
		building_number: z.string().optional().openapi({
			description: "ISO 19160-1 building number.",
		}),
		venue: z.string().optional().openapi({
			description: "Named venue, landmark, or addressable point of interest.",
		}),
		po_box: z.string().optional().openapi({
			description: "ISO 19160-1 postal delivery point (post office box).",
		}),
		dependent_locality: z.string().optional().openapi({
			description: "ISO 19160-1 dependent locality, neighborhood, or village.",
		}),
		locality: z.string().optional().openapi({
			description: "ISO 19160-1 locality, city, or town.",
		}),
		subregion: z.string().optional().openapi({
			description: "ISO 19160-1 secondary administrative area, such as a county or district.",
		}),
		region: z.string().optional().openapi({
			description: "ISO 19160-1 primary administrative area, such as a state, province, or region.",
		}),
		postcode: z.string().optional().openapi({
			description: "ISO 19160-1 postcode or postal routing code.",
		}),
		country_code: z.string().optional().openapi({
			description: "ISO 3166-1 alpha-2 uppercase country code.",
		}),
	})
	.openapi("OGCSearchComponents")

/**
 * Structured ISO 19160-1 aligned address components on a `/search` feature.
 *
 * @public
 */
export type OGCSearchComponents = z.infer<typeof OGCSearchComponentsSchema>

/**
 * ISO 19160-4 / UPU S42 delivery-point address elements keyed by `U40.*` element code.
 *
 * Present only when requested via `include_iso19160_4=true` or the projection option `includeISO19160Part4`.
 *
 * @public
 */
export const OGCISO19160Part4Schema = z.record(z.string(), z.string()).openapi("OGCISO19160Part4Elements", {
	description:
		"ISO 19160-4 / UPU S42 delivery-point address elements keyed by `U40.*` code, with per-country crosswalk overrides applied when a country code is present.",
})

/**
 * The properties of one `/search` feature.
 */
export const OGCSearchPropertiesSchema = z
	.object({
		display_name: z.string().openapi({ description: "A one-line label for the matched place or address." }),
		score: z.number().nullable().openapi({
			description:
				"The engine's ranking score for the match, larger ranking higher. Scores compare candidates for one part of the input and have no unit across collections. Null when the engine measured none.",
		}),
		score_unmeasured: z.string().optional().openapi({
			description: "Why `score` is null. Absent when `score` holds a value.",
		}),
		collection_id: z.enum(Object.values(OGCCollectionID)).openapi({
			description:
				"The collection the feature belongs to (`addresses`, `streets`, `venues`, `postcodes`, `places`, `plus-codes`, `digipin`, or `spatial-id`).",
		}),
		kind: GeocodeResultKindSchema.optional().openapi({
			description:
				"Whether the feature identifies an addressable object (`address`) or a spatial grid or coordinate reference (`grid_reference`).",
		}),
		place_id: z.string().optional().openapi({
			description:
				"The gazetteer place ID of a place or postcode, such as `wof:85975673`. Absent for an address, a street, a venue, a plus code, a DIGIPIN, a Spatial ID, or a place the gazetteer gave no ID.",
		}),
		placetype: z.string().optional().openapi({
			description:
				"The gazetteer placetype of a place or postcode, such as `locality`, `localadmin` or `postalcode`. Absent for an address, a street, a venue, a plus code, a DIGIPIN, or a Spatial ID.",
		}),
		href: z.string().optional().openapi({
			description:
				"The URL of the same place at `/collections/{collectionId}/items/{featureId}`, as on PDOK. Absent when the collection serves no items or holds no item for the place.",
		}),
		source_record_id: z.string().optional().openapi({
			description:
				"Publisher canonical record identifier for an address match, such as an Ordnance Survey `UPRN` or a customer record ID. Absent when the answering address-point layer records none.",
		}),
		external_ids: z.record(z.string(), z.string()).optional().openapi({
			description:
				"Structured publisher external identifiers for an address match, such as `uprn`, `usrn`, and `toid`. Absent when the answering address-point layer records none.",
		}),
		source: z.string().optional().openapi({
			description:
				"The data source that supplied the coordinate, such as `OS Places API (DPA)`, `os-addressbase:gb`, or `openstreetmap:fr`. Absent when the engine recorded no coordinate source.",
		}),
		license: z.string().optional().openapi({
			description:
				"License identifier for the match's source data, such as `LicenseRef-OrdnanceSurvey-Customer` or `ODbL-1.0`. Absent when the engine recorded no per-feature license.",
		}),
		attribution: z.string().optional().openapi({
			description: "Attribution credit required for the match's source data. Absent when the source requires none.",
		}),
		placement: AddressPlacementSchema.optional().openapi({
			description:
				"Normalized coordinate placement class (`entrance`, `rooftop`, `parcel`, `access`, `unknown`). Absent when unrecorded.",
		}),
		source_snapshot_date: z.string().optional().openapi({
			description:
				"Input dataset snapshot date (`YYYY-MM-DD`) read from `layer_manifest.source_snapshot_date`. Absent when unrecorded.",
		}),
		components: OGCSearchComponentsSchema.optional().openapi({
			description:
				"Structured ISO 19160-1 aligned address components present on the match. Absent when no structured component was parsed or resolved.",
		}),
		iso19160_4: OGCISO19160Part4Schema.optional().openapi({
			description:
				"ISO 19160-4 / UPU S42 `U40.*` delivery-point elements derived from the structured components. Present only when `include_iso19160_4=true` is requested.",
		}),
		positions: z.array(AddressPositionSchema).optional().openapi({
			description:
				"Ranked address-point candidate coordinates, present only when `include_positions=true` is requested.",
		}),
		altitude_bounds_m: z.tuple([z.number(), z.number()]).optional().openapi({
			description:
				"Vertical altitude interval `[minAltitudeM, maxAltitudeM]` in meters above the geoid for 3D volumetric tiers such as `spatial-id`. Absent on 2D matches.",
		}),
	})
	.openapi("OGCSearchProperties")

export type OGCSearchProperties = z.infer<typeof OGCSearchPropertiesSchema>

/**
 * A GeoJSON Point geometry carrying 2D `[lon, lat]` or 3D `[lon, lat, altitude_m]`
 * coordinates (RFC 7946 section 3.1.1).
 */
export const OGCSearchPointGeometrySchema = z
	.object({
		type: z.literal("Point"),
		coordinates: z.union([z.tuple([z.number(), z.number()]), z.tuple([z.number(), z.number(), z.number()])]),
	})
	.openapi("OGCSearchPointGeometry")

/**
 * One `/search` feature, a 2D or 3D GeoJSON point.
 */
export const OGCSearchFeatureSchema = z
	.object({
		type: z.literal("Feature"),
		geometry: OGCSearchPointGeometrySchema,
		properties: OGCSearchPropertiesSchema,
	})
	.openapi("OGCSearchFeature")

export type OGCSearchFeature = z.infer<typeof OGCSearchFeatureSchema>

/**
 * The `/search` response: a GeoJSON FeatureCollection with the members PDOK's Location API adds.
 */
export const OGCSearchResponseSchema = featureCollectionSchema(OGCSearchFeatureSchema)
	.extend({
		timeStamp: z.string().openapi({ description: "When the response was generated, as an RFC 3339 UTC timestamp." }),
		links: z.array(OGCLinkSchema),
		numberReturned: z.number().int(),
	})
	.openapi("OGCSearchResponse")

export type OGCSearchResponse = z.infer<typeof OGCSearchResponseSchema>

/**
 * The query name that selects a collection for `/search`, in PDOK's form, such as `addresses[version]`.
 */
export function collectionVersionParameter(collectionID: string): string {
	return `${collectionID}[version]`
}

/**
 * The query name that weights a collection for `/search`, in PDOK's form, such as `addresses[relevance]`.
 */
export function collectionRelevanceParameter(collectionID: string): string {
	return `${collectionID}[relevance]`
}

/**
 * The number of `/search` features returned when the request omits `limit`.
 */
export const OGC_SEARCH_DEFAULT_LIMIT = 10

/**
 * The largest `limit` `/search` accepts.
 */
export const OGC_SEARCH_MAX_LIMIT = 50

/**
 * The version every collection reports, and the only value `<collectionId>[version]` accepts.
 */
export const OGC_COLLECTION_VERSION = 1

/**
 * The `/search` query for a service whose collections are `collectionIDs`.
 *
 * The object is strict, as on every resource, and declares each collection's two parameters.
 * A parameter for a collection the service doesn't hold is therefore unknown and answers 400.
 */
export function searchQuerySchema(collectionIDs: readonly string[]) {
	const perCollection: Record<string, z.ZodOptional<z.ZodString>> = {}

	for (const id of collectionIDs) {
		perCollection[collectionVersionParameter(id)] = z
			.string()
			.optional()
			.openapi({
				description: `Restrict the search to the \`${id}\` collection, with any other collection named the same way. The value is the collection version, \`${OGC_COLLECTION_VERSION}\`.`,
			})

		perCollection[collectionRelevanceParameter(id)] = z.string().optional().openapi({
			description: `A number from 0 to 1, accepted for PDOK clients. It doesn't change the ranking, because the engine's scores don't compare across collections.`,
		})
	}

	return z
		.object({
			q: z.string().optional().openapi({ description: "The address or place to search for. Required." }),
			limit: z
				.string()
				.optional()
				.openapi({
					type: "integer",
					description: `The most features to return, from 1 to ${OGC_SEARCH_MAX_LIMIT}. The default is ${OGC_SEARCH_DEFAULT_LIMIT}.`,
				}),
			bbox: z.string().optional().openapi({
				description:
					"Keep only features inside the box `minLon,minLat,maxLon,maxLat`, in WGS 84 longitude and latitude.",
			}),
			include_positions: z.string().optional().openapi({
				description:
					"Set to `true` to include ranked address-point `positions` candidates on matching address features.",
			}),
			include_iso19160_4: z.string().optional().openapi({
				description:
					"Set to `true` to include ISO 19160-4 / UPU S42 `U40.*` delivery-point elements (`iso19160_4`) on matching features.",
			}),
			position_preference: z.enum(ADDRESS_POSITION_PREFERENCES).optional().openapi({
				description:
					"Preferred address-point placement class (`entrance`, `rooftop`, `parcel`, `access`) when multiple candidates share one key.",
			}),
			profile: GeocodeProfileSchema.optional().openapi({
				description:
					"Geocoding response profile: `functional` (default) allows spatial grid references (`plus-codes`, `digipin`, `spatial-id`); `legal` admits addressable objects only and withholds bare grid references.",
			}),
			f: formatParameter,
			...perCollection,
		})
		.strict()
}

/**
 * The number of items `/collections/{collectionId}/items` returns when the request omits `limit`.
 */
export const OGC_ITEMS_DEFAULT_LIMIT = 10

/**
 * The most items one `/collections/{collectionId}/items` page returns.
 *
 * A larger `limit` is served as this one, because OGC API Features Part 1 requires
 * a `limit` above the maximum to succeed rather than fail.
 */
export const OGC_ITEMS_MAX_LIMIT = 1000

/**
 * The properties of one item.
 */
export const OGCItemPropertiesSchema = z
	.object({
		name: z.string().openapi({ description: "The place's name, as the gazetteer records it." }),
		placetype: z.string().openapi({ description: "The gazetteer placetype, such as `locality` or `region`." }),
		country_code: z.string().nullable().openapi({
			description: "The ISO 3166-1 alpha-2 country code the gazetteer records, or null when it records none.",
		}),
		display_name: z.string().openapi({
			description:
				"The place's name, then its ancestors, most specific first, then its country, as `/search` labels it.",
		}),
	})
	.openapi("OGCItemProperties")

export type OGCItemProperties = z.infer<typeof OGCItemPropertiesSchema>

/**
 * One item, a GeoJSON point feature with its gazetteer place ID as `id`.
 */
export const OGCItemFeatureSchema = featureSchema(OGCItemPropertiesSchema)
	.extend({
		id: z.string().openapi({ description: "The gazetteer place ID, such as `wof:85975673`, as `/search` reports it." }),
		links: z.array(OGCLinkSchema).optional(),
	})
	.openapi("OGCItemFeature")

export type OGCItemFeature = z.infer<typeof OGCItemFeatureSchema>

/**
 * One page of items: a GeoJSON FeatureCollection with the members OGC API Features Part 1 adds.
 *
 * `numberMatched` is omitted, as the standard permits, because counting a box's places costs a scan.
 */
export const OGCItemsResponseSchema = featureCollectionSchema(OGCItemFeatureSchema)
	.extend({
		timeStamp: z.string().openapi({ description: "When the response was generated, as an RFC 3339 UTC timestamp." }),
		links: z.array(OGCLinkSchema),
		numberReturned: z.number().int(),
	})
	.openapi("OGCItemsResponse")

export type OGCItemsResponse = z.infer<typeof OGCItemsResponseSchema>

/**
 * The path parameters of `/collections/{collectionId}/items/{featureId}`.
 */
export const OGCItemPathSchema = OGCCollectionPathSchema.extend({
	featureId: z.string().openapi({ param: { name: "featureId", in: "path" }, example: "wof:101751893" }),
})

/**
 * The query of `/collections/{collectionId}/items`.
 *
 * The parameter definitions follow OGC API Features Part 1, Requirements 21, 23 and 25,
 * including the `form` style without `explode` that a client reads from the API definition.
 * The values arrive as strings, and the route parses them.
 */
export const OGCItemsQuerySchema = z
	.object({
		limit: z
			.string()
			.optional()
			.openapi({
				param: { style: "form", explode: false },
				type: "integer",
				minimum: 1,
				maximum: OGC_ITEMS_MAX_LIMIT,
				default: OGC_ITEMS_DEFAULT_LIMIT,
				description: `The most features to return. The default is ${OGC_ITEMS_DEFAULT_LIMIT}, and a larger value than ${OGC_ITEMS_MAX_LIMIT} returns ${OGC_ITEMS_MAX_LIMIT}.`,
			}),
		bbox: z
			.string()
			.optional()
			.openapi({
				param: { style: "form", explode: false },
				type: "array",
				minItems: 4,
				maxItems: 6,
				items: { type: "number" },
				description:
					"Keep only features whose point lies inside the box: `minLon,minLat,maxLon,maxLat` in WGS 84 longitude and latitude, or six numbers with a minimum and maximum height after each latitude. The features have no height, so the height bounds select nothing out. A minimum longitude above the maximum crosses the antimeridian.",
			}),
		datetime: z
			.string()
			.optional()
			.openapi({
				param: { style: "form", explode: false },
				description:
					"An RFC 3339 date-time, or an interval of two separated by `/` with `..` or an empty string for an open end. The places carry no time, so every valid value matches every place, as OGC API Features Part 1 requires for features without a temporal geometry.",
			}),
		after: z.string().optional().openapi({
			description:
				"Start after the item with this WOF id. The `next` link sets it, and a client follows that link rather than building the value.",
		}),
		f: formatParameter,
	})
	.strict()
