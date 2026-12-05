// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Discovers secondary county ancestors for localities whose polygons straddle
 *   multiple same-region counties in the Who's On First boundary database.
 *
 *   A Who's On First record stores one scalar `parent_id`, so a multi-county locality
 *   such as White House, Tennessee (58.1% Robertson County, 41.9% Sumner County) receives
 *   one county edge from the parent closure. This module compares each locality polygon
 *   against the other county polygons in its own country and region, subtracting the area
 *   already covered by its recorded county polygons so overlapping simplified borders do
 *   not create false secondary counties.
 */

import { isOverturePartID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import {
	arealPolygons,
	type ContainmentRing,
	type MultiPolygonRings,
	type ParsedGeometry,
} from "@mailwoman/spatial/geometries/polygon"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import type { PathBuilderLike } from "path-ts"

import type { PlaceAttrs } from "#candidate/place-attrs"
import type { PolygonDatabase } from "#schema/polygon"

/**
 * Minimum exclusive share of a locality's polygon area outside its recorded county
 * polygons required to emit a secondary county edge.
 *
 * Measured across 46,114 US localities with areal polygons in `wof-polygons-us-full.db`.
 * Primary-county subtraction removes overlapping-border slivers while keeping 1,330
 * multi-county localities, including White House, TN at 41.9% Sumner County.
 */
export const MIN_SECONDARY_COUNTY_SHARE = 0.01

/**
 * Number of evenly spaced horizontal scanlines used to integrate polygon overlap shares.
 */
export const SCANLINE_COUNT = 48

/**
 * Minimum number of vertices required to enclose a non-degenerate linear ring.
 */
const MIN_RING_VERTICES = 3

type Interval = [start: number, end: number]

interface IndexedRing {
	ring: ContainmentRing
	minLat: number
	maxLat: number
	minLon: number
	maxLon: number
}

interface IndexedPolygon {
	rings: readonly IndexedRing[]
	minLat: number
	maxLat: number
	minLon: number
	maxLon: number
}

/**
 * A county polygon indexed with per-polygon and per-ring vertical bounds for fast scanline clipping.
 */
export interface IndexedMultiPolygon {
	polygons: readonly IndexedPolygon[]
	minLon: number
	minLat: number
	maxLon: number
	maxLat: number
}

/**
 * One secondary county discovered by polygon overlap, with its exclusive share of the locality's area.
 */
export interface SecondaryCountyOverlap {
	countyID: number
	exclusiveShare: number
}

/**
 * Precomputes bounding boxes for every ring and part of a multi-polygon.
 */
export function indexMultiPolygon(multiPolygon: MultiPolygonRings): IndexedMultiPolygon | null {
	let minLon = Number.POSITIVE_INFINITY
	let minLat = Number.POSITIVE_INFINITY
	let maxLon = Number.NEGATIVE_INFINITY
	let maxLat = Number.NEGATIVE_INFINITY

	const polygons: IndexedPolygon[] = []

	for (const rings of multiPolygon) {
		let pMinLon = Number.POSITIVE_INFINITY
		let pMinLat = Number.POSITIVE_INFINITY
		let pMaxLon = Number.NEGATIVE_INFINITY
		let pMaxLat = Number.NEGATIVE_INFINITY
		const indexedRings: IndexedRing[] = []

		for (const ring of rings) {
			if (ring.length < MIN_RING_VERTICES) continue

			let rMinLon = Number.POSITIVE_INFINITY
			let rMinLat = Number.POSITIVE_INFINITY
			let rMaxLon = Number.NEGATIVE_INFINITY
			let rMaxLat = Number.NEGATIVE_INFINITY

			for (const point of ring) {
				const lon = point[0]
				const lat = point[1]

				if (typeof lon !== "number" || typeof lat !== "number") continue

				rMinLon = Math.min(rMinLon, lon)
				rMaxLon = Math.max(rMaxLon, lon)
				rMinLat = Math.min(rMinLat, lat)
				rMaxLat = Math.max(rMaxLat, lat)
			}

			if (!Number.isFinite(rMinLon) || !Number.isFinite(rMinLat)) continue

			indexedRings.push({ ring, minLat: rMinLat, maxLat: rMaxLat, minLon: rMinLon, maxLon: rMaxLon })
			pMinLon = Math.min(pMinLon, rMinLon)
			pMaxLon = Math.max(pMaxLon, rMaxLon)
			pMinLat = Math.min(pMinLat, rMinLat)
			pMaxLat = Math.max(pMaxLat, rMaxLat)
		}

		if (!indexedRings.length) continue

		polygons.push({ rings: indexedRings, minLat: pMinLat, maxLat: pMaxLat, minLon: pMinLon, maxLon: pMaxLon })
		minLon = Math.min(minLon, pMinLon)
		maxLon = Math.max(maxLon, pMaxLon)
		minLat = Math.min(minLat, pMinLat)
		maxLat = Math.max(maxLat, pMaxLat)
	}

	if (!polygons.length || maxLat <= minLat || maxLon <= minLon) return null

	return { polygons, minLon, minLat, maxLon, maxLat }
}

/**
 * Computes sorted, merged horizontal intervals where a scanline at `lat` lies inside `geom`.
 */
function scanlineIntervals(lat: number, geom: IndexedMultiPolygon, clipMinLon: number, clipMaxLon: number): Interval[] {
	if (lat < geom.minLat || lat > geom.maxLat || geom.maxLon < clipMinLon || geom.minLon > clipMaxLon) {
		return []
	}

	const intervals: Interval[] = []

	for (const poly of geom.polygons) {
		if (lat < poly.minLat || lat > poly.maxLat || poly.maxLon < clipMinLon || poly.minLon > clipMaxLon) {
			continue
		}

		const crossings: number[] = []

		for (const indexedRing of poly.rings) {
			if (lat < indexedRing.minLat || lat > indexedRing.maxLat) continue

			const ring = indexedRing.ring
			const n = ring.length

			for (let i = 0, j = n - 1; i < n; j = i++) {
				const yi = ring[i]![1]!
				const yj = ring[j]![1]!

				if (yi > lat !== yj > lat) {
					const xi = ring[i]![0]!
					const xj = ring[j]![0]!
					crossings.push(((xj - xi) * (lat - yi)) / (yj - yi) + xi)
				}
			}
		}

		if (crossings.length >= 2) {
			// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly allocated scanline buffer
			crossings.sort((a, b) => a - b)

			for (let k = 0; k + 1 < crossings.length; k += 2) {
				const start = crossings[k]!
				const end = crossings[k + 1]!

				if (end > start) {
					intervals.push([start, end])
				}
			}
		}
	}

	if (intervals.length <= 1) return intervals

	// oxlint-disable-next-line unicorn/no-array-sort -- merges a freshly allocated interval buffer
	intervals.sort((a, b) => a[0] - b[0])

	const merged: Interval[] = [intervals[0]!]

	for (let i = 1; i < intervals.length; i++) {
		const current = intervals[i]!
		const last = merged.at(-1)!

		if (current[0] <= last[1]) {
			if (current[1] > last[1]) {
				last[1] = current[1]
			}
		} else {
			merged.push([current[0], current[1]])
		}
	}

	return merged
}

/**
 * Returns the intervals of `source` with every interval of `mask` removed.
 */
function subtractIntervals(source: readonly Interval[], mask: readonly Interval[]): Interval[] {
	if (!source.length || !mask.length) return [...source]

	const out: Interval[] = []
	let j = 0

	for (const [start, end] of source) {
		let cursor = start

		while (j < mask.length && mask[j]![1] <= cursor) {
			j++
		}

		let k = j

		while (k < mask.length && mask[k]![0] < end) {
			const [maskStart, maskEnd] = mask[k]!

			if (maskStart > cursor) {
				out.push([cursor, Math.min(maskStart, end)])
			}

			if (maskEnd > cursor) {
				cursor = maskEnd
			}

			if (cursor >= end) break

			k++
		}

		if (cursor < end) {
			out.push([cursor, end])
		}
	}

	return out
}

function intersectIntervalLength(left: readonly Interval[], right: readonly Interval[]): number {
	let i = 0
	let j = 0
	let sum = 0

	while (i < left.length && j < right.length) {
		const lo = Math.max(left[i]![0], right[j]![0])
		const hi = Math.min(left[i]![1], right[j]![1])

		if (hi > lo) {
			sum += hi - lo
		}

		if (left[i]![1] < right[j]![1]) {
			i++
		} else {
			j++
		}
	}

	return sum
}

function sumIntervalLength(intervals: readonly Interval[]): number {
	let sum = 0

	for (const [start, end] of intervals) {
		sum += end - start
	}

	return sum
}

function bboxesOverlap(
	a: { minLon: number; minLat: number; maxLon: number; maxLat: number },
	b: { minLon: number; minLat: number; maxLon: number; maxLat: number }
): boolean {
	return a.maxLon >= b.minLon && a.minLon <= b.maxLon && a.maxLat >= b.minLat && a.minLat <= b.maxLat
}

/**
 * Estimates each candidate polygon's exclusive share of `subject`'s area outside `existingPolygons`.
 *
 * Returns candidates whose exclusive share reaches `minShare`, sorted by
 * descending share and ascending `id`.
 */
export function findExclusivePolygonOverlaps(
	subject: IndexedMultiPolygon,
	existingPolygons: readonly IndexedMultiPolygon[],
	candidates: ReadonlyArray<{ id: number; geom: IndexedMultiPolygon }>,
	options: { minShare?: number; scanlines?: number } = {}
): SecondaryCountyOverlap[] {
	const minShare = options.minShare ?? MIN_SECONDARY_COUNTY_SHARE
	const scanlines = options.scanlines ?? SCANLINE_COUNT
	const active = candidates.filter((candidate) => bboxesOverlap(subject, candidate.geom))

	if (!active.length || scanlines <= 0) return []

	const step = (subject.maxLat - subject.minLat) / scanlines
	const exclusiveSums = new Float64Array(active.length)
	let subjectLengthSum = 0

	for (let s = 0; s < scanlines; s++) {
		const lat = subject.minLat + (s + 0.5) * step
		const subjectInts = scanlineIntervals(lat, subject, subject.minLon, subject.maxLon)

		if (!subjectInts.length) continue
		subjectLengthSum += sumIntervalLength(subjectInts)

		let remaining = subjectInts

		for (const existing of existingPolygons) {
			const maskInts = scanlineIntervals(lat, existing, subject.minLon, subject.maxLon)

			if (maskInts.length) {
				remaining = subtractIntervals(remaining, maskInts)

				if (!remaining.length) break
			}
		}

		if (!remaining.length) continue

		for (let i = 0; i < active.length; i++) {
			const candidateInts = scanlineIntervals(lat, active[i]!.geom, subject.minLon, subject.maxLon)

			if (candidateInts.length) {
				exclusiveSums[i] = exclusiveSums[i]! + intersectIntervalLength(remaining, candidateInts)
			}
		}
	}

	if (subjectLengthSum <= 0) return []

	const overlaps: SecondaryCountyOverlap[] = []

	for (let i = 0; i < active.length; i++) {
		const share = exclusiveSums[i]! / subjectLengthSum

		if (share >= minShare) {
			overlaps.push({ countyID: active[i]!.id, exclusiveShare: share })
		}
	}

	// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly allocated result list
	overlaps.sort((a, b) => b.exclusiveShare - a.exclusiveShare || a.countyID - b.countyID)

	return overlaps
}

function parseIndexedPolygon(geomText: string): IndexedMultiPolygon | null {
	const parsed = tryParsingJSON<ParsedGeometry>(geomText)
	const multi = arealPolygons(parsed ?? null)

	return multi ? indexMultiPolygon(multi) : null
}

/**
 * Discovers secondary county ancestors for localities in `attrs` whose polygons in
 * `boundariesPath` straddle multiple counties within the same country and region.
 *
 * A WOF locality pairs only with WOF counties, and an Overture locality pairs only
 * with Overture counties, preserving the Collective Database boundary.
 * Throws when `boundariesPath` lacks a `polygons` table so a broken input never reads as zero overlaps.
 */
export function discoverSecondaryCountyAncestors(ctx: {
	boundariesPath: PathBuilderLike
	attrs: ReadonlyMap<number, PlaceAttrs>
	existingCountiesByLocality: ReadonlyMap<number, ReadonlySet<number>>
	countyPtID: number
	localityPtID: number
	minShare?: number
}): {
	byLocality: Map<number, SecondaryCountyOverlap[]>
	secondaryCountyPlaces: number
	secondaryCountyRows: number
} {
	const { boundariesPath, attrs, existingCountiesByLocality, countyPtID, localityPtID } = ctx
	const minShare = ctx.minShare ?? MIN_SECONDARY_COUNTY_SHARE

	using polygonsDB = new DatabaseClient<PolygonDatabase>(boundariesPath, { readOnly: true })

	if (!tableExists(polygonsDB, "polygons")) {
		throw new Error(
			`discoverSecondaryCountyAncestors: ${boundariesPath} has no \`polygons\` table; expected a wof-polygons.db artifact`
		)
	}

	// Group current counties and localities by (part, country, region) so cross-region
	// and cross-part pairs never compete.
	const bucketKey = (id: number, place: PlaceAttrs): string =>
		`${isOverturePartID(id) ? 1 : 0}:${place.cid}:${place.rid}`

	const countyIDsByBucket = new Map<string, number[]>()
	const localityIDsByBucket = new Map<string, number[]>()

	for (const [id, place] of attrs) {
		if (place.rid === 0) continue

		if (place.ptid === countyPtID) {
			const key = bucketKey(id, place)
			const list = countyIDsByBucket.get(key)

			if (list) {
				list.push(id)
			} else {
				countyIDsByBucket.set(key, [id])
			}
		} else if (place.ptid === localityPtID) {
			const key = bucketKey(id, place)
			const list = localityIDsByBucket.get(key)

			if (list) {
				list.push(id)
			} else {
				localityIDsByBucket.set(key, [id])
			}
		}
	}

	// Only load county polygons for buckets that have at least two counties and at least one locality.
	const neededCountyIDs: number[] = []
	const activeBuckets = new Set<string>()

	for (const [key, countyIDs] of countyIDsByBucket) {
		if (countyIDs.length >= 2 && localityIDsByBucket.has(key)) {
			activeBuckets.add(key)
			neededCountyIDs.push(...countyIDs)
		}
	}

	const byLocality = new Map<number, SecondaryCountyOverlap[]>()

	if (!neededCountyIDs.length) {
		return { byLocality, secondaryCountyPlaces: 0, secondaryCountyRows: 0 }
	}

	// Sort IDs ascending so SQLite reads `polygons` B-tree leaves sequentially.
	// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly allocated id list
	neededCountyIDs.sort((a, b) => a - b)

	const readPoly = polygonsDB.prepare("SELECT geom FROM polygons WHERE id = ?")
	const countyByID = new Map<number, IndexedMultiPolygon>()

	for (const countyID of neededCountyIDs) {
		const row = readPoly.get(countyID) as { geom: string } | undefined

		if (!row) continue
		const geom = parseIndexedPolygon(String(row.geom))

		if (geom) {
			countyByID.set(countyID, geom)
		}
	}

	const countiesByBucket = new Map<string, Array<{ id: number; geom: IndexedMultiPolygon }>>()

	for (const key of activeBuckets) {
		const list: Array<{ id: number; geom: IndexedMultiPolygon }> = []

		for (const countyID of countyIDsByBucket.get(key)!) {
			const geom = countyByID.get(countyID)

			if (geom) {
				list.push({ id: countyID, geom })
			}
		}

		if (list.length >= 2) {
			countiesByBucket.set(key, list)
		}
	}

	// Collect localities whose bbox overlaps at least one county outside their recorded county set.
	const pendingLocalities: Array<{
		id: number
		existing: ReadonlySet<number> | undefined
		candidates: Array<{ id: number; geom: IndexedMultiPolygon }>
	}> = []

	for (const [key, counties] of countiesByBucket) {
		const localityIDs = localityIDsByBucket.get(key)

		if (!localityIDs) continue

		for (const locID of localityIDs) {
			const place = attrs.get(locID)!
			const existing = existingCountiesByLocality.get(locID)

			// Skip degenerate point bboxes (no areal extent) when `spr` has a valid box.
			// A locality with a polygon still has a non-degenerate box in `spr`.
			const locBox = {
				minLon: place.mnLon,
				minLat: place.mnLat,
				maxLon: place.mxLon,
				maxLat: place.mxLat,
			}

			const candidates: Array<{ id: number; geom: IndexedMultiPolygon }> = []

			for (const county of counties) {
				if (existing?.has(county.id)) continue

				if (bboxesOverlap(locBox, county.geom)) {
					candidates.push(county)
				}
			}

			if (candidates.length) {
				pendingLocalities.push({ id: locID, existing, candidates })
			}
		}
	}

	// Sort locality probes by ascending id for sequential B-tree reads.
	// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly allocated probe list
	pendingLocalities.sort((a, b) => a.id - b.id)

	let secondaryCountyPlaces = 0
	let secondaryCountyRows = 0

	for (const entry of pendingLocalities) {
		const row = readPoly.get(entry.id) as { geom: string } | undefined

		if (!row) continue
		const subject = parseIndexedPolygon(String(row.geom))

		if (!subject) continue

		const existingPolys: IndexedMultiPolygon[] = []

		if (entry.existing) {
			for (const countyID of entry.existing) {
				const geom = countyByID.get(countyID)

				if (geom) {
					existingPolys.push(geom)
				}
			}
		}

		const overlaps = findExclusivePolygonOverlaps(subject, existingPolys, entry.candidates, { minShare })

		if (overlaps.length) {
			byLocality.set(entry.id, overlaps)

			secondaryCountyPlaces++
			secondaryCountyRows += overlaps.length
		}
	}

	return { byLocality, secondaryCountyPlaces, secondaryCountyRows }
}
