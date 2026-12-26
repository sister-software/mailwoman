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
 */
export interface CloudflareGeoFeature {
	readonly type: "Feature"
	readonly geometry: {
		readonly type: "Point"
		readonly coordinates: [number, number]
	}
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

/**
 * Extracts geographic properties and `[lon, lat]` coordinates from Cloudflare request metadata.
 */
export function pluckCFRequestGeo(cf: CloudflareRequestGeo): {
	properties: CloudflareRequestGeo
	coordinates: [number, number]
} {
	const properties = Object.fromEntries(CF_GEO_KEYS.map((key) => [key, cf[key]])) as CloudflareRequestGeo

	const longitude = (properties.longitude ? Number.parseFloat(properties.longitude) : 0) || 0
	const latitude = (properties.latitude ? Number.parseFloat(properties.latitude) : 0) || 0

	return {
		properties,
		coordinates: [longitude, latitude],
	}
}

/**
 * Converts Cloudflare request geographic metadata into a GeoJSON Point feature.
 */
export function cfRequestToGeoFeature(cf: CloudflareRequestGeo): CloudflareGeoFeature {
	const { coordinates, properties } = pluckCFRequestGeo(cf)

	return {
		type: "Feature",
		geometry: {
			type: "Point",
			coordinates,
		},
		properties,
	}
}
