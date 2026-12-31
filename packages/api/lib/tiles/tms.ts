// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OGC API - Tiles 1.0 conformance URIs, 2D TileMatrixSet 2.0 metadata,
 * Tileset Metadata builders, and MapLibre TileJSON 3.0 builders.
 */

import type { OGCLink } from "#ogc/schema"

/**
 * Canonical identifier for the Web Mercator quadtree tiling scheme.
 */
export const WEB_MERCATOR_QUAD_ID = "WebMercatorQuad"

/**
 * Media type for OGC API - Tiles Mapbox Vector Tile responses.
 */
export const MVT_MEDIA_TYPE = "application/vnd.mapbox-vector-tile"

/**
 * Media type for MapLibre TileJSON 3.0 responses.
 */
export const TILEJSON_MEDIA_TYPE = "application/vnd.mapbox.tilejson+json"

/**
 * OGC API - Tiles 1.0 and 2D TileMatrixSet 2.0 conformance classes.
 */
export const OGC_TILES_CONFORMANCE_CLASSES = [
	"http://www.opengis.net/spec/ogcapi-tiles-1/1.0/conf/core",
	"http://www.opengis.net/spec/ogcapi-tiles-1/1.0/conf/tileset",
	"http://www.opengis.net/spec/ogcapi-tiles-1/1.0/conf/tilesets-list",
	"http://www.opengis.net/spec/ogcapi-tiles-1/1.0/conf/dataset-tilesets",
	"http://www.opengis.net/spec/ogcapi-tiles-1/1.0/conf/geodata-tilesets",
	"http://www.opengis.net/spec/ogcapi-tiles-1/1.0/conf/mvt",
	"http://www.opengis.net/spec/ogcapi-tiles-1/1.0/conf/oas30",
	"http://www.opengis.net/spec/tms/2.0/conf/tilematrixset",
	"http://www.opengis.net/spec/tms/2.0/conf/json-tilematrixset",
	"http://www.opengis.net/spec/tms/2.0/conf/tilematrixsetlimits",
	"http://www.opengis.net/spec/tms/2.0/conf/json-tilematrixsetlimits",
	"http://www.opengis.net/spec/tms/2.0/conf/tilesetmetadata",
	"http://www.opengis.net/spec/tms/2.0/conf/json-tilesetmetadata",
] as const

const WEB_MERCATOR_HALF_WORLD_M = 20_037_508.342789244
const WEB_MERCATOR_Z0_CELL_SIZE_M = 156_543.03392804097
const STANDARD_PIXEL_SIZE_M = 0.00028
const TILE_SIZE_PX = 256
const MAX_WEB_MERCATOR_ZOOM = 24
const MAX_MERCATOR_LAT = 85.0511287798066

/**
 * One vector layer entry in TileJSON 3.0 metadata.
 */
export interface TileVectorLayer {
	readonly id: string
	readonly fields: Readonly<Record<string, string>>
	readonly description?: string
	readonly minzoom?: number
	readonly maxzoom?: number
}

/**
 * Portable TileJSON 3.0 document served to MapLibre and style renderers.
 */
export interface TileJSONDocument {
	readonly tilejson: "3.0.0"
	readonly name?: string
	readonly description?: string
	readonly attribution?: string
	readonly scheme: "xyz"
	readonly tiles: readonly string[]
	readonly version?: string
	readonly bounds: readonly [number, number, number, number]
	readonly center: readonly [number, number, number]
	readonly minzoom: number
	readonly maxzoom: number
	readonly vector_layers?: readonly TileVectorLayer[]
}

/**
 * Resolved tileset metadata used to render both OGC Tileset Metadata and TileJSON 3.0.
 */
export interface TilesetSummary {
	readonly id: string
	readonly title: string
	readonly description?: string
	readonly attribution?: string
	readonly license?: string
	readonly vintage?: string
	readonly version?: string
	readonly minZoom: number
	readonly maxZoom: number
	readonly bounds: readonly [number, number, number, number]
	readonly center: readonly [number, number, number]
	readonly dataType: "vector" | "map" | "coverage"
	readonly mediaType: string
	readonly fileExtension: string
	readonly vectorLayers?: readonly TileVectorLayer[]
}

function clampMercatorLat(lat: number): number {
	return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat))
}

function lonToTileCol(lon: number, zoom: number): number {
	const count = 2 ** zoom
	const col = Math.floor(((lon + 180) / 360) * count)

	return Math.max(0, Math.min(count - 1, col))
}

