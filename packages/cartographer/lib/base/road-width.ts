// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

/**
 * Carriageway width per OSM lane, in meters.
 */
const LANE_WIDTH_METERS = 3.25

/**
 * The latitude at which a road's drawn width equals its ground width.
 *
 * A style expression cannot read the latitude, so one reference latitude
 * converts meters to pixels everywhere.
 * At 40° the drawn width is within 25% of the ground width from the equator to 55°.
 */
export const REFERENCE_LATITUDE = 40

const MIN_EXPLICIT_WIDTH_METERS = 2
const MAX_EXPLICIT_WIDTH_METERS = 60
const MAX_PLAUSIBLE_LANES = 12

const EARTH_CIRCUMFERENCE_METERS = 40_075_016.686

/**
 * MapLibre's world is 512 pixels wide at zoom 0.
 */
const WORLD_PIXELS_AT_ZOOM_0 = 512

/**
 * The highest zoom the width curve has a stop at.
 * MapLibre holds the last stop's value above it.
 */
const MAX_WIDTH_ZOOM = 24

/**
 * Zoom at which guide-map road fills begin shifting into paved asphalt slate.
 */
export const ASPHALT_START_ZOOM = 15.75

/**
 * Zoom at which roads, sidewalks, lane markings, crosswalks, and labels finish shifting.
 */
export const ASPHALT_END_ZOOM = 16

/**
 * Ground width in meters of the sidewalk apron framing each side of a paved urban street.
 */
export const SIDEWALK_APRON_METERS = 1.2

/**
 * Zoom at which vector tiles include per-road `width` and `lanes` tags.
 */
const WIDTH_BUCKET_MIN_ZOOM = 15

/**
 * Pixels per ground meter at a zoom, at the reference latitude.
 */
export function pixelsPerMeter(zoom: number): number {
	const groundMeters = EARTH_CIRCUMFERENCE_METERS * Math.cos((REFERENCE_LATITUDE * Math.PI) / 180)

	return (WORLD_PIXELS_AT_ZOOM_0 * 2 ** zoom) / groundMeters
}

/**
 * A road's carriageway width in meters: its OSM `width` tag, else its `lanes` tag
 * times the lane width, else the typical width of its class.
 *
 * The build writes `width` and `lanes` from z15.
 * Below z15 every road takes its class width.
 * A `width` outside 2–60 m is clamped into that range.
 */
function groundWidth(classMeters: number | ExpressionSpecification): ExpressionSpecification {
	return [
		"case",
		["has", "width"],
		["max", 2, ["min", 60, ["to-number", ["get", "width"], 0]]],
		["has", "lanes"],
		["*", LANE_WIDTH_METERS, ["to-number", ["get", "lanes"], 1]],
		classMeters,
	]
}

/**
 * The typical carriageway width of each road class, in meters, for a road without `width` or `lanes`.
 *
 * A dual carriageway is two OSM ways, so a highway's width is one direction's.
 */
const CLASS_WIDTH_METERS = {
	highway: 11,
	major: ["match", ["get", "kind_detail"], ["trunk", "primary"], 12, "secondary", 10, 8],
	link: 6.5,
	minor: ["match", ["get", "kind_detail"], "service", 4, 6],
	other: ["match", ["get", "kind"], "path", 2.5, 4],
	runway: 45,
	taxiway: 23,
} as const satisfies Record<string, number | ExpressionSpecification>

type RoadClass = keyof typeof CLASS_WIDTH_METERS

interface RoadWidthBucket {
	readonly suffix: string
	readonly meters: number
	readonly minMeters?: number
	readonly maxMeters?: number
}

/**
 * Canonical street-zoom (`z >= 15`) surface road carriageway bucket shared across road fills,
 * casings, bike lanes, bike buffers, and `paintedRoadWidthMeters()`.
 */
export interface SurfaceCarriagewayBucket {
	readonly key: "service" | "minor" | "major" | "wide" | "boulevard"
	readonly suffix: string
	readonly fillID: string
	readonly casingID: string
	readonly roadClass: "minor" | "major"
	readonly meters: number
	readonly overviewMeters: number
	readonly minMeters?: number
	readonly maxMeters?: number
	readonly fillMinzoom?: number
	readonly casingMinzoom: number
	readonly bikeSuffix?: string
}

