// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   MapLibre's mercator world, the 0..1 square the custom layers' projection matrices take.
 */

import { ConversionFactor } from "@mailwoman/spatial/distance"
import {
	lonLatToWebMercator,
	mercatorMetersPerWorldUnit,
	WEB_MERCATOR_CIRCUMFERENCE_METERS,
} from "@mailwoman/spatial/projection/web-mercator"
import type { Map as MapLibreMap } from "maplibre-gl"

/**
 * A longitude and latitude in MapLibre's mercator world: x east from 0 at the antimeridian,
 * y south from 0 at the top of the square, both reaching 1.
 */
export function mercatorWorld(longitude: number, latitude: number): [number, number] {
	const [x, y] = lonLatToWebMercator(longitude, latitude)

	return [0.5 + x / WEB_MERCATOR_CIRCUMFERENCE_METERS, 0.5 - y / WEB_MERCATOR_CIRCUMFERENCE_METERS]
}

const PAVEMENT_SYMBOL_LAYER_IDS = new Set(["roads_labels_major", "roads_labels_minor", "roads_oneway", "roads_shields"])

/**
 * Projection transition threshold below which the map is treated as flat Mercator.
 */
const GLOBE_TRANSITION_EPSILON = 0.01

/**
 * Unit-sphere clearance margin behind the geometric horizon so tall buildings
 * or trees right on the limb are not popped out prematurely.
 */
const GLOBE_HORIZON_MARGIN = -0.002

function unitSphereFromMercator(mx: number, my: number): readonly [number, number, number] {
	const lonRad = mx * Math.PI * 2 + Math.PI
	const t = Math.exp(Math.PI - my * Math.PI * 2)
	const t2 = t * t
	const denom = t2 + 1
	const sinLat = (t2 - 1) / denom
	const cosLat = (2 * t) / denom

	return [Math.sin(lonRad) * cosLat, sinLat, Math.cos(lonRad) * cosLat]
}

/**
 * Returns `true` when all four corners and the center of tile `(x, y, zoom)` lie strictly behind
 * MapLibre's globe horizon clipping plane, allowing custom 3D layers to skip far-side draw calls.
 */
export function isTileBehindGlobeHorizon(
	x: number,
	y: number,
	zoom: number,
	clippingPlane: readonly [number, number, number, number],
	projectionTransition: number
): boolean {
	if (projectionTransition <= GLOBE_TRANSITION_EPSILON) return false

	const scale = 2 ** zoom
	const [px, py, pz, pw] = clippingPlane

	const samples: ReadonlyArray<readonly [number, number]> = [
		[x / scale, y / scale],
		[(x + 1) / scale, y / scale],
		[x / scale, (y + 1) / scale],
		[(x + 1) / scale, (y + 1) / scale],
		[(x + 0.5) / scale, (y + 0.5) / scale],
	]

	for (const [mx, my] of samples) {
		const [sx, sy, sz] = unitSphereFromMercator(mx, my)

		if (sx * px + sy * py + sz * pz + pw >= GLOBE_HORIZON_MARGIN) {
			return false
		}
	}

	return true
}

/**
 * Returns the first overlay symbol layer identifier in the active MapLibre style.
 *
 * Skips flat surface and line-placed symbols so mist and 3D layers draw above ground markings.
 * Upright billboard labels stay above the 3D scene.
 */
export function findFirstSymbolLayer(map: MapLibreMap): string | undefined {
	return map.getStyle().layers.find((styleLayer) => {
		if (styleLayer.type !== "symbol") return false

		if (styleLayer.layout?.["symbol-placement"] === "line") return false

		const normalizedID = styleLayer.id.replace(/(--bridge|--path)+$/, "")

		return (
			!PAVEMENT_SYMBOL_LAYER_IDS.has(normalizedID) &&
			!normalizedID.endsWith("oneway-arrows") &&
			!normalizedID.endsWith("ferry-dashes")
		)
	})?.id
}

/**
 * Minimal camera surface read by {@link cameraMercatorPosition}.
 */
interface CameraMapView {
	getCenter(): { readonly lng: number; readonly lat: number }
	getZoom(): number
	getPitch(): number
	getBearing(): number
	getCenterElevation?(): number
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
	const metersPerWorldUnit = mercatorMetersPerWorldUnit(center.lat)
	const worldPixels = 512 * 2 ** map.getZoom()
	const metersPerPixel = metersPerWorldUnit / worldPixels
	const height = map.getCanvas().clientHeight || 800
	const cameraToCenterPx = (0.5 * height) / Math.tan(Math.max(fovRadians, 0.05) * 0.5)
	const distanceMeters = cameraToCenterPx * metersPerPixel
	const pitchRad = map.getPitch() * ConversionFactor.DegreesToRadians
	const bearingRad = map.getBearing() * ConversionFactor.DegreesToRadians
	const horizontalMeters = distanceMeters * Math.sin(pitchRad)
	const metersToMercator = 1 / metersPerWorldUnit

	const centerElevation = typeof map.getCenterElevation === "function" ? map.getCenterElevation() : 0

	return {
		x: tx - Math.sin(bearingRad) * horizontalMeters * metersToMercator,
		y: ty + Math.cos(bearingRad) * horizontalMeters * metersToMercator,
		altitudeMeters: distanceMeters * Math.cos(pitchRad) + centerElevation,
	}
}
