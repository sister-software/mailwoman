// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Shared pure-arithmetic spatial grid and voxel codec contract across
 * Mailwoman's built-in discrete global grid systems (`h3`, `open-location-code`,
 * `digipin`, and `spatial-id`).
 *
 * Every codec executes strictly in-memory arithmetic with zero network requests
 * and zero database lookups.
 */

import type { Validated } from "@mailwoman/recognizer/types"
import {
	cellArea,
	cellToBoundary,
	cellToChildren,
	cellToLatLng,
	cellToParent,
	getResolution,
	isPentagon,
	latLngToCell,
	UNITS,
	type H3Cell,
} from "@sister.software/h3"

import { isValidLatitude, isValidLongitude } from "#coordinate/bounds"
import { cellBounds, cellRadiusMeters } from "#coordinate/cell"
import { DIGIPIN_CELL_DEGREES, getDIGIPIN, getLatLngFromDIGIPIN, validateDIGIPINCoordinates } from "#digipin"
import { centralAngle, ConversionFactor, EARTH_RADII } from "#distance"
import { H3_MAX_RESOLUTION, isH3Cell } from "#h3/cell"
import { decodePlusCode, encodePlusCode, type PlusCodeLength } from "#open-location-code"
import { recognizePointQuery } from "#point/reading"
import type { Coordinates2D, Coordinates3D } from "#position"
import {
	decodeSpatialID,
	encodeSpatialID,
	parseSpatialID,
	SPATIAL_ID_MAX_ZOOM,
	SPATIAL_ID_MIN_ZOOM,
	spatialIDChildren,
	spatialIDParent,
} from "#spatial-id"

/**
 * Spatial grid and voxel systems wired to {@link SpatialGridCodec}.
 *
 * @public
 */
export const SpatialGridSystem = {
	H3: "h3",
	OpenLocationCode: "open-location-code",
	DIGIPIN: "digipin",
	SpatialID: "spatial-id",
} as const

/**
 * Union of spatial grid system identifiers supported by {@link SpatialGridCodec}.
 *
 * @public
 */
export type SpatialGridSystem = (typeof SpatialGridSystem)[keyof typeof SpatialGridSystem]

/**
 * Geometric shape classifications returned by {@link SpatialGridCodec.decode}.
 *
 * @public
 */
export const SpatialGridShapeType = {
	Hexagon: "hexagon",
	Pentagon: "pentagon",
	Rectangle: "rectangle",
	Prism: "prism",
} as const

/**
 * Union of zone shape types returned by {@link SpatialGridCodec.decode}.
 *
 * @public
 */
export type SpatialGridShapeType = (typeof SpatialGridShapeType)[keyof typeof SpatialGridShapeType]

/**
 * WGS 84 horizontal bounding box `[west, south, east, north]` in decimal degrees.
 *
 * @public
 */
export type SpatialGridBBox = readonly [west: number, south: number, east: number, north: number]

/**
 * Decoded geometric descriptor returned by every {@link SpatialGridCodec}.
 *
 * @public
 */
export interface SpatialGridDescriptor {
	/**
	 * Canonical zone identifier in the codec's native spelling.
	 */
	readonly id: string
	/**
	 * Spatial grid system that owns this identifier.
	 */
	readonly system: SpatialGridSystem
	/**
	 * Version tag of the specification implemented by this codec.
	 */
	readonly specVersion: string
	/**
	 * Discrete hierarchy resolution or zoom level of this zone.
	 */
	readonly resolution: number
	/**
	 * Geometric shape type of the zone (`"hexagon"`, `"pentagon"`, `"rectangle"`, or `"prism"`).
	 */
	readonly shapeType: SpatialGridShapeType
	/**
	 * Zone center in GeoJSON coordinate order: `[longitude, latitude]` for 2D grids
	 * or `[longitude, latitude, altitudeM]` for 3D volumetric grids.
	 */
	readonly center: Coordinates2D | Coordinates3D
	/**
	 * Horizontal WGS 84 bounding box `[west, south, east, north]` in degrees.
	 */
	readonly bbox: SpatialGridBBox
	/**
	 * Horizontal circumradius from the center to the farthest boundary vertex, in meters (minimum 1).
	 */
	readonly uncertaintyM: number
	/**
	 * Surface area of a 2D zone in square meters, omitted for 3D volumetric voxels.
	 */
	readonly areaMetersSquare?: number
	/**
	 * Vertical altitude interval `[minAltitudeM, maxAltitudeM]` in meters above the geoid.
	 * Present for 3D volumetric grids and omitted for 2D grids.
	 */
	readonly altitudeBoundsM?: readonly [minAltitudeM: number, maxAltitudeM: number]
}

