// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Spatial polygon indexing and buffered containment checks for 3D tree staging.
 *
 * Bins areal features into an 8×8 tile grid so scatter and tree masking stay fast in cities.
 */

import { latLonBoundsContain, type LatLonBounds } from "@mailwoman/spatial/bbox"
import { metersPerDegreeAt, planarSegmentDistanceSquared } from "@mailwoman/spatial/distance"
import {
	arealPolygons,
	pointInPolygon,
	type ParsedGeometry,
	type PolygonRings,
} from "@mailwoman/spatial/geometries/polygon"
import { ringsBoundingBox } from "@mailwoman/spatial/geometries/ring-blob"

const MIN_RING_VERTICES = 3
const TILE_GRID_SIZE = 8

/**
 * One areal polygon ring list paired with its precomputed WGS84 bounding box.
 */
export interface IndexedPolygon {
	readonly rings: PolygonRings
	readonly bounds: LatLonBounds
}

/**
 * Uniform 8×8 spatial index of polygons intersecting one WGS84 bounding box.
 */
export interface TilePolygonGrid {
	readonly west: number
	readonly south: number
	readonly east: number
	readonly north: number
	readonly invWidth: number
	readonly invHeight: number
	readonly metersPerDegLon: number
	readonly metersPerDegLat: number
	readonly cells: readonly (readonly IndexedPolygon[])[]
	readonly count: number
}

/**
 * Extracts bounded `Polygon` / `MultiPolygon` rings from GeoJSON vector-tile features.
 */
export function indexPolygons(features: ReadonlyArray<{ readonly geometry: ParsedGeometry }>): IndexedPolygon[] {
	const out: IndexedPolygon[] = []

	for (const feature of features) {
		const polygons = arealPolygons(feature.geometry)

		if (!polygons) continue

		for (const rings of polygons) {
			if (!rings.length || rings[0]!.length < MIN_RING_VERTICES) continue
			out.push({ rings, bounds: ringsBoundingBox([rings]) })
		}
	}

	return out
}

function pointNearRingEdge(
	lon: number,
	lat: number,
	rings: PolygonRings,
	marginSqM: number,
	metersPerDegLon: number,
	metersPerDegLat: number
): boolean {
	for (const ring of rings) {
		const len = ring.length

		if (len < 2) continue

		for (let i = 0, j = len - 1; i < len; j = i++) {
			const a = ring[j]!
			const b = ring[i]!

			const distSq = planarSegmentDistanceSquared(
				0,
				0,
				(a[0]! - lon) * metersPerDegLon,
				(a[1]! - lat) * metersPerDegLat,
				(b[0]! - lon) * metersPerDegLon,
				(b[1]! - lat) * metersPerDegLat
			)

			if (distSq <= marginSqM) return true
		}
	}

	return false
}

/**
 * Returns true when `(lon, lat)` lies inside `poly` or within `marginMeters` of its boundary rings.
 */
export function isPointInOrNearPolygon(
	lon: number,
	lat: number,
	poly: IndexedPolygon,
	marginMeters: number,
	metersPerDegLon: number,
	metersPerDegLat: number
): boolean {
	if (marginMeters <= 0) {
		return latLonBoundsContain(poly.bounds, lat, lon) && pointInPolygon(lon, lat, poly.rings)
	}

	const padLon = marginMeters / metersPerDegLon
	const padLat = marginMeters / metersPerDegLat

	if (
		lon < poly.bounds.minLon - padLon ||
		lon > poly.bounds.maxLon + padLon ||
		lat < poly.bounds.minLat - padLat ||
		lat > poly.bounds.maxLat + padLat
	) {
		return false
	}

	if (pointInPolygon(lon, lat, poly.rings)) return true

	return pointNearRingEdge(lon, lat, poly.rings, marginMeters * marginMeters, metersPerDegLon, metersPerDegLat)
}

/**
 * Bins `polygons` overlapping `[west, south, east, north]` (expanded by `padMeters`) into an 8×8 grid.
 */
export function buildTilePolygonGrid(
	polygons: readonly IndexedPolygon[],
	bounds: readonly [number, number, number, number],
	padMeters = 0
): TilePolygonGrid {
	const [west, south, east, north] = bounds
	const { metersPerDegLat, metersPerDegLon } = metersPerDegreeAt((south + north) * 0.5)
	const padLon = padMeters / metersPerDegLon
	const padLat = padMeters / metersPerDegLat
	const width = Math.max(east - west, 1e-9)
	const height = Math.max(north - south, 1e-9)
	const invWidth = TILE_GRID_SIZE / width
	const invHeight = TILE_GRID_SIZE / height
	const cells: IndexedPolygon[][] = Array.from({ length: TILE_GRID_SIZE * TILE_GRID_SIZE }, () => [])
	let count = 0

	for (const poly of polygons) {
		const minLon = poly.bounds.minLon - padLon
		const maxLon = poly.bounds.maxLon + padLon
		const minLat = poly.bounds.minLat - padLat
		const maxLat = poly.bounds.maxLat + padLat

		if (maxLon < west || minLon > east || maxLat < south || minLat > north) continue

		const x0 = Math.max(0, Math.min(TILE_GRID_SIZE - 1, Math.floor((minLon - west) * invWidth)))
		const x1 = Math.max(0, Math.min(TILE_GRID_SIZE - 1, Math.floor((maxLon - west) * invWidth)))
		const y0 = Math.max(0, Math.min(TILE_GRID_SIZE - 1, Math.floor((minLat - south) * invHeight)))
		const y1 = Math.max(0, Math.min(TILE_GRID_SIZE - 1, Math.floor((maxLat - south) * invHeight)))

		for (let gy = y0; gy <= y1; gy++) {
			const rowOffset = gy * TILE_GRID_SIZE

			for (let gx = x0; gx <= x1; gx++) {
				cells[rowOffset + gx]!.push(poly)
			}
		}

		count++
	}

	return { west, south, east, north, invWidth, invHeight, metersPerDegLon, metersPerDegLat, cells, count }
}

