// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Browser-, Worker-, and Node-safe parsers and selectors for range-interpolation catalogs
 * (`interpolation/index.json`) and per-country manifests (`interpolation/<cc>/<version>/manifest.json`).
 *
 * This module imports no filesystem or SQLite bindings so Earth, Workers, and Node share
 * one manifest format and region selection rule without per-country constants.
 */

import {
	type CountryLayerIndex,
	type CountryLayerIndexEntry,
	type FileLayerRegionEntry,
	parseCountryLayerIndex,
	parseLayerManifestHeader,
	selectIndexCountriesForPoint,
	selectLayerRegions,
} from "#country-index"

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
export type InterpolationLayerRegionEntry = FileLayerRegionEntry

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
	return parseLayerManifestHeader(raw)?.header ?? null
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
	return selectLayerRegions(manifest.regions, target)[0] ?? null
}
