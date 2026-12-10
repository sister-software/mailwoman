// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Spatial cell bounds and disjoint admin-place assignment for `poi-rollups.db` builds.
 */

import { allRows } from "@mailwoman/core/utils"
import { POIContainmentBasis, type POIRollupPlacetype } from "@mailwoman/resolver-wof-sqlite/poi"
import type { WOFPolygonStore } from "@mailwoman/resolver-wof-sqlite/polygon-store"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { expandShortCellInt } from "@mailwoman/spatial/h3/cell"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { cellToBoundary } from "@sister.software/h3"

/**
 * Minimum bounding-box span fallback used when a place has a degenerate point box.
 */
const ZERO_AREA_FLOOR = 0

/**
 * Admin place candidate returned by the `place_bbox` R*Tree for one H3 cell.
 */
export interface AdminPlaceCandidate {
	id: number
	name: string
	placetype: POIRollupPlacetype
	country: string
	min_latitude: number
	max_latitude: number
	min_longitude: number
	max_longitude: number
	bboxArea: number
	hasPolygon: boolean
}

/**
 * Disjoint admin assignment for one POI at one target placetype.
 */
export interface AssignedAdminPlace {
	id: number
	name: string
	placetype: POIRollupPlacetype
	country: string
	containmentBasis: POIContainmentBasis
}

/**
 * Computes the latitude and longitude bounding box of a short H3 integer cell at `resolution`.
 */
export function cellBoundsFromShortH3(
	shortCell: number,
	resolution: number
): {
	minLat: number
	maxLat: number
	minLon: number
	maxLon: number
} {
	const vertices = cellToBoundary(expandShortCellInt(shortCell, resolution)) as number[][]

	let minLat = Infinity
	let maxLat = -Infinity
	let minLon = Infinity
	let maxLon = -Infinity

	for (const vertex of vertices) {
		const lat = vertex[0]!
		const lon = vertex[1]!

		if (lat < minLat) {
			minLat = lat
		}

		if (lat > maxLat) {
			maxLat = lat
		}

		if (lon < minLon) {
			minLon = lon
		}

		if (lon > maxLon) {
			maxLon = lon
		}
	}

	return { minLat, maxLat, minLon, maxLon }
}

/**
 * Prepares the `place_bbox` R*Tree candidate lookup statement over `adminDB`.
 */
export function prepareAdminCandidateStatement(
	adminDB: DatabaseClient<WOFDatabase>
): ReturnType<DatabaseClient<WOFDatabase>["prepare"]> {
	return adminDB.prepare(`
		SELECT
			s.id,
			s.name,
			s.placetype,
			s.country,
			s.min_latitude,
			s.max_latitude,
			s.min_longitude,
			s.max_longitude
		FROM place_bbox b
		JOIN spr s ON s.id = b.id
		WHERE b.max_lat >= ?
			AND b.min_lat <= ?
			AND b.max_lon >= ?
			AND b.min_lon <= ?
			AND s.placetype IN ('locality', 'region')
			AND s.is_current != 0
			AND s.is_deprecated = 0
	`)
}

/**
 * Queries intersecting `locality` and `region` admin candidates for one short H3 cell,
 * sorted by ascending bounding-box area.
 */
export function queryAdminCandidatesForCell(
	candidateStmt: ReturnType<DatabaseClient<WOFDatabase>["prepare"]>,
	shortCell: number,
	resolution: number,
	polygonStore: WOFPolygonStore | null
): { localities: AdminPlaceCandidate[]; regions: AdminPlaceCandidate[] } {
	const bounds = cellBoundsFromShortH3(shortCell, resolution)

	const raw = allRows<{
		id: number
		name: string
		placetype: string
		country: string | null
		min_latitude: number
		max_latitude: number
		min_longitude: number
		max_longitude: number
	}>(candidateStmt, bounds.minLat, bounds.maxLat, bounds.minLon, bounds.maxLon)

	const localities: AdminPlaceCandidate[] = []
	const regions: AdminPlaceCandidate[] = []

	for (const row of raw) {
		const bboxArea = Math.max(
			ZERO_AREA_FLOOR,
			(row.max_latitude - row.min_latitude) * (row.max_longitude - row.min_longitude)
		)

		const candidate: AdminPlaceCandidate = {
			id: row.id,
			name: row.name,
			placetype: row.placetype as POIRollupPlacetype,
			country: (row.country ?? "").trim().toUpperCase(),
			min_latitude: row.min_latitude,
			max_latitude: row.max_latitude,
			min_longitude: row.min_longitude,
			max_longitude: row.max_longitude,
			bboxArea,
			hasPolygon: polygonStore ? polygonStore.hasPolygon(row.id) : false,
		}

		if (candidate.placetype === "locality") {
			localities.push(candidate)
		} else {
			regions.push(candidate)
		}
	}

	localities.sort((a, b) => a.bboxArea - b.bboxArea || a.id - b.id)
	regions.sort((a, b) => a.bboxArea - b.bboxArea || a.id - b.id)

	return { localities, regions }
}

/**
 * Selects at most one disjoint admin place for a POI at a target placetype.
 *
 * Candidates must already be sorted by smallest bounding-box area ascending.
 * Polygon-backed places in the POI's country win first, then polygon-backed places in any
 * country, then smallest bounding-box fallback for places that lack a polygon row.
 */
export function selectDisjointPlace(
	lat: number,
	lon: number,
	country: string,
	candidates: readonly AdminPlaceCandidate[],
	polygonStore: WOFPolygonStore | null
): AssignedAdminPlace | null {
	if (!candidates.length) return null

	let crossCountryPolygonMatch: AdminPlaceCandidate | null = null
	let sameCountryBBoxMatch: AdminPlaceCandidate | null = null
	let crossCountryBBoxMatch: AdminPlaceCandidate | null = null

	for (const candidate of candidates) {
		if (
			lat < candidate.min_latitude ||
			lat > candidate.max_latitude ||
			lon < candidate.min_longitude ||
			lon > candidate.max_longitude
		) {
			continue
		}

		const sameCountry = candidate.country === country

		if (candidate.hasPolygon && polygonStore) {
			if (polygonStore.containsPoint(candidate.id, lon, lat)) {
				if (sameCountry) {
					return {
						id: candidate.id,
						name: candidate.name,
						placetype: candidate.placetype,
						country: candidate.country || country,
						containmentBasis: POIContainmentBasis.Polygon,
					}
				}

				if (!crossCountryPolygonMatch) {
					crossCountryPolygonMatch = candidate
				}
			}

			continue
		}

		if (sameCountry && !sameCountryBBoxMatch) {
			sameCountryBBoxMatch = candidate
		} else if (!sameCountry && !crossCountryBBoxMatch) {
			crossCountryBBoxMatch = candidate
		}
	}

	if (crossCountryPolygonMatch) {
		return {
			id: crossCountryPolygonMatch.id,
			name: crossCountryPolygonMatch.name,
			placetype: crossCountryPolygonMatch.placetype,
			country: crossCountryPolygonMatch.country || country,
			containmentBasis: POIContainmentBasis.Polygon,
		}
	}

	const fallback = sameCountryBBoxMatch ?? crossCountryBBoxMatch

	if (!fallback) return null

	return {
		id: fallback.id,
		name: fallback.name,
		placetype: fallback.placetype,
		country: fallback.country || country,
		containmentBasis: POIContainmentBasis.BBox,
	}
}
