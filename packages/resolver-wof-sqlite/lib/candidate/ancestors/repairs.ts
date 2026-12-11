// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Coordinate-checked ancestor repairs for upstream Who's On First intermediate divisions whose
 *   conflated multipolygons merge two namesake municipalities or counties in different regions.
 *
 *   Each entry identifies one conflated intermediate parent (`county` or `localadmin`), the wrong
 *   higher-tier ancestors inherited through that parent, and the true target region and macroregion.
 *   A repair triggers only when a child place holds the conflated parent and its coordinates lie
 *   inside the replacement region's bounding box and outside the wrong region's bounding box.
 */

import type { DatabaseClient } from "@mailwoman/sqlite/client"

import type { PlaceAttrs } from "#candidate/place-attrs"
import type { WOFDatabase } from "#schema"

/**
 * One audited coordinate-checked repair for a conflated intermediate division.
 */
export interface ConflatedParentRepair {
	/**
	 * Upstream WOF intermediate parent id whose multipolygon merges two separate areas.
	 */
	conflatedParentID: number
	/**
	 * Region id erroneously inherited by children in the displaced area.
	 */
	wrongRegionID: number
	/**
	 * Ancestor ids removed from the child's chain when the repair triggers.
	 */
	dropAncestorIDs: readonly number[]
	/**
	 * True region id containing the displaced child.
	 */
	replacementRegionID: number
	/**
	 * Ordered replacement ancestors added when present in the admin database.
	 */
	replacementAncestors: ReadonlyArray<{ aid: number; apt: string }>
	/**
	 * Summary of the upstream WOF defect and coordinate verification.
	 */
	note: string
}

/**
 * Audited repairs for conflated multipolygon divisions in Who's On First.
 */
export const CONFLATED_PARENT_REPAIRS: readonly ConflatedParentRepair[] = [
	{
		conflatedParentID: 1_108_810_015,
		wrongRegionID: 85_688_279,
		dropAncestorIDs: [1_108_810_015, 85_688_279],
		replacementRegionID: 85_688_285,
		replacementAncestors: [{ aid: 85_688_285, apt: "region" }],
		note:
			"Serbia localadmin Palilula (1108810015) merges Belgrade's Palilula (44.919, 20.454) and Niš's Palilula " +
			"(43.31, 21.97) under Grad Beograd (85688279). Children sitting inside Nišavski upravni okrug (85688285) " +
			"and outside Grad Beograd (including Niš 101911139 and 101914183) belong under Nišavski upravni okrug.",
	},
	{
		conflatedParentID: 1_092_074_461,
		wrongRegionID: 85_679_975,
		dropAncestorIDs: [1_092_074_461, 85_679_975, 9_895_094_867],
		replacementRegionID: 85_679_879,
		replacementAncestors: [
			{ aid: 85_679_879, apt: "region" },
			{ aid: 9_895_094_866, apt: "macroregion" },
		],
		note:
			"Uganda county Busiro (1092074461) merges Wakiso's Busiro (lon 32.19..32.69) and Bugiri's Busiro " +
			"(lon 33.61..33.98) under Bugiri (85679975, Eastern Region 9895094867). Children sitting inside " +
			"Wakiso (85679879, Central Region 9895094866) and outside Bugiri (including locality Wakiso 890433275) " +
			"belong under region Wakiso and Central Region.",
	},
]

interface BoundingBox {
	mnLat: number
	mxLat: number
	mnLon: number
	mxLon: number
}

function hasArealBounds(box: BoundingBox): boolean {
	return (
		Number.isFinite(box.mnLat) &&
		Number.isFinite(box.mxLat) &&
		Number.isFinite(box.mnLon) &&
		Number.isFinite(box.mxLon) &&
		box.mxLat > box.mnLat &&
		box.mxLon > box.mnLon
	)
}

function pointInBounds(lat: number, lon: number, box: BoundingBox): boolean {
	return lat >= box.mnLat && lat <= box.mxLat && lon >= box.mnLon && lon <= box.mxLon
}

