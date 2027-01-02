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

/**
 * Common file-backed region entry shared across street and interpolation layer manifests.
 */
export interface FileLayerRegionEntry {
	region: string
	subdivision: string | null
	bbox?: LatLonBounds
	file: {
		path: string
		bytes?: number
		sha256?: string
	}
}

/**
 * Common header fields shared across per-country street and interpolation manifests.
 */
export interface LayerManifestHeader {
	schemaVersion: number
	country: string
	version: string
	source: string
	release: string
	license: string
	attribution: string
	regions: FileLayerRegionEntry[]
}

/**
 * Validates the shared header and `regions` array of a per-country file-backed layer manifest.
 */
export function parseLayerManifestHeader(
	raw: unknown
): { doc: Record<string, unknown>; header: LayerManifestHeader } | null {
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

	const regions: FileLayerRegionEntry[] = []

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
		doc,
		header: {
			schemaVersion,
			country,
			version: doc["version"].trim(),
			source: doc["source"].trim(),
			release: doc["release"].trim(),
			license: doc["license"].trim(),
			attribution: doc["attribution"].trim(),
			regions,
		},
	}
}

/**
 * Selects matching region entries from a manifest by exact subdivision, smallest containing bbox,
 * whole-country entry (`subdivision === null`), or sole unsplit region.
 */
export function selectLayerRegions<T extends { region: string; subdivision: string | null; bbox?: LatLonBounds }>(
	regions: readonly T[],
	target: {
		subdivision?: string | null
		point?: { lat: number; lon: number } | null
	} = {}
): readonly T[] {
	const subdivision = target.subdivision?.trim().toUpperCase() || null

	if (subdivision) {
		const exact = regions.find(
			(region) => region.subdivision?.toUpperCase() === subdivision || region.region.toUpperCase() === subdivision
		)

		if (exact) return [exact]
	}

	if (target.point) {
		const containing = regions
			.filter((region) => region.bbox != null && latLonBoundsContain(region.bbox, target.point!.lat, target.point!.lon))
			.toSorted((left, right) => bboxArea(left.bbox!) - bboxArea(right.bbox!))

		if (containing.length) return containing
	}

	const wholeCountry = regions.filter((region) => region.subdivision === null)

	if (wholeCountry.length) return wholeCountry

	return regions.length === 1 ? [regions[0]!] : []
}
