// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Loaded-only 2D bridge-deck corridor suppression helpers coordinated between
 * `@mailwoman/cartographer` style layers (`roads_bridges_*`) and Earth 3D landmark bridges.
 */

import type { ExpressionSpecification, FilterSpecification } from "@maplibre/maplibre-gl-style-spec"

/**
 * Closed geographic polygon ring `[lon, lat][]` describing one modeled bridge span corridor.
 */
export type BridgeCorridorRing = readonly (readonly [number, number])[]

/**
 * Style-layer ID prefix shared by elevated 2D bridge deck, casing, rail, and shadow layers.
 */
export const BRIDGE_DECK_LAYER_PREFIX = "roads_bridges_"

/**
 * Style-layer ID suffix applied to bridge-partitioned markings, bike greenways, arrows, and labels.
 */
export const BRIDGE_PARTITION_LAYER_SUFFIX = "--bridge"

/**
 * Unpartitioned pedestrian and cycling trail label layer whose labels inside a loaded bridge
 * corridor are clipped by geographic polygon distance while leaving surface trail labels untouched.
 */
export const BRIDGE_CORRIDOR_TRAIL_LABEL_LAYER_ID = "roads_labels_trails"

const MIN_POLYGON_VERTICES = 3
const MIN_CLOSED_RING_VERTICES = 4

/**
 * Whether a MapLibre style layer ID draws 2D elevated bridge decks, markings, arrows, or corridor labels.
 */
export function isBridgeDeckStyleLayer(layerID: string): boolean {
	return (
		layerID.startsWith(BRIDGE_DECK_LAYER_PREFIX) ||
		layerID.endsWith(BRIDGE_PARTITION_LAYER_SUFFIX) ||
		layerID === BRIDGE_CORRIDOR_TRAIL_LABEL_LAYER_ID
	)
}

function closeRing(ring: BridgeCorridorRing): Array<[number, number]> {
	const points = ring.map(([lon, lat]): [number, number] => [lon, lat])

	if (points.length >= MIN_POLYGON_VERTICES) {
		const first = points[0]!
		const last = points.at(-1)!

		if (first[0] !== last[0] || first[1] !== last[1]) {
			points.push([first[0], first[1]])
		}
	}

	return points
}

/**
 * Builds a reversible MapLibre filter excluding 2D bridge segments in loaded 3D corridors.
 */
export function buildBridgeCorridorExclusionFilter(
	baseFilter: FilterSpecification | undefined,
	corridors: readonly BridgeCorridorRing[]
): FilterSpecification | undefined {
	const closedPolygons = corridors
		.map(closeRing)
		.filter((ring) => ring.length >= MIN_CLOSED_RING_VERTICES)
		.map((ring) => [ring])

	if (!closedPolygons.length) return baseFilter

	const exclusion: ExpressionSpecification = [
		">",
		[
			"distance",
			{
				type: "MultiPolygon",
				coordinates: closedPolygons,
			},
		],
		0,
	]

	if (!baseFilter) return exclusion

	return ["all", baseFilter, exclusion] as FilterSpecification
}

/**
 * Ray-casting point-in-polygon check for a geographic `[lon, lat]` ring.
 */
export function pointInBridgeCorridor(lon: number, lat: number, ring: BridgeCorridorRing): boolean {
	if (ring.length < MIN_POLYGON_VERTICES) return false

	let inside = false

	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i]!
		const [xj, yj] = ring[j]!
		const crosses = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi

		if (crosses) {
			inside = !inside
		}
	}

	return inside
}

/**
 * Whether any vertex or segment midpoint of a polyline lies inside a loaded bridge corridor.
 */
export function polylineIntersectsBridgeCorridors(
	line: readonly (readonly [number, number])[],
	corridors: readonly BridgeCorridorRing[]
): boolean {
	if (!corridors.length || !line.length) return false

	for (const ring of corridors) {
		for (let i = 0; i < line.length; i++) {
			const [lon, lat] = line[i]!

			if (pointInBridgeCorridor(lon, lat, ring)) return true

			if (i + 1 < line.length) {
				const [nextLon, nextLat] = line[i + 1]!

				if (pointInBridgeCorridor((lon + nextLon) * 0.5, (lat + nextLat) * 0.5, ring)) return true
			}
		}
	}

	return false
}
