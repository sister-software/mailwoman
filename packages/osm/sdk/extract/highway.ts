// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Highway and freight-restriction extractor for OpenStreetMap `.osm.pbf` files via GDAL `ogr2ogr`.
 *
 * Reads the `lines` layer where `highway IS NOT NULL`.
 * Selects promoted OGR fields directly and pulls freight keys from `other_tags` hstore.
 */

import { ogr2ogrGeoJSONSeq } from "@mailwoman/spatial/tools/ogr/stream"

import { type PromotedKeysByLayer, tagAlias, tagSelectExpr } from "#sdk/tag-columns"

/**
 * Keys GDAL's default `osmconf.ini` (`[lines]` section) promotes to real OGR columns on `lines`.
 *
 * A promoted key is stripped from `other_tags`, so querying it via `hstore_get_value` returns NULL.
 */
const LINES_PROMOTED_KEYS: PromotedKeysByLayer = {
	lines: new Set(["osm_id", "name", "highway", "waterway", "aerialway", "barrier", "man_made", "railway"]),
}

/**
 * Freight-relevant OSM keys extracted alongside `osm_id`, `name`, and `highway`.
 */
export const HIGHWAY_EXTRA_TAG_KEYS = [
	"ref",
	"bridge",
	"tunnel",
	"layer",
	"oneway",
	"maxheight",
	"maxheight:physical",
	"maxweight",
	"maxweight:hgv",
	"hgv",
	"hazmat",
] as const

/**
 * Classification of an OSM `maxheight` tag value.
 */
export const OSMHeightTagStatus = {
	Numeric: "numeric",
	NoneOrDefault: "none_or_default",
	Unparseable: "unparseable",
	Absent: "absent",
} as const

export type OSMHeightTagStatus = (typeof OSMHeightTagStatus)[keyof typeof OSMHeightTagStatus]

/**
 * Parsed vertical-clearance reading from an OSM `maxheight` tag.
 */
export interface ParsedOSMHeight {
	status: OSMHeightTagStatus
	meters: number | null
}

/**
 * One extracted OSM highway way with normalized clearance and weight-restriction metadata.
 */
export interface OSMHighwayWay {
	osmID: string
	highway: string
	name: string | null
	ref: string | null
	bridge: string | null
	tunnel: string | null
	layer: number | null
	oneway: string | null
	maxheightRaw: string | null
	maxheightMeters: number | null
	maxheightStatus: OSMHeightTagStatus
	maxheightPhysicalRaw: string | null
	maxheightPhysicalMeters: number | null
	maxweightRaw: string | null
	maxweightHGVRaw: string | null
	hasWeightRestriction: boolean
	hgv: string | null
	hazmat: string | null
	/**
	 * Vertices of the LineString in `[longitude, latitude]` order.
	 */
	coordinates: ReadonlyArray<readonly [number, number]>
}

const FEET_TO_METERS = 0.3048
const INCHES_TO_METERS = 0.0254
const MAX_FEET_VALUE = 100
const INCHES_PER_FOOT = 12
const MIN_HEIGHT_CM = 50
const MAX_HEIGHT_CM = 5000
const MIN_HEIGHT_M = 0.5
const MAX_HEIGHT_M = 50

const NONE_OR_DEFAULT_HEIGHT = /^(?:none|default|below_default|unsigned|no|unrestricted)$/i