/**
 * Returns true when `(lon, lat)` hits any polygon in `grid` within `marginMeters`.
 */
export function queryTilePolygonGrid(grid: TilePolygonGrid, lon: number, lat: number, marginMeters = 0): boolean {
	if (!grid.count) return false

	const gx = Math.max(0, Math.min(TILE_GRID_SIZE - 1, Math.floor((lon - grid.west) * grid.invWidth)))
	const gy = Math.max(0, Math.min(TILE_GRID_SIZE - 1, Math.floor((lat - grid.south) * grid.invHeight)))
	const bucket = grid.cells[gy * TILE_GRID_SIZE + gx]!

	for (const poly of bucket) {
		if (isPointInOrNearPolygon(lon, lat, poly, marginMeters, grid.metersPerDegLon, grid.metersPerDegLat)) {
			return true
		}
	}

	return false
}

function nearestRingDistanceMeters(
	grid: TilePolygonGrid,
	lon: number,
	lat: number,
	maxSearchMeters: number,
	zeroWhenInside: boolean
): number {
	if (!grid.count || maxSearchMeters <= 0) return Infinity

	const gx = Math.max(0, Math.min(TILE_GRID_SIZE - 1, Math.floor((lon - grid.west) * grid.invWidth)))
	const gy = Math.max(0, Math.min(TILE_GRID_SIZE - 1, Math.floor((lat - grid.south) * grid.invHeight)))
	const bucket = grid.cells[gy * TILE_GRID_SIZE + gx]!

	if (!bucket.length) return Infinity

	const padLon = maxSearchMeters / grid.metersPerDegLon
	const padLat = maxSearchMeters / grid.metersPerDegLat
	let bestSq = maxSearchMeters * maxSearchMeters
	let found = false

	for (const poly of bucket) {
		if (
			lon < poly.bounds.minLon - padLon ||
			lon > poly.bounds.maxLon + padLon ||
			lat < poly.bounds.minLat - padLat ||
			lat > poly.bounds.maxLat + padLat
		) {
			continue
		}

		if (zeroWhenInside && pointInPolygon(lon, lat, poly.rings)) return 0

		for (const ring of poly.rings) {
			const len = ring.length

			if (len < 2) continue

			for (let i = 0, j = len - 1; i < len; j = i++) {
				const a = ring[j]!
				const b = ring[i]!

				if (
					!zeroWhenInside &&
					((a[0]! <= grid.west && b[0]! <= grid.west) ||
						(a[0]! >= grid.east && b[0]! >= grid.east) ||
						(a[1]! <= grid.south && b[1]! <= grid.south) ||
						(a[1]! >= grid.north && b[1]! >= grid.north))
				) {
					// Skip MVT tile-buffer clip edges so interior open water never reads as a shoreline.
					continue
				}

				const distSq = planarSegmentDistanceSquared(
					0,
					0,
					(a[0]! - lon) * grid.metersPerDegLon,
					(a[1]! - lat) * grid.metersPerDegLat,
					(b[0]! - lon) * grid.metersPerDegLon,
					(b[1]! - lat) * grid.metersPerDegLat
				)

				if (distSq < bestSq) {
					bestSq = distSq
					found = true
				}
			}
		}
	}

	return found ? Math.sqrt(bestSq) : Infinity
}

/**
 * Returns the distance in meters from `(lon, lat)` to the nearest polygon interior
 * or boundary edge inside `grid` up to `maxSearchMeters`, `0` when inside a polygon,
 * or `Infinity` when none lie within range.
 */
export function nearestPolygonEdgeDistanceMeters(
	grid: TilePolygonGrid,
	lon: number,
	lat: number,
	maxSearchMeters: number
): number {
	return nearestRingDistanceMeters(grid, lon, lat, maxSearchMeters, true)
}

/**
 * Returns the distance in meters from `(lon, lat)` to the nearest interior polygon boundary
 * ring inside `grid` up to `maxSearchMeters`, even when `(lon, lat)` lies inside the polygon.
 */
export function nearestPolygonBoundaryDistanceMeters(
	grid: TilePolygonGrid,
	lon: number,
	lat: number,
	maxSearchMeters: number
): number {
	return nearestRingDistanceMeters(grid, lon, lat, maxSearchMeters, false)
}
