// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Browser-, Worker-, and Node-safe selection of an address-layer region file from a
 *   country's `manifest.json` and a resolved address tree or coordinate.
 *
 *   This module imports no filesystem or SQLite bindings so Earth, Cloudflare Workers,
 *   and the CLI share one region selection rule without per-country or per-state lists.
 */

import { matchSubdivision, matchSubdivisionIn } from "@mailwoman/codex/country/subdivision"
import { walkNodes } from "@mailwoman/core/decoder"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { isLatLonBounds, type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"

/**
 * One region file entry inside a country's address-layer manifest.
 */
export interface AddressLayerRegionEntry {
	/**
	 * Lowercase path segment: ISO 3166-1 code (`tw`) or ISO 3166-2 code (`us-wi`).
	 */
	region: string
	/**
	 * ISO 3166-2 subdivision code (`US-WI`), or `null` for a whole-country file.
	 */
	subdivision: string | null
	records: number
	lookup: { path: string; bytes?: number; sha256?: string }
	detail?: { path: string; bytes?: number; sha256?: string }
	/**
	 * Optional geographic extent of the region, used for point-based file selection
	 * when the parse states no subdivision.
	 */
	bbox?: LatLonBounds
}

/**
 * Minimal structural view of a country's `addresses/<cc>/<version>/manifest.json`.
 */
export interface AddressLayerManifestLike {
	country: string
	version: string
	regions: readonly AddressLayerRegionEntry[]
}

/**
 * Validates an unknown JSON payload as an {@linkcode AddressLayerManifestLike},
 * returning `null` when the shape doesn't match.
 */
export function parseAddressLayerManifest(raw: unknown): AddressLayerManifestLike | null {
	if (typeof raw !== "object" || raw === null) return null

	const doc = raw as Record<string, unknown>

	if (typeof doc["country"] !== "string" || typeof doc["version"] !== "string" || !Array.isArray(doc["regions"])) {
		return null
	}

	const regions: AddressLayerRegionEntry[] = []

	for (const entry of doc["regions"]) {
		if (typeof entry !== "object" || entry === null) return null

		const record = entry as Record<string, unknown>
		const lookup = record["lookup"] as Record<string, unknown> | undefined
		const detail = record["detail"] as Record<string, unknown> | undefined

		if (
			typeof record["region"] !== "string" ||
			(record["subdivision"] !== null && typeof record["subdivision"] !== "string") ||
			typeof record["records"] !== "number" ||
			typeof lookup?.["path"] !== "string"
		) {
			return null
		}

		const bbox = isLatLonBounds(record["bbox"]) ? record["bbox"] : undefined

		regions.push({
			region: record["region"],
			subdivision: record["subdivision"],
			records: record["records"],
			lookup: {
				path: lookup["path"],
				...(typeof lookup["bytes"] === "number" ? { bytes: lookup["bytes"] } : {}),
				...(typeof lookup["sha256"] === "string" ? { sha256: lookup["sha256"] } : {}),
			},
			...(typeof detail?.["path"] === "string"
				? {
						detail: {
							path: detail["path"],
							...(typeof detail["bytes"] === "number" ? { bytes: detail["bytes"] } : {}),
							...(typeof detail["sha256"] === "string" ? { sha256: detail["sha256"] } : {}),
						},
					}
				: {}),
			...(bbox ? { bbox } : {}),
		})
	}

	return {
		country: doc["country"].toUpperCase(),
		version: doc["version"],
		regions,
	}
}

/**
 * Resolves an ISO 3166-2 subdivision code (such as `US-NY`) from a country code
 * and a region name or code (such as `New York` or `NY`), or `null` when unmatched.
 */
export function subdivisionFromRegionName(country: string, regionName: string): string | null {
	const cc = country.trim().toUpperCase()
	const token = regionName.trim()

	if (!cc || !token) return null

	const match = matchSubdivisionIn(cc, token)

	return match ? `${match.country}-${match.code}` : null
}

/**
 * Returns the ISO 3166-2 code (such as `US-MI`) of a tree's region, or `null`.
 *
 * Reads the region's written value first and its resolved name second.
 * Without a `region` node, matches a locality's region ancestor in that country.
 *
 * A placed country limits lookup to its subdivisions, so Italy's `MI` answers `null`.
 *
 * A tree with no resolved country is read against every subdivision table in codex.
 */
export function subdivisionOfResolvedTree(roots: readonly AddressNode[]): string | null {
	let regionValue: string | null = null
	let regionResolverName: string | null = null
	let resolvedCountry: string | null = null

	for (const node of walkNodes([...roots])) {
		if (node.tag === "region" && !regionValue) {
			regionValue = node.value.trim() || null
			regionResolverName = (node.metadata?.["resolver_name"] as string | null) ?? null
		}

		if (!resolvedCountry) {
			const stamped = (node.metadata?.["resolver_country"] as string | null)?.trim()

			if (stamped) {
				resolvedCountry = stamped.toUpperCase()
			}
		}
	}

	for (const candidate of [regionValue, regionResolverName]) {
		if (!candidate) continue

		const token = candidate.trim()
		const match = resolvedCountry ? matchSubdivisionIn(resolvedCountry, token) : matchSubdivision(token)

		if (match) return `${match.country}-${match.code}`

		// A two-letter value is a code, and a code no table holds is the tree's answer.
		// The resolved name is read only for a value that isn't a code.
		if (/^[A-Za-z]{2}$/u.test(token)) return null
	}

	if (!regionValue && resolvedCountry) {
		for (const node of walkNodes([...roots])) {
			if (node.tag !== "locality" && node.tag !== "dependent_locality") continue

			const ancestors = node.metadata?.["ancestors"]

			if (!Array.isArray(ancestors)) continue

			for (const ancestor of ancestors as ReadonlyArray<{ placetype?: unknown; name?: unknown }>) {
				if (ancestor?.placetype !== "region" || typeof ancestor.name !== "string") continue

				const derived = subdivisionFromRegionName(resolvedCountry, ancestor.name)

				if (derived) return derived
			}
		}
	}

	return null
}

function bboxArea(bounds: LatLonBounds): number {
	return Math.max(0, bounds.maxLat - bounds.minLat) * Math.max(0, bounds.maxLon - bounds.minLon)
}

/**
 * Selects the address-layer region file for one query from the country's manifest.
 *
 * Precedence:
 * 1. Exact ISO 3166-2 `subdivision` match (case-insensitive), or lowercase `region` segment match.
 * 2. Smallest region whose manifest `bbox` contains `point`.
 * 3. Whole-country region (`subdivision === null`), when the manifest is unsplit or holds a fallback file.
 */
export function selectAddressLayerRegion(
	manifest: AddressLayerManifestLike,
	target: {
		subdivision?: string | null
		point?: { lat: number; lon: number } | null
	}
): AddressLayerRegionEntry | null {
	const subdivision = target.subdivision?.trim().toUpperCase() || null

	if (subdivision) {
		const exact = manifest.regions.find(
			(region) => region.subdivision?.toUpperCase() === subdivision || region.region.toUpperCase() === subdivision
		)

		if (exact) return exact
	}

	if (target.point) {
		let best: AddressLayerRegionEntry | null = null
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

	return manifest.regions.find((region) => region.subdivision === null) ?? null
}
