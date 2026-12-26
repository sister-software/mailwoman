// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Read-only OGC API - DGGS Part 1 route handlers (`/dggs`,
 * `/dggs/{dggrsId}`, and `/dggs/{dggrsId}/zones/{zoneId}`).
 */

import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi"
import { APIErrorSchema, errorResponse } from "@mailwoman/api-kit/error"
import { type LayerTerms, ProvenanceLinkKind, resolveLayerTerms } from "@mailwoman/core/layers/provenance"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { gazetteerSourceLocation } from "@mailwoman/resolver-wof-sqlite/build/sources"

import {
	KR_GRID3D_DEFERRED_NOTE,
	KR_GRID3D_DGGRS_ID,
	lookupDGGRS,
	OGC_DGGRS_LIST,
	type OGCDGGRSCatalogEntry,
} from "#ogc/dggs/catalog"
import { dggsListHTML, dggrsDefinitionHTML, dggsZoneHTML } from "#ogc/dggs/html"
import {
	type DGGSH3LayerSummary,
	type DGGSH3LayerSummaryReader,
	OGCDGGRSDefinitionSchema,
	OGCDGGRSID,
	OGCDGGRSListResponseSchema,
	OGCDGGRSPathSchema,
	OGCDGGSLinkRelation,
	OGCDGGSZoneFeatureSchema,
	OGCDGGSZonePathSchema,
	type OGCDGGRSDefinition,
	type OGCDGGRSListResponse,
	type OGCDGGSLayerSummary,
	type OGCDGGSZoneFeature,
} from "#ogc/dggs/schema"
import { negotiateFormat } from "#ogc/format"
import { OGC_CRS84, OGCFormat, OGCFormatQuerySchema, OGCLinkRelation, OGCMediaType, type OGCLink } from "#ogc/schema"

const errorContent = { [OGCMediaType.JSON]: { schema: APIErrorSchema } }

const errorResponses = {
	400: {
		description: "An unknown query parameter, or an invalid parameter value.",
		content: errorContent,
	},
	500: {
		description: "An unexpected server fault.",
		content: errorContent,
	},
}

const htmlContent = { [OGCMediaType.HTML]: { schema: z.string() } }

function hrefOf(base: string, path: string, format: OGCFormat): string {
	const url = new URL(path, base.endsWith("/") ? base : `${base}/`)

	url.searchParams.set("f", format)

	return url.href
}

function templateOf(base: string, path: string): string {
	const trimmed = base.endsWith("/") ? base : `${base}/`

	return `${trimmed}${path}`
}

function otherFormat(format: OGCFormat): OGCFormat {
	return format === OGCFormat.HTML ? OGCFormat.JSON : OGCFormat.HTML
}

function mediaTypeOf(format: OGCFormat, json: OGCMediaType = OGCMediaType.JSON): OGCMediaType {
	return format === OGCFormat.HTML ? OGCMediaType.HTML : json
}

function selfLinks(
	base: string,
	path: string,
	format: OGCFormat,
	title: string,
	json: OGCMediaType = OGCMediaType.JSON
): OGCLink[] {
	const alternate = otherFormat(format)

	return [
		{
			href: hrefOf(base, path, format),
			rel: OGCLinkRelation.Self,
			type: mediaTypeOf(format, json),
			title,
		},
		{
			href: hrefOf(base, path, alternate),
			rel: OGCLinkRelation.Alternate,
			type: mediaTypeOf(alternate, json),
			title: `${title} as ${alternate.toUpperCase()}`,
		},
	]
}

function dggrsPath(dggrsID: string): string {
	return `dggs/${encodeURIComponent(dggrsID)}`
}

function zonePath(dggrsID: string, zoneID: string): string {
	return `${dggrsPath(dggrsID)}/zones/${encodeURIComponent(zoneID)}`
}

const dggsListRoute = createRoute({
	method: "get",
	path: "/dggs",
	operationId: "getDGGRSList",
	summary: "Discrete Global Grid Reference Systems",
	description: "Lists the Discrete Global Grid Reference Systems served by Mailwoman's OGC API - DGGS Part 1 surface.",
	tags: ["dggs"],
	request: { query: OGCFormatQuerySchema },
	responses: {
		200: {
			description: "The list of available DGGRSs.",
			content: { [OGCMediaType.JSON]: { schema: OGCDGGRSListResponseSchema }, ...htmlContent },
		},
		...errorResponses,
	},
})

const dggrsDefinitionRoute = createRoute({
	method: "get",
	path: "/dggs/{dggrsId}",
	operationId: "describeDGGRS",
	summary: "DGGRS definition",
	description:
		"Returns the definition, resolution table, axis bounds, hierarchy semantics, link templates, and specification links for one DGGRS.",
	tags: ["dggs"],
	request: { params: OGCDGGRSPathSchema, query: OGCFormatQuerySchema },
	responses: {
		200: {
			description: "The DGGRS definition.",
			content: { [OGCMediaType.JSON]: { schema: OGCDGGRSDefinitionSchema }, ...htmlContent },
		},
		404: { description: "No registered DGGRS has this id.", content: errorContent },
		...errorResponses,
	},
})

