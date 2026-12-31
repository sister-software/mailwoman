// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Caller approximate location from Cloudflare request metadata (`request.cf`).
 *
 * Shared by `tile-worker` (`/geolocate`) and `api-worker` (weak request location bias)
 * with zero WASM or runtime-specific type dependencies.
 */

/**
 * Structural subset of Cloudflare `request.cf` geographic fields.
 */
export interface CloudflareRequestGeo {
	readonly country?: string
	readonly isEUCountry?: "1" | string
	readonly continent?: string
	readonly city?: string
	readonly postalCode?: string
	readonly latitude?: string
	readonly longitude?: string
	readonly timezone?: string
	readonly region?: string
	readonly regionCode?: string
	readonly metroCode?: string
}

/**
 * GeoJSON Point feature produced by {@link cfRequestToGeoFeature}.
 *
 * `geometry` is `null` when Cloudflare metadata omits or contains non-finite coordinates.
 */
export interface CloudflareGeoFeature {
	readonly type: "Feature"
	readonly geometry: {
		readonly type: "Point"
		readonly coordinates: [number, number]
	} | null
	readonly properties: CloudflareRequestGeo
}

const CF_GEO_KEYS = [
	"country",
	"isEUCountry",
	"continent",
	"city",
	"postalCode",
	"latitude",
	"longitude",
	"timezone",
	"region",
	"regionCode",
	"metroCode",
] as const satisfies ReadonlyArray<keyof CloudflareRequestGeo>

function parseFiniteCoordinate(raw: string | undefined): number | null {
	if (raw == null) return null

	const trimmed = raw.trim()

	if (!trimmed) return null

	const parsed = Number(trimmed)

	return Number.isFinite(parsed) ? parsed : null
}

/**
 * Extracts geographic properties and `[lon, lat]` coordinates from Cloudflare request metadata.
 *
 * Returns `coordinates: null` when either latitude or longitude is absent or non-finite.
 */
export function pluckCFRequestGeo(cf: CloudflareRequestGeo): {
	properties: CloudflareRequestGeo
	coordinates: [number, number] | null
} {
	const properties = Object.fromEntries(CF_GEO_KEYS.map((key) => [key, cf[key]])) as CloudflareRequestGeo

	const longitude = parseFiniteCoordinate(properties.longitude)
	const latitude = parseFiniteCoordinate(properties.latitude)

	return {
		properties,
		coordinates: longitude != null && latitude != null ? [longitude, latitude] : null,
	}
}

/**
 * Converts Cloudflare request geographic metadata into a GeoJSON Point feature.
 *
 * Emits `geometry: null` when coordinates are absent or non-finite instead of fabricating `[0, 0]`.
 */
export function cfRequestToGeoFeature(cf: CloudflareRequestGeo): CloudflareGeoFeature {
	const { coordinates, properties } = pluckCFRequestGeo(cf)

	return {
		type: "Feature",
		geometry: coordinates ? { type: "Point", coordinates } : null,
		properties,
	}
}
