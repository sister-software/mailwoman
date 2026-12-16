// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Photon and Nominatim response normalizers for {@link createMailwomanGeocoderAPI}.
 */

import type { CoordinateSource } from "@mailwoman/core/geocode"
import { isPresent } from "@mailwoman/core/values/objects"

import type { CarmenGeoJSONFeature } from "#api"

/**
 * Number of coordinates in a 2D GeoJSON bounding box (`[west, south, east, north]`).
 */
export const BBOX_2D_LENGTH = 4

/**
 * Wire shape of one GeoJSON feature returned by Mailwoman's Photon-compatible API.
 */
export interface PhotonFeatureWire {
	type: "Feature"
	geometry?: { type?: string; coordinates?: [number, number] }
	properties?: {
		osm_id?: number | string
		type?: string
		name?: string
		housenumber?: string
		street?: string
		postcode?: string
		city?: string
		district?: string
		county?: string
		state?: string
		country?: string
		countrycode?: string
		extent?: [number, number, number, number]
		mailwoman?: {
			coordinate_source?: CoordinateSource
			attribution?: string
		}
		[key: string]: unknown
	}
}

/**
 * Wire shape of one JSON result returned by Mailwoman's Nominatim-compatible API.
 */
export interface NominatimResultWire {
	place_id?: number | string
	lat?: string | number
	lon?: string | number
	display_name?: string
	boundingbox?: [string, string, string, string]
	type?: string
	class?: string
	importance?: number
	licence: string | undefined
	address?: Record<string, string>
	mailwoman?: {
		coordinate_source?: CoordinateSource
	}
}

/**
 * Join unique, non-empty address parts with commas, falling back to `fallback`.
 */
export function formatCarmenLabel(parts: ReadonlyArray<string | null | undefined>, fallback: string): string {
	const seen = new Set<string>()
	const unique: string[] = []

	for (const part of parts) {
		const trimmed = part?.trim()

		if (!trimmed) continue

		const key = trimmed.toLowerCase()

		if (seen.has(key)) continue
		seen.add(key)
		unique.push(trimmed)
	}

	return unique.length ? unique.join(", ") : fallback
}

/**
 * Normalize one Photon GeoJSON feature into a Carmen GeoJSON feature.
 */
export function projectPhotonResult(feature: PhotonFeatureWire, index: number): CarmenGeoJSONFeature | null {
	const coords = feature.geometry?.coordinates

	if (!coords || coords.length < 2 || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) {
		return null
	}

	const [lon, lat] = coords
	const props = feature.properties ?? {}
	const streetLine = [props.housenumber, props.street].filter(isPresent).join(" ")

	const text =
		props.name ?? (streetLine || props.city || props.postcode || props.state || props.country || `${lat}, ${lon}`)

	const placeName = formatCarmenLabel(
		[props.name, streetLine || null, props.district, props.city, props.state, props.postcode, props.country],
		text
	)

	const subtitle = formatCarmenLabel(
		[props.city, props.state, props.postcode, props.country].filter(
			(part) => part && part.toLowerCase() !== text.toLowerCase()
		),
		""
	)

	const components: Partial<Record<string, string>> = {
		...(props.housenumber ? { house_number: props.housenumber } : {}),
		...(props.street ? { street: props.street } : {}),
		...(props.city ? { locality: props.city } : {}),
		...(props.state ? { region: props.state } : {}),
		...(props.postcode ? { postcode: props.postcode } : {}),
		...(props.countrycode ? { country: props.countrycode } : {}),
	}

	const extent = props.extent

	const bbox: [number, number, number, number] | undefined =
		extent && extent.length === BBOX_2D_LENGTH
			? [
					Math.min(extent[0], extent[2]),
					Math.min(extent[1], extent[3]),
					Math.max(extent[0], extent[2]),
					Math.max(extent[1], extent[3]),
				]
			: undefined

	return {
		id: props.osm_id != null ? `photon:${props.osm_id}` : `photon:${index}:${lon},${lat}`,
		type: "Feature",
		place_type: [props.type ?? "place"],
		relevance: Math.max(0.1, 1 - index * 0.08),
		text,
		place_name: placeName,
		center: [lon, lat],
		...(bbox ? { bbox } : {}),
		geometry: {
			type: "Point",
			coordinates: [lon, lat],
		},
		properties: {
			country_code: props.countrycode ?? null,
			locality: props.city ?? null,
			region: props.state ?? null,
			postcode: props.postcode ?? null,
			street: props.street ?? null,
			house_number: props.housenumber ?? null,
			placetype: props.type ?? null,
			subtitle: subtitle || null,
			mailwoman: {
				resolution_tier: null,
				epistemic_status: null,
				coordinate_source: props.mailwoman?.coordinate_source ?? null,
				placement: null,
				components,
				attribution: props.mailwoman?.attribution ?? null,
			},
		},
	}
}

/**
 * Normalize one Nominatim JSON result into a Carmen GeoJSON feature.
 */
export function projectNominatimResult(result: NominatimResultWire, index: number): CarmenGeoJSONFeature | null {
	const lat = typeof result.lat === "number" ? result.lat : Number(result.lat)
	const lon = typeof result.lon === "number" ? result.lon : Number(result.lon)

	if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null

	const address = result.address ?? {}
	const streetLine = [address.house_number, address.road].filter(isPresent).join(" ")
	const displayName = result.display_name?.trim() || streetLine || `${lat}, ${lon}`
	const text = streetLine || displayName.split(",")[0]?.trim() || displayName
	const locality = address.city ?? address.town ?? address.village ?? null

	const subtitle = formatCarmenLabel(
		[locality, address.state, address.postcode, address.country].filter(
			(part) => part && part.toLowerCase() !== text.toLowerCase()
		),
		""
	)

	const components: Partial<Record<string, string>> = {
		...(address.house_number ? { house_number: address.house_number } : {}),
		...(address.road ? { street: address.road } : {}),
		...(locality ? { locality } : {}),
		...(address.state ? { region: address.state } : {}),
		...(address.postcode ? { postcode: address.postcode } : {}),
		...(address.country_code ? { country: address.country_code.toUpperCase() } : {}),
	}

	let bbox: [number, number, number, number] | undefined

	if (result.boundingbox?.length === BBOX_2D_LENGTH) {
		const [south, north, west, east] = result.boundingbox.map(Number)

		if (Number.isFinite(west) && Number.isFinite(south) && Number.isFinite(east) && Number.isFinite(north)) {
			bbox = [west!, south!, east!, north!]
		}
	}

	return {
		id: result.place_id != null ? `nominatim:${result.place_id}` : `nominatim:${index}:${lon},${lat}`,
		type: "Feature",
		place_type: [result.type ?? result.class ?? "place"],
		relevance: typeof result.importance === "number" ? result.importance : Math.max(0.1, 1 - index * 0.08),
		text,
		place_name: displayName,
		center: [lon, lat],
		...(bbox ? { bbox } : {}),
		geometry: {
			type: "Point",
			coordinates: [lon, lat],
		},
		properties: {
			country_code: address.country_code?.toUpperCase() ?? null,
			locality,
			region: address.state ?? null,
			postcode: address.postcode ?? null,
			street: address.road ?? null,
			house_number: address.house_number ?? null,
			placetype: result.type ?? result.class ?? null,
			subtitle: subtitle || null,
			mailwoman: {
				resolution_tier: null,
				epistemic_status: null,
				coordinate_source: result.mailwoman?.coordinate_source ?? null,
				placement: null,
				components,
				attribution: result.licence ?? null,
				place_id: result.place_id ?? null,
			},
		},
	}
}