const dggsZoneRoute = createRoute({
	method: "get",
	path: "/dggs/{dggrsId}/zones/{zoneId}",
	operationId: "getDGGRSZone",
	summary: "DGGRS zone info",
	description:
		"Returns GeoJSON polygon geometry, horizontal uncertainty, optional vertical altitude bounds, parent/child navigation links, and (for H3) optional local spatial-layer summaries with `layer_manifest` provenance links.",
	tags: ["dggs"],
	request: { params: OGCDGGSZonePathSchema, query: OGCFormatQuerySchema },
	responses: {
		200: {
			description: "The zone info feature.",
			content: { [OGCMediaType.GeoJSON]: { schema: OGCDGGSZoneFeatureSchema }, ...htmlContent },
		},
		404: { description: "The DGGRS or zone id is unknown or invalid.", content: errorContent },
		...errorResponses,
	},
})

const DGGS_ROBOTS_TXT = "User-agent: *\nDisallow: */dggs/*/zones/*\n"

/**
 * Builds the `GET /dggs` response payload.
 *
 * @public
 */
export function buildDGGRSList(base: string, format: OGCFormat): OGCDGGRSListResponse {
	return {
		links: [
			...selfLinks(base, "dggs", format, "Discrete Global Grid Reference Systems"),
			{
				href: hrefOf(base, "", OGCFormat.JSON),
				rel: OGCDGGSLinkRelation.Dataset,
				type: OGCMediaType.JSON,
				title: "Landing page",
			},
		],
		dggrs: OGC_DGGRS_LIST.map((entry) => {
			const [primarySpec] = entry.specLinks

			return {
				id: entry.id,
				title: entry.title,
				description: entry.description,
				spec_version: entry.codec.specVersion,
				dimensions: entry.codec.dimensions,
				uri: entry.uri,
				links: [
					{
						href: hrefOf(base, dggrsPath(entry.id), OGCFormat.JSON),
						rel: OGCLinkRelation.Self,
						type: OGCMediaType.JSON,
						title: entry.title,
					},
					{
						href: hrefOf(base, dggrsPath(entry.id), OGCFormat.HTML),
						rel: OGCLinkRelation.Alternate,
						type: OGCMediaType.HTML,
						title: `${entry.title} as HTML`,
					},
					...(primarySpec
						? [
								{
									href: primarySpec.href,
									rel: OGCDGGSLinkRelation.DGGRSDefinition,
									type: OGCMediaType.HTML,
									title: primarySpec.title,
								},
							]
						: []),
				],
			}
		}),
		notes: [KR_GRID3D_DEFERRED_NOTE],
	}
}

/**
 * Builds the `GET /dggs/{dggrsId}` response payload.
 *
 * @public
 */
export function buildDGGRSDefinition(base: string, entry: OGCDGGRSCatalogEntry, format: OGCFormat): OGCDGGRSDefinition {
	const [primarySpec, ...otherSpecs] = entry.specLinks

	return {
		id: entry.id,
		title: entry.title,
		description: entry.description,
		spec_version: entry.codec.specVersion,
		dimensions: entry.codec.dimensions,
		uri: entry.uri,
		crs: OGC_CRS84,
		minRefinementLevel: entry.codec.minResolution,
		maxRefinementLevel: entry.codec.maxResolution,
		defaultRefinementLevel: entry.codec.defaultResolution,
		hierarchySemantics: entry.hierarchySemantics,
		axisBounds: {
			crs: entry.axisBounds.crs,
			horizontal_bbox: [...entry.axisBounds.horizontal_bbox],
			...(entry.axisBounds.vertical_extent_m ? { vertical_extent_m: [...entry.axisBounds.vertical_extent_m] } : {}),
			...(entry.axisBounds.vertical_datum ? { vertical_datum: entry.axisBounds.vertical_datum } : {}),
		},
		resolutions: [...entry.resolutions],
		linkTemplates: [
			{
				uriTemplate: templateOf(base, `${dggrsPath(entry.id)}/zones/{zoneId}`),
				rel: OGCDGGSLinkRelation.ZoneInfo,
				type: OGCMediaType.GeoJSON,
				title: `${entry.title} zone info`,
			},
			{
				uriTemplate: templateOf(base, `${dggrsPath(entry.id)}/zones/{zoneId}?f=html`),
				rel: OGCDGGSLinkRelation.ZoneInfo,
				type: OGCMediaType.HTML,
				title: `${entry.title} zone info as HTML`,
			},
		],
		notes: [...entry.notes],
		links: [
			...selfLinks(base, dggrsPath(entry.id), format, entry.title),
			{
				href: hrefOf(base, "", OGCFormat.JSON),
				rel: OGCDGGSLinkRelation.Dataset,
				type: OGCMediaType.JSON,
				title: "Landing page",
			},
			{
				href: hrefOf(base, "dggs", OGCFormat.JSON),
				rel: OGCDGGSLinkRelation.DGGRSList,
				type: OGCMediaType.JSON,
				title: "Discrete Global Grid Reference Systems",
			},
			...(primarySpec
				? [
						{
							href: primarySpec.href,
							rel: OGCDGGSLinkRelation.DGGRSDefinition,
							type: OGCMediaType.HTML,
							title: primarySpec.title,
						},
					]
				: []),
			...otherSpecs.map((spec) => ({
				href: spec.href,
				rel: OGCDGGSLinkRelation.DescribedBy,
				type: OGCMediaType.HTML,
				title: spec.title,
			})),
		],
	}
}