const IMPERIAL_FEET_INCHES =
	/^(?<feet>\d+(?:\.\d+)?)\s*(?:'|’|′|ft\.?|feet)\s*(?:(?<inches>\d+(?:\.\d+)?)\s*(?:"|”|″|in\.?|inches?)?)?$/i

const METRIC_CM = /^(?<cm>\d+(?:[.,]\d+)?)\s*cm$/i
const METRIC_M = /^(?<m>\d+(?:[.,]\d+)?)\s*(?:m|met(?:er|re)s?)?$/i

const NON_WEIGHT_SENTINELS = /^(?:none|no|default|unsigned|unrestricted)$/i

/**
 * Parses an OSM `maxheight` or `maxheight:physical` value into meters and a status.
 *
 * Handles US imperial strings (`13'6"`, `14 ft`), metric strings (`4.1 m`, `420 cm`),
 * and sentinels (`default`, `none`, `below_default`).
 */
export function parseOSMHeight(raw: string | null | undefined): ParsedOSMHeight {
	const trimmed = raw?.trim()

	if (!trimmed) {
		return { status: OSMHeightTagStatus.Absent, meters: null }
	}

	if (NONE_OR_DEFAULT_HEIGHT.test(trimmed)) {
		return { status: OSMHeightTagStatus.NoneOrDefault, meters: null }
	}

	const normalizedQuotes = trimmed.replaceAll("''", '"').replaceAll(/[′’]/g, "'").replaceAll(/[″”]/g, '"')

	const imperial = IMPERIAL_FEET_INCHES.exec(normalizedQuotes)

	if (imperial?.groups?.["feet"]) {
		const feet = Number(imperial.groups["feet"])
		const inches = imperial.groups["inches"] ? Number(imperial.groups["inches"]) : 0

		if (
			Number.isFinite(feet) &&
			Number.isFinite(inches) &&
			feet > 0 &&
			feet < MAX_FEET_VALUE &&
			inches >= 0 &&
			inches < INCHES_PER_FOOT
		) {
			return {
				status: OSMHeightTagStatus.Numeric,
				meters: Math.round((feet * FEET_TO_METERS + inches * INCHES_TO_METERS) * 1000) / 1000,
			}
		}

		return { status: OSMHeightTagStatus.Unparseable, meters: null }
	}

	const cmMatch = METRIC_CM.exec(normalizedQuotes)

	if (cmMatch?.groups?.["cm"]) {
		const cm = Number(cmMatch.groups["cm"].replace(",", "."))

		if (Number.isFinite(cm) && cm > MIN_HEIGHT_CM && cm < MAX_HEIGHT_CM) {
			return {
				status: OSMHeightTagStatus.Numeric,
				meters: Math.round((cm / 100) * 1000) / 1000,
			}
		}

		return { status: OSMHeightTagStatus.Unparseable, meters: null }
	}

	const mMatch = METRIC_M.exec(normalizedQuotes)

	if (mMatch?.groups?.["m"]) {
		const meters = Number(mMatch.groups["m"].replace(",", "."))

		if (Number.isFinite(meters) && meters > MIN_HEIGHT_M && meters < MAX_HEIGHT_M) {
			return {
				status: OSMHeightTagStatus.Numeric,
				meters: Math.round(meters * 1000) / 1000,
			}
		}

		return { status: OSMHeightTagStatus.Unparseable, meters: null }
	}

	return { status: OSMHeightTagStatus.Unparseable, meters: null }
}

/**
 * Returns the parsed height in meters, or `null` when absent, sentinel, or unparseable.
 */
export function parseOSMHeightMeters(raw: string | null | undefined): number | null {
	return parseOSMHeight(raw).meters
}

/**
 * Returns `true` when `maxweight` or `maxweight:hgv` holds a non-empty restriction value.
 */
export function hasOSMWeightRestriction(
	maxweightRaw: string | null | undefined,
	maxweightHGVRaw: string | null | undefined
): boolean {
	for (const candidate of [maxweightRaw, maxweightHGVRaw]) {
		const trimmed = candidate?.trim()

		if (!trimmed) continue

		if (NON_WEIGHT_SENTINELS.test(trimmed)) continue

		if (/\d/.test(trimmed)) {
			return true
		}
	}

	return false
}

/**
 * Builds the OGRSQL query selecting highway lines and freight-relevant tags from an OSM PBF.
 */
export function buildHighwayLinesSQL(): string {
	const extraCols = HIGHWAY_EXTRA_TAG_KEYS.map(
		(key) => `${tagSelectExpr(LINES_PROMOTED_KEYS, "lines", key)} AS ${tagAlias(key)}`
	)

	return `SELECT osm_id, name, highway, ${extraCols.join(", ")} FROM lines WHERE highway IS NOT NULL`
}

function readOptionalString(properties: Record<string, unknown>, key: string): string | null {
	const value = properties[key]

	if (value == null) return null

	const trimmed = String(value).trim()

	return trimmed.length ? trimmed : null
}

function readOptionalLayer(properties: Record<string, unknown>): number | null {
	const raw = readOptionalString(properties, "layer")

	if (raw == null) return null

	const parsed = Number.parseInt(raw, 10)

	return Number.isFinite(parsed) ? parsed : null
}

function readLineCoordinates(
	geometry: { type?: string; coordinates?: unknown } | undefined
): [number, number][] | null {
	if (geometry?.type !== "LineString" || !Array.isArray(geometry.coordinates)) {
		return null
	}

	const result: [number, number][] = []

	for (const point of geometry.coordinates) {
		if (!Array.isArray(point) || point.length < 2) continue

		const lon = Number(point[0])
		const lat = Number(point[1])

		if (Number.isFinite(lon) && Number.isFinite(lat)) {
			result.push([lon, lat])
		}
	}

	return result.length >= 2 ? result : null
}

/**
 * Decodes one GeoJSONSeq feature from `ogr2ogr` into an {@link OSMHighwayWay}.
 *
 * Returns `null` when the feature lacks a highway tag or usable LineString geometry.
 */
export function toOSMHighwayWay(feature: {
	properties?: Record<string, unknown>
	geometry?: { type?: string; coordinates?: unknown }
}): OSMHighwayWay | null {
	const properties = feature.properties ?? {}
	const highway = readOptionalString(properties, "highway")

	if (highway == null) return null

	const coordinates = readLineCoordinates(feature.geometry)

	if (coordinates == null) return null

	const osmID = readOptionalString(properties, "osm_id") ?? ""
	const maxheightRaw = readOptionalString(properties, "maxheight")
	const maxheightPhysicalRaw = readOptionalString(properties, tagAlias("maxheight:physical"))
	const maxweightRaw = readOptionalString(properties, "maxweight")
	const maxweightHGVRaw = readOptionalString(properties, tagAlias("maxweight:hgv"))

	const primaryHeight = parseOSMHeight(maxheightRaw)
	const physicalHeight = parseOSMHeight(maxheightPhysicalRaw)

	return {
		osmID,
		highway,
		name: readOptionalString(properties, "name"),
		ref: readOptionalString(properties, "ref"),
		bridge: readOptionalString(properties, "bridge"),
		tunnel: readOptionalString(properties, "tunnel"),
		layer: readOptionalLayer(properties),
		oneway: readOptionalString(properties, "oneway"),
		maxheightRaw,
		maxheightMeters: primaryHeight.meters,
		maxheightStatus: primaryHeight.status,
		maxheightPhysicalRaw,
		maxheightPhysicalMeters: physicalHeight.meters,
		maxweightRaw,
		maxweightHGVRaw,
		hasWeightRestriction: hasOSMWeightRestriction(maxweightRaw, maxweightHGVRaw),
		hgv: readOptionalString(properties, "hgv"),
		hazmat: readOptionalString(properties, "hazmat"),
		coordinates,
	}
}

/**
 * Streams highway ways with freight-restriction tags out of a Geofabrik `.osm.pbf` extract.
 */
export async function* extractOSMHighways(pbfPath: string): AsyncIterable<OSMHighwayWay> {
	const sql = buildHighwayLinesSQL()
	const args = ["-f", "GeoJSONSeq", "/vsistdout/", "-dialect", "OGRSQL", "-sql", sql, pbfPath]

	for await (const feature of ogr2ogrGeoJSONSeq<{
		properties?: Record<string, unknown>
		geometry?: { type?: string; coordinates?: unknown }
	}>(args, "osm highways (lines)")) {
		const way = toOSMHighwayWay(feature)

		if (way != null) {
			yield way
		}
	}
}