/**
 * Shared street-zoom (`z >= 15`) carriageway width buckets for unified major and minor surface roads.
 */
export const SURFACE_CARRIAGEWAY_BUCKETS: readonly SurfaceCarriagewayBucket[] = [
	{
		key: "service",
		suffix: "_service",
		fillID: "roads_minor_service",
		casingID: "roads_minor_service_casing",
		roadClass: "minor",
		meters: 4,
		overviewMeters: 4,
		maxMeters: 5,
		fillMinzoom: 13,
		casingMinzoom: 13,
	},
	{
		key: "minor",
		suffix: "",
		fillID: "roads_minor",
		casingID: "roads_minor_casing",
		roadClass: "minor",
		meters: 6,
		overviewMeters: 6,
		minMeters: 5,
		maxMeters: 7.5,
		fillMinzoom: 12,
		casingMinzoom: 12,
		bikeSuffix: "--narrow",
	},
	{
		key: "major",
		suffix: "--medium",
		fillID: "roads_major",
		casingID: "roads_major_casing_late",
		roadClass: "major",
		meters: 9.5,
		overviewMeters: 9.5,
		minMeters: 7.5,
		maxMeters: 11.5,
		casingMinzoom: 12,
		bikeSuffix: "",
	},
	{
		key: "wide",
		suffix: "--wide",
		fillID: "roads_major--wide",
		casingID: "roads_major_casing_late--wide",
		roadClass: "major",
		meters: 13,
		overviewMeters: 9.5,
		minMeters: 11.5,
		maxMeters: 15.5,
		casingMinzoom: 12,
		bikeSuffix: "--wide",
	},
	{
		key: "boulevard",
		suffix: "--boulevard",
		fillID: "roads_major--boulevard",
		casingID: "roads_major_casing_late--boulevard",
		roadClass: "major",
		meters: 18,
		overviewMeters: 9.5,
		minMeters: 15.5,
		casingMinzoom: 12,
		bikeSuffix: "--boulevard",
	},
] as const

/**
 * Bike-lane carriageway half-width bucket derived from {@linkcode SURFACE_CARRIAGEWAY_BUCKETS}.
 */
export interface BikeCarriagewayBucket {
	readonly suffix: string
	readonly halfWidthMeters: number
	readonly minMeters?: number
	readonly maxMeters?: number
}

/**
 * Canonical bike-lane and curb-buffer buckets aligned 1:1 with {@linkcode SURFACE_CARRIAGEWAY_BUCKETS}.
 */
export const BIKE_CARRIAGEWAY_BUCKETS: readonly BikeCarriagewayBucket[] = SURFACE_CARRIAGEWAY_BUCKETS.filter(
	(bucket): bucket is SurfaceCarriagewayBucket & { readonly bikeSuffix: string } => bucket.bikeSuffix != null
).map((bucket) => ({
	suffix: bucket.bikeSuffix,
	halfWidthMeters: bucket.meters / 2,
	// Narrow streets (< 7.5 m) include service roads so alleys with cycleways stay flush at the curb.
	...(bucket.key === "minor" ? {} : bucket.minMeters != null ? { minMeters: bucket.minMeters } : {}),
	...(bucket.maxMeters != null ? { maxMeters: bucket.maxMeters } : {}),
}))

/**
 * Discrete carriageway width buckets per road class.
 *
 * Filter-level width buckets let every road fill and casing use a pure camera-zoom
 * `line-width` and `line-gap-width` expression (MapLibre's `ConstantBinder`).
 * Composite zoom-and-property width expressions clamp per tile to `[tile.overscaledZ, tile.overscaledZ + 1]`,
 * which makes roads expand and contract across tiles at pitched street-level angles.
 */
