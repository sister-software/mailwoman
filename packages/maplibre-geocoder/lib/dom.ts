// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * DOM element helpers, coordinate parsing, and feature utilities for {@link MailwomanGeocoderControl}.
 */

import type { CarmenGeoJSONFeature, MapLibreGeocoderSuggestion } from "#api"

const COORDINATE_QUERY_PATTERN = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/u
const MAX_LATITUDE = 90
const MAX_LONGITUDE = 180

/**
 * Parses a `"lat, lon"` string for Mapbox-compatible `reverseGeocode` submission.
 */
export function parseCoordinateQuery(input: string): { lat: number; lon: number } | null {
	const match = COORDINATE_QUERY_PATTERN.exec(input)

	if (!match) return null

	const lat = Number(match[1])
	const lon = Number(match[2])

	if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null

	if (Math.abs(lat) > MAX_LATITUDE || Math.abs(lon) > MAX_LONGITUDE) return null

	return { lat, lon }
}

/**
 * Chooses a default map zoom level for a selected geocoder feature.
 */
export function defaultZoomForFeature(feature: CarmenGeoJSONFeature): number {
	const tier = feature.properties.mailwoman.resolution_tier ?? feature.place_type[0] ?? ""

	if (tier === "address_point" || tier === "interpolated" || tier === "venue") return 16

	if (tier === "street" || tier === "intersection" || tier === "postcode") return 14

	if (tier === "country") return 5

	if (tier === "region" || tier === "macroregion") return 7

	return 11
}

/**
 * Formats an underscore-delimited placetype or tier token for dropdown badges.
 */
export function formatBadge(raw: string | null | undefined): string | null {
	if (!raw) return null

	return raw.replaceAll("_", " ")
}

/**
 * Reports whether the user agent prefers reduced motion.
 */
export function isReducedMotionPreferred(): boolean {
	return (
		typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
	)
}

/**
 * Projects a suggestion with coordinates into a fallback Carmen feature when forward geocoding misses.
 */
export function suggestionToFallbackFeature(suggestion: MapLibreGeocoderSuggestion): CarmenGeoJSONFeature | null {
	if (!suggestion.center) return null

	const [lon, lat] = suggestion.center
	const placeName = suggestion.subtitle ? `${suggestion.text}, ${suggestion.subtitle}` : suggestion.text

	return {
		id: suggestion.placeId ?? `mailwoman:suggestion:${lon},${lat}`,
		type: "Feature",
		place_type: [suggestion.placetype ?? "place"],
		text: suggestion.text,
		place_name: placeName,
		center: [lon, lat],
		geometry: {
			type: "Point",
			coordinates: [lon, lat],
		},
		properties: {
			country_code: suggestion.countryCode ?? null,
			placetype: suggestion.placetype ?? null,
			subtitle: suggestion.subtitle ?? null,
			mailwoman: {
				resolution_tier: null,
				epistemic_status: null,
				coordinate_source: null,
				placement: null,
				place_id: suggestion.placeId ?? null,
			},
		},
	}
}

/**
 * Creates the decorative magnifying-glass SVG icon for the combobox input.
 */
export function createSearchIcon(doc: Document): SVGSVGElement {
	const svgNS = "http://www.w3.org/2000/svg"
	const svg = doc.createElementNS(svgNS, "svg")
	svg.setAttribute("viewBox", "0 0 20 20")
	svg.setAttribute("width", "16")
	svg.setAttribute("height", "16")
	svg.setAttribute("fill", "none")
	svg.setAttribute("stroke", "currentColor")
	svg.setAttribute("stroke-width", "1.75")
	svg.setAttribute("stroke-linecap", "round")
	svg.setAttribute("stroke-linejoin", "round")
	svg.setAttribute("aria-hidden", "true")
	svg.setAttribute("class", "mw-geocoder-icon")

	const circle = doc.createElementNS(svgNS, "circle")
	circle.setAttribute("cx", "9")
	circle.setAttribute("cy", "9")
	circle.setAttribute("r", "5.75")

	const path = doc.createElementNS(svgNS, "path")
	path.setAttribute("d", "M13.5 13.5L17 17")

	svg.append(circle, path)

	return svg
}

/**
 * Creates the decorative clear-button SVG icon.
 */
export function createClearIcon(doc: Document): SVGSVGElement {
	const svgNS = "http://www.w3.org/2000/svg"
	const svg = doc.createElementNS(svgNS, "svg")
	svg.setAttribute("viewBox", "0 0 20 20")
	svg.setAttribute("width", "14")
	svg.setAttribute("height", "14")
	svg.setAttribute("fill", "none")
	svg.setAttribute("stroke", "currentColor")
	svg.setAttribute("stroke-width", "2")
	svg.setAttribute("stroke-linecap", "round")
	svg.setAttribute("aria-hidden", "true")

	const path = doc.createElementNS(svgNS, "path")
	path.setAttribute("d", "M5.5 5.5L14.5 14.5M14.5 5.5L5.5 14.5")
	svg.append(path)

	return svg
}
