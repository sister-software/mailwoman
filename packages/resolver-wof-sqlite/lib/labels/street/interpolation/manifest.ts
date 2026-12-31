// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Browser-, Worker-, and Node-safe parsers and selectors for range-interpolation catalogs
 * (`interpolation/index.json`) and per-country manifests (`interpolation/<cc>/<version>/manifest.json`).
 *
 * This module imports no filesystem or SQLite bindings so Earth, Workers, and Node share
 * one manifest format and region selection rule without per-country constants.
 */

import { isLatLonBounds, type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"

import {
	type CountryLayerIndex,
	type CountryLayerIndexEntry,
	parseCountryLayerIndex,
	selectIndexCountriesForPoint,
} from "#country-index"

const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/u

/**
 * One country's entry in the top-level `interpolation/index.json` catalog.
 */
export type InterpolationIndexEntry = CountryLayerIndexEntry

/**
 * Top-level range-interpolation catalog (`mailwoman/interpolation/index.json` or `db/interpolation/index.json`).
 */
export type InterpolationIndex = CountryLayerIndex

/**
 * One regional (or whole-country) interpolation database inside a country's `manifest.json`.
 */
export interface InterpolationLayerRegionEntry {
	/**
	 * Lowercase region slug (`us-wi`, `ca-on`, `fr`).
	 */
	region: string
	/**
	 * ISO 3166-2 subdivision code (`US-WI`), or `null` for a whole-country file.
	 */
	subdivision: string | null
	/**
	 * Optional geographic extent of this file, used for point-based selection.
	 */
	bbox?: LatLonBounds
	file: {
		path: string
		bytes?: number
		sha256?: string
	}
}

/**
 * Per-country range-interpolation manifest (`interpolation/<cc>/<version>/manifest.json`).
 */
export interface InterpolationLayerManifest {
	schemaVersion: number
	country: string
	version: string
	source: string
	release: string
	license: string
	attribution: string
	regions: readonly InterpolationLayerRegionEntry[]
}

/**
 * Validates an unknown JSON payload as an {@linkcode InterpolationIndex}, returning `null` on mismatch.
 */
export function parseInterpolationIndex(raw: unknown): InterpolationIndex | null {
	return parseCountryLayerIndex(raw)
}

/**
 * Returns country codes in `index` whose bounding box contains `point`, smallest area first.
 */
export function selectInterpolationCountriesForPoint(
	index: InterpolationIndex,
	point: { lat: number; lon: number }
): string[] {
	return selectIndexCountriesForPoint(index, point)
}

/**
 * Validates an unknown JSON payload as an {@linkcode InterpolationLayerManifest},
 * returning `null` on mismatch.
 */
export function parseInterpolationLayerManifest(raw: unknown): InterpolationLayerManifest | null {
	if (typeof raw !== "object" || raw === null) return null

	const doc = raw as Record<string, unknown>
	const schemaVersion = doc["schemaVersion"]

	if (
		typeof schemaVersion !== "number" ||
		!Number.isSafeInteger(schemaVersion) ||
		schemaVersion < 1 ||
		typeof doc["country"] !== "string" ||
		typeof doc["version"] !== "string" ||
		typeof doc["source"] !== "string" ||
		typeof doc["release"] !== "string" ||
		typeof doc["license"] !== "string" ||
		typeof doc["attribution"] !== "string" ||
		!Array.isArray(doc["regions"])
	) {
		return null
	}

	const country = doc["country"].trim().toUpperCase()

	if (!COUNTRY_CODE_PATTERN.test(country)) return null

	const regions: InterpolationLayerRegionEntry[] = []

	for (const entry of doc["regions"]) {
		if (typeof entry !== "object" || entry === null) return null

		const record = entry as Record<string, unknown>
		const file = record["file"] as Record<string, unknown> | undefined

		if (
			typeof record["region"] !== "string" ||
			!record["region"].trim() ||
			(record["subdivision"] !== null && typeof record["subdivision"] !== "string") ||
			typeof file?.["path"] !== "string" ||
			!file["path"].trim()
		) {
			return null
		}

		const bbox = isLatLonBounds(record["bbox"]) ? record["bbox"] : undefined

		regions.push({
			region: record["region"].trim(),
			subdivision: record["subdivision"] === null ? null : record["subdivision"].trim(),
			...(bbox ? { bbox } : {}),
			file: {
				path: file["path"].trim(),
				...(typeof file["bytes"] === "number" ? { bytes: file["bytes"] } : {}),
				...(typeof file["sha256"] === "string" ? { sha256: file["sha256"] } : {}),
			},
		})
	}

	return {
		schemaVersion,
		country,
		version: doc["version"].trim(),
		source: doc["source"].trim(),
		release: doc["release"].trim(),
		license: doc["license"].trim(),
		attribution: doc["attribution"].trim(),
		regions,
	}
}

function bboxArea(bounds: LatLonBounds): number {
	return Math.max(0, bounds.maxLat - bounds.minLat) * Math.max(0, bounds.maxLon - bounds.minLon)
}

/**
 * Selects the regional interpolation file from `manifest` that could answer a query.
 *
 * Precedence:
 * 1. Exact ISO 3166-2 `subdivision` or `region` match when `subdivision` is supplied.
 * 2. Smallest region whose `bbox` contains `point`.
 * 3. Whole-country region (`subdivision === null`), or the sole region when unsplit.
 */
export function selectInterpolationLayerRegion(
	manifest: InterpolationLayerManifest,
	target: {
		subdivision?: string | null
		point?: { lat: number; lon: number } | null
	} = {}
): InterpolationLayerRegionEntry | null {
	const subdivision = target.subdivision?.trim().toUpperCase() || null

	if (subdivision) {
		const exact = manifest.regions.find(
			(region) => region.subdivision?.toUpperCase() === subdivision || region.region.toUpperCase() === subdivision
		)

		if (exact) return exact
	}

	if (target.point) {
		let best: InterpolationLayerRegionEntry | null = null
		let bestArea = Number.POSITIVE_INFINITY

		for (const region of manifest.regions) {
			if (!region.bbox) continue

			if (!latLonBoundsContain(region.bbox, target.point.lat, target.point.lon)) continue

			const area = bboxArea(region.bbox)

			if (area < bestArea) {
				best = region
				bestArea = area
			}
		}

		if (best) return best
	}

	const wholeCountry = manifest.regions.find((region) => region.subdivision === null)

	if (wholeCountry) return wholeCountry

	return manifest.regions.length === 1 ? manifest.regions[0]! : null
}