const ROAD_WIDTH_BUCKETS: Record<RoadClass, readonly RoadWidthBucket[]> = {
	highway: [
		{ suffix: "", meters: 11, maxMeters: 13.5 },
		{ suffix: "--wide", meters: 16, minMeters: 13.5 },
	],
	major: [
		{ suffix: "", meters: 9.5, maxMeters: 11.5 },
		{ suffix: "--wide", meters: 13, minMeters: 11.5, maxMeters: 15.5 },
		{ suffix: "--boulevard", meters: 18, minMeters: 15.5 },
	],
	link: [{ suffix: "", meters: 6.5 }],
	minor: [
		{ suffix: "", meters: 6, maxMeters: 7.5 },
		{ suffix: "--wide", meters: 9.5, minMeters: 7.5 },
	],
	other: [{ suffix: "", meters: 3.2 }],
	runway: [{ suffix: "", meters: 45 }],
	taxiway: [{ suffix: "", meters: 23 }],
}

const BRIDGE_MAJOR_MINOR_BUCKETS: readonly RoadWidthBucket[] = [
	{ suffix: "--narrow", meters: 6, maxMeters: 7.5 },
	{ suffix: "", meters: 10, minMeters: 7.5, maxMeters: 13 },
	{ suffix: "--wide", meters: 15, minMeters: 13 },
]

const BRIDGE_HIGHWAY_LINK_BUCKETS: readonly RoadWidthBucket[] = [
	{ suffix: "--narrow", meters: 6.5, maxMeters: 8.5 },
	{ suffix: "", meters: 11, minMeters: 8.5, maxMeters: 13.5 },
	{ suffix: "--wide", meters: 16, minMeters: 13.5 },
]

const SERVICE_WIDTH_BUCKETS: readonly RoadWidthBucket[] = [{ suffix: "", meters: 4 }]

/**
 * The road class a Protomaps road layer draws, from its layer id, or `null`
 * for a layer drawn at a fixed scale.
 */
export function roadClassOf(layerID: string): RoadClass | null {
	if (!layerID.startsWith("roads_")) return null

	if (layerID === "roads_runway") return "runway"

	if (layerID === "roads_taxiway") return "taxiway"

	for (const roadClass of ["highway", "major", "link", "minor", "other"] as const) {
		if (layerID.includes(`_${roadClass}`)) return roadClass
	}

	return null
}

/**
 * The value of a Protomaps exponential zoom curve at a zoom.
 */
function evaluateCurve(curve: unknown, zoom: number): number {
	const [operator, type, input, ...stops] = curve as [unknown, unknown, unknown, ...number[]]
	const base = Array.isArray(type) && type[0] === "exponential" ? Number(type[1]) : 1

	if (operator !== "interpolate" || !Array.isArray(input) || input[0] !== "zoom" || stops.length < 2) {
		throw new Error(`expected a zoom interpolation, found ${stringifyJSON(curve)}`)
	}

	if (zoom <= stops[0]!) return stops[1]!

	for (let index = 2; index < stops.length; index += 2) {
		const [z0, v0, z1, v1] = [stops[index - 2]!, stops[index - 1]!, stops[index]!, stops[index + 1]!]

		if (zoom <= z1) {
			const t = base === 1 ? (zoom - z0) / (z1 - z0) : (base ** (zoom - z0) - 1) / (base ** (z1 - z0) - 1)

			return v0 + t * (v1 - v0)
		}
	}

	return stops.at(-1)!
}

/**
 * Minimum regional pixel widths for highways and major routes so state highways
 * (such as WA-504 or Maui's Hana Highway) remain legible across z8–z13 mountain views.
 */
const REGIONAL_WIDTH_FLOORS: Partial<Record<RoadClass, ReadonlyArray<readonly [zoom: number, px: number]>>> = {
	highway: [
		[7, 1.1],
		[8, 1.5],
		[9, 2],
		[10, 2.7],
		[11, 3.3],
		[12, 4],
		[13, 4.6],
	],
	major: [
		[8, 0.85],
		[9, 1.25],
		[10, 1.85],
		[11, 2.4],
		[12, 3.1],
		[13, 3.8],
	],
}

