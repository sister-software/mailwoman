// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Browser-, Worker-, and Node-safe parser and spatial selector for top-level per-country
 * layer catalogs (`streets/index.json`, `addresses/index.json`, `interpolation/index.json`).
 *
 * This module imports no filesystem or SQLite bindings so Cloudflare Workers, Earth,
 * and Node share one country-index format without per-country constants.
 */

import { isLatLonBounds, type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"

const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/u

/**
 * One country's entry in a top-level layer index (`<layer>/index.json`).
 */
export interface CountryLayerIndexEntry {
	version: string
	/**
	 * Relative path to the country's `manifest.json` (for example `addresses/us/2026-12-03/manifest.json`).
	 */
	manifest: string
	/**
	 * Optional geographic extent covering the country's layer artifacts.
	 */
	bbox?: LatLonBounds
}

/**
 * Top-level per-country layer catalog (`<layer>/index.json`).
 */
export interface CountryLayerIndex {
	schemaVersion: number
	updatedAt?: string
	countries: Readonly<Record<string, CountryLayerIndexEntry>>
}

/**
 * Validates an unknown JSON payload as a {@linkcode CountryLayerIndex}, returning `null` on mismatch.
 */
export function parseCountryLayerIndex(raw: unknown): CountryLayerIndex | null {
	if (typeof raw !== "object" || raw === null) return null

	const doc = raw as Record<string, unknown>
	const schemaVersion = doc["schemaVersion"]
	const rawCountries = doc["countries"]

	if (
		typeof schemaVersion !== "number" ||
		!Number.isSafeInteger(schemaVersion) ||
		schemaVersion < 1 ||
		typeof rawCountries !== "object" ||
		rawCountries === null ||
		Array.isArray(rawCountries)
	) {
		return null
	}

	const countries: Record<string, CountryLayerIndexEntry> = {}

	for (const [rawCode, rawEntry] of Object.entries(rawCountries as Record<string, unknown>)) {
		const code = rawCode.trim().toUpperCase()

		if (!COUNTRY_CODE_PATTERN.test(code)) return null

		if (typeof rawEntry !== "object" || rawEntry === null) return null

		const entry = rawEntry as Record<string, unknown>

		if (typeof entry["version"] !== "string" || !entry["version"].trim()) return null

		if (typeof entry["manifest"] !== "string" || !entry["manifest"].trim()) return null

		const bbox = isLatLonBounds(entry["bbox"]) ? entry["bbox"] : undefined

		countries[code] = {
			version: entry["version"].trim(),
			manifest: entry["manifest"].trim(),
			...(bbox ? { bbox } : {}),
		}
	}

	return {
		schemaVersion,
		...(typeof doc["updatedAt"] === "string" && doc["updatedAt"].trim() ? { updatedAt: doc["updatedAt"].trim() } : {}),
		countries,
	}
}

function bboxArea(bounds: LatLonBounds): number {
	return Math.max(0, bounds.maxLat - bounds.minLat) * Math.max(0, bounds.maxLon - bounds.minLon)
}

/**
 * Returns country codes in `index` whose bounding box contains `point`, smallest area first.
 */
export function selectIndexCountriesForPoint(index: CountryLayerIndex, point: { lat: number; lon: number }): string[] {
	return Object.entries(index.countries)
		.filter(([, entry]) => entry.bbox != null && latLonBoundsContain(entry.bbox, point.lat, point.lon))
		.toSorted(([, left], [, right]) => bboxArea(left.bbox!) - bboxArea(right.bbox!))
		.map(([code]) => code)
}

/**
 * Computes the union bounding box across a list of optional region bounds, or `undefined` when none exist.
 */
export function unionLayerBounds(boundsList: ReadonlyArray<LatLonBounds | undefined>): LatLonBounds | undefined {
	let minLat = Number.POSITIVE_INFINITY
	let maxLat = Number.NEGATIVE_INFINITY
	let minLon = Number.POSITIVE_INFINITY
	let maxLon = Number.NEGATIVE_INFINITY
	let found = false

	for (const bounds of boundsList) {
		if (!bounds) continue
		found = true
		minLat = Math.min(minLat, bounds.minLat)
		maxLat = Math.max(maxLat, bounds.maxLat)
		minLon = Math.min(minLon, bounds.minLon)
		maxLon = Math.max(maxLon, bounds.maxLon)
	}

	return found ? { minLat, maxLat, minLon, maxLon } : undefined
}