function latToTileRow(lat: number, zoom: number): number {
	const clamped = clampMercatorLat(lat)
	const rad = (clamped * Math.PI) / 180
	const count = 2 ** zoom
	const row = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * count)

	return Math.max(0, Math.min(count - 1, row))
}

function trimTrailingSlash(base: string): string {
	return base.endsWith("/") ? base.slice(0, -1) : base
}

/**
 * Builds the OGC 2D TileMatrixSet 2.0 JSON definition for {@link WEB_MERCATOR_QUAD_ID}.
 */
export function buildWebMercatorQuadTMS(base: string, maxZoom = MAX_WEB_MERCATOR_ZOOM) {
	const root = trimTrailingSlash(base)
	const tileMatrices = []

	for (let zoom = 0; zoom <= maxZoom; zoom++) {
		const matrixSize = 2 ** zoom
		const cellSize = WEB_MERCATOR_Z0_CELL_SIZE_M / matrixSize

		tileMatrices.push({
			id: String(zoom),
			scaleDenominator: cellSize / STANDARD_PIXEL_SIZE_M,
			cellSize,
			cornerOfOrigin: "topLeft",
			pointOfOrigin: [-WEB_MERCATOR_HALF_WORLD_M, WEB_MERCATOR_HALF_WORLD_M],
			tileWidth: TILE_SIZE_PX,
			tileHeight: TILE_SIZE_PX,
			matrixWidth: matrixSize,
			matrixHeight: matrixSize,
		})
	}

	return {
		id: WEB_MERCATOR_QUAD_ID,
		title: "Google Maps Compatible for the World",
		uri: "http://www.opengis.net/def/tilematrixset/OGC/1.0/WebMercatorQuad",
		crs: "http://www.opengis.net/def/crs/EPSG/0/3857",
		orderedAxes: ["E", "N"],
		wellKnownScaleSet: "http://www.opengis.net/def/wkss/OGC/1.0/GoogleMapsCompatible",
		tileMatrices,
		links: [
			{
				href: `${root}/tileMatrixSets/${WEB_MERCATOR_QUAD_ID}`,
				rel: "self",
				type: "application/json",
				title: WEB_MERCATOR_QUAD_ID,
			},
		],
	}
}

/**
 * Builds the `GET /tileMatrixSets` response listing supported tiling schemes.
 */
export function buildTileMatrixSetList(base: string) {
	const root = trimTrailingSlash(base)

	return {
		tileMatrixSets: [
			{
				id: WEB_MERCATOR_QUAD_ID,
				title: "Google Maps Compatible for the World",
				uri: "http://www.opengis.net/def/tilematrixset/OGC/1.0/WebMercatorQuad",
				links: [
					{
						href: `${root}/tileMatrixSets/${WEB_MERCATOR_QUAD_ID}`,
						rel: "http://www.opengis.net/def/rel/ogc/1.0/tiling-scheme",
						type: "application/json",
						title: WEB_MERCATOR_QUAD_ID,
					},
				],
			},
		],
	}
}

/**
 * Builds a TileJSON 3.0 document for MapLibre clients.
 */
export function buildTileJSONDocument(summary: TilesetSummary, tileURLTemplate: string): TileJSONDocument {
	return {
		tilejson: "3.0.0",
		name: summary.title,
		...(summary.description ? { description: summary.description } : {}),
		...(summary.attribution ? { attribution: summary.attribution } : {}),
		scheme: "xyz",
		tiles: [tileURLTemplate],
		version: summary.version ?? "1.0.0",
		bounds: summary.bounds,
		center: summary.center,
		minzoom: summary.minZoom,
		maxzoom: summary.maxZoom,
		...(summary.vectorLayers ? { vector_layers: summary.vectorLayers } : {}),
	}
}

/**
 * Builds OGC API - Tiles 1.0 Tileset Metadata JSON for one tileset under {@link WEB_MERCATOR_QUAD_ID}.
 */
