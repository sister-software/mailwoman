// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   GeoJSON Bounding Boxes
 */

import { toRad } from "#coordinate/formats"
import type { PolygonLiteral } from "#geometries/polygon"
import { rectanglePolygon } from "#geometries/shapes"
import { clampLatitude, wrapLongitude } from "#position"
import { CoordinateProjection } from "#projection"

/**
 * Kilometers per degree of latitude.
 * The value is nearly constant on a sphere.
 */
const KM_PER_DEGREE_LATITUDE = 111

/**
 * Floor for cos(latitude) so a polar bbox stays finite.
 *
 * See {@linkcode bboxAround}.
 */
const MIN_COS_LATITUDE = 1e-6

/**
 * Arity of a 2D bounding box: `[west, south, east, north]`.
 */
const BBOX_2D_LENGTH = 4

/**
 * Arity of a 3D bounding box: `[west, south, minElevation, east, north, maxElevation]`.
 */
const BBOX_3D_LENGTH = 6

// #region Bounding Box Literals

/**
 * A 2-dimensional rectangular area that can be determined by two longitudes and two latitudes.
 *
 * @category GeoJSON
 * @category Bounding Box
 * @see {@linkcode BBox} for additional information.
 * @see {@linkcode BBox3DLiteral} for 3-dimensional bounding boxes.
 * @see {@linkcode isBBox} for type-predicates.
 * @see {@link https://tools.ietf.org/html/rfc7946#section-5 GeoJSON Bounding Boxes}
 */
export type BBox2DLiteral = [
	/**
	 * The most western longitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -180.0
	 * @maximum 180.0
	 */
	minLongitude: number,
	/**
	 * The most southern latitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -90.0
	 * @maximum 90.0
	 */
	minLatitude: number,
	/**
	 * The most eastern longitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -180.0
	 * @maximum 180.0
	 */
	maxLongitude: number,
	/**
	 * The most northern latitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -90.0
	 * @maximum 90.0
	 */
	maxLatitude: number,
]

/**
 * A 3-dimensional rectangular area bounded by two longitudes and two latitudes.
 * Two altitudes set its vertical bounds.
 *
 * @category GeoJSON
 * @category Bounding Box
 * @see {@linkcode BBox} for additional information.
 * @see {@linkcode BBox2DLiteral} for a 2-dimensional bounding box.
 * @see {@link https://tools.ietf.org/html/rfc7946#section-5 GeoJSON Bounding Boxes}
 */
export type BBox3DLiteral = [
	/**
	 * The most western longitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -180.0
	 * @maximum 180.0
	 */
	minLongitude: number,
	/**
	 * The most southern latitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -90.0
	 * @maximum 90.0
	 */
	minLatitude: number,

	/**
	 * Altitude of the most western longitude (in decimal degrees) of the coordinate range.
	 */
	minAltitude: number,
	/**
	 * The most eastern longitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -180.0
	 * @maximum 180.0
	 */
	maxLongitude: number,
	/**
	 * The most northern latitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -90.0
	 * @maximum 90.0
	 */
	maxLatitude: number,

	/**
	 * Altitude of the most eastern longitude (in decimal degrees) of the coordinate range.
	 */
	maxAltitude: number,
]

// #endregion

// #region Type Predicates

/**
 * Type-predicate for 2-dimensional bounding boxes (`[west, south, east, north]`).
 *
 * This is useful when determining the type of bounding box in a GeoJSON object.
 *
 * @category GeoJSON
 * @category Bounding Box
 */
export function is2DBBox(input: unknown): input is BBox2DLiteral {
	return Array.isArray(input) && input.length === BBOX_2D_LENGTH
}

/**
 * Type-predicate for 3-dimensional bounding boxes.
 *
 * This is useful when determining the type of bounding box in a GeoJSON object.
 *
 * @category GeoJSON
 * @category Bounding Box
 */
export function is3DBBox(input: unknown): input is BBox3DLiteral {
	return Array.isArray(input) && input.length === BBOX_3D_LENGTH
}

/**
 * Type-predicate to determine if the given input is a bounding box.
 *
 * @category GeoJSON
 * @category Bounding Box
 */
