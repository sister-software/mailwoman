// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure placement, terrain seating, LOD hysteresis, and loaded-only suppression helpers.
 */

import { boundsIntersect, type LatLonBounds } from "@mailwoman/spatial/bbox"
import { mercatorMetersPerWorldUnit } from "@mailwoman/spatial/projection/web-mercator"
import {
	isGLBLandmark,
	type Landmark,
	landmarkBounds,
	type LandmarkElevationReference,
	resolveLandmarkElevationReference,
} from "@mailwoman/structures/landmarks"
import type { Map as MapLibreMap } from "maplibre-gl"

import { TERRAIN_MAX_ZOOM } from "../terrain/exaggeration.ts"

const TILE_SIZE_PX = 512

/**
 * Hysteresis margin preventing repeated LOD switches near a projected-pixel threshold.
 */
const LOD_HYSTERESIS_RATIO = 0.15

/**
 * Vertical placement inputs for a landmark relative to active 3D terrain.
 */
export interface LandmarkElevationInputs {
	readonly zoom: number
	readonly terrainActive: boolean
	readonly terrainElevationM: number
	readonly elevationOffsetM?: number
	readonly elevationReference?: LandmarkElevationReference
}

/**
 * Computes a landmark's base elevation in meters from terrain state and vertical offset.
 *
 * Across regional terrain zooms (`zoom <= TERRAIN_MAX_ZOOM`), `"ground"` models track terrain.
 * Models with `"sea"` measure directly from sea level.
 *
 * Above `TERRAIN_MAX_ZOOM`, Earth flattens terrain and applies only `elevationOffsetM`.
 */
export function resolveLandmarkElevationFromInputs({
	zoom,
	terrainActive,
	terrainElevationM,
	elevationOffsetM = 0,
	elevationReference,
}: LandmarkElevationInputs): number {
	const usesGround = resolveLandmarkElevationReference({ elevationReference }) === "ground"

	const groundM =
		usesGround && terrainActive && zoom <= TERRAIN_MAX_ZOOM && Number.isFinite(terrainElevationM)
			? terrainElevationM
			: 0

	return groundM + elevationOffsetM
}

/**
 * Samples active MapLibre terrain elevation at a landmark's anchor and adds `elevationOffsetM`.
 */
export function resolveLandmarkElevationM(
	map: MapLibreMap,
	anchor: readonly [number, number],
	elevationOffsetM = 0,
	elevationReference?: LandmarkElevationReference
): number {
	if (resolveLandmarkElevationReference({ elevationReference }) === "sea") {
		return elevationOffsetM
	}

	const zoom = map.getZoom()
	const terrain = typeof map.getTerrain === "function" ? map.getTerrain() : null
	const terrainActive = terrain != null && zoom <= TERRAIN_MAX_ZOOM
	let terrainElevationM = 0

	if (terrainActive && typeof map.queryTerrainElevation === "function") {
		const sampled = map.queryTerrainElevation({ lng: anchor[0], lat: anchor[1] })

		if (typeof sampled === "number" && Number.isFinite(sampled)) {
			terrainElevationM = sampled
		}
	}

	return resolveLandmarkElevationFromInputs({
		zoom,
		terrainActive,
		terrainElevationM,
		elevationOffsetM,
		elevationReference,
	})
}

/**
 * Estimates a landmark's projected screen extent in CSS pixels at `zoom`.
 */
export function estimateLandmarkProjectedPixels(landmark: Landmark, zoom: number): number {
	const metersPerWorld = mercatorMetersPerWorldUnit(landmark.anchor[1])
	const worldPixels = TILE_SIZE_PX * 2 ** zoom

	return (landmark.height / metersPerWorld) * worldPixels
}

/**
 * Selects the best GLB path for a landmark at `projectedPixels` with hysteresis.
 */
export function selectLandmarkLOD(landmark: Landmark, projectedPixels: number, currentPath: string | null): string {
	if (!isGLBLandmark(landmark)) return ""

	const lods = landmark.model.lods

	if (!lods?.length) return landmark.model.path

	if (currentPath) {
		const current = lods.find((entry) => entry.path === currentPath)

		if (current) {
			const minThreshold = (current.minPixels ?? 0) * (1 - LOD_HYSTERESIS_RATIO)
			const maxThreshold = current.maxPixels != null ? current.maxPixels * (1 + LOD_HYSTERESIS_RATIO) : Infinity

			if (projectedPixels >= minThreshold && projectedPixels <= maxThreshold) {
				return current.path
			}
		}
	}

	for (const entry of lods) {
		const minPixels = entry.minPixels ?? 0
		const maxPixels = entry.maxPixels ?? Infinity

		if (projectedPixels >= minPixels && projectedPixels <= maxPixels) {
			return entry.path
		}
	}

	return lods.at(-1)?.path ?? landmark.model.path
}

/**
 * Filters `[west, south, east, north]` suppression areas to `viewBounds`, up to `limit`.
 */
export function filterVisibleSuppressionAreas(
	areas: ReadonlyArray<readonly [number, number, number, number]>,
	viewBounds: LatLonBounds,
	limit: number
): Array<readonly [number, number, number, number]> {
	const visible: Array<readonly [number, number, number, number]> = []

	for (const area of areas) {
		if (visible.length >= limit) break

		const [west, south, east, north] = area

		if (boundsIntersect({ minLon: west, maxLon: east, minLat: south, maxLat: north }, viewBounds) != null) {
			visible.push(area)
		}
	}

	return visible
}

function polygonBounds(ring: readonly (readonly [number, number])[]): readonly [number, number, number, number] {
	let west = Infinity
	let south = Infinity
	let east = -Infinity
	let north = -Infinity

	for (const [lon, lat] of ring) {
		west = Math.min(west, lon)
		east = Math.max(east, lon)
		south = Math.min(south, lat)
		north = Math.max(north, lat)
	}

	return [west, south, east, north]
}

/**
 * Footprint and bridge-deck suppressions derived strictly from loaded, drawable landmarks.
 */
export interface LoadedLandmarkSuppressions {
	readonly assemblyIDs: ReadonlySet<number>
	readonly fallbackAreas: ReadonlyArray<readonly [number, number, number, number]>
	readonly bridgeCorridors: ReadonlyArray<readonly (readonly [number, number])[]>
}

/**
 * Collects assembly IDs, fallback areas, and bridge corridors for loaded landmarks in view.
 *
 * Unloaded or failed landmarks stay absent so base footprints remain visible on rollback.
 */
export function collectLoadedLandmarkSuppressions(
	loadedLandmarks: readonly Landmark[],
	viewBounds: LatLonBounds,
	maxAreas: number
): LoadedLandmarkSuppressions {
	const assemblyIDs = new Set<number>()
	const candidateAreas: Array<readonly [number, number, number, number]> = []
	const bridgeCorridors: Array<readonly (readonly [number, number])[]> = []

	for (const landmark of loadedLandmarks) {
		if (landmark.suppressFeatureIDs?.length) {
			for (const id of landmark.suppressFeatureIDs) {
				assemblyIDs.add(id)
			}
		} else if (landmark.suppressPolygon?.length) {
			candidateAreas.push(polygonBounds(landmark.suppressPolygon))
		} else {
			candidateAreas.push(landmarkBounds(landmark))
		}

		if (landmark.suppressBridgeCorridor?.length) {
			bridgeCorridors.push(landmark.suppressBridgeCorridor)
		}
	}

	return {
		assemblyIDs,
		fallbackAreas: filterVisibleSuppressionAreas(candidateAreas, viewBounds, maxAreas),
		bridgeCorridors,
	}
}