export function buildOGCTilesetMetadata(base: string, summary: TilesetSummary) {
	const root = trimTrailingSlash(base)
	const encodedID = encodeURIComponent(summary.id)
	const tilesetBase = `${root}/collections/${encodedID}/tiles/${WEB_MERCATOR_QUAD_ID}`
	const [minLon, minLat, maxLon, maxLat] = summary.bounds
	const tileMatrixSetLimits = []

	for (let zoom = summary.minZoom; zoom <= summary.maxZoom; zoom++) {
		tileMatrixSetLimits.push({
			tileMatrix: String(zoom),
			minTileRow: latToTileRow(maxLat, zoom),
			maxTileRow: latToTileRow(minLat, zoom),
			minTileCol: lonToTileCol(minLon, zoom),
			maxTileCol: lonToTileCol(maxLon, zoom),
		})
	}

	const formatQuery = summary.mediaType === MVT_MEDIA_TYPE ? "?f=mvt" : ""

	return {
		title: summary.title,
		...(summary.description ? { description: summary.description } : {}),
		dataType: summary.dataType,
		crs: "http://www.opengis.net/def/crs/EPSG/0/3857",
		tileMatrixSetURI: "http://www.opengis.net/def/tilematrixset/OGC/1.0/WebMercatorQuad",
		tileMatrixSetLimits,
		boundingBox: {
			lowerLeft: [minLon, minLat],
			upperRight: [maxLon, maxLat],
			crs: "http://www.opengis.net/def/crs/OGC/1.3/CRS84",
		},
		centerPoint: {
			coordinates: [summary.center[0], summary.center[1]],
			tileMatrix: String(summary.center[2]),
			crs: "http://www.opengis.net/def/crs/OGC/1.3/CRS84",
		},
		...(summary.vectorLayers?.length
			? {
					layers: summary.vectorLayers.map((layer) => ({
						id: layer.id,
						dataType: "vector",
						...(layer.description ? { description: layer.description } : {}),
						...(layer.minzoom != null ? { minTileMatrix: String(layer.minzoom) } : {}),
						...(layer.maxzoom != null ? { maxTileMatrix: String(layer.maxzoom) } : {}),
					})),
				}
			: {}),
		links: [
			{
				href: `${tilesetBase}?f=json`,
				rel: "self",
				type: "application/json",
				title: `${summary.title} tileset metadata`,
			},
			{
				href: `${tilesetBase}?f=tilejson`,
				rel: "alternate",
				type: TILEJSON_MEDIA_TYPE,
				title: `${summary.title} as TileJSON 3.0`,
			},
			{
				href: `${root}/tileMatrixSets/${WEB_MERCATOR_QUAD_ID}`,
				rel: "http://www.opengis.net/def/rel/ogc/1.0/tiling-scheme",
				type: "application/json",
				title: WEB_MERCATOR_QUAD_ID,
			},
			{
				href: `${tilesetBase}/{tileMatrix}/{tileRow}/{tileCol}${formatQuery}`,
				rel: "item",
				type: summary.mediaType,
				title: `${summary.title} tile template`,
				templated: true,
			},
		],
	}
}

/**
 * Builds the `tilesets` list payload for `/tiles` and `/collections/{collectionId}/tiles`.
 */
export function buildOGCTilesetList(base: string, path: string, summaries: readonly TilesetSummary[]) {
	const root = trimTrailingSlash(base)

	return {
		links: [
			{
				href: `${root}${path}`,
				rel: "self",
				type: "application/json",
				title: "Tilesets",
			},
		],
		tilesets: summaries.map((summary) => {
			const encodedID = encodeURIComponent(summary.id)
			const tilesetBase = `${root}/collections/${encodedID}/tiles/${WEB_MERCATOR_QUAD_ID}`

			return {
				title: summary.title,
				dataType: summary.dataType,
				crs: "http://www.opengis.net/def/crs/EPSG/0/3857",
				tileMatrixSetURI: "http://www.opengis.net/def/tilematrixset/OGC/1.0/WebMercatorQuad",
				links: [
					{
						href: `${tilesetBase}?f=json`,
						rel: "self",
						type: "application/json",
						title: `${summary.title} tileset metadata`,
					},
					{
						href: `${tilesetBase}?f=tilejson`,
						rel: "alternate",
						type: TILEJSON_MEDIA_TYPE,
						title: `${summary.title} as TileJSON 3.0`,
					},
					{
						href: `${root}/tileMatrixSets/${WEB_MERCATOR_QUAD_ID}`,
						rel: "http://www.opengis.net/def/rel/ogc/1.0/tiling-scheme",
						type: "application/json",
						title: WEB_MERCATOR_QUAD_ID,
					},
				],
			}
		}),
	}
}

/**
 * Landing-page links contributed when OGC API - Tiles is active.
 */
export function tilesLandingLinks(base: string): OGCLink[] {
	const root = trimTrailingSlash(base)

	return [
		{
			href: `${root}/tileMatrixSets`,
			rel: "http://www.opengis.net/def/rel/ogc/1.0/tiling-schemes",
			type: "application/json",
			title: "Tile matrix sets",
		},
		{
			href: `${root}/tiles`,
			rel: "http://www.opengis.net/def/rel/ogc/1.0/tilesets-vector",
			type: "application/json",
			title: "Vector tilesets",
		},
	]
}
