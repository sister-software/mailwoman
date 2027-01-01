// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Chooses between a WOF record's label point and geometry point by comparing both with a GeoNames anchor.
 */

import { readUnquotedTSVText } from "@mailwoman/platform-node/fs/delimited"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import type { GeoCoordinate } from "@mailwoman/spatial"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { type PathBuilderLike, resolvePathBuilder } from "path-ts"

/**
 * The label-to-geometry distance in kilometers above which the anchor is consulted.
 */
export const LABEL_GEOM_DISAGREEMENT_KM = 5

/**
 * The distance ratio by which one point must be closer to the anchor than the
 * other for the anchor to decide.
 */
export const ANCHOR_DECISIVE_RATIO = 2

/**
 * The point the adjudicator stored and whether the anchor decided it.
 */
export type PointChoice = "lbl" | "geom" | "geom-by-anchor" | "lbl-by-anchor"

/**
 * The chosen point and the reason for the choice.
 */
export interface AdjudicatedPoint extends GeoCoordinate {
	choice: PointChoice
}

/**
 * Looks up the GeoNames coordinate for a `gn:id` concordance within a country.
 *
 * It returns `null` when there's no anchor.
 * The caller then keeps the label point.
 */
export type GeoNamesAnchorLookup = (country: string, gnID: string | number) => Promise<GeoCoordinate | null>

/**
 * Chooses the point to store.
 *
 * The geometry point wins only when the two points are more than {@link LABEL_GEOM_DISAGREEMENT_KM}
 * apart and the geometry point is {@link ANCHOR_DECISIVE_RATIO} times closer to the anchor.
 * Every other case keeps the label point.
 */
export function choosePoint(geom: GeoCoordinate, lbl: GeoCoordinate, anchor: GeoCoordinate | null): AdjudicatedPoint {
	const disagreement = haversine(geom.latitude, geom.longitude, lbl.latitude, lbl.longitude)

	if (disagreement <= LABEL_GEOM_DISAGREEMENT_KM || !anchor) {
		return { ...lbl, choice: "lbl" }
	}

	const geomToAnchor = haversine(geom.latitude, geom.longitude, anchor.latitude, anchor.longitude)
	const lblToAnchor = haversine(lbl.latitude, lbl.longitude, anchor.latitude, anchor.longitude)

	if (geomToAnchor * ANCHOR_DECISIVE_RATIO < lblToAnchor) {
		return { ...geom, choice: "geom-by-anchor" }
	}

	if (lblToAnchor * ANCHOR_DECISIVE_RATIO < geomToAnchor) {
		return { ...lbl, choice: "lbl-by-anchor" }
	}

	return { ...lbl, choice: "lbl" }
}

/**
 * The GeoNames country-file columns for ID, latitude and longitude.
 */
const GN_COLUMN_ID = 0
const GN_COLUMN_LAT = 4
const GN_COLUMN_LON = 5

/**
 * Builds a cached anchor lookup over GeoNames country files.
 *
 * Each country's file loads on its first lookup.
 * A missing file behaves as an empty file.
 */
export async function createGeoNamesAnchorLookup(geonamesDir: PathBuilderLike): Promise<GeoNamesAnchorLookup> {
	const byCountry = new Map<string, Promise<Map<string, GeoCoordinate>>>()

	const load = (country: string): Promise<Map<string, GeoCoordinate>> => {
		const cached = byCountry.get(country)

		if (cached) return cached

		const pending = (async (): Promise<Map<string, GeoCoordinate>> => {
			const points = new Map<string, GeoCoordinate>()
			const path = resolvePathBuilder(geonamesDir, `${country.toUpperCase()}.txt`)

			if (await pathExists(path)) {
				for (const cols of readUnquotedTSVText(await readLocalTextFile(path))) {
					const latitude = Number(cols[GN_COLUMN_LAT])
					const longitude = Number(cols[GN_COLUMN_LON])

					if (cols[GN_COLUMN_ID] && Number.isFinite(latitude) && Number.isFinite(longitude)) {
						points.set(String(cols[GN_COLUMN_ID]), { latitude, longitude })
					}
				}
			}

			return points
		})()

		byCountry.set(country, pending)

		return pending
	}

	return async (country, gnID) => {
		if (!country) return null

		return (await load(country)).get(String(gnID)) ?? null
	}
}
