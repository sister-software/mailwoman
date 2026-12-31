// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Zod schemas, OpenAPI component definitions, conformance URIs, and layer-summary
 * interfaces for Mailwoman's read-only OGC API - DGGS Part 1 surface.
 */

import { z } from "@hono/zod-openapi"
import type { LayerTerms } from "@mailwoman/core/layers/provenance"

import { OGCLinkSchema, OGCLinkTemplateSchema } from "#ogc/schema"

const DGGS_PART_1 = "https://www.opengis.net/spec/ogcapi-dggs-1/1.0/conf"

/**
 * OGC API - DGGS Part 1 conformance classes advertised by Mailwoman's OGC surface.
 *
 * - `core`: landing page `dggrs-list` link, `GET /dggs`, `GET /dggs/{dggrsId}`,
 *   and `GET /dggs/{dggrsId}/zones/{zoneId}`.
 * - `root-dggs`: DGGRS resources served directly from `/dggs` at the API root.
 *
 * @public
 */
export const OGCDGGSConformanceClass = {
	Core: `${DGGS_PART_1}/core`,
	RootDGGS: `${DGGS_PART_1}/root-dggs`,
} as const

/**
 * Union of OGC API - DGGS Part 1 conformance class URIs.
 *
 * @public
 */
export type OGCDGGSConformanceClass = (typeof OGCDGGSConformanceClass)[keyof typeof OGCDGGSConformanceClass]

/**
 * Link relation types emitted by the OGC API - DGGS Part 1 resources.
 *
 * @public
 */
export const OGCDGGSLinkRelation = {
	DGGRSList: "https://www.opengis.net/def/rel/ogc/1.0/dggrs-list",
	DGGRS: "https://www.opengis.net/def/rel/ogc/1.0/dggrs",
	DGGRSDefinition: "https://www.opengis.net/def/rel/ogc/1.0/dggrs-definition",
	ZoneInfo: "https://www.opengis.net/def/rel/ogc/1.0/dggrs-zone-info",
	Dataset: "https://www.opengis.net/def/rel/ogc/1.0/dataset",
	Parent: "https://www.opengis.net/def/rel/ogc/1.0/dggrs-zone-parent",
	Child: "https://www.opengis.net/def/rel/ogc/1.0/dggrs-zone-child",
	DescribedBy: "describedby",
} as const

/**
 * Union of DGGS link relation values.
 *
 * @public
 */
export type OGCDGGSLinkRelation = (typeof OGCDGGSLinkRelation)[keyof typeof OGCDGGSLinkRelation]

/**
 * Identifiers of the Discrete Global Grid Reference Systems served by `/dggs`.
 *
 * @public
 */
export const OGCDGGRSID = {
	H3: "h3",
	SpatialID: "spatial-id-v1.2",
	PlusCodes: "plus-codes",
	DIGIPIN: "digipin",
} as const

/**
 * Union of DGGRS identifiers served by `/dggs`.
 *
 * @public
 */
export type OGCDGGRSID = (typeof OGCDGGRSID)[keyof typeof OGCDGGRSID]

/**
 * Hierarchy semantics reported for a DGGRS and its zones.
 *
 * - `nested`: child cells strictly partition their parent cell geometrically.
 * - `index_lineage`: parent and child links follow native index lineage.
 *   That lineage differs from geometric interior overlap and direct point aggregation.
 * - `single_level`: the DGGRS exposes one fixed resolution.
 *
 * @public
 */
export const DGGSHierarchySemantics = {
	Nested: "nested",
	IndexLineage: "index_lineage",
	SingleLevel: "single_level",
} as const

/**
 * Union of DGGRS hierarchy semantic classifications.
 *
 * @public
 */
export type DGGSHierarchySemantics = (typeof DGGSHierarchySemantics)[keyof typeof DGGSHierarchySemantics]

/**
 * One opened local spatial layer's summary for an H3 zone, paired with its `layer_manifest` terms.
 *
 * @public
 */
export interface DGGSH3LayerSummary {
	/**
	 * Local spatial layer name (`"poi"`, `"flood"`, `"zoning"`, `"soil"`, `"bdc"`, or custom layer).
	 */
	readonly layer: string
	/**
	 * H3 resolution at which the summary was indexed directly, when applicable.
	 */
	readonly resolution?: number
	/**
	 * Key-value summary attributes for this zone (such as direct-indexed point counts or observed classes).
	 */
	readonly summary: Readonly<Record<string, string | number | boolean | null>>
	/**
	 * Provenance terms read from the layer's `layer_manifest` table.
	 */
	readonly manifest: LayerTerms
}

