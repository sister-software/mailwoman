// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   MapLibre's mercator world, the 0..1 square the custom layers' projection matrices take.
 */

import { toMercator } from "@mailwoman/spatial/coordinate/formats"
import type { Map as MapLibreMap } from "maplibre-gl"

/**
 * The circumference of MapLibre's mercator sphere at the equator, in meters.
 */
export const EARTH_CIRCUMFERENCE = 2 * Math.PI * 6_378_137

/**
 * A longitude and latitude in MapLibre's mercator world: x east from 0 at the antimeridian,
 * y south from 0 at the top of the square, both reaching 1.
 */
export function mercatorWorld(longitude: number, latitude: number): [number, number] {
	const meters = toMercator(latitude, longitude)

	return [0.5 + meters.x / EARTH_CIRCUMFERENCE, 0.5 - meters.y / EARTH_CIRCUMFERENCE]
}

/**
 * Ground meters per tile coordinate unit at slippy-tile row `tileY`, zoom `zoom`, and tile extent `extent`.
 */
export function tileUnitMeters(tileY: number, zoom: number, extent = 8192): number {
	const scale = 2 ** zoom
	const n = Math.PI - (2 * Math.PI * (tileY + 0.5)) / scale
	const latitude = Math.atan(Math.sinh(n))

	return (EARTH_CIRCUMFERENCE * Math.cos(latitude)) / scale / extent
}

const PAVEMENT_SYMBOL_LAYER_IDS = new Set(["roads_labels_major", "roads_labels_minor"])

/**
 * Returns the first overlay symbol layer identifier in the active MapLibre style.
 *
 * Skips flat road-surface symbols (`roads_labels_*` and `oneway-arrows`) so custom 3D buildings
 * and trees occlude pavement markings while POI icons and place labels still draw above them.
 */
export function findFirstSymbolLayer(map: MapLibreMap): string | undefined {
	return map
		.getStyle()
		.layers.find(
			(styleLayer) =>
				styleLayer.type === "symbol" &&
				!PAVEMENT_SYMBOL_LAYER_IDS.has(styleLayer.id) &&
				!styleLayer.id.endsWith("oneway-arrows")
		)?.id
}

/**
 * Minimal camera surface read by {@link cameraMercatorPosition}.
 */
interface CameraMapView {
	getCenter(): { readonly lng: number; readonly lat: number }
	getZoom(): number
	getPitch(): number
	getBearing(): number
	getCanvas(): { readonly clientHeight: number }
}

/**
 * Computes the camera's Mercator `[x, y]` in `[0, 1]` and altitude in meters above ground.
 *
 * Uses MapLibre's public camera state and the frame's vertical field of view.
 */
export function cameraMercatorPosition(
	map: CameraMapView,
	fovRadians: number
): { readonly x: number; readonly y: number; readonly altitudeMeters: number } {
	const center = map.getCenter()
	const [tx, ty] = mercatorWorld(center.lng, center.lat)
	const latRad = (center.lat * Math.PI) / 180
	const cosLat = Math.max(Math.cos(latRad), 1e-4)
	const worldPixels = 512 * 2 ** map.getZoom()
	const metersPerPixel = (EARTH_CIRCUMFERENCE * cosLat) / worldPixels
	const height = map.getCanvas().clientHeight || 800
	const cameraToCenterPx = (0.5 * height) / Math.tan(Math.max(fovRadians, 0.05) * 0.5)
	const distanceMeters = cameraToCenterPx * metersPerPixel
	const pitchRad = (map.getPitch() * Math.PI) / 180
	const bearingRad = (map.getBearing() * Math.PI) / 180
	const horizontalMeters = distanceMeters * Math.sin(pitchRad)
	const metersToMercator = 1 / (EARTH_CIRCUMFERENCE * cosLat)

	return {
		x: tx - Math.sin(bearingRad) * horizontalMeters * metersToMercator,
		y: ty + Math.cos(bearingRad) * horizontalMeters * metersToMercator,
		altitudeMeters: distanceMeters * Math.cos(pitchRad),
	}
}
