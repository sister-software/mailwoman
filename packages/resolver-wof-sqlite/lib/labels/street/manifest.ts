// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Browser-, Worker-, and Node-safe parsers and selectors for permissive street-table
 *   catalogs (`streets/index.json`) and per-country manifests.
 *
 *   This module imports no filesystem or SQLite bindings so Cloudflare Workers and Node
 *   share one manifest format and region selection rule without per-country constants.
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
 * One country's entry in the top-level `streets/index.json` catalog.
 */
export type StreetIndexEntry = CountryLayerIndexEntry

/**
 * Top-level permissive street-table catalog (`mailwoman/streets/index.json` or `db/streets/index.json`).
 */
export type StreetIndex = CountryLayerIndex

/**
 * One regional (or whole-country) street table file inside a country's `manifest.json`.
 */
export type StreetLayerRegionEntry = FileLayerRegionEntry

/**
 * Per-country permissive street-table manifest (`streets/<cc>/<version>/manifest.json`).
 */
export interface StreetLayerManifest {
	schemaVersion: number
	country: string
	version: string
	source: string
	release: string
	license: string
	attribution: string
	epistemicStatus: "designated" | "observed"
	capabilities?: readonly string[]
	regions: readonly StreetLayerRegionEntry[]
}

/**
 * Validates an unknown JSON payload as a {@linkcode StreetIndex}, returning `null` on mismatch.
 */
export function parseStreetIndex(raw: unknown): StreetIndex | null {
	return parseCountryLayerIndex(raw)
}

/**
 * Validates an unknown JSON payload as a {@linkcode StreetLayerManifest}, returning `null` on mismatch.
 */
export function parseStreetLayerManifest(raw: unknown): StreetLayerManifest | null {
	const parsed = parseLayerManifestHeader(raw)

	if (!parsed) return null

	const { doc, header } = parsed
	const rawEpistemic = doc["epistemicStatus"]
	const epistemicStatus = rawEpistemic == null ? "designated" : rawEpistemic

	if (epistemicStatus !== "designated" && epistemicStatus !== "observed") return null

	let capabilities: string[] | undefined

	if (doc["capabilities"] != null) {
		if (
			!Array.isArray(doc["capabilities"]) ||
			!doc["capabilities"].every((item) => typeof item === "string" && item.trim().length > 0)
		) {
			return null
		}

		capabilities = doc["capabilities"].map((item) => (item as string).trim())
	}

	return {
		...header,
		epistemicStatus,
		...(capabilities ? { capabilities } : {}),
	}
}

/**
 * Selects the regional street-table files from `manifest` that could answer a query.
 *
 * Precedence:
 * 1. Exact ISO 3166-2 `subdivision` or `region` match when `subdivision` is supplied.
 * 2. Regions whose `bbox` contains `point`, smallest area first.
 * 3. Whole-country region (`subdivision === null`), or the sole region when unsplit.
 */
export function selectStreetLayerRegions(
	manifest: StreetLayerManifest,
	target: {
		subdivision?: string | null
		point?: { lat: number; lon: number } | null
	} = {}
): readonly StreetLayerRegionEntry[] {
	return selectLayerRegions(manifest.regions, target)
}

/**
 * Returns country codes in `index` whose bounding box contains `point`, smallest area first.
 */
export function selectStreetCountriesForPoint(index: StreetIndex, point: { lat: number; lon: number }): string[] {
	return selectIndexCountriesForPoint(index, point)
}