function regionalWidthFloor(roadClass: RoadClass, zoom: number): number {
	const stops = REGIONAL_WIDTH_FLOORS[roadClass]

	if (!stops || zoom < stops[0]![0]) return 0

	const last = stops.at(-1)!

	if (zoom >= last[0]) return last[1]

	for (let i = 1; i < stops.length; i++) {
		const [z0, v0] = stops[i - 1]!
		const [z1, v1] = stops[i]!

		if (zoom <= z1) {
			return v0 + ((zoom - z0) / (z1 - z0)) * (v1 - v0)
		}
	}

	return 0
}

/**
 * Camera-only road body width curve for a fixed ground-meter width.
 *
 * Keeps the widest of Protomaps' curve, the regional route floor, and the ground width.
 * Literal outputs let MapLibre evaluate once per frame across all overscaled tiles.
 */
function roadBodyWidthForMeters(
	roadClass: RoadClass,
	protomapsCurve: unknown,
	meters: number,
	overviewMeters?: number,
	widthScale?: { readonly overviewScale?: number; readonly streetScale?: number }
): ExpressionSpecification {
	const stops = (protomapsCurve as number[]).slice(3)
	const firstZoom = stops[0]!
	const zooms = new Set<number>(stops.filter((_, index) => index % 2 === 0))

	for (let zoom = Math.ceil(firstZoom); zoom <= MAX_WIDTH_ZOOM; zoom++) {
		zooms.add(zoom)
	}

	const overviewScale = widthScale?.overviewScale ?? 1
	const streetScale = widthScale?.streetScale ?? 1
	const output: number[] = []

	for (const zoom of [...zooms].toSorted((a, b) => a - b)) {
		const protomaps = Number(evaluateCurve(protomapsCurve, zoom).toFixed(3))
		const regional = Number(regionalWidthFloor(roadClass, zoom).toFixed(3))

		// Preserve explicit zero-width intro stops so minor streets and links do not pop in at tile boundaries.
		if (protomaps === 0 && regional === 0) {
			output.push(zoom, 0)

			continue
		}

		const effectiveMeters = overviewMeters != null && zoom <= WIDTH_BUCKET_MIN_ZOOM ? overviewMeters : meters
		const groundPx = Number((effectiveMeters * pixelsPerMeter(zoom)).toFixed(3))
		const baseWidth = Math.max(protomaps, regional, groundPx)
		const factor = zoom < WIDTH_BUCKET_MIN_ZOOM ? overviewScale : streetScale
		output.push(zoom, factor === 1 ? baseWidth : Number((baseWidth * factor).toFixed(3)))
	}

	return ["interpolate", ["exponential", 2], ["zoom"], ...output] as ExpressionSpecification
}

/**
 * Exact carriageway width in meters for any road feature across all road kinds.
 *
 * Uses OSM `width`, else `lanes * 3.25 m`, else each road kind's typical carriageway width.
 */
export function carriagewayMetersExpression(): ExpressionSpecification {
	const classFallback: ExpressionSpecification = [
		"case",
		["has", "is_link"],
		CLASS_WIDTH_METERS.link,
		[
			"match",
			["get", "kind"],
			"highway",
			CLASS_WIDTH_METERS.highway,
			"major_road",
			CLASS_WIDTH_METERS.major,
			"minor_road",
			CLASS_WIDTH_METERS.minor,
			CLASS_WIDTH_METERS.other,
		],
	]

	return groundWidth(classFallback)
}

/**
 * Evaluates a road feature's carriageway width in meters using {@link carriagewayMetersExpression}
 * precedence: explicit `width`, else `lanes * LANE_WIDTH_METERS`, else the road class default.
 *
 * Returns `0` for non-carriageway features such as `rail`, `ferry`, or `aerialway`.
 */