function childMatchesRepairSpatialGate(
	lat: number,
	lon: number,
	replacementBounds: BoundingBox | undefined,
	wrongBounds: BoundingBox | undefined
): boolean {
	if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return false

	if (!replacementBounds || !hasArealBounds(replacementBounds)) return false

	if (!pointInBounds(lat, lon, replacementBounds)) return false

	if (wrongBounds && hasArealBounds(wrongBounds) && pointInBounds(lat, lon, wrongBounds)) return false

	return true
}

/**
 * Applies audited conflated-parent region overrides to `regionOf` so `candidate.region_id`
 * matches the repaired `candidate_ancestor` chain.
 *
 * @returns The count of places whose region scope was repaired.
 */
export function repairRegionAncestryMap(src: DatabaseClient<WOFDatabase>, regionOf: Map<number, number>): number {
	const regionBounds = new Map<number, BoundingBox>()

	const lookupBounds = src.prepare(
		"SELECT id, min_latitude AS mnLat, max_latitude AS mxLat, min_longitude AS mnLon, max_longitude AS mxLon FROM spr WHERE id = ? AND is_current != 0 AND is_deprecated = 0"
	)

	const readBounds = (id: number): BoundingBox | undefined => {
		if (regionBounds.has(id)) return regionBounds.get(id)

		const row = lookupBounds.get(id) as BoundingBox | undefined

		if (row) {
			regionBounds.set(id, {
				mnLat: Number(row.mnLat),
				mxLat: Number(row.mxLat),
				mnLon: Number(row.mnLon),
				mxLon: Number(row.mxLon),
			})
		}

		return regionBounds.get(id)
	}

	const childStmt = src.prepare(
		"SELECT DISTINCT s.id AS id, s.latitude AS lat, s.longitude AS lon " +
			"FROM ancestors a JOIN spr s ON s.id = a.id " +
			"WHERE a.ancestor_id = ? AND a.id != a.ancestor_id AND s.is_current != 0 AND s.is_deprecated = 0"
	)

	let repaired = 0

	for (const rule of CONFLATED_PARENT_REPAIRS) {
		const replacementBounds = readBounds(rule.replacementRegionID)

		if (!replacementBounds || !hasArealBounds(replacementBounds)) continue

		const wrongBounds = readBounds(rule.wrongRegionID)

		for (const row of childStmt.iterate(rule.conflatedParentID)) {
			const id = Number(row.id)
			const lat = Number(row.lat)
			const lon = Number(row.lon)

			if (childMatchesRepairSpatialGate(lat, lon, replacementBounds, wrongBounds)) {
				regionOf.set(id, rule.replacementRegionID)

				repaired++
			}
		}
	}

	return repaired
}

/**
 * Rewrites a single place's ancestor edge list when it matches a conflated-parent repair rule.
 *
 * Returns a new edge array when a rule applied, or the original array unchanged otherwise.
 */
export function applyConflatedParentRepairs<
	T extends { aid: number; apt: string; recorded: boolean; overlapShare: number },
>(child: PlaceAttrs, edges: T[], attrs: ReadonlyMap<number, PlaceAttrs>): { edges: T[]; repaired: boolean } {
	let current = edges
	let repaired = false

	for (const rule of CONFLATED_PARENT_REPAIRS) {
		if (!current.some((edge) => edge.aid === rule.conflatedParentID)) continue

		const replacement = attrs.get(rule.replacementRegionID)
		const wrong = attrs.get(rule.wrongRegionID)

		if (!childMatchesRepairSpatialGate(child.lat, child.lon, replacement, wrong)) continue

		const dropSet = new Set(rule.dropAncestorIDs)
		const kept = current.filter((edge) => !dropSet.has(edge.aid))

		for (const added of rule.replacementAncestors) {
			if (attrs.has(added.aid) && !kept.some((edge) => edge.aid === added.aid)) {
				kept.push({ aid: added.aid, apt: added.apt, recorded: true, overlapShare: 0 } as T)
			}
		}

		current = kept
		repaired = true
	}

	return { edges: current, repaired }
}