/**
 * Optional reader returning summaries from local spatial layers for an H3 zone.
 *
 * Supports `poi.db`, `flood`, `zoning`, `soil`, and `bdc` layers.
 *
 * @public
 */
export interface DGGSH3LayerSummaryReader {
	/**
	 * Returns summaries from opened local spatial layers for `cell` at `resolution`.
	 */
	summarizeH3Zone(cell: string, resolution: number): Promise<readonly DGGSH3LayerSummary[]>
}

/**
 * Path parameter schema for `/dggs/{dggrsId}`.
 *
 * @public
 */
export const OGCDGGRSPathSchema = z.object({
	dggrsId: z.string().openapi({ param: { name: "dggrsId", in: "path" }, example: "h3" }),
})

/**
 * Path parameter schema for `/dggs/{dggrsId}/zones/{zoneId}`.
 *
 * @public
 */
export const OGCDGGSZonePathSchema = OGCDGGRSPathSchema.extend({
	zoneId: z.string().openapi({
		param: { name: "zoneId", in: "path" },
		example: "87390d509ffffff",
		description:
			"Canonical zone identifier. Slash-delimited Spatial IDs such as `20/0/931389/412906` are percent-encoded as `20%2F0%2F931389%2F412906`.",
	}),
})

/**
 * One resolution or zoom level row in a DGGRS definition.
 *
 * @public
 */
export const OGCDGGRSResolutionSchema = z
	.object({
		level: z.number().int(),
		label: z.string(),
		nominal_horizontal_m: z.number().optional(),
		vertical_height_m: z.number().optional(),
	})
	.openapi("OGCDGGRSResolution")

/**
 * One resolution or zoom level entry in a DGGRS definition.
 *
 * @public
 */
export type OGCDGGRSResolution = z.infer<typeof OGCDGGRSResolutionSchema>

/**
 * Coordinate reference system and axis bounds for one DGGRS.
 *
 * @public
 */
export const OGCDGGRSAxisBoundsSchema = z
	.object({
		crs: z.string(),
		horizontal_bbox: z.array(z.number()),
		vertical_extent_m: z.array(z.number()).optional(),
		vertical_datum: z.string().optional(),
	})
	.openapi("OGCDGGRSAxisBounds")

/**
 * Axis bounds descriptor for one DGGRS.
 *
 * @public
 */
export type OGCDGGRSAxisBounds = z.infer<typeof OGCDGGRSAxisBoundsSchema>

/**
 * Summary entry for one DGGRS inside `GET /dggs`.
 *
 * @public
 */
export const OGCDGGRSSummarySchema = z
	.object({
		id: z.string(),
		title: z.string(),
		description: z.string(),
		spec_version: z.string(),
		dimensions: z.union([z.literal(2), z.literal(3)]),
		uri: z.string(),
		links: z.array(OGCLinkSchema),
	})
	.openapi("OGCDGGRSSummary")

/**
 * Summary entry for one DGGRS inside `GET /dggs`.
 *
 * @public
 */
export type OGCDGGRSSummary = z.infer<typeof OGCDGGRSSummarySchema>

/**
 * Response schema for `GET /dggs`.
 *
 * @public
 */
export const OGCDGGRSListResponseSchema = z
	.object({
		links: z.array(OGCLinkSchema),
		dggrs: z.array(OGCDGGRSSummarySchema),
		notes: z.array(z.string()).optional(),
	})
	.openapi("OGCDGGRSListResponse")

/**
 * Response payload for `GET /dggs`.
 *
 * @public
 */
export type OGCDGGRSListResponse = z.infer<typeof OGCDGGRSListResponseSchema>

/**
 * Full DGGRS description returned by `GET /dggs/{dggrsId}`, aligned with OGC 21-038r1.
 *
 * @public
 */
export const OGCDGGRSDefinitionSchema = OGCDGGRSSummarySchema.extend({
	crs: z.string(),
	minRefinementLevel: z.number().int(),
	maxRefinementLevel: z.number().int(),
	defaultRefinementLevel: z.number().int(),
	hierarchySemantics: z.enum(Object.values(DGGSHierarchySemantics)),
	axisBounds: OGCDGGRSAxisBoundsSchema,
	resolutions: z.array(OGCDGGRSResolutionSchema),
	linkTemplates: z.array(OGCLinkTemplateSchema),
	notes: z.array(z.string()).optional(),
}).openapi("OGCDGGRSDefinition")