/**
 * Optional parameters accepted by {@link SpatialGridCodec.encode}.
 *
 * @public
 */
export interface SpatialGridEncodeOptions {
	/**
	 * Resolution or zoom level for multi-resolution grids.
	 *
	 * Accepts `0..15` for H3, `0..35` for Spatial ID, and `10 | 11` for Open Location Code.
	 */
	readonly resolution?: number
	/**
	 * Altitude in meters above the geoid for 3D volumetric grids (default `0`).
	 */
	readonly altitudeM?: number
}

/**
 * Pure-arithmetic spatial grid or volumetric voxel codec.
 *
 * @public
 */
export interface SpatialGridCodec {
	readonly system: SpatialGridSystem
	readonly specVersion: string
	readonly dimensions: 2 | 3
	readonly minResolution: number
	readonly maxResolution: number
	readonly defaultResolution: number
	/**
	 * Checks whether `id` is a syntactically and domain-valid zone identifier for this grid.
	 */
	isValid(id: string): boolean
	/**
	 * Decodes `id` into its canonical {@link SpatialGridDescriptor}.
	 *
	 * @throws {RangeError} When `id` fails syntax or domain validation.
	 */
	decode(id: string): SpatialGridDescriptor
	/**
	 * Encodes WGS 84 coordinates into a canonical zone identifier for this grid.
	 *
	 * @throws {RangeError} When coordinates, altitude, or resolution fall outside valid bounds.
	 */
	encode(latitude: number, longitude: number, options?: SpatialGridEncodeOptions): string
	/**
	 * Returns the zone's closed GeoJSON exterior polygon ring in `[longitude, latitude]` order.
	 *
	 * @throws {RangeError} When `id` fails syntax or domain validation.
	 */
	boundary(id: string): readonly Coordinates2D[]
	/**
	 * Returns the immediate coarser parent zone identifier, or `null` at the root resolution
	 * or when the grid defines no coarser parent.
	 *
	 * For H3, this returns native H3 index lineage (`cellToParent`), not a geometric center lookup.
	 *
	 * @throws {RangeError} When `id` fails syntax or domain validation.
	 */
	parent(id: string): string | null
	/**
	 * Returns the immediate finer child zone identifiers, or an empty array at the finest resolution.
	 *
	 * For H3, this returns native H3 index lineage (`cellToChildren`), not geometric interior overlap.
	 *
	 * @throws {RangeError} When `id` fails syntax or domain validation.
	 */
	children(id: string): readonly string[]
}

const OLC_ALPHABET = "23456789CFGHJMPQRVWX"

/**
 * Digit count of a standard 10-digit full Open Location Code (excluding `+`).
 */
const OLC_STANDARD_DIGITS = 10

/**
 * Digit count of a refined 11-digit full Open Location Code (excluding `+`).
 */
const OLC_REFINED_DIGITS = 11

/**
 * Character length of a formatted 10-digit Open Location Code including `+`.
 */
const OLC_STANDARD_CODE_LENGTH = 11

const DIGIPIN_DISPLAY_RE = /^([FC98J327K456LMPT]{3})-([FC98J327K456LMPT]{3})-([FC98J327K456LMPT]{4})$/u
const DIGIPIN_COMPACT_RE = /^[FC98J327K456LMPT]{10}$/u

function bboxPolygonRing([west, south, east, north]: SpatialGridBBox): readonly Coordinates2D[] {
	return [
		[west, south],
		[east, south],
		[east, north],
		[west, north],
		[west, south],
	]
}

function sphericalBBoxAreaMetersSquare([west, south, east, north]: SpatialGridBBox): number {
	const dLon = (east - west) * ConversionFactor.DegreesToRadians
	const sinNorth = Math.sin(north * ConversionFactor.DegreesToRadians)
	const sinSouth = Math.sin(south * ConversionFactor.DegreesToRadians)

	return EARTH_RADII.meters * EARTH_RADII.meters * Math.abs(dLon * (sinNorth - sinSouth))
}

