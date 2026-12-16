// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Globe-to-Mercator projection specification and runtime zoom queries shared by
 * `<MapCanvas>`, `<StarfieldLayer>`, and `<PlaceMarker>`.
 */

import type { ProjectionSpecification } from "maplibre-gl"

/**
 * Zoom at which the default globe projection starts interpolating toward Mercator.
 *
 * Matches `GuideMapSky`'s atmosphere fade at z7.5 while keeping the limb visible.
 */
const GLOBE_MERCATOR_TRANSITION_START_ZOOM = 7.5

/**
 * Zoom at which the default globe projection finishes switching to Mercator.
 *
 * MapLibre's `"globe"` shorthand keeps planet-relative matrices active through z12.
 * Above z9, `globeRadiusPixels` exceeds 100,000 px with `nearZ = 0.5`, causing 32-bit
 * float clip-Z rounding errors that invert terrain skirt depth against neighboring hills.
 *
 * A z8.5 Mercator boundary restores tile-local depth precision for regional mountain zooms.
 */
const GLOBE_MERCATOR_TRANSITION_END_ZOOM = 8.5

/**
 * Upper zoom bound of MapLibre's built-in `"globe"` shorthand (`z11` to `z12`).
 */
const MAPLIBRE_BUILTIN_GLOBE_END_ZOOM = 12

/**
 * Minimum element count of a two-stop MapLibre `interpolate` expression.
 */
const MIN_INTERPOLATE_EXPRESSION_LENGTH = 7

/**
 * Default projection passed to `<MapCanvas>`.
 *
 * Renders spherical vertical-perspective projection through z7.5 and Mercator from z8.5.
 */
export const DEFAULT_GLOBE_PROJECTION: ProjectionSpecification = {
	type: [
		"interpolate",
		["linear"],
		["zoom"],
		GLOBE_MERCATOR_TRANSITION_START_ZOOM,
		"vertical-perspective",
		GLOBE_MERCATOR_TRANSITION_END_ZOOM,
		"mercator",
	],
}

function expressionReferencesGlobe(value: unknown): boolean {
	if (value === "globe" || value === "vertical-perspective") return true

	if (!Array.isArray(value)) return false

	return value.some(expressionReferencesGlobe)
}

function zoomTransitionEndToMercator(expression: readonly unknown[]): number | null {
	if (expression[0] !== "interpolate" || expression.length < MIN_INTERPOLATE_EXPRESSION_LENGTH) {
		return null
	}

	const input = expression[2]

	if (!Array.isArray(input) || input[0] !== "zoom") return null

	const lastStopZoom = expression.at(-2)
	const lastStopValue = expression.at(-1)

	if (typeof lastStopZoom === "number" && lastStopValue === "mercator") {
		return lastStopZoom
	}

	return null
}

/**
 * Reports whether MapLibre is actively rendering the spherical globe shader at `zoom`.
 */
export function isGlobeRenderingAtZoom(
	projection: { readonly type?: unknown } | string | null | undefined,
	zoom: number
): boolean {
	if (projection == null) return false

	const rawType = typeof projection === "string" ? projection : projection.type

	if (rawType == null || rawType === "mercator") return false

	if (rawType === "vertical-perspective") return true

	if (rawType === "globe") return zoom < MAPLIBRE_BUILTIN_GLOBE_END_ZOOM

	if (Array.isArray(rawType)) {
		if (!expressionReferencesGlobe(rawType)) return false

		const endZoom = zoomTransitionEndToMercator(rawType)

		return endZoom == null ? true : zoom < endZoom
	}

	return false
}
