// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Direct deterministic resolution for whole-input machine spatial encodings.
 *
 * Covers decimal and DMS coordinate pairs, `geo:` URIs, labeled pairs, Google Maps segments,
 * GeoJSON Points, valid H3 cell indices, prefixed geohashes, display-form DIGIPINs,
 * standalone full plus codes, and Japan Ouranos Spatial ID v1.2 voxels.
 *
 * Recognition delegates to {@link pointFromText} in `@mailwoman/spatial/point/reading`,
 * which runs `@mailwoman/recognizer` over the `coordinates`, `spatial`, and `identifiers`
 * families and accepts only validated recognitions spanning the entire trimmed input.
 */

import { GeocodeProfile, type GeocodeResult, GeocodeResultKind, resultKindForTier } from "@mailwoman/core/geocode"
import { QueryIntentCode } from "@mailwoman/core/pipeline"
import type { ResolutionTier } from "@mailwoman/sdk/wire/geocode"
import { cellRadiusMeters } from "@mailwoman/spatial/coordinate/cell"
import { fromGeohash } from "@mailwoman/spatial/coordinate/formats"
import { DIGIPIN_CELL_DEGREES, getLatLngFromDIGIPIN } from "@mailwoman/spatial/digipin"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { decodePlusCode } from "@mailwoman/spatial/open-location-code"
import { pointFromText } from "@mailwoman/spatial/point/reading"
import { decodeSpatialID } from "@mailwoman/spatial/spatial-id"
import { cellToBoundary, cellToLatLng, isValidCell } from "@sister.software/h3"

import { epistemicStatusFor } from "#geocode/result/epistemic-status"

interface DecodedPoint {
	readonly lat: number
	readonly lon: number
	readonly tier: ResolutionTier
	readonly uncertaintyM: number
	readonly altitudeM?: number
	readonly altitudeBoundsM?: readonly [number, number]
}

/**
 * Circumradius of an H3 cell in meters.
 *
 * Uses the maximum great-circle distance from the cell center to its boundary vertices
 * so antimeridian-crossing cells stay accurate.
 */
function h3CircumradiusMeters(lat: number, lon: number, ring: ReadonlyArray<readonly [number, number]>): number {
	let maxKm = 0

	for (const [vertexLat, vertexLon] of ring) {
		const distanceKm = haversine(lat, lon, vertexLat, vertexLon)

		if (distanceKm > maxKm) {
			maxKm = distanceKm
		}
	}

	return Math.max(1, Math.round(maxKm * 1000))
}

function decodeDirectPoint(trimmed: string): DecodedPoint | null {
	const reading = pointFromText(trimmed)

	if (!reading) return null

	switch (reading.kind) {
		case "coordinates":
			return {
				lat: reading.latitude,
				lon: reading.longitude,
				tier: "coordinate",
				uncertaintyM: reading.uncertainty ?? 0,
			}

		case "geojson_point":
			return {
				lat: reading.latitude,
				lon: reading.longitude,
				tier: "coordinate",
				uncertaintyM: 0,
			}

		case "plus_code": {
			if (!reading.full) return null

			const cell = decodePlusCode(reading.code)

			return {
				lat: cell.lat,
				lon: cell.lon,
				tier: "plus_code",
				uncertaintyM: cellRadiusMeters(cell),
			}
		}

		case "h3": {
			if (!isValidCell(reading.cell)) return null

			const [lat, lon] = cellToLatLng(reading.cell)
			const ring = cellToBoundary(reading.cell)

			return {
				lat,
				lon,
				tier: "h3",
				uncertaintyM: h3CircumradiusMeters(lat, lon, ring),
			}
		}

		case "geohash": {
			const cell = fromGeohash(reading.hash)

			if (!cell) return null

			return {
				lat: cell.lat,
				lon: cell.lon,
				tier: "geohash",
				uncertaintyM: cellRadiusMeters(cell),
			}
		}

		case "digipin": {
			const [lon, lat] = getLatLngFromDIGIPIN(reading.code)

			return {
				lat,
				lon,
				tier: "digipin",
				uncertaintyM: cellRadiusMeters({
					lat,
					lon,
					latSpanDeg: DIGIPIN_CELL_DEGREES,
					lonSpanDeg: DIGIPIN_CELL_DEGREES,
				}),
			}
		}

		case "spatial_id": {
			const voxel = decodeSpatialID(reading.code)

			return {
				lat: voxel.center[1],
				lon: voxel.center[0],
				tier: "spatial_id",
				uncertaintyM: voxel.uncertaintyM,
				altitudeM: voxel.center[2],
				altitudeBoundsM: voxel.altitudeBoundsM,
			}
		}

		case "wof":
			return null
	}
}