function normalizeH3Cell(input: string): H3Cell {
	const candidate = input.trim().toLowerCase()

	if (!isH3Cell(candidate)) {
		throw new RangeError(`Invalid H3 cell "${input}"`)
	}

	return candidate
}

function h3BoundaryRing(cell: H3Cell): readonly Coordinates2D[] {
	const raw = cellToBoundary(cell, true) as number[][]
	const ring: Coordinates2D[] = raw.map((point) => [point[0]!, point[1]!])
	const first = ring[0]
	const last = ring.at(-1)

	if (first && last && (first[0] !== last[0] || first[1] !== last[1])) {
		ring.push([first[0], first[1]])
	}

	return ring
}

function ringBBox(ring: readonly Coordinates2D[]): SpatialGridBBox {
	let west = Infinity
	let south = Infinity
	let east = -Infinity
	let north = -Infinity

	for (const [lon, lat] of ring) {
		if (lon < west) {
			west = lon
		}

		if (lon > east) {
			east = lon
		}

		if (lat < south) {
			south = lat
		}

		if (lat > north) {
			north = lat
		}
	}

	return [west, south, east, north]
}

function parseFullPlusCode(input: string): Validated.FullPlusCode {
	const normalized = input.trim().toUpperCase()
	const reading = recognizePointQuery(normalized)

	if (reading?.kind !== "plus_code" || !reading.full) {
		throw new RangeError(`Invalid full Open Location Code "${input}"`)
	}

	return reading.code
}

function parseDIGIPIN(input: string): Validated.Digipin {
	const trimmed = input.trim().toUpperCase()
	const compact = trimmed.replace(DIGIPIN_DISPLAY_RE, "$1$2$3")

	if (!DIGIPIN_COMPACT_RE.test(compact)) {
		throw new RangeError(`Invalid DIGIPIN "${input}"`)
	}

	return compact as Validated.Digipin
}

/**
 * Pure-arithmetic {@link SpatialGridCodec} adapter for Uber H3 (`h3-v4`).
 *
 * `parent()` and `children()` follow native H3 index lineage (`cellToParent` / `cellToChildren`).
 *
 * @public
 */
export const h3GridCodec: SpatialGridCodec = {
	system: SpatialGridSystem.H3,
	specVersion: "h3-v4",
	dimensions: 2,
	minResolution: 0,
	maxResolution: H3_MAX_RESOLUTION,
	defaultResolution: 9,

	isValid(id: string): boolean {
		return isH3Cell(id.trim().toLowerCase())
	},

	decode(id: string): SpatialGridDescriptor {
		const cell = normalizeH3Cell(id)
		const [lat, lon] = cellToLatLng(cell)
		const resolution = getResolution(cell)
		const ring = h3BoundaryRing(cell)
		const bbox = ringBBox(ring)

		let maxRadiusM = 0

		for (const [vertexLon, vertexLat] of ring) {
			const distanceM = centralAngle(lat, lon, vertexLat, vertexLon) * EARTH_RADII.meters

			if (distanceM > maxRadiusM) {
				maxRadiusM = distanceM
			}
		}

		return {
			id: cell,
			system: SpatialGridSystem.H3,
			specVersion: "h3-v4",
			resolution,
			shapeType: isPentagon(cell) ? SpatialGridShapeType.Pentagon : SpatialGridShapeType.Hexagon,
			center: [lon, lat],
			bbox,
			uncertaintyM: Math.max(1, Math.round(maxRadiusM)),
			areaMetersSquare: cellArea(cell, UNITS.m2),
		}
	},

	encode(latitude: number, longitude: number, options?: SpatialGridEncodeOptions): string {
		if (!isValidLatitude(latitude)) {
			throw new RangeError(`Latitude ${latitude} is outside -90..90`)
		}

		if (!isValidLongitude(longitude)) {
			throw new RangeError(`Longitude ${longitude} is outside -180..180`)
		}

		const resolution = options?.resolution ?? 9

		if (!Number.isInteger(resolution) || resolution < 0 || resolution > H3_MAX_RESOLUTION) {
			throw new RangeError(`H3 resolution ${resolution} is outside 0..${H3_MAX_RESOLUTION}`)
		}

		return latLngToCell(latitude, longitude, resolution)
	},

	boundary(id: string): readonly Coordinates2D[] {
		return h3BoundaryRing(normalizeH3Cell(id))
	},

	parent(id: string): string | null {
		const cell = normalizeH3Cell(id)
		const resolution = getResolution(cell)

		return resolution === 0 ? null : cellToParent(cell, resolution - 1)
	},

	children(id: string): readonly string[] {
		const cell = normalizeH3Cell(id)
		const resolution = getResolution(cell)

		return resolution >= H3_MAX_RESOLUTION ? [] : cellToChildren(cell, resolution + 1)
	},
}