function projectLayerSummary(raw: DGGSH3LayerSummary, knownLayers: readonly LayerTerms[]): OGCDGGSLayerSummary {
	const provenance = resolveLayerTerms([raw.manifest], {
		knownLayers,
		locate: gazetteerSourceLocation,
	})

	const links: OGCLink[] = provenance.links.map((link) => ({
		href: link.href,
		rel: link.kind === ProvenanceLinkKind.License ? OGCLinkRelation.License : OGCLinkRelation.Via,
		type: OGCMediaType.HTML,
		title: link.title,
	}))

	const notes = [
		...(provenance.unlinkedLicenses.length
			? [`No published text is linked for the license ${provenance.unlinkedLicenses.join(", ")}.`]
			: []),
		...(provenance.unlocatedSources.length
			? [`The server knows no location for the source ${provenance.unlocatedSources.join(", ")}.`]
			: []),
	]

	return {
		layer: raw.layer,
		...(typeof raw.resolution === "number" ? { resolution: raw.resolution } : {}),
		summary: { ...raw.summary },
		license: raw.manifest.license,
		attribution: raw.manifest.attribution,
		source: raw.manifest.source,
		links,
		...(notes.length ? { notes } : {}),
	}
}

/**
 * Builds the `GET /dggs/{dggrsId}/zones/{zoneId}` GeoJSON zone feature.
 *
 * @public
 */
export function buildDGGSZoneFeature(
	base: string,
	entry: OGCDGGRSCatalogEntry,
	rawZoneID: string,
	format: OGCFormat,
	rawSummaries: readonly DGGSH3LayerSummary[] = [],
	knownLayers: readonly LayerTerms[] = []
): OGCDGGSZoneFeature {
	const descriptor = entry.codec.decode(rawZoneID)
	const ring = entry.codec.boundary(descriptor.id).map(([lon, lat]) => [lon, lat])
	const parentID = entry.codec.parent(descriptor.id)
	const childIDs = entry.codec.children(descriptor.id)
	const path = zonePath(entry.id, descriptor.id)

	const links: OGCLink[] = [
		...selfLinks(base, path, format, `${entry.title} zone ${descriptor.id}`, OGCMediaType.GeoJSON),
		{
			href: hrefOf(base, dggrsPath(entry.id), OGCFormat.JSON),
			rel: OGCDGGSLinkRelation.DGGRS,
			type: OGCMediaType.JSON,
			title: entry.title,
		},
	]

	if (parentID != null) {
		links.push({
			href: hrefOf(base, zonePath(entry.id, parentID), OGCFormat.JSON),
			rel: OGCDGGSLinkRelation.Parent,
			type: OGCMediaType.GeoJSON,
			title: entry.id === OGCDGGRSID.H3 ? `H3 index-lineage parent zone ${parentID}` : `Parent zone ${parentID}`,
		})
	}

	for (const childID of childIDs) {
		links.push({
			href: hrefOf(base, zonePath(entry.id, childID), OGCFormat.JSON),
			rel: OGCDGGSLinkRelation.Child,
			type: OGCMediaType.GeoJSON,
			title: entry.id === OGCDGGRSID.H3 ? `H3 index-lineage child zone ${childID}` : `Child zone ${childID}`,
		})
	}

	const layerSummaries = rawSummaries.length
		? rawSummaries.map((item) => projectLayerSummary(item, knownLayers))
		: undefined

	if (layerSummaries) {
		const seenProvenance = new Set<string>()

		for (const item of layerSummaries) {
			for (const link of item.links) {
				const key = `${link.rel}|${link.href}`

				if (!seenProvenance.has(key)) {
					seenProvenance.add(key)
					links.push(link)
				}
			}
		}
	}

	return {
		type: "Feature",
		id: descriptor.id,
		bbox: [...descriptor.bbox],
		geometry: {
			type: "Polygon",
			coordinates: [ring],
		},
		properties: {
			dggrs_id: entry.id,
			zone_id: descriptor.id,
			zoneID: descriptor.id,
			system: descriptor.system,
			spec_version: descriptor.specVersion,
			resolution: descriptor.resolution,
			level: descriptor.resolution,
			crs: OGC_CRS84,
			center: [...descriptor.center],
			centroid: [...descriptor.center],
			shapeType: descriptor.shapeType,
			...(typeof descriptor.areaMetersSquare === "number" ? { areaMetersSquare: descriptor.areaMetersSquare } : {}),
			horizontal_uncertainty_m: descriptor.uncertaintyM,
			...(descriptor.altitudeBoundsM != null ? { altitude_bounds_m: [...descriptor.altitudeBoundsM] } : {}),
			hierarchy_semantics: entry.hierarchySemantics,
			parent_zone_id: parentID,
			child_count: childIDs.length,
			...(layerSummaries ? { layer_summaries: layerSummaries } : {}),
		},
		links,
	}
}

