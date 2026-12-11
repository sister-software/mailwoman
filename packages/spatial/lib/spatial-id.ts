// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Japan Ouranos Spatial ID v1.2 (空間ID) 3D voxel codec.
 *
 * Implements the Information-technology Promotion Agency, Japan (IPA)
 * "Definitions of Spatial ID, Spatial Voxel, and Extended Specifications" Version 1.2:
 *
 * - Standard Spatial ID (`z/f/x/y`): Web Mercator hierarchical tile pyramid extended
 *   with a signed vertical altitude index `f` over reference height `H = 2^25` meters
 *   (`33,554,432 m`), covering latitudes within `[-85.05112877980659°, +85.05112877980659°]`.
 * - Polar Spatial ID (`-z/f/x/y`): IPA v1.2 Section 1.5.4 extended specification using
 *   spherical Transverse Mercator centered on the Prime Meridian (`longitude = 0°`,
 *   sphere radius `6,378,137 m`) to cover Arctic and Antarctic latitudes beyond the
 *   Web Mercator extent up to `±90°`.
 *
 * @see {@link https://www.ipa.go.jp/en/digital/architecture-guidelines/definition-of-spatial-id-and-spatial-voxel.html | IPA Spatial ID Specification}
 */

import type { Validated } from "@mailwoman/recognizer/types"

import { isValidLatitude, isValidLongitude } from "#coordinate/bounds"
import { centralAngle, ConversionFactor, EARTH_RADII } from "#distance"
import type { Coordinates3D } from "#position"

/**
 * Minimum zoom level for a standard Spatial ID (`z = 0`).
 *
 * @public
 */
export const SPATIAL_ID_MIN_ZOOM = 0

/**
 * Maximum zoom level supported by this Spatial ID codec (`z = 35`).
 *
 * @public
 */
export const SPATIAL_ID_MAX_ZOOM = 35

/**
 * Reference vertical extent `H = 2^25` meters (`33,554,432 m`) at zoom level `z = 0`.
 *
 * At zoom `z`, each voxel spans `2^(25 - z)` meters vertically.
 *
 * @public
 */
export const SPATIAL_ID_REFERENCE_HEIGHT_M = 2 ** 25

/**
 * Maximum absolute latitude covered by the standard Web Mercator Spatial ID pyramid,
 * equal to `atan(sinh(π)) * 180 / π` (`≈ 85.05112877980659°`).
 *
 * Latitudes with `|latitude| > SPATIAL_ID_MAX_WEB_MERCATOR_LAT` encode as v1.2 Polar Spatial IDs.
 *
 * @public
 */
export const SPATIAL_ID_MAX_WEB_MERCATOR_LAT = Math.atan(Math.sinh(Math.PI)) * ConversionFactor.RadiansToDegrees

const SPATIAL_ID_PREFIX_RE = /^(?:spatial-id|zfxy):/iu
const CANONICAL_UNSIGNED_RE = /^(?:0|[1-9]\d*)$/u
const CANONICAL_SIGNED_RE = /^(?:0|-?[1-9]\d*)$/u

/**
 * Number of slash-separated components in a Spatial ID (`z/f/x/y`).
 */
const SPATIAL_ID_PART_COUNT = 4

/**
 * Normalized Transverse Mercator `v` coordinate of the North Pole (`eta = +π/2`).
 */
const POLAR_NORTH_POLE_V = 0.25

/**
 * Normalized Transverse Mercator `v` coordinate of the South Pole (`eta = -π/2`).
 */
const POLAR_SOUTH_POLE_V = 0.75

/**
 * Normalized Transverse Mercator `u` coordinate of the Prime Meridian (`xi = 0`).
 */
const POLAR_PRIME_MERIDIAN_U = 0.5

/**
 * Parsed integer components of an IPA Spatial ID v1.2 voxel.
 *
 * @public
 */
export interface SpatialIDComponents {
	/**
	 * Non-negative zoom level (`0 <= z <= 35` for standard voxels; `1 <= z <= 35` for polar voxels).
	 */
	readonly z: number
	/**
	 * Signed vertical index (`|f| < 2^z`), positive above the geoid and negative underground.
	 */
	readonly f: number
	/**
	 * Horizontal west-to-east index (`0 <= x < 2^z`).
	 */
	readonly x: number
	/**
	 * Horizontal north-to-south index (`0 <= y < 2^z`).
	 */
	readonly y: number
	/**
	 * `true` when the identifier uses the v1.2 Polar Spatial ID (`-z/f/x/y`) Transverse Mercator pyramid.
	 */
	readonly polar: boolean
}

/**
 * Horizontal and vertical geographic bounds of one Spatial ID voxel.
 *
 * @public
 */
export interface SpatialIDBounds {
	/**
	 * Horizontal bounding box `[west, south, east, north]` in WGS 84 degrees.
	 */
	readonly bbox: readonly [west: number, south: number, east: number, north: number]
	/**
	 * Vertical altitude interval `[minAltitudeM, maxAltitudeM]` in meters above the geoid.
	 */
	readonly altitudeBoundsM: readonly [minAltitudeM: number, maxAltitudeM: number]
}

/**
 * Decoded 3D geometry of one IPA Spatial ID v1.2 voxel.
 *
 * @public
 */
export interface DecodedSpatialID extends SpatialIDComponents, SpatialIDBounds {
	/**
	 * Canonical Spatial ID string (`z/f/x/y` or polar `-z/f/x/y`).
	 */
	readonly code: Validated.SpatialID
	/**
	 * Voxel center in GeoJSON 3D position order `[longitude, latitude, altitude]`.
	 */
	readonly center: Coordinates3D
	/**
	 * Horizontal circumradius from the voxel center to its farthest corner, in meters (minimum 1).
	 */
	readonly uncertaintyM: number
}

function formatSpatialID(components: SpatialIDComponents): Validated.SpatialID {
	const prefix = components.polar ? "-" : ""

	return `${prefix}${components.z}/${components.f}/${components.x}/${components.y}` as Validated.SpatialID
}

/**
 * Converts normalized standard Web Mercator tile coordinates `(u, v)` in `[0, 1]^2`
 * to WGS 84 `[longitude, latitude]` in degrees.
 */
function standardUVToLonLat(u: number, v: number): readonly [longitude: number, latitude: number] {
	const longitude = u * 360 - 180
	const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * ConversionFactor.RadiansToDegrees

	return [longitude, latitude]
}

/**
 * Converts normalized v1.2 Polar Transverse Mercator coordinates `(u, v)` in
 * `[0, 1]^2` to WGS 84 `[longitude, latitude]` in degrees.
 *
 * The central meridian is the Prime Meridian (`longitude = 0°`), matching IPA v1.2 Section 1.5.4.
 */
function polarUVToLonLat(u: number, v: number): readonly [longitude: number, latitude: number] {
	const xi = Math.PI * (2 * u - 1)
	const eta = Math.PI * (1 - 2 * v)
	const sinLat = Math.max(-1, Math.min(1, Math.sin(eta) / Math.cosh(xi)))
	const latitude = Math.asin(sinLat) * ConversionFactor.RadiansToDegrees
	const longitude = Math.atan2(Math.sinh(xi), Math.cos(eta)) * ConversionFactor.RadiansToDegrees

	return [longitude, latitude]
}

function voxelCorners(components: SpatialIDComponents): ReadonlyArray<readonly [longitude: number, latitude: number]> {
	const n = 2 ** components.z
	const u0 = components.x / n
	const u1 = (components.x + 1) / n
	const v0 = components.y / n
	const v1 = (components.y + 1) / n
	const project = components.polar ? polarUVToLonLat : standardUVToLonLat

	return [project(u0, v0), project(u1, v0), project(u0, v1), project(u1, v1)]
}

function voxelVerticalBounds(z: number, f: number): readonly [minAltitudeM: number, maxAltitudeM: number] {
	const voxelHeightM = 2 ** (25 - z)

	return [f * voxelHeightM, (f + 1) * voxelHeightM]
}

function voxelHorizontalBBox(
	components: SpatialIDComponents
): readonly [west: number, south: number, east: number, north: number] {
	const n = 2 ** components.z
	const u0 = components.x / n
	const u1 = (components.x + 1) / n
	const v0 = components.y / n
	const v1 = (components.y + 1) / n

	if (!components.polar) {
		const [west, north] = standardUVToLonLat(u0, v0)
		const [east, south] = standardUVToLonLat(u1, v1)

		return [west, south, east, north]
	}

	// Sample the four corners and four edge midpoints of the Transverse Mercator tile.
	const uMid = (u0 + u1) / 2
	const vMid = (v0 + v1) / 2

	const samples = [
		polarUVToLonLat(u0, v0),
		polarUVToLonLat(u1, v0),
		polarUVToLonLat(u0, v1),
		polarUVToLonLat(u1, v1),
		polarUVToLonLat(uMid, v0),
		polarUVToLonLat(uMid, v1),
		polarUVToLonLat(u0, vMid),
		polarUVToLonLat(u1, vMid),
	]

	let west = Infinity
	let east = -Infinity
	let south = Infinity
	let north = -Infinity

	for (const [lon, lat] of samples) {
		west = Math.min(west, lon)
		east = Math.max(east, lon)
		south = Math.min(south, lat)
		north = Math.max(north, lat)
	}

	const touchesNorthPole =
		u0 <= POLAR_PRIME_MERIDIAN_U && POLAR_PRIME_MERIDIAN_U <= u1 && v0 <= POLAR_NORTH_POLE_V && POLAR_NORTH_POLE_V <= v1

	const touchesSouthPole =
		u0 <= POLAR_PRIME_MERIDIAN_U && POLAR_PRIME_MERIDIAN_U <= u1 && v0 <= POLAR_SOUTH_POLE_V && POLAR_SOUTH_POLE_V <= v1

	if (touchesNorthPole) {
		north = 90
		west = -180
		east = 180
	}

	if (touchesSouthPole) {
		south = -90
		west = -180
		east = 180
	}

	return [west, south, east, north]
}

/**
 * Parses a standard (`z/f/x/y`), polar (`-z/f/x/y`), or prefixed (`spatial-id:...`, `zfxy:...`)
 *
 * IPA Spatial ID v1.2 string into validated integer voxel components.
 *
 * Components must use canonical integer spelling without leading zeros or `-0`.
 * Ranges require `0 <= z <= 35` (`1 <= z <= 35` when polar), `0 <= x < 2^z`,
 * `0 <= y < 2^z`, and `|f| < 2^z`.
 *
 * @param input - Raw or validated Spatial ID string.
 * @returns Validated voxel components `{ z, f, x, y, polar }`.
 * @throws {RangeError} When `input` fails syntax or range validation.
 * @public
 */
export function parseSpatialID(input: string): SpatialIDComponents {
	const trimmed = input.trim()
	const body = trimmed.replace(SPATIAL_ID_PREFIX_RE, "")
	const parts = body.split("/")

	if (parts.length !== SPATIAL_ID_PART_COUNT) {
		throw new RangeError(`Invalid Spatial ID "${input}": expected four slash-separated components z/f/x/y`)
	}

	const [zPart, fPart, xPart, yPart] = parts as [string, string, string, string]

	if (
		!CANONICAL_SIGNED_RE.test(zPart) ||
		!CANONICAL_SIGNED_RE.test(fPart) ||
		!CANONICAL_UNSIGNED_RE.test(xPart) ||
		!CANONICAL_UNSIGNED_RE.test(yPart)
	) {
		throw new RangeError(`Invalid Spatial ID "${input}": components must be canonical integers without leading zeros`)
	}

	const zRaw = Number(zPart)
	const polar = zRaw < 0
	const z = polar ? -zRaw : zRaw

	if (!Number.isSafeInteger(z) || z > SPATIAL_ID_MAX_ZOOM || (polar && z < 1)) {
		throw new RangeError(
			`Invalid Spatial ID "${input}": zoom ${zRaw} is outside 0..${SPATIAL_ID_MAX_ZOOM} (or -${SPATIAL_ID_MAX_ZOOM}..-1 for polar)`
		)
	}

	const limit = 2 ** z
	const f = Number(fPart)
	const x = Number(xPart)
	const y = Number(yPart)

	if (!Number.isSafeInteger(f) || Math.abs(f) >= limit) {
		throw new RangeError(`Invalid Spatial ID "${input}": vertical index ${fPart} is outside |f| < 2^${z}`)
	}

	if (!Number.isSafeInteger(x) || x < 0 || x >= limit) {
		throw new RangeError(`Invalid Spatial ID "${input}": x index ${xPart} is outside 0..${limit - 1}`)
	}

	if (!Number.isSafeInteger(y) || y < 0 || y >= limit) {
		throw new RangeError(`Invalid Spatial ID "${input}": y index ${yPart} is outside 0..${limit - 1}`)
	}

	return { z, f, x, y, polar }
}

/**
 * Encodes WGS 84 coordinates and altitude above the geoid into an IPA Spatial ID v1.2 string.
 *
 * Coordinates within `|latitude| <= 85.05112877980659°` use standard Web Mercator (`z/f/x/y`).
 * Coordinates beyond that latitude use Polar Transverse Mercator (`-z/f/x/y`) and require `zoom >= 1`.
 *
 * @param latitude - WGS 84 latitude in degrees (`[-90, 90]`).
 * @param longitude - WGS 84 longitude in degrees (`[-180, 180]`).
 * @param altitudeM - Altitude in meters above the geoid.
 * @param zoom - Voxel zoom level (`0 <= zoom <= 35`; `>= 1` for polar latitudes).
 * @returns Canonical validated Spatial ID string.
 * @throws {RangeError} When coordinates, altitude, or zoom fall outside valid Spatial ID bounds.
 * @public
 */
export function encodeSpatialID(
	latitude: number,
	longitude: number,
	altitudeM: number,
	zoom: number
): Validated.SpatialID {
	if (!Number.isInteger(zoom) || zoom < SPATIAL_ID_MIN_ZOOM || zoom > SPATIAL_ID_MAX_ZOOM) {
		throw new RangeError(`Zoom level ${zoom} is outside ${SPATIAL_ID_MIN_ZOOM}..${SPATIAL_ID_MAX_ZOOM}`)
	}

	if (!isValidLatitude(latitude)) {
		throw new RangeError(`Latitude ${latitude} is outside -90..90`)
	}

	if (!isValidLongitude(longitude)) {
		throw new RangeError(`Longitude ${longitude} is outside -180..180`)
	}

	if (!Number.isFinite(altitudeM)) {
		throw new RangeError(`Altitude ${altitudeM} is not a finite number`)
	}

	const n = 2 ** zoom
	const voxelHeightM = 2 ** (25 - zoom)
	const f = Math.floor(altitudeM / voxelHeightM)

	if (!Number.isSafeInteger(f) || Math.abs(f) >= n) {
		throw new RangeError(`Altitude ${altitudeM} m produces vertical index ${f} outside |f| < 2^${zoom}`)
	}

	const polar = Math.abs(latitude) > SPATIAL_ID_MAX_WEB_MERCATOR_LAT

	if (polar && zoom < 1) {
		throw new RangeError("Polar Spatial ID encoding requires zoom level >= 1")
	}

	const latRad = latitude * ConversionFactor.DegreesToRadians

	let u: number
	let v: number

	if (!polar) {
		u = (longitude + 180) / 360
		const mercY = Math.asinh(Math.tan(latRad))

		v = (1 - mercY / Math.PI) / 2
	} else {
		const lonRad = longitude * ConversionFactor.DegreesToRadians
		const b = Math.cos(latRad) * Math.sin(lonRad)
		const xi = Math.atanh(b)
		const eta = Math.atan2(Math.sin(latRad), Math.cos(latRad) * Math.cos(lonRad))

		u = POLAR_PRIME_MERIDIAN_U + xi / (2 * Math.PI)
		v = POLAR_PRIME_MERIDIAN_U - eta / (2 * Math.PI)
	}

	const x = Math.min(n - 1, Math.max(0, Math.floor(n * u)))
	const y = Math.min(n - 1, Math.max(0, Math.floor(n * v)))

	return formatSpatialID({ z: zoom, f, x, y, polar })
}

/**
 * Returns the horizontal WGS 84 bounding box and vertical altitude bounds of a Spatial ID voxel.
 *
 * @param input - Validated or raw Spatial ID string (standard, polar, or prefixed).
 * @returns Horizontal `bbox: [west, south, east, north]` and `altitudeBoundsM: [minAltitudeM, maxAltitudeM]`.
 * @throws {RangeError} When `input` isn't a valid Spatial ID.
 * @public
 */
export function spatialIDBounds(input: Validated.SpatialID | string): SpatialIDBounds {
	const components = parseSpatialID(input)

	return {
		bbox: voxelHorizontalBBox(components),
		altitudeBoundsM: voxelVerticalBounds(components.z, components.f),
	}
}

/**
 * Decodes an IPA Spatial ID v1.2 voxel to its 3D center, horizontal bounding box,
 * horizontal circumradius uncertainty in meters, and vertical altitude bounds.
 *
 * @param input - Validated or raw Spatial ID string (standard, polar, or prefixed).
 * @returns Full decoded 3D voxel geometry.
 * @throws {RangeError} When `input` isn't a valid Spatial ID.
 * @public
 */
export function decodeSpatialID(input: Validated.SpatialID | string): DecodedSpatialID {
	const components = parseSpatialID(input)
	const n = 2 ** components.z
	const uCenter = (components.x + 0.5) / n
	const vCenter = (components.y + 0.5) / n

	const [centerLon, centerLat] = components.polar
		? polarUVToLonLat(uCenter, vCenter)
		: standardUVToLonLat(uCenter, vCenter)

	const altitudeBoundsM = voxelVerticalBounds(components.z, components.f)
	const centerAlt = (altitudeBoundsM[0] + altitudeBoundsM[1]) / 2
	const corners = voxelCorners(components)

	let maxRadiusM = 0

	for (const [cornerLon, cornerLat] of corners) {
		const distanceM = centralAngle(centerLat, centerLon, cornerLat, cornerLon) * EARTH_RADII.meters

		if (distanceM > maxRadiusM) {
			maxRadiusM = distanceM
		}
	}

	return {
		...components,
		code: formatSpatialID(components),
		center: [centerLon, centerLat, centerAlt],
		bbox: voxelHorizontalBBox(components),
		altitudeBoundsM,
		uncertaintyM: Math.max(1, Math.round(maxRadiusM)),
	}
}

/**
 * Returns the parent voxel at zoom `z - 1` containing `input`, or `null` at the root zoom level.
 *
 * Root zoom is `z = 0` for standard Spatial IDs and `z = 1` for Polar Spatial IDs.
 *
 * @param input - Validated or raw Spatial ID string.
 * @returns Canonical parent Spatial ID, or `null` when no coarser parent exists.
 * @throws {RangeError} When `input` isn't a valid Spatial ID.
 * @public
 */
export function spatialIDParent(input: Validated.SpatialID | string): Validated.SpatialID | null {
	const { z, f, x, y, polar } = parseSpatialID(input)

	if ((!polar && z === 0) || (polar && z === 1)) {
		return null
	}

	return formatSpatialID({
		z: z - 1,
		f: Math.floor(f / 2),
		x: Math.floor(x / 2),
		y: Math.floor(y / 2),
		polar,
	})
}

/**
 * Returns the eight octree child voxels at zoom `z + 1` partitioning `input`.
 *
 * Ordered by vertical half (`df ∈ {0, 1}`), west-east half (`dx ∈ {0, 1}`),
 * and north-south half (`dy ∈ {0, 1}`).
 *
 * @param input - Validated or raw Spatial ID string.
 * @returns Eight canonical child Spatial IDs at zoom `z + 1`.
 * @throws {RangeError} When `input` is invalid or already at {@link SPATIAL_ID_MAX_ZOOM}.
 * @public
 */
export function spatialIDChildren(input: Validated.SpatialID | string): readonly Validated.SpatialID[] {
	const { z, f, x, y, polar } = parseSpatialID(input)

	if (z >= SPATIAL_ID_MAX_ZOOM) {
		throw new RangeError(`Cannot subdivide Spatial ID "${input}" beyond maximum zoom ${SPATIAL_ID_MAX_ZOOM}`)
	}

	const children: Validated.SpatialID[] = []
	const childZ = z + 1

	for (let df = 0; df <= 1; df++) {
		for (let dx = 0; dx <= 1; dx++) {
			for (let dy = 0; dy <= 1; dy++) {
				children.push(
					formatSpatialID({
						z: childZ,
						f: f * 2 + df,
						x: x * 2 + dx,
						y: y * 2 + dy,
						polar,
					})
				)
			}
		}
	}

	return children
}