/**
 * Pure-arithmetic {@link SpatialGridCodec} adapter for Open Location Code / Plus Codes (`olc-v1`).
 *
 * Supports full 10-digit and 11-digit codes with exact 20-way child refinement from 10 to 11 digits.
 *
 * @public
 */
export const openLocationCodeGridCodec: SpatialGridCodec = {
	system: SpatialGridSystem.OpenLocationCode,
	specVersion: "olc-v1",
	dimensions: 2,
	minResolution: 10,
	maxResolution: 11,
	defaultResolution: 10,

	isValid(id: string): boolean {
		const reading = recognizePointQuery(id.trim().toUpperCase())

		return reading?.kind === "plus_code" && reading.full
	},

	decode(id: string): SpatialGridDescriptor {
		const code = parseFullPlusCode(id)
		const cell = decodePlusCode(code)
		const bounds = cellBounds(cell)
		const resolution = code.replace("+", "").length

		const bbox: SpatialGridBBox = [bounds.minLon, bounds.minLat, bounds.maxLon, bounds.maxLat]

		return {
			id: code,
			system: SpatialGridSystem.OpenLocationCode,
			specVersion: "olc-v1",
			resolution,
			shapeType: SpatialGridShapeType.Rectangle,
			center: [cell.lon, cell.lat],
			bbox,
			uncertaintyM: cellRadiusMeters(cell),
			areaMetersSquare: sphericalBBoxAreaMetersSquare(bbox),
		}
	},

	encode(latitude: number, longitude: number, options?: SpatialGridEncodeOptions): string {
		if (!isValidLatitude(latitude)) {
			throw new RangeError(`Latitude ${latitude} is outside -90..90`)
		}

		if (!isValidLongitude(longitude)) {
			throw new RangeError(`Longitude ${longitude} is outside -180..180`)
		}

		const resolution = options?.resolution ?? OLC_STANDARD_DIGITS

		if (resolution !== OLC_STANDARD_DIGITS && resolution !== OLC_REFINED_DIGITS) {
			throw new RangeError(
				`Open Location Code resolution ${resolution} must be ${OLC_STANDARD_DIGITS} or ${OLC_REFINED_DIGITS}`
			)
		}

		return encodePlusCode(latitude, longitude, resolution as PlusCodeLength)
	},

	boundary(id: string): readonly Coordinates2D[] {
		return bboxPolygonRing(openLocationCodeGridCodec.decode(id).bbox)
	},

	parent(id: string): string | null {
		const code = parseFullPlusCode(id)

		return code.replace("+", "").length === OLC_REFINED_DIGITS ? code.slice(0, OLC_STANDARD_CODE_LENGTH) : null
	},

	children(id: string): readonly string[] {
		const code = parseFullPlusCode(id)

		if (code.replace("+", "").length !== OLC_STANDARD_DIGITS) {
			return []
		}

		return [...OLC_ALPHABET].map((digit) => `${code}${digit}`)
	},
}

/**
 * Pure-arithmetic {@link SpatialGridCodec} adapter for India Post DIGIPIN (`digipin-v1`).
 *
 * Covers latitude `2.5°..38.5°` and longitude `63.5°..99.5°` at fixed 10-character precision.
 *
 * @public
 */