/**
 * Options for registering the OGC API - DGGS Part 1 routes.
 *
 * @public
 */
export interface OGCDGGSRouteOptions {
	readonly baseOf: (url: string) => string
	readonly knownLayers?: readonly LayerTerms[]
	readonly layerReader?: DGGSH3LayerSummaryReader
}

/**
 * Returns the landing-page `dggrs-list` link for `/dggs`.
 *
 * @public
 */
export function dggsLandingLinks(base: string): OGCLink[] {
	return [
		{
			href: hrefOf(base, "dggs", OGCFormat.JSON),
			rel: OGCDGGSLinkRelation.DGGRSList,
			type: OGCMediaType.JSON,
			title: "Discrete Global Grid Reference Systems",
		},
	]
}

/**
 * Registers `/dggs`, `/dggs/{dggrsId}`, `/dggs/{dggrsId}/zones/{zoneId}`, and `/robots.txt` on `app`.
 *
 * @public
 */
export function registerDGGSRoutes(app: OpenAPIHono, options: OGCDGGSRouteOptions): void {
	const { baseOf, knownLayers = [], layerReader } = options

	app.get("/robots.txt", (c) => c.body(DGGS_ROBOTS_TXT, 200, { "Content-Type": "text/plain; charset=utf-8" }))

	app.openapi(dggsListRoute, (c) => {
		const format = negotiateFormat(c, c.req.valid("query").f)
		const body = buildDGGRSList(baseOf(c.req.url), format)

		return format === OGCFormat.HTML ? c.html(dggsListHTML(body), 200) : c.json(body, 200)
	})

	app.openapi(dggrsDefinitionRoute, (c) => {
		const format = negotiateFormat(c, c.req.valid("query").f)
		const { dggrsId } = c.req.valid("param")
		const entry = lookupDGGRS(dggrsId)

		if (!entry) {
			const detail =
				dggrsId === KR_GRID3D_DGGRS_ID ? KR_GRID3D_DEFERRED_NOTE : `no registered DGGRS has the id "${dggrsId}"`

			return errorResponse(c, 404, "dggrs not found", detail)
		}

		const body = buildDGGRSDefinition(baseOf(c.req.url), entry, format)

		return format === OGCFormat.HTML ? c.html(dggrsDefinitionHTML(body), 200) : c.json(body, 200)
	})

	app.openapi(dggsZoneRoute, async (c) => {
		const format = negotiateFormat(c, c.req.valid("query").f)
		const { dggrsId, zoneId } = c.req.valid("param")
		const entry = lookupDGGRS(dggrsId)

		if (!entry) {
			const detail =
				dggrsId === KR_GRID3D_DGGRS_ID ? KR_GRID3D_DEFERRED_NOTE : `no registered DGGRS has the id "${dggrsId}"`

			return errorResponse(c, 404, "dggrs not found", detail)
		}

		if (!entry.codec.isValid(zoneId)) {
			return errorResponse(c, 404, "zone not found", `zone "${zoneId}" is not valid in DGGRS "${dggrsId}"`)
		}

		const descriptor = entry.codec.decode(zoneId)

		const rawSummaries =
			entry.id === OGCDGGRSID.H3 && layerReader
				? await layerReader.summarizeH3Zone(descriptor.id, descriptor.resolution)
				: []

		const feature = buildDGGSZoneFeature(baseOf(c.req.url), entry, descriptor.id, format, rawSummaries, knownLayers)

		if (format === OGCFormat.HTML) {
			return c.html(dggsZoneHTML(feature), 200)
		}

		return c.body(stringifyJSON(feature), 200, { "Content-Type": OGCMediaType.GeoJSON })
	})
}