export function isBBox(input: unknown): input is BBox2DLiteral | BBox3DLiteral {
	return Array.isArray(input) && (input.length === BBOX_2D_LENGTH || input.length === BBOX_3D_LENGTH)
}

/**
 * Type-predicate to determine if the given input is a GeoBoundingBox instance.
 *
 * Note that this function only checks if the input is an instance of the GeoBoundingBox class.
 * `instanceof` checks are not reliable in JavaScript, so this function should be used with caution.
 *
 * @category GeoJSON
 */
export function isGeoBoundingBox(input: unknown): input is GeoBoundingBox {
	return input instanceof GeoBoundingBox
}

// #endregion

/**
 * Input for creating a GeoBoundingBox instance.
 */
export type GeoBoundingBoxInput = BBox2DLiteral | BBox3DLiteral | GeoBoundingBox

// MARK: - GeoBoundingBox

/**
 * A bounding box to represent the coordinate range of a GeoJSON object.
 *
 * This is useful when defining the extent of a GeoJSON object, such as the minimum
 * and maximum coordinates of the object's Geometries, Features, or Feature Collections.
 */
export class GeoBoundingBox {
	// #region Properties

	public projection: CoordinateProjection

	/**
	 * The most western longitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -180.0
	 * @maximum 180.0
	 */
	#minLongitude: number
	/**
	 * The most southern latitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -90.0
	 * @maximum 90.0
	 */
	#minLatitude: number

	/**
	 * Altitude of the most western longitude (in decimal degrees) of the coordinate range.
	 */
	#minAltitude: number
	/**
	 * The most eastern longitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -180.0
	 * @maximum 180.0
	 */
	#maxLongitude: number
	/**
	 * The most northern latitude (in decimal degrees) of the coordinate range.
	 *
	 * @minimum -90.0
	 * @maximum 90.0
	 */
	#maxLatitude: number

	/**
	 * Altitude of the most eastern longitude (in decimal degrees) of the coordinate range.
	 */
	#maxAltitude: number

	// #endregion

	// #region Accessors

	public get minLongitude() {
		return this.#minLongitude
	}
	public set minLongitude(value: number) {
		this.#minLongitude = wrapLongitude(value)
	}

	public get minLatitude() {
		return this.#minLatitude
	}
	public set minLatitude(value: number) {
		this.#minLatitude = clampLatitude(value)
	}

	public get maxLongitude() {
		return this.#maxLongitude
	}
	public set maxLongitude(value: number) {
		this.#maxLongitude = wrapLongitude(value)
	}

	public get maxLatitude() {
		return this.#maxLatitude
	}
	public set maxLatitude(value: number) {
		this.#maxLatitude = clampLatitude(value)
	}

	public get minAltitude() {
		return this.#minAltitude
	}
	public set minAltitude(value: number) {
		this.#minAltitude = value
	}

	public get maxAltitude() {
		return this.#maxAltitude
	}

	public set maxAltitude(value: number) {
		this.#maxAltitude = value
	}

	public get east(): number {
		return this.#maxLongitude
	}

	public set east(value: number) {
		this.#maxLongitude = wrapLongitude(value)
	}

	public get north(): number {
		return this.#maxLatitude
	}

	public set north(value: number) {
		this.#maxLatitude = clampLatitude(value)
	}

	public get south(): number {
		return this.#minLatitude
	}

	public set south(value: number) {
		this.#minLatitude = clampLatitude(value)
	}

	public get west(): number {
		return this.#minLongitude
	}

	public set west(value: number) {
		this.#minLongitude = wrapLongitude(value)
	}

	public get elevation(): number {
		return this.#maxAltitude
	}

	public set elevation(value: number) {
		this.#maxAltitude = value
	}

	public get depth(): number {
		return this.#minAltitude
	}

	public set depth(value: number) {
		this.#minAltitude = value
	}

	public [Symbol.iterator]() {
		return this.toJSON()[Symbol.iterator]()
	}

	// #endregion

	// #region Constructors