/**
 * Full DGGRS description returned by `GET /dggs/{dggrsId}`.
 *
 * @public
 */
export type OGCDGGRSDefinition = z.infer<typeof OGCDGGRSDefinitionSchema>

/**
 * Local spatial layer summary attached to an H3 zone response, with `layer_manifest` provenance links.
 *
 * @public
 */
export const OGCDGGSLayerSummarySchema = z
	.object({
		layer: z.string(),
		resolution: z.number().int().optional(),
		summary: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
		license: z.string().nullable().optional(),
		attribution: z.string().nullable().optional(),
		source: z.string().nullable().optional(),
		links: z.array(OGCLinkSchema),
		notes: z.array(z.string()).optional(),
	})
	.openapi("OGCDGGSLayerSummary")

/**
 * Local spatial layer summary attached to an H3 zone response.
 *
 * @public
 */
export type OGCDGGSLayerSummary = z.infer<typeof OGCDGGSLayerSummarySchema>

const GeoJSONPositionSchema = z.array(z.number())
const GeoJSONLinearRingSchema = z.array(GeoJSONPositionSchema)

/**
 * GeoJSON Polygon geometry representing a DGGRS zone footprint in WGS 84 (`[lon, lat]`).
 *
 * @public
 */
export const OGCDGGSZonePolygonSchema = z
	.object({
		type: z.literal("Polygon"),
		coordinates: z.array(GeoJSONLinearRingSchema),
	})
	.openapi("OGCDGGSZonePolygon")

/**
 * Properties object of one GeoJSON zone feature returned by `GET /dggs/{dggrsId}/zones/{zoneId}`.
 *
 * @public
 */
export const OGCDGGSZonePropertiesSchema = z
	.object({
		dggrs_id: z.string(),
		zone_id: z.string(),
		zoneID: z.string().openapi({
			description: "Canonical zone identifier, per OGC API - DGGS Part 1 (`/rec/core/zone-info`).",
		}),
		system: z.string(),
		spec_version: z.string(),
		resolution: z.number().int(),
		level: z.number().int().openapi({
			description: "Refinement level of the zone, per OGC API - DGGS Part 1 (`/rec/core/zone-info`).",
		}),
		crs: z.string().openapi({
			description: "Coordinate reference system URI for `geometry`, `centroid`, and `bbox`.",
		}),
		center: z.array(z.number()).openapi({
			description: "Zone center in GeoJSON order `[lon, lat]` (2D) or `[lon, lat, altitude_m]` (3D).",
		}),
		centroid: z.array(z.number()).openapi({
			description: "Zone centroid in GeoJSON order `[lon, lat]` (2D) or `[lon, lat, altitude_m]` (3D).",
		}),
		shapeType: z.string().openapi({
			description: "Geometric shape type of the zone (for example, `hexagon`, `pentagon`, `rectangle`, or `prism`).",
		}),
		areaMetersSquare: z.number().optional().openapi({
			description: "Surface area of a 2D zone in square meters. Omitted for 3D volumetric grids.",
		}),
		horizontal_uncertainty_m: z.number(),
		altitude_bounds_m: z.array(z.number()).optional().openapi({
			description: "Vertical altitude bounds `[minAltitudeM, maxAltitudeM]` in meters above the geoid for 3D grids.",
		}),
		hierarchy_semantics: z.enum(Object.values(DGGSHierarchySemantics)),
		parent_zone_id: z.string().nullable(),
		child_count: z.number().int(),
		layer_summaries: z.array(OGCDGGSLayerSummarySchema).optional(),
	})
	.openapi("OGCDGGSZoneProperties")

/**
 * Properties object of one GeoJSON zone feature.
 *
 * @public
 */
export type OGCDGGSZoneProperties = z.infer<typeof OGCDGGSZonePropertiesSchema>

/**
 * GeoJSON Feature returned by `GET /dggs/{dggrsId}/zones/{zoneId}`.
 *
 * @public
 */
export const OGCDGGSZoneFeatureSchema = z
	.object({
		type: z.literal("Feature"),
		id: z.string(),
		bbox: z.array(z.number()),
		geometry: OGCDGGSZonePolygonSchema,
		properties: OGCDGGSZonePropertiesSchema,
		links: z.array(OGCLinkSchema),
	})
	.openapi("OGCDGGSZoneFeature")

/**
 * GeoJSON Feature returned by `GET /dggs/{dggrsId}/zones/{zoneId}`.
 *
 * @public
 */
export type OGCDGGSZoneFeature = z.infer<typeof OGCDGGSZoneFeatureSchema>