function roadCarriagewayWidthMeters(properties: Readonly<Record<string, unknown>>): number {
	const kind = String(properties["kind"] ?? "")

	if (kind !== "highway" && kind !== "major_road" && kind !== "minor_road" && kind !== "path" && kind !== "other") {
		return 0
	}

	const explicitWidth = Number(properties["width"])

	if (
		Number.isFinite(explicitWidth) &&
		explicitWidth >= MIN_EXPLICIT_WIDTH_METERS &&
		explicitWidth <= MAX_EXPLICIT_WIDTH_METERS
	) {
		return explicitWidth
	}

	const lanes = Number(properties["lanes"])

	if (Number.isFinite(lanes) && lanes >= 1 && lanes <= MAX_PLAUSIBLE_LANES) {
		return Math.max(MIN_EXPLICIT_WIDTH_METERS, lanes * LANE_WIDTH_METERS)
	}

	const detail = String(properties["kind_detail"] ?? "")

	if (kind === "highway") return CLASS_WIDTH_METERS.highway

	if (kind === "major_road") {
		if (detail === "trunk" || detail === "primary") return 12

		if (detail === "secondary") return 10

		return 8
	}

	if (kind === "minor_road") {
		return detail === "service" ? 4 : 6
	}

	return kind === "path" ? 2.5 : 4
}

function matchBucketMeters(buckets: readonly RoadWidthBucket[], rawMeters: number): number {
	for (const bucket of buckets) {
		if (bucket.minMeters != null && rawMeters < bucket.minMeters) continue

		if (bucket.maxMeters != null && rawMeters >= bucket.maxMeters) continue

		return bucket.meters
	}

	return buckets.at(-1)?.meters ?? rawMeters
}

/**
 * Evaluates a road feature's exact painted carriageway width at street zooms (`z >= 15`).
 *
 * Matches the discrete width bucket drawn by `SurfaceRoadLayers`.
 * Returns `0` for non-carriageway features such as `rail`, `ferry`, or `aerialway`.
 */
export function paintedRoadWidthMeters(properties: Readonly<Record<string, unknown>>): number {
	const rawWidth = roadCarriagewayWidthMeters(properties)

	if (rawWidth <= 0) return 0

	const kind = String(properties["kind"] ?? "")
	const detail = String(properties["kind_detail"] ?? "")
	const isLink = Boolean(properties["is_link"]) || detail.endsWith("_link")

	if (isLink) {
		return matchBucketMeters(ROAD_WIDTH_BUCKETS.link, rawWidth)
	}

	if (kind === "highway") {
		return matchBucketMeters(ROAD_WIDTH_BUCKETS.highway, rawWidth)
	}

	if (kind === "major_road" || kind === "minor_road") {
		return matchBucketMeters(SURFACE_CARRIAGEWAY_BUCKETS, rawWidth)
	}

	return matchBucketMeters(ROAD_WIDTH_BUCKETS.other, rawWidth)
}

/**
 * Evaluates a road feature's effective rendered carriageway width in meters,
 * taking the wider of its raw carriageway width and its rendered width-bucket floor.
 *
 * Keeps tree road-masking aligned with the painted asphalt on narrow links and streets
 * whose bucket floor (for example 6.5 m for a 1-lane link) exceeds `lanes * 3.25 m`.
 */
export function renderedRoadWidthMeters(properties: Readonly<Record<string, unknown>>): number {
	const rawWidth = roadCarriagewayWidthMeters(properties)

	if (rawWidth <= 0) return 0

	return Math.max(rawWidth, paintedRoadWidthMeters(properties))
}

/**
 * Converts a ground-meter width or offset value into an exponential base-2
 * pixel curve through `MAX_WIDTH_ZOOM` (z24) so street markings, sidewalks,
 * and bike lanes stay locked to road carriageways at every street zoom.
 */
export function metersToPixelsCurve(
	meters: number | ExpressionSpecification,
	options?: {
		readonly rampFromZoom?: number
		readonly rampFromPixels?: number
		readonly floorPixels?: number
	}
): ExpressionSpecification {
	const zBase = 17
	const px17 = Number(pixelsPerMeter(zBase).toPrecision(6))
	const px24 = Number(pixelsPerMeter(MAX_WIDTH_ZOOM).toPrecision(6))

	const scale = (px: number): number | ExpressionSpecification => {
		const raw: number | ExpressionSpecification =
			typeof meters === "number" ? Number((meters * px).toFixed(3)) : ["*", meters, px]

		if (options?.floorPixels != null) {
			return typeof raw === "number" ? Math.max(options.floorPixels, raw) : ["max", options.floorPixels, raw]
		}

		return raw
	}

	const stops: Array<number | ExpressionSpecification> = []

	if (options?.rampFromZoom != null && options.rampFromPixels != null) {
		stops.push(options.rampFromZoom, options.rampFromPixels)
	}

	stops.push(zBase, scale(px17), MAX_WIDTH_ZOOM, scale(px24))

	return ["interpolate", ["exponential", 2], ["zoom"], ...stops] as ExpressionSpecification
}

