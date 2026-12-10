// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared polyline geometry helpers for road-network street adapters.
 *
 * Computes endpoint coordinates, midpoint, and geodesic length from raw vertex arrays
 * and derives quantized node keys when a road dataset omits explicit topology node IDs.
 */

import { haversine } from "@mailwoman/spatial/geometries/point/distance"

/**
 * WGS84 coordinate pair on a street link.
 */
export interface StreetPoint {
	lat: number
	lon: number
}

/**
 * Summarized geometry required by {@link StreetNetworkEdge}.
 */
export interface PolylineSummary {
	start: StreetPoint
	middle: StreetPoint
	end: StreetPoint
	meters: number
}

/**
 * Projects a raw `(x, y)` source coordinate pair into WGS84 `(lat, lon)`.
 */
export type CoordinateTransform = (x: number, y: number) => StreetPoint | null

/**
 * One vector road feature paired with its summarized polyline geometry.
 */
export interface VectorFeatureRecord {
	properties: Readonly<Record<string, unknown>>
	geometry: PolylineSummary | null
}

const NODE_QUANTIZATION_SCALE = 1e6
const WGS84_MIN_LAT = -90
const WGS84_MAX_LAT = 90
const WGS84_MIN_LON = -180
const WGS84_MAX_LON = 180

/**
 * Checks that a latitude/longitude pair is finite and within WGS84 bounds.
 */
export function isValidWGS84Point(lat: number, lon: number): boolean {
	return (
		Number.isFinite(lat) &&
		Number.isFinite(lon) &&
		lat >= WGS84_MIN_LAT &&
		lat <= WGS84_MAX_LAT &&
		lon >= WGS84_MIN_LON &&
		lon <= WGS84_MAX_LON
	)
}

/**
 * Converts a WGS84 point into a deterministic node key quantized to 1e-6 degrees (~0.11 m).
 *
 * Road centerlines without publisher node IDs still form intersections and merge connected
 * segments when their endpoints meet at the same quantized coordinate.
 */
export function coordinateNodeID(point: StreetPoint): string {
	return `pt:${Math.round(point.lat * NODE_QUANTIZATION_SCALE)},${Math.round(point.lon * NODE_QUANTIZATION_SCALE)}`
}

/**
 * Computes `start`, `middle`, `end`, and geodesic length in meters across one or more polyline parts.
 *
 * Returns `null` when fewer than two vertices exist or any projected vertex falls outside WGS84 bounds.
 */
export function summarizePolylineParts(
	parts: ReadonlyArray<ReadonlyArray<readonly [x: number, y: number]>>,
	transform?: CoordinateTransform
): PolylineSummary | null {
	const toWGS84: CoordinateTransform = transform ?? ((x, y) => ({ lat: y, lon: x }))
	const flattened: StreetPoint[] = []
	let meters = 0

	for (const part of parts) {
		if (!part.length) continue

		let previous: StreetPoint | null = null

		for (const vertex of part) {
			const projected = toWGS84(vertex[0], vertex[1])

			if (!projected || !isValidWGS84Point(projected.lat, projected.lon)) {
				return null
			}

			if (previous) {
				meters += haversine(previous.lat, previous.lon, projected.lat, projected.lon, "meters")
			}

			flattened.push(projected)
			previous = projected
		}
	}

	if (flattened.length < 2) {
		return null
	}

	return {
		start: flattened[0]!,
		middle: flattened[Math.floor(flattened.length / 2)]!,
		end: flattened.at(-1)!,
		meters,
	}
}
