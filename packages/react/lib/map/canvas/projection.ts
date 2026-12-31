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
 * MapLibre's sky shader blends the globe horizon with the Mercator horizon whenever `u_sky_blend < 1`.
 * That blend detaches the atmosphere band above the curved limb while the limb is in view.
 *
 * Pure `vertical-perspective` through z9.25 moves the equatorial limb off-screen first.
 */
const GLOBE_MERCATOR_TRANSITION_START_ZOOM = 9.25

/**
 * Zoom at which the default globe projection finishes switching to Mercator.
 *
 * MapLibre's `"globe"` shorthand keeps planet-relative matrices active through z12.
 * Above z9.7, the planet radius exceeds 100,000 px at mid-latitudes with `nearZ = 0.5`.
 *
 * That radius causes 32-bit float clip-Z rounding errors that invert terrain skirt depth.
 * A z9.6 Mercator boundary keeps planet radius below 100,000 px across mountain ranges.
 */
export const GLOBE_MERCATOR_TRANSITION_END_ZOOM = 9.6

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
 * Renders spherical vertical-perspective projection through z9.25 and Mercator from z9.6.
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