function combineBucketFilter(
	existingFilter: FilterSpecification | undefined,
	metersExpr: ExpressionSpecification,
	bucket: RoadWidthBucket
): FilterSpecification | undefined {
	const clauses: ExpressionSpecification[] = []

	if (existingFilter) {
		clauses.push(existingFilter as ExpressionSpecification)
	}

	if (bucket.minMeters != null) {
		clauses.push([">=", metersExpr, bucket.minMeters])
	}

	if (bucket.maxMeters != null) {
		clauses.push(["<", metersExpr, bucket.maxMeters])
	}

	if (!clauses.length) return undefined

	if (clauses.length === 1) return clauses[0] as FilterSpecification

	return ["all", ...clauses] as FilterSpecification
}

/**
 * Optional overrides for {@link expandGroundWidthLayers} bucket selection.
 */
export interface GroundWidthExpansionOptions {
	/**
	 * When `false`, emits one unsplit camera-only ground-width layer using the class default width.
	 *
	 * @defaultValue true
	 */
	readonly splitBuckets?: boolean
	/**
	 * Uses unified cross-class bridge buckets and {@link carriagewayMetersExpression} filtering.
	 */
	readonly bridgeGroup?: "major-minor" | "highway-link"
	/**
	 * Explicit ground width in meters used when `splitBuckets` is `false`.
	 */
	readonly fixedMeters?: number
	/**
	 * Optional Look Dev width multipliers for overview (`z < 15`) and street (`z >= 15`) zooms.
	 */
	readonly widthScale?: { readonly overviewScale?: number; readonly streetScale?: number }
}

function sumZoomCurves(
	bodyCurve: ExpressionSpecification,
	apronCurve: ExpressionSpecification,
	apronMultiplier: number
): ExpressionSpecification {
	const bodyStops = (bodyCurve as number[]).slice(3)
	const apronStops = (apronCurve as number[]).slice(3)
	const zooms = new Set<number>()

	for (let i = 0; i < bodyStops.length; i += 2) {
		zooms.add(bodyStops[i]!)
	}

	for (let i = 0; i < apronStops.length; i += 2) {
		zooms.add(apronStops[i]!)
	}

	const output: number[] = []

	for (const zoom of [...zooms].toSorted((a, b) => a - b)) {
		const total = evaluateCurve(bodyCurve, zoom) + apronMultiplier * evaluateCurve(apronCurve, zoom)
		output.push(zoom, Number(total.toFixed(3)))
	}

	return ["interpolate", ["exponential", 2], ["zoom"], ...output] as ExpressionSpecification
}

/**
 * Builds one camera-only ground-width layer for an explicit width in meters.
 *
 * Street-zoom (`z >= 15`) road buckets share one width via data-driven color and `line-sort-key`.
 * Surface casings emit one solid `line-width` stroke so opaque road fills cover the center.
 */
