// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Browser-, Worker-, and Node-safe parsers and selectors for permissive street-table
 *   catalogs (`streets/index.json`) and per-country manifests.
 *
 *   This module imports no filesystem or SQLite bindings so Cloudflare Workers and Node
 *   share one manifest format and region selection rule without per-country constants.
 */

import { isLatLonBounds, type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"

const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/u

/**
 * One country's entry in the top-level `streets/index.json` catalog.
 */
export interface StreetIndexEntry {
	version: string
	/**
	 * Relative path to the country's `manifest.json` (for example `streets/gb/2026-11-07b/manifest.json`).
	 */
	manifest: string
	/**
	 * Optional geographic extent covering the country's permissive street tables.
	 */
	bbox?: LatLonBounds
}

/**
 * Top-level permissive street-table catalog (`mailwoman/streets/index.json` or `db/streets/index.json`).
 */
export interface StreetIndex {
	schemaVersion: number
	updatedAt?: string
	countries: Readonly<Record<string, StreetIndexEntry>>
}

/**
 * One regional (or whole-country) street table file inside a country's `manifest.json`.
 */
export interface StreetLayerRegionEntry {
	/**
	 * Lowercase region slug (`gb`, `us-ny`).
	 */
	region: string
	/**
	 * ISO 3166-2 subdivision code (`US-NY`), or `null` for a whole-country file.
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

	const countries: Record<string, StreetIndexEntry> = {}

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

/**
 * Validates an unknown JSON payload as a {@linkcode StreetLayerManifest}, returning `null` on mismatch.
 */
export function parseStreetLayerManifest(raw: unknown): StreetLayerManifest | null {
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

	const regions: StreetLayerRegionEntry[] = []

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
		epistemicStatus,
		...(capabilities ? { capabilities } : {}),
		regions,
	}
}

function bboxArea(bounds: LatLonBounds): number {
	return Math.max(0, bounds.maxLat - bounds.minLat) * Math.max(0, bounds.maxLon - bounds.minLon)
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
	const subdivision = target.subdivision?.trim().toUpperCase() || null

	if (subdivision) {
		const exact = manifest.regions.find(
			(region) => region.subdivision?.toUpperCase() === subdivision || region.region.toUpperCase() === subdivision
		)

		if (exact) return [exact]
	}

	if (target.point) {
		const containing = manifest.regions
			.filter((region) => region.bbox != null && latLonBoundsContain(region.bbox, target.point!.lat, target.point!.lon))
			.toSorted((left, right) => bboxArea(left.bbox!) - bboxArea(right.bbox!))

		if (containing.length) return containing
	}

	const wholeCountry = manifest.regions.filter((region) => region.subdivision === null)

	if (wholeCountry.length) return wholeCountry

	return manifest.regions.length === 1 ? [manifest.regions[0]!] : []
}

/**
 * Returns country codes in `index` whose bounding box contains `point`, smallest area first.
 */
export function selectStreetCountriesForPoint(index: StreetIndex, point: { lat: number; lon: number }): string[] {
	return Object.entries(index.countries)
		.filter(([, entry]) => entry.bbox != null && latLonBoundsContain(entry.bbox, point.lat, point.lon))
		.toSorted(([, left], [, right]) => bboxArea(left.bbox!) - bboxArea(right.bbox!))
		.map(([code]) => code)
}