	/**
	 * Creates a blank GeoBoundingBox instance.
	 */
	constructor()
	/**
	 * Creates a new GeoBoundingBox instance from the given 2D bounding box.
	 */
	constructor(bbox: BBox2DLiteral, projection?: CoordinateProjection)

	/**
	 * Creates a new GeoBoundingBox instance from the given 3D bounding box.
	 */
	constructor(bbox: BBox3DLiteral, projection?: CoordinateProjection)

	constructor(input?: GeoBoundingBoxInput, projection?: CoordinateProjection)
	constructor(input?: GeoBoundingBoxInput, projection?: CoordinateProjection) {
		let bbox: BBox2DLiteral | BBox3DLiteral

		if (input instanceof GeoBoundingBox) {
			bbox = input.toJSON()
		} else if (isBBox(input)) {
			bbox = input
		} else {
			bbox = [0, 0, 0, 0]
		}

		const [
			// ---
			minLongitude = 0,
			minLatitude = 0,
			maxLongitude = 0,
			maxLatitude = 0,
			minAltitude = 0,
			maxAltitude = 0,
		] = bbox

		this.#minLongitude = minLongitude
		this.#minLatitude = minLatitude
		this.#maxLongitude = maxLongitude
		this.#maxLatitude = maxLatitude
		this.#minAltitude = minAltitude
		this.#maxAltitude = maxAltitude
		this.projection = projection ?? CoordinateProjection.WGS84
	}

	// #endregion

	// #region Predicates

	public is3D() {
		return this.#minAltitude !== 0 || this.#maxAltitude !== 0
	}

	public is2D() {
		return !this.is3D()
	}

	// #endregion

	// #region Conversion

	/**
	 * Converts the 2D GeoBoundingBox to an array literal.
	 */
	public toJSON2D(): BBox2DLiteral {
		return [
			// ---
			this.#minLongitude,
			this.#minLatitude,
			this.#maxLongitude,
			this.#maxLatitude,
		]
	}

	/**
	 * Converts the 3D GeoBoundingBox to an array literal.
	 */
	public toJSON3D(): BBox3DLiteral {
		return [
			// ---
			this.#minLongitude,
			this.#minLatitude,
			this.#minAltitude,
			this.#maxLongitude,
			this.#maxLatitude,
			this.#maxAltitude,
		]
	}

	public toJSON(): BBox2DLiteral | BBox3DLiteral {
		if (this.is3D()) return this.toJSON3D()

		return this.toJSON2D()
	}

	/**
	 * Converts the GeoBoundingBox to a GeoJSON Polygon, omitting the altitude.
	 */
	public to2DPolygon(): PolygonLiteral {
		const { minLatitude, maxLatitude, minLongitude, maxLongitude } = this

		return rectanglePolygon(minLongitude, minLatitude, maxLongitude, maxLatitude)
	}

	/**
	 * Converts the GeoBoundingBox to a Well-Known-Text (WKT) string.
	 *
	 * This is useful when building Spatialite query parameters.
	 */
	public to2DEWKT(): string {
		const { minLatitude, maxLatitude, minLongitude, maxLongitude } = this

		return `SRID=${this.projection};POLYGON((${minLongitude} ${minLatitude}, ${maxLongitude} ${minLatitude}, ${maxLongitude} ${maxLatitude}, ${minLongitude} ${maxLatitude}, ${minLongitude} ${minLatitude}))`
	}

	// #endregion
}

// #region Equirectangular bbox around a point

/**
 * Plain latitude and longitude bounds in decimal degrees.
 */
export interface LatLonBounds {
	minLat: number
	maxLat: number
	minLon: number
	maxLon: number
}

/**
 * Type-predicate for a {@linkcode LatLonBounds} object with four numeric bounds.
 */
export function isLatLonBounds(input: unknown): input is LatLonBounds {
	if (!input || typeof input !== "object") return false

	const { minLat, maxLat, minLon, maxLon } = input as Record<string, unknown>

	return (
		typeof minLat === "number" && typeof maxLat === "number" && typeof minLon === "number" && typeof maxLon === "number"
	)
}