export function buildFixedGroundWidthLayer<T extends LayerSpecification>(
	layer: T,
	roadClass: RoadClass,
	meters: number,
	options?: {
		readonly minMeters?: number
		readonly maxMeters?: number
		readonly overviewMeters?: number
		readonly metersExpression?: ExpressionSpecification
		readonly widthScale?: { readonly overviewScale?: number; readonly streetScale?: number }
	}
): T {
	if (layer.type !== "line" || !layer.paint) return layer

	const metersExpr = options?.metersExpression ?? carriagewayMetersExpression()

	const filter = combineBucketFilter(layer.filter, metersExpr, {
		suffix: "",
		meters,
		minMeters: options?.minMeters,
		maxMeters: options?.maxMeters,
	})

	const paint = { ...layer.paint }
	const gap = layer.paint["line-gap-width"]
	const width = layer.paint["line-width"]

	if (gap != null) {
		const bodyCurve = roadBodyWidthForMeters(roadClass, gap, meters, options?.overviewMeters, options?.widthScale)

		if (Array.isArray(width)) {
			paint["line-width"] = sumZoomCurves(bodyCurve, width as ExpressionSpecification, 2)
			delete paint["line-gap-width"]
		} else {
			paint["line-gap-width"] = bodyCurve
		}
	} else if (width != null) {
		paint["line-width"] = roadBodyWidthForMeters(roadClass, width, meters, options?.overviewMeters, options?.widthScale)
	}

	return {
		...layer,
		...(filter ? { filter } : {}),
		paint: paint as NonNullable<T["paint"]>,
	}
}

/**
 * Expands a road line layer into camera-only ground-width bucket layers.
 *
 * A road fill sets the body as `line-width`.
 * A casing sets it as `line-gap-width` and keeps its own `line-width` as the outline.
 *
 * Each bucket filters by carriageway width so every paint property stays free of data
 * expressions and MapLibre evaluates exact zoom scaling across all pitched tiles.
 */
export function expandGroundWidthLayers<T extends LayerSpecification>(
	layer: T,
	options?: GroundWidthExpansionOptions
): T[] {
	const roadClass = roadClassOf(layer.id)

	if (!roadClass || layer.type !== "line" || !layer.paint) return [layer]

	const buckets =
		options?.bridgeGroup === "major-minor"
			? BRIDGE_MAJOR_MINOR_BUCKETS
			: options?.bridgeGroup === "highway-link"
				? BRIDGE_HIGHWAY_LINK_BUCKETS
				: roadClass === "minor" && layer.id.includes("_service")
					? SERVICE_WIDTH_BUCKETS
					: ROAD_WIDTH_BUCKETS[roadClass]

	const metersExpr = options?.bridgeGroup ? carriagewayMetersExpression() : groundWidth(CLASS_WIDTH_METERS[roadClass])
	const gap = layer.paint["line-gap-width"]
	const width = layer.paint["line-width"]

	const buildPaint = (meters: number, overviewMeters?: number): NonNullable<T["paint"]> => {
		const paint = { ...layer.paint }

		if (gap != null) {
			paint["line-gap-width"] = roadBodyWidthForMeters(roadClass, gap, meters, overviewMeters, options?.widthScale)
		} else if (width != null) {
			paint["line-width"] = roadBodyWidthForMeters(roadClass, width, meters, overviewMeters, options?.widthScale)
		}

		return paint as NonNullable<T["paint"]>
	}

	if (options?.splitBuckets === false) {
		const defaultBucket = buckets.find((bucket) => bucket.suffix === "") ?? buckets[0]!
		const meters = options.fixedMeters ?? defaultBucket.meters

		return [
			{
				...layer,
				paint: buildPaint(meters),
			},
		]
	}

	if (buckets.length === 1) {
		const bucket = buckets[0]!
		const filter = combineBucketFilter(layer.filter, metersExpr, bucket)

		return [
			{
				...layer,
				id: `${layer.id}${bucket.suffix}`,
				...(filter ? { filter } : {}),
				paint: buildPaint(bucket.meters),
			},
		]
	}

	// Emit every width bucket across the layer's full zoom range with no z15 overview split.
	// A z15 minzoom/maxzoom split drops roads on pitched z14 midground or z15 foreground tiles
	// because MapLibre compiles buckets against each tile's zoom rather than the camera zoom.
	const expanded: T[] = []

	for (const bucket of buckets) {
		const filter = combineBucketFilter(layer.filter, metersExpr, bucket)

		expanded.push({
			...layer,
			id: `${layer.id}${bucket.suffix}`,
			...(filter ? { filter } : {}),
			paint: buildPaint(bucket.meters),
		})
	}

	return expanded
}