/**
 * Options controlling direct deterministic resolution of standalone spatial encodings.
 */
export interface DirectPointQueryOptions {
	/**
	 * Response profile (`"functional"` by default).
	 *
	 * Under `"legal"`, standalone spatial grid references withhold coordinates and emit
	 * `epistemic_status: "unresolved"` alongside a `grid_reference_withheld` intent marker.
	 */
	readonly profile?: GeocodeProfile | undefined
}

/**
 * Resolves a standalone coordinate, H3 cell, prefixed geohash, display-form DIGIPIN,
 * Spatial ID, or full plus code without running the neural parser or gazetteer resolver.
 *
 * Returns `null` for addresses, embedded spatial tokens, short plus codes, invalid H3
 * indices, bare geohashes, compact or all-digit DIGIPINs, and Who's On First identifiers
 * so those inputs continue through the address geocode cascade unchanged.
 */
export function resolveDirectPointQuery(input: string, options?: DirectPointQueryOptions): GeocodeResult | null {
	const trimmed = input.trim()

	if (!trimmed) return null

	const decoded = decodeDirectPoint(trimmed)

	if (!decoded) return null

	const kind = resultKindForTier(decoded.tier)

	if (options?.profile === GeocodeProfile.Legal && kind === GeocodeResultKind.GridReference) {
		return {
			input,
			components: {},
			dropped_components: null,
			unfollowed_components: null,
			lat: null,
			lon: null,
			resolution_tier: "admin",
			kind,
			epistemic_status: epistemicStatusFor("admin", null),
			uncertainty_m: null,
			locality: null,
			region: null,
			postcode: null,
			house_number: null,
			street: null,
			venue: null,
			dependent_locality: null,
			unit: null,
			countryCode: null,
			hierarchy: [],
			candidates: [],
			rooftop: null,
			coordinate_source: null,
			admin_coherence: null,
			admin_choice: null,
			postcode_country_scope: null,
			capital_promotion: null,
			variant_alias_exemption: "not_applied",
			intent_markers: [
				{
					kind: "vague",
					code: QueryIntentCode.GridReferenceWithheld,
					mechanism: "profile:legal",
					message: `The legal geocoding profile withholds coordinates for standalone ${decoded.tier} grid references.`,
					evidence: {
						profile: GeocodeProfile.Legal,
						suppressed_tier: decoded.tier,
					},
				},
			],
			derivation: null,
			entity: null,
			authoritative: null,
		}
	}

	return {
		input,
		components: {},
		dropped_components: null,
		unfollowed_components: null,
		lat: decoded.lat,
		lon: decoded.lon,
		...(decoded.altitudeM != null ? { altitude_m: decoded.altitudeM } : {}),
		...(decoded.altitudeBoundsM != null
			? { altitude_bounds_m: [decoded.altitudeBoundsM[0], decoded.altitudeBoundsM[1]] as [number, number] }
			: {}),
		resolution_tier: decoded.tier,
		kind,
		epistemic_status: epistemicStatusFor(decoded.tier, decoded.lat),
		uncertainty_m: decoded.uncertaintyM,
		locality: null,
		region: null,
		postcode: null,
		house_number: null,
		street: null,
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: null,
		hierarchy: [],
		candidates: [],
		rooftop: null,
		coordinate_source: null,
		admin_coherence: null,
		admin_choice: null,
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		derivation: null,
		entity: null,
		authoritative: null,
	}
}