/**
 * Mean WGS-84 spherical Earth radius in meters, shared by bounding-box and ring area math.
 */
export const MEAN_EARTH_RADIUS_M = 6_371_008.8

/**
 * Whether the bounds contain the point, edges included.
 */
export function latLonBoundsContain(bounds: LatLonBounds, lat: number, lon: number): boolean {
	return lat >= bounds.minLat && lat <= bounds.maxLat && lon >= bounds.minLon && lon <= bounds.maxLon
}

/**
 * Splits `bounds` at the antimeridian (`±180°`) when `minLon > maxLon`.
 *
 * Non-wrapping bounds return as a single-element array.
 * Antimeridian-crossing bounds return `[easternHalf, westernHalf]`, each with `minLon <= maxLon`.
 *
 * @public
 */
export function splitBoundsAtAntimeridian(bounds: LatLonBounds): LatLonBounds[] {
	if (bounds.minLon <= bounds.maxLon) {
		return [bounds]
	}

	return [
		{ minLat: bounds.minLat, maxLat: bounds.maxLat, minLon: bounds.minLon, maxLon: 180 },
		{ minLat: bounds.minLat, maxLat: bounds.maxLat, minLon: -180, maxLon: bounds.maxLon },
	]
}

/**
 * Returns the rectangular intersection of two non-wrapping {@linkcode LatLonBounds},
 * or `null` when the boxes are disjoint or have zero overlap on either axis.
 *
 * @public
 */
export function boundsIntersect(a: LatLonBounds, b: LatLonBounds): LatLonBounds | null {
	const minLat = Math.max(a.minLat, b.minLat)
	const maxLat = Math.min(a.maxLat, b.maxLat)
	const minLon = Math.max(a.minLon, b.minLon)
	const maxLon = Math.min(a.maxLon, b.maxLon)

	if (minLat > maxLat || minLon > maxLon) return null

	return { minLat, maxLat, minLon, maxLon }
}

/**
 * Spherical surface area of a lat/lon bounding box in square meters on the mean Earth sphere.
 *
 * Antimeridian-crossing boxes (`minLon > maxLon`) split across `±180°` and sum both halves.
 * Zero-width or inverted-latitude boxes return `0`.
 *
 * @public
 */
export function boundsAreaM2(bounds: LatLonBounds): number {
	if (bounds.maxLat <= bounds.minLat) return 0

	let total = 0

	for (const part of splitBoundsAtAntimeridian(bounds)) {
		const lonSpanRad = toRad(Math.max(0, part.maxLon - part.minLon))
		const sinSpan = Math.sin(toRad(part.maxLat)) - Math.sin(toRad(part.minLat))

		if (lonSpanRad > 0 && sinSpan > 0) {
			total += MEAN_EARTH_RADIUS_M * MEAN_EARTH_RADIUS_M * lonSpanRad * sinSpan
		}
	}

	return total
}

/**
 * Approximate bounds `radiusKM` in each direction around a point.
 *
 * The spherical-Earth equirectangular approximation: 1° latitude ≈ 111 km globally,
 * 1° longitude ≈ 111 km × cos(lat).
 * It is a filter rather than an answer.
 *
 * It over-selects near the poles and along a long east-west span.
 * Callers must re-check survivors with an exact haversine distance.
 *
 * The approximation may admit points outside the radius.
 * It includes every point within the radius.
 */
export function bboxAround(lat: number, lon: number, radiusKM: number): LatLonBounds {
	const latDelta = radiusKM / KM_PER_DEGREE_LATITUDE
	// cos(±90°) is 0.
	// A zero denominator would make the longitude delta infinite and select the whole globe.
	// Clamp so a polar query stays a wide band rather than becoming unbounded.
	const cosLat = Math.max(Math.cos(toRad(lat)), MIN_COS_LATITUDE)
	const lonDelta = radiusKM / (KM_PER_DEGREE_LATITUDE * cosLat)

	return {
		minLat: lat - latDelta,
		maxLat: lat + latDelta,
		minLon: lon - lonDelta,
		maxLon: lon + lonDelta,
	}
}

// #endregion