export const digipinGridCodec: SpatialGridCodec = {
	system: SpatialGridSystem.DIGIPIN,
	specVersion: "digipin-v1",
	dimensions: 2,
	minResolution: 10,
	maxResolution: 10,
	defaultResolution: 10,

	isValid(id: string): boolean {
		const compact = id.trim().toUpperCase().replace(DIGIPIN_DISPLAY_RE, "$1$2$3")

		return DIGIPIN_COMPACT_RE.test(compact)
	},

	decode(id: string): SpatialGridDescriptor {
		const code = parseDIGIPIN(id)
		const [lon, lat] = getLatLngFromDIGIPIN(code)
		const half = DIGIPIN_CELL_DEGREES / 2

		const bbox: SpatialGridBBox = [lon - half, lat - half, lon + half, lat + half]

		return {
			id: code,
			system: SpatialGridSystem.DIGIPIN,
			specVersion: "digipin-v1",
			resolution: 10,
			shapeType: SpatialGridShapeType.Rectangle,
			center: [lon, lat],
			bbox,
			uncertaintyM: cellRadiusMeters({
				lat,
				lon,
				latSpanDeg: DIGIPIN_CELL_DEGREES,
				lonSpanDeg: DIGIPIN_CELL_DEGREES,
			}),
			areaMetersSquare: sphericalBBoxAreaMetersSquare(bbox),
		}
	},

	encode(latitude: number, longitude: number, options?: SpatialGridEncodeOptions): string {
		if (options?.resolution != null && options.resolution !== 10) {
			throw new RangeError(`DIGIPIN resolution ${options.resolution} must be 10`)
		}

		validateDIGIPINCoordinates(latitude, longitude)

		return getDIGIPIN(latitude, longitude)
	},

	boundary(id: string): readonly Coordinates2D[] {
		return bboxPolygonRing(digipinGridCodec.decode(id).bbox)
	},

	parent(id: string): string | null {
		parseDIGIPIN(id)

		return null
	},

	children(id: string): readonly string[] {
		parseDIGIPIN(id)

		return []
	},
}

/**
 * Pure-arithmetic {@link SpatialGridCodec} adapter for Japan IPA Ouranos Spatial ID v1.2.
 *
 * Returns 3D `[longitude, latitude, altitudeM]` centers, horizontal bounding boxes,
 * vertical `altitudeBoundsM`, and exact 8-voxel octree `parent()` / `children()` lineage.
 *
 * @public
 */
export const spatialIDGridCodec: SpatialGridCodec = {
	system: SpatialGridSystem.SpatialID,
	specVersion: "ipa-ouranos-v1.2",
	dimensions: 3,
	minResolution: SPATIAL_ID_MIN_ZOOM,
	maxResolution: SPATIAL_ID_MAX_ZOOM,
	defaultResolution: 20,

	isValid(id: string): boolean {
		try {
			parseSpatialID(id)

			return true
		} catch {
			return false
		}
	},

	decode(id: string): SpatialGridDescriptor {
		const decoded = decodeSpatialID(id)

		return {
			id: decoded.code,
			system: SpatialGridSystem.SpatialID,
			specVersion: "ipa-ouranos-v1.2",
			resolution: decoded.z,
			shapeType: SpatialGridShapeType.Prism,
			center: decoded.center,
			bbox: decoded.bbox,
			uncertaintyM: decoded.uncertaintyM,
			altitudeBoundsM: decoded.altitudeBoundsM,
		}
	},

	encode(latitude: number, longitude: number, options?: SpatialGridEncodeOptions): string {
		const resolution = options?.resolution ?? 20
		const altitudeM = options?.altitudeM ?? 0

		return encodeSpatialID(latitude, longitude, altitudeM, resolution)
	},

	boundary(id: string): readonly Coordinates2D[] {
		return bboxPolygonRing(decodeSpatialID(id).bbox)
	},

	parent(id: string): string | null {
		return spatialIDParent(id)
	},

	children(id: string): readonly string[] {
		const parsed = parseSpatialID(id)

		return parsed.z >= SPATIAL_ID_MAX_ZOOM ? [] : spatialIDChildren(id)
	},
}

/**
 * Table of all pure-arithmetic spatial grid codecs keyed by {@link SpatialGridSystem}.
 *
 * @public
 */
export const SPATIAL_GRID_CODECS: Readonly<Record<SpatialGridSystem, SpatialGridCodec>> = {
	[SpatialGridSystem.H3]: h3GridCodec,
	[SpatialGridSystem.OpenLocationCode]: openLocationCodeGridCodec,
	[SpatialGridSystem.DIGIPIN]: digipinGridCodec,
	[SpatialGridSystem.SpatialID]: spatialIDGridCodec,
}

/**
 * Looks up the {@link SpatialGridCodec} for a registered {@link SpatialGridSystem}.
 *
 * @public
 */
export function getSpatialGridCodec(system: SpatialGridSystem): SpatialGridCodec {
	return SPATIAL_GRID_CODECS[system]
}
