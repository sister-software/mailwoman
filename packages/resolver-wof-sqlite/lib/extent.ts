// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Bounding-box and point spatial intersection over Who's On First administrative places.
 *
 *   Queries `place_bbox` (or `spr` through `spr_by_placetype` for `country`-only lookups),
 *   clips candidates with polygons in {@link WOFPolygonStore} against the query bounds, computes
 *   box-coverage and place-coverage shares, and tags every row with `containment: "polygon" | "bbox"`.
 */

import { allRows } from "@mailwoman/core/utils"
import { boundsAreaM2, boundsIntersect, splitBoundsAtAntimeridian, type LatLonBounds } from "@mailwoman/spatial/bbox"
import { isValidLatitude, isValidLongitude } from "@mailwoman/spatial/coordinate/bounds"
import { boundsIntersectionAreaM2 } from "@mailwoman/spatial/geometries/clip"
import type { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"

import { PLACETYPE_DEPTH, placetypeDepth, type AncestorPlaceRow } from "#ancestry"
import { PLACE_BBOX_TABLE } from "#fts"
import type { WOFPlacetype } from "#lookup/types"
import type { WOFPolygonStore } from "#polygon-store"
import type { WOFDatabase } from "#schema"

/**
 * Spatial relationship between a returned place and the queried bounding box.
 */
export const ExtentRelation = {
	Contains: "contains",
	Within: "within",
	Overlaps: "overlaps",
} as const

export type ExtentRelation = (typeof ExtentRelation)[keyof typeof ExtentRelation]

/**
 * Geometry provenance for an extent match: `"polygon"` when clipped or tested against a polygon
 * row in `wof-polygons.db`, or `"bbox"` when no polygon row exists and bounding boxes decided it.
 */
export type ExtentContainment = "polygon" | "bbox"

/**
 * One Who's On First place intersecting the queried bounding box or point.
 */
export interface IntersectingPlace {
	id: number
	placetype: WOFPlacetype
	name: string
	country: string
	parentID: number | null
	ancestors: readonly AncestorPlaceRow[]
	relation: ExtentRelation
	/**
	 * Fraction of the query box covered by this place, in `[0, 1]`.
	 * For a point query (zero-area box), equals `1`.
	 */
	boxCoverageShare: number
	/**
	 * Fraction of this place lying inside the query box, in `[0, 1]`.
	 * For a point query (zero-area box), equals `0`.
	 */
	placeShareInBox: number
	containment: ExtentContainment
}

/**
 * Options controlling {@link placesIntersecting}.
 */
export interface PlacesIntersectingOpts {
	/**
	 * Finest administrative placetype tier to include (inclusive of coarser tiers).
	 * Ignored when `placetypes` is provided explicitly.
	 *
	 * @defaultValue `"locality"`
	 */
	depth?: WOFPlacetype
	/**
	 * Explicit allow-list of placetypes to include.
	 */
	placetypes?: readonly WOFPlacetype[]
	/**
	 * Maximum rows returned after ranking.
	 *
	 * @defaultValue `50`
	 */
	limit?: number
	/**
	 * Upper bound on raw spatial candidates scanned before polygon clipping.
	 *
	 * @defaultValue `2048`
	 */
	maxCandidates?: number
	/**
	 * Optional shared polygon sidecar store for exact polygon clipping and area shares.
	 */
	polygonStore?: WOFPolygonStore | null
	/**
	 * Populate `ancestors` for each returned place from `ancestors` joined with `spr`.
	 *
	 * @defaultValue `true`
	 */
	includeAncestors?: boolean
}

const DEFAULT_DEPTH: WOFPlacetype = "locality"
const DEFAULT_LIMIT = 50
const DEFAULT_MAX_CANDIDATES = 2048
const FULL_COVERAGE_EPSILON = 0.999

interface RawCandidateRow {
	id: number
	name: string | null
	placetype: string
	country: string | null
	parent_id: number | null
	min_lat: number
	max_lat: number
	min_lon: number
	max_lon: number
}

function clampShare(value: number): number {
	if (!Number.isFinite(value) || value <= 0) return 0

	if (value >= 1) return 1

	return value
}

function resolvePlacetypes(opts: PlacesIntersectingOpts): WOFPlacetype[] {
	if (opts.placetypes?.length) {
		return [...new Set(opts.placetypes)]
	}

	const maxDepth = placetypeDepth(opts.depth ?? DEFAULT_DEPTH)

	if (maxDepth <= 0) {
		throw new RangeError(`placesIntersecting: unsupported depth "${opts.depth}"`)
	}

	return Object.entries(PLACETYPE_DEPTH)
		.filter(([, depth]) => depth >= 1 && depth <= maxDepth)
		.map(([placetype]) => placetype as WOFPlacetype)
}

function validateBounds(bounds: LatLonBounds): void {
	if (
		!isValidLatitude(bounds.minLat) ||
		!isValidLatitude(bounds.maxLat) ||
		!isValidLongitude(bounds.minLon) ||
		!isValidLongitude(bounds.maxLon)
	) {
		throw new RangeError(
			`placesIntersecting: bounds (${bounds.minLon}, ${bounds.minLat}, ${bounds.maxLon}, ${bounds.maxLat}) are outside WGS-84`
		)
	}

	if (bounds.minLat > bounds.maxLat) {
		throw new RangeError(`placesIntersecting: minLat (${bounds.minLat}) exceeds maxLat (${bounds.maxLat})`)
	}
}

const ADMIN_TABLE_CACHE = new WeakMap<DatabaseClient<WOFDatabase>, { hasPlaceBBox: boolean; hasAncestors: boolean }>()

function inspectAdminTables(db: DatabaseClient<WOFDatabase>): { hasPlaceBBox: boolean; hasAncestors: boolean } {
	let cached = ADMIN_TABLE_CACHE.get(db)

	if (!cached) {
		cached = {
			hasPlaceBBox: tableExists(db, PLACE_BBOX_TABLE),
			hasAncestors: tableExists(db, "ancestors"),
		}

		ADMIN_TABLE_CACHE.set(db, cached)
	}

	return cached
}

function fetchCandidates(
	db: DatabaseClient<WOFDatabase>,
	parts: readonly LatLonBounds[],
	placetypes: readonly WOFPlacetype[],
	maxCandidates: number
): RawCandidateRow[] {
	const placeholders = placetypes.map(() => "?").join(", ")
	const useSprCountryScan = placetypes.length === 1 && placetypes[0] === "country"
	const byID = new Map<number, RawCandidateRow>()

	// Country-only queries scan ~330 rows through `spr_by_placetype` instead of scanning
	// every fine-grained place inside a wide R*Tree window.
	const sql = useSprCountryScan
		? `SELECT s.id, s.name, s.placetype, s.country, s.parent_id,
				s.min_latitude AS min_lat, s.max_latitude AS max_lat,
				s.min_longitude AS min_lon, s.max_longitude AS max_lon
			FROM spr s
			WHERE s.placetype = 'country' AND s.is_current != 0 AND s.is_deprecated = 0
				AND s.min_longitude <= ? AND s.max_longitude >= ?
				AND s.min_latitude <= ? AND s.max_latitude >= ?
			LIMIT ?`
		: `SELECT s.id, s.name, s.placetype, s.country, s.parent_id,
				b.min_lat AS min_lat, b.max_lat AS max_lat,
				b.min_lon AS min_lon, b.max_lon AS max_lon
			FROM ${PLACE_BBOX_TABLE} b
			JOIN spr s ON s.id = b.id
			WHERE b.min_lon <= ? AND b.max_lon >= ?
				AND b.min_lat <= ? AND b.max_lat >= ?
				AND s.is_current != 0 AND s.is_deprecated = 0
				AND s.placetype IN (${placeholders})
			LIMIT ?`

	const stmt = db.prepare(sql)

	for (const part of parts) {
		const rows = useSprCountryScan
			? allRows<RawCandidateRow>(stmt, part.maxLon, part.minLon, part.maxLat, part.minLat, maxCandidates)
			: allRows<RawCandidateRow>(stmt, part.maxLon, part.minLon, part.maxLat, part.minLat, ...placetypes, maxCandidates)

		for (const row of rows) {
			if (!byID.has(row.id)) {
				byID.set(row.id, row)
			}
		}
	}

	const list = [...byID.values()]

	// Sort in JS by degree-space bounding-box overlap descending so SQL avoids a temp B-tree
	// while preserving the descending upper-bound order required for branch-and-bound pruning.
	if (parts.length === 1) {
		const part = parts[0]!

		const overlapOf = (row: RawCandidateRow): number =>
			Math.max(0, Math.min(row.max_lat, part.maxLat) - Math.max(row.min_lat, part.minLat)) *
			Math.max(0, Math.min(row.max_lon, part.maxLon) - Math.max(row.min_lon, part.minLon))

		list.sort((a, b) => overlapOf(b) - overlapOf(a) || a.id - b.id)
	}

	return list
}

function classifyRelation(boxCoverageShare: number, placeShareInBox: number): ExtentRelation {
	if (boxCoverageShare >= FULL_COVERAGE_EPSILON) return ExtentRelation.Contains

	if (placeShareInBox >= FULL_COVERAGE_EPSILON) return ExtentRelation.Within

	return ExtentRelation.Overlaps
}

function candidateInsidePart(candidate: RawCandidateRow, parts: readonly LatLonBounds[]): boolean {
	return parts.some(
		(part) =>
			candidate.min_lon >= part.minLon &&
			candidate.max_lon <= part.maxLon &&
			candidate.min_lat >= part.minLat &&
			candidate.max_lat <= part.maxLat
	)
}

/**
 * Loads ancestor lineages for a batch of place IDs in one SQL query, preserving
 * the nearest-first ordering of `ancestorLineage`.
 */
function batchAncestorLineages(
	db: DatabaseClient<WOFDatabase>,
	ids: readonly number[]
): Map<number, AncestorPlaceRow[]> {
	const result = new Map<number, AncestorPlaceRow[]>()

	if (!ids.length) return result

	const placeholders = ids.map(() => "?").join(", ")

	const rows = allRows<AncestorPlaceRow & { place_id: number }>(
		db.prepare(
			`SELECT a.id AS place_id, a.ancestor_id AS id, a.ancestor_placetype AS placetype,
				s.name AS name, s.country AS country, s.latitude AS lat, s.longitude AS lon
			FROM ancestors a JOIN spr s ON s.id = a.ancestor_id
			WHERE a.id IN (${placeholders}) AND a.ancestor_id != a.id`
		),
		...ids
	)

	for (const row of rows) {
		const list = result.get(row.place_id) ?? []

		list.push({
			id: row.id,
			placetype: row.placetype,
			name: row.name,
			country: row.country,
			lat: row.lat,
			lon: row.lon,
		})

		result.set(row.place_id, list)
	}

	for (const list of result.values()) {
		list.sort((a, b) => placetypeDepth(b.placetype) - placetypeDepth(a.placetype) || a.id - b.id)
	}

	return result
}

/**
 * Returns Who's On First administrative places intersecting a WGS-84 bounding box or point,
 * ranked by box-coverage share, place-coverage share, and containment depth.
 *
 * A zero-width box (`minLat === maxLat && minLon === maxLon`) executes a point intersection.
 * Boxes with `minLon > maxLon` split at the antimeridian (`±180°`) and merge results by place ID.
 *
 * @throws When the admin database lacks `place_bbox` or `bounds` is invalid.
 * @public
 */
export function placesIntersecting(
	db: DatabaseClient<WOFDatabase>,
	bounds: LatLonBounds,
	opts: PlacesIntersectingOpts = {}
): IntersectingPlace[] {
	validateBounds(bounds)

	const tables = inspectAdminTables(db)

	if (!tables.hasPlaceBBox) {
		throw new Error(
			`placesIntersecting: the admin DB has no \`${PLACE_BBOX_TABLE}\` R*Tree. Build it with ` +
				"`mailwoman gazetteer build fts <path-to-wof.db>`."
		)
	}

	const placetypes = resolvePlacetypes(opts)
	const limit = opts.limit ?? DEFAULT_LIMIT
	const maxCandidates = opts.maxCandidates ?? DEFAULT_MAX_CANDIDATES
	const includeAncestors = opts.includeAncestors ?? true
	const polygonStore = opts.polygonStore ?? null
	const parts = splitBoundsAtAntimeridian(bounds)
	const boxArea = boundsAreaM2(bounds)
	const isPointQuery = boxArea === 0
	const candidates = fetchCandidates(db, parts, placetypes, maxCandidates)
	const hasAncestorsTable = includeAncestors && tables.hasAncestors

	const matches: Array<Omit<IntersectingPlace, "ancestors">> = []

	const canPruneByBBoxOrder =
		!isPointQuery && parts.length === 1 && !(placetypes.length === 1 && placetypes[0] === "country")

	let kthMinShare = 0

	for (const candidate of candidates) {
		const candidateBounds: LatLonBounds = {
			minLat: candidate.min_lat,
			maxLat: candidate.max_lat,
			minLon: candidate.min_lon,
			maxLon: candidate.max_lon,
		}

		if (canPruneByBBoxOrder && matches.length >= limit) {
			const upperOverlap = boundsIntersect(candidateBounds, parts[0]!)
			const upperShare = upperOverlap ? boundsAreaM2(upperOverlap) / boxArea : 0

			// Candidates arrive ordered by bounding-box overlap descending,
			// and area(polygon ∩ box) <= area(bbox ∩ box).
			// Once the upper bound falls strictly below the current k-th best share,
			// later candidates cannot enter top-k.
			if (upperShare < kthMinShare) break
		}

		if (isPointQuery) {
			const contains = polygonStore?.containsPoint(candidate.id, bounds.minLon, bounds.minLat) ?? null

			if (contains === false) continue

			matches.push({
				id: candidate.id,
				placetype: candidate.placetype as WOFPlacetype,
				name: candidate.name ?? "",
				country: candidate.country ?? "",
				parentID: candidate.parent_id ?? null,
				relation: ExtentRelation.Contains,
				boxCoverageShare: 1,
				placeShareInBox: 0,
				containment: contains === true ? "polygon" : "bbox",
			})

			continue
		}

		const geometry = polygonStore?.getGeometry(candidate.id) ?? null

		if (geometry) {
			const placeArea = polygonStore!.getAreaM2(candidate.id) ?? 0

			const overlapArea = candidateInsidePart(candidate, parts) ? placeArea : boundsIntersectionAreaM2(geometry, bounds)

			if (overlapArea <= 0) continue

			const boxCoverageShare = clampShare(overlapArea / boxArea)
			const placeShareInBox = placeArea > 0 ? clampShare(overlapArea / placeArea) : 0

			matches.push({
				id: candidate.id,
				placetype: candidate.placetype as WOFPlacetype,
				name: candidate.name ?? "",
				country: candidate.country ?? "",
				parentID: candidate.parent_id ?? null,
				relation: classifyRelation(boxCoverageShare, placeShareInBox),
				boxCoverageShare,
				placeShareInBox,
				containment: "polygon",
			})

			if (
				canPruneByBBoxOrder &&
				(matches.length === limit || (matches.length > limit && boxCoverageShare > kthMinShare))
			) {
				matches.sort((a, b) => b.boxCoverageShare - a.boxCoverageShare)
				kthMinShare = matches[limit - 1]!.boxCoverageShare
			}

			continue
		}

		let overlapArea = 0

		for (const part of parts) {
			const overlap = boundsIntersect(candidateBounds, part)

			if (overlap) {
				overlapArea += boundsAreaM2(overlap)
			}
		}

		if (overlapArea <= 0) continue

		const placeArea = boundsAreaM2(candidateBounds)
		const boxCoverageShare = clampShare(overlapArea / boxArea)
		const placeShareInBox = placeArea > 0 ? clampShare(overlapArea / placeArea) : 0

		matches.push({
			id: candidate.id,
			placetype: candidate.placetype as WOFPlacetype,
			name: candidate.name ?? "",
			country: candidate.country ?? "",
			parentID: candidate.parent_id ?? null,
			relation: classifyRelation(boxCoverageShare, placeShareInBox),
			boxCoverageShare,
			placeShareInBox,
			containment: "bbox",
		})

		if (
			canPruneByBBoxOrder &&
			(matches.length === limit || (matches.length > limit && boxCoverageShare > kthMinShare))
		) {
			matches.sort((a, b) => b.boxCoverageShare - a.boxCoverageShare)
			kthMinShare = matches[limit - 1]!.boxCoverageShare
		}
	}

	matches.sort(
		(a, b) =>
			b.boxCoverageShare - a.boxCoverageShare ||
			b.placeShareInBox - a.placeShareInBox ||
			placetypeDepth(a.placetype) - placetypeDepth(b.placetype) ||
			a.id - b.id
	)

	const top = matches.slice(0, limit)

	const lineages = hasAncestorsTable
		? batchAncestorLineages(
				db,
				top.map((match) => match.id)
			)
		: null

	return top.map((match) => ({
		...match,
		ancestors: lineages?.get(match.id) ?? [],
	}))
}
