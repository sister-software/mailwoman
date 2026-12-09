// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reverse geocoding: map a `(lat, lon)` point to the containing admin hierarchy.
 *
 *   1. Fetch the admin DB's `place_bbox` R*Tree candidates whose bbox contains the point,
 *      smallest-area-first, so the first polygon confirmation is the deepest.
 *   2. Confirm each candidate by ray-cast (geo.ts, the canonical TS port of
 *      `scripts/eval/pip-containment.py`) against the polygon sidecar DB (`wof-polygons.db`,
 *      `polygons(id, geom)` with GeoJSON text, built by `scripts/build-wof-polygons.mjs`).
 *      A candidate whose polygon exists but rejects the point is a bbox false positive and is dropped.
 *      A candidate with no polygon row stays eligible for the approximate fallback.
 *   3. Descend tier-by-tier through the winner's descendants (the `ancestors` table, reversed),
 *      taking the PIP-confirmed child when a polygon exists and the nearest-centroid child otherwise.
 *      A centroid-fallback step is flagged `containment: "approximate"`.
 *   4. Assemble the deepest place's ancestor chain through the same walk forward
 *      resolution uses, so consumers get a symmetric tree.
 *
 *   Reverse quality depends on each country's polygon coverage.
 *   The `containment` field records whether each result used a polygon or an approximate centroid fallback.
 */

import { allRows } from "@mailwoman/core/utils"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import type { ParsedGeometry } from "@mailwoman/spatial"
import { bboxAround } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { geometryContains } from "@mailwoman/spatial/geometries/polygon"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import type { PathBuilderLike } from "path-ts"

import { ancestorLineage, placetypeDepth } from "#ancestry"
import { PLACE_BBOX_TABLE } from "#fts"
import type { PlaceCandidate, WOFPlacetype } from "#lookup/types"
import type { WOFDatabase } from "#schema"
/**
 * Largest absolute latitude in WGS-84 degrees.
 */
const MAX_ABS_LATITUDE = 90

/**
 * Largest absolute longitude in WGS-84 degrees.
 */
const MAX_ABS_LONGITUDE = 180

/**
 * How the deepest returned place was confirmed:
 *
 * - `"polygon"`: the point ray-cast inside the place's real (DP-simplified) admin boundary.
 * - `"approximate"`: the place has no polygon on record.
 *   It returns the nearest-centroid candidate among places whose bbox or parent contains the point.
 *   The demo's approximate circles use the same convention.
 *   Both results expose country-dependent data coverage.
 */
export type ContainmentKind = "polygon" | "approximate"

export interface ReverseGeocodeResult {
	/**
	 * The containment chain, deepest-first.
	 *
	 * `[0]` is the winning place, then its ancestors up to country.
	 * This is the same tree shape forward resolution attaches via `includeAncestors`.
	 *
	 * Empty when no candidate's bbox contains the point (open ocean, or outside the gazetteer's coverage).
	 */
	hierarchy: PlaceCandidate[]
	/**
	 * Containment kind of the deepest place in `hierarchy` (see {@link ContainmentKind}).
	 */
	containment: ContainmentKind
}

export interface WOFReverseGeocoderOpts {
	/**
	 * Path to the admin gazetteer DB (e.g. `admin-global-priority.db`).
	 *
	 * It must include `spr`, `ancestors`, and the package-built `place_bbox`
	 * R*Tree (`mailwoman gazetteer build fts`).
	 *
	 * Mutually exclusive with `adminDatabase`.
	 */
	adminDBPath?: PathBuilderLike
	/**
	 * Pre-opened admin DB, primarily for tests against an inline fixture.
	 */
	adminDatabase?: DatabaseClient<WOFDatabase>
	/**
	 * Path to the polygon sidecar DB (`wof-polygons.db`, table `polygons(id, geom)`).
	 *
	 * Optional.
	 * Without it every result is `containment: "approximate"` (centroid-only mode).
	 *
	 * Mutually exclusive with `polygonDatabase`.
	 */
	polygonDBPath?: PathBuilderLike
	/**
	 * Pre-opened polygon DB, primarily for tests.
	 */
	polygonDatabase?: DatabaseClient<WOFDatabase>
}

export interface ReverseGeocodeOpts {
	/**
	 * Restrict the hierarchy to these placetypes (both the bbox candidates and the descent tiers).
	 *
	 * E.g.
	 *
	 * `["region", "county", "locality"]` to skip the neighborhood grain.
	 *
	 * @defaultValue every admin placetype in the gazetteer.
	 */
	placetypes?: WOFPlacetype[]
	/**
	 * Cap on the bbox candidate fetch.
	 *
	 * Current measurements show that this covers a dense metro.
	 *
	 * The most bbox-overlapping point we've measured is a few dozen neighborhoods plus the admin chain.
	 *
	 * @defaultValue `128`
	 */
	maxCandidates?: number
	/**
	 * The lookup skips approximate (nearest-centroid) steps farther than this from the query point.
	 *
	 * This keeps a sparse gazetteer from "refining" to a far-away sibling.
	 *
	 * Polygon-confirmed steps ignore it (containment is exact regardless of centroid distance).
	 *
	 * @defaultValue `25 km`
	 */
	maxApproximateKm?: number
}

const DEFAULT_MAX_CANDIDATES = 128
const DEFAULT_MAX_APPROXIMATE_KM = 25

/**
 * The tier ladder for the approximate descent, coarsest-first.
 *
 * Each tier is attempted among the current winner's descendants.
 * A tier with no rows is skipped (e.g. counties without localadmins jump straight to locality).
 */
const DESCENT_TIERS: readonly WOFPlacetype[] = [
	"county",
	"localadmin",
	"locality",
	"borough",
	"neighbourhood",
	"microhood",
]

/**
 * Internal candidate row off `spr` (+ optional bbox area / centroid distance bookkeeping).
 */
interface CandidateRow {
	id: number
	name: string
	placetype: string
	country: string | null
	parent_id: number | null
	lat: number
	lon: number
}

const ABSENT_CANDIDATE_FIELDS = {
	parent_id: null,
	distanceKm: null,
	exactMatch: null,
	prominence: null,
	population: null,
	referential: null,
	encyclopedic: null,
	importance: null,
	bbox: null,
	mismatch: null,
	containedByQualifier: null,
	regionScopeMiss: null,
	variantAliasExempted: null,
} as const satisfies Partial<PlaceCandidate>

function toPlaceCandidate(row: CandidateRow, distanceKm: number | null = null): PlaceCandidate {
	return {
		...ABSENT_CANDIDATE_FIELDS,
		id: row.id,
		name: row.name,
		placetype: row.placetype as WOFPlacetype,
		country: row.country ?? "",
		lat: row.lat,
		lon: row.lon,
		parent_id: row.parent_id ?? null,
		score: 0,
		distanceKm,
	}
}

export class WOFReverseGeocoder implements Disposable {
	readonly #admin: DatabaseClient<WOFDatabase>
	readonly #ownsAdmin: boolean
	readonly #polygons: DatabaseClient<WOFDatabase> | null
	readonly #ownsPolygons: boolean
	/**
	 * Parsed-geometry cache.
	 *
	 * Reverse queries cluster geographically, so caching the JSON.parse avoids repeated work.
	 * The cache is bounded and clears wholesale at the cap.
	 *
	 * The polygons are DP-simplified and small, so the cap only bounds a long-lived server process.
	 */
	readonly #geometryCache = new Map<number, ParsedGeometry | null>()
	static readonly #GEOMETRY_CACHE_CAP = 4096
	readonly #hasBBoxStmt: ReturnType<DatabaseClient<WOFDatabase>["prepare"]>

	constructor(opts: WOFReverseGeocoderOpts) {
		if (opts.adminDatabase && opts.adminDBPath) {
			throw new Error("WOFReverseGeocoder: pass either `adminDatabase` or `adminDBPath`, not both")
		}

		if (!opts.adminDatabase && !opts.adminDBPath) {
			throw new Error("WOFReverseGeocoder: one of `adminDatabase` or `adminDBPath` is required")
		}

		if (opts.polygonDatabase && opts.polygonDBPath) {
			throw new Error("WOFReverseGeocoder: pass either `polygonDatabase` or `polygonDBPath`, not both")
		}

		this.#admin = opts.adminDatabase ?? new DatabaseClient<WOFDatabase>(opts.adminDBPath!, { readOnly: true })
		this.#ownsAdmin = !opts.adminDatabase

		this.#polygons =
			opts.polygonDatabase ??
			(opts.polygonDBPath ? new DatabaseClient<WOFDatabase>(opts.polygonDBPath, { readOnly: true }) : null)

		this.#ownsPolygons = !opts.polygonDatabase && Boolean(opts.polygonDBPath)

		// Fail loudly up front.
		// The R*Tree is a build artifact and isn't part of the upstream WOF distribution,
		// so a missing index would otherwise surface as an opaque SQL error per query.
		if (!tableExists(this.#admin, PLACE_BBOX_TABLE)) {
			throw new Error(
				`WOFReverseGeocoder: the admin DB has no \`${PLACE_BBOX_TABLE}\` R*Tree. Build it with ` +
					"`mailwoman gazetteer build fts <path-to-wof.db>` (see resolver-wof-sqlite/README.md)."
			)
		}

		if (this.#polygons && !tableExists(this.#polygons, "polygons")) {
			throw new Error(
				"WOFReverseGeocoder: the polygon DB has no `polygons` table. Expected a `wof-polygons.db` " +
					"built by scripts/build-wof-polygons.mjs."
			)
		}

		this.#hasBBoxStmt = this.#admin.prepare(`SELECT 1 FROM ${PLACE_BBOX_TABLE} WHERE id = ? LIMIT 1`)
	}

	/**
	 * Resolve a WGS-84 point to its containing admin hierarchy.
	 *
	 * Async for symmetry with `PlaceLookup.findPlace`
	 * (the work is sync `node:sqlite` underneath, the same convention).
	 * Thin wrapper over {@link reverseGeocodeSync}.
	 */
	async reverseGeocode(lat: number, lon: number, opts: ReverseGeocodeOpts = {}): Promise<ReverseGeocodeResult> {
		return this.reverseGeocodeSync(lat, lon, opts)
	}

	/**
	 * Synchronous core of {@link reverseGeocode}.
	 *
	 * Every step underneath is already sync `node:sqlite`, so this is the real implementation.
	 * The async method above exists only for call-site symmetry with `PlaceLookup.findPlace`.
	 *
	 * Exposed directly for callers that can't await mid-call
	 * (e.g. `mailwoman/poi-executor.ts`'s `createPOIExecutor`, whose `POIQueryResult`
	 * return type is synchronous by interface. See `poi-intent.ts`'s `deps.execute`).
	 */
	reverseGeocodeSync(lat: number, lon: number, opts: ReverseGeocodeOpts = {}): ReverseGeocodeResult {
		if (
			!Number.isFinite(lat) ||
			!Number.isFinite(lon) ||
			Math.abs(lat) > MAX_ABS_LATITUDE ||
			Math.abs(lon) > MAX_ABS_LONGITUDE
		) {
			throw new RangeError(`WOFReverseGeocoder.reverseGeocode: (${lat}, ${lon}) is not a WGS-84 coordinate`)
		}

		const maxApproximateKm = opts.maxApproximateKm ?? DEFAULT_MAX_APPROXIMATE_KM
		const candidates = this.#bboxCandidates(lat, lon, opts)

		// PIP walk, smallest-bbox-first.
		// The first polygon that contains the point is the deepest polygon-confirmable place.
		// Drop candidates whose bounding boxes match but whose polygons reject the point.
		let winner: CandidateRow | null = null
		let winnerConfirmed = false
		const pointOnly: CandidateRow[] = []

		for (const c of candidates) {
			const contains = geometryContains(this.#geometry(c.id), lon, lat)

			if (contains === true) {
				winner = c
				winnerConfirmed = true

				break
			}

			if (contains === null) {
				pointOnly.push(c)
			}
		}

		if (!winner) {
			// No polygon confirmed anywhere, so take the nearest centroid among the polygon-less bbox candidates.
			let bestKm = Infinity

			for (const c of pointOnly) {
				const km = haversine(lat, lon, c.lat, c.lon)

				if (km < bestKm) {
					bestKm = km
					winner = c
				}
			}

			if (!winner) return { hierarchy: [], containment: "approximate" }
		}

		// Approximate descent into finer tiers than the winner.
		let current = winner
		let currentConfirmed = winnerConfirmed
		let currentDistanceKm = currentConfirmed ? null : haversine(lat, lon, current.lat, current.lon)

		for (const tier of DESCENT_TIERS) {
			if (placetypeDepth(tier) <= placetypeDepth(current.placetype)) continue

			if (opts.placetypes && !opts.placetypes.includes(tier)) continue
			const kids = this.#descendants(current.id, tier, lat, lon, maxApproximateKm)
			let next: CandidateRow | null = null
			let nextConfirmed = false
			let nextKm: number | null = null
			let bestKm = Infinity

			for (const k of kids) {
				const contains = geometryContains(this.#geometry(k.id), lon, lat)

				if (contains === true) {
					next = k
					nextConfirmed = true
					nextKm = null

					break
				}

				if (contains === false) continue // known not-here, polygon rejected
				const km = haversine(lat, lon, k.lat, k.lon)

				if (km <= maxApproximateKm && km < bestKm) {
					bestKm = km
					next = k
					nextConfirmed = false
					nextKm = km
				}
			}

			if (next) {
				current = next
				currentConfirmed = nextConfirmed
				currentDistanceKm = nextKm
			}
			// An empty tier isn't terminal.
			// Counties without localadmins jump straight to locality.
		}

		// Hierarchy assembly via the shared ancestor walk.
		// If the descent crossed an ancestry gap (the deepest place's recorded lineage misses the PIP root),
		// merge the root's own chain so region/country are always present when a polygon confirmed them.
		const byID = new Map<number, PlaceCandidate>([[current.id, toPlaceCandidate(current, currentDistanceKm)]])

		for (const a of ancestorLineage(this.#admin, current.id)) {
			if (!byID.has(a.id)) {
				byID.set(a.id, {
					...ABSENT_CANDIDATE_FIELDS,
					...a,
					placetype: a.placetype as WOFPlacetype,
					country: a.country ?? "",
					score: 0,
				})
			}
		}

		if (!byID.has(winner.id)) {
			byID.set(winner.id, toPlaceCandidate(winner))

			for (const a of ancestorLineage(this.#admin, winner.id)) {
				if (!byID.has(a.id)) {
					byID.set(a.id, {
						...ABSENT_CANDIDATE_FIELDS,
						...a,
						placetype: a.placetype as WOFPlacetype,
						country: a.country ?? "",
						score: 0,
					})
				}
			}
		}

		this.#reconcileSpatialCountyAncestors(byID, candidates, lat, lon, current.country ?? winner.country ?? "")

		const hierarchy = [...byID.values()]

		if (opts.placetypes) {
			const allowed = new Set<string>(opts.placetypes)

			for (let i = hierarchy.length - 1; i >= 0; i--) {
				if (!allowed.has(hierarchy[i]!.placetype)) {
					hierarchy.splice(i, 1)
				}
			}
		}

		hierarchy.sort((a, b) => placetypeDepth(b.placetype) - placetypeDepth(a.placetype))

		return { hierarchy, containment: currentConfirmed ? "polygon" : "approximate" }
	}

	/**
	 * Replaces a spatially contradicted `county` ancestor with the same-country
	 * `county` candidate that contains `(lat, lon)`.
	 *
	 * Upstream WOF multi-county locality hierarchies can attach one borough's county to every sibling borough.
	 */
	#reconcileSpatialCountyAncestors(
		byID: Map<number, PlaceCandidate>,
		candidates: readonly CandidateRow[],
		lat: number,
		lon: number,
		country: string
	): void {
		if (!country) return

		const candidateIDs = new Set(candidates.map((c) => c.id))

		const sameCountryCounties = candidates.filter(
			(c) =>
				c.placetype === "county" && c.country === country && geometryContains(this.#geometry(c.id), lon, lat) !== false
		)

		if (!sameCountryCounties.length) return

		const boroughNames = new Set(
			[...byID.values()].filter((p) => p.placetype === "borough" && p.name).map((p) => p.name.toLowerCase())
		)

		const pickBestCounty = (): CandidateRow | null => {
			for (const c of sameCountryCounties) {
				if (geometryContains(this.#geometry(c.id), lon, lat) === true) return c
			}

			if (boroughNames.size) {
				const matchedBorough = sameCountryCounties.find((c) => boroughNames.has(c.name.toLowerCase()))

				if (matchedBorough) return matchedBorough
			}

			let best: CandidateRow | null = null
			let bestKm = Infinity

			for (const c of sameCountryCounties) {
				const km = haversine(lat, lon, c.lat, c.lon)

				if (km < bestKm) {
					bestKm = km
					best = c
				}
			}

			return best
		}

		for (const [id, entry] of Array.from(byID.entries())) {
			if (entry.placetype !== "county") continue

			const polyContains = geometryContains(this.#geometry(id), lon, lat)

			if (polyContains === true) continue

			const outsideBBox = !candidateIDs.has(id) && Boolean(this.#hasBBoxStmt.get(id))

			const boroughMismatch =
				boroughNames.size > 0 &&
				!boroughNames.has(entry.name.toLowerCase()) &&
				sameCountryCounties.some((c) => boroughNames.has(c.name.toLowerCase()))

			if (polyContains !== false && !outsideBBox && !boroughMismatch) continue

			const replacement = pickBestCounty()

			if (!replacement || replacement.id === id) continue

			byID.delete(id)

			if (!byID.has(replacement.id)) {
				byID.set(replacement.id, toPlaceCandidate(replacement))
			}
		}
	}

	/**
	 * Bbox candidates containing the point, smallest-area-first, via the `place_bbox` R*Tree.
	 */
	#bboxCandidates(lat: number, lon: number, opts: ReverseGeocodeOpts): CandidateRow[] {
		const where: string[] = [
			"bbox.min_lat <= ?",
			"bbox.max_lat >= ?",
			"bbox.min_lon <= ?",
			"bbox.max_lon >= ?",
			"spr.is_current != 0",
			"spr.is_deprecated = 0",
		]

		const params: Array<number | string> = [lat, lat, lon, lon]

		if (opts.placetypes && opts.placetypes.length) {
			where.push(`spr.placetype IN (${opts.placetypes.map(() => "?").join(", ")})`)
			params.push(...opts.placetypes)
		}

		params.push(opts.maxCandidates ?? DEFAULT_MAX_CANDIDATES)

		return allRows<CandidateRow>(
			this.#admin.prepare(
				`SELECT spr.id AS id, spr.name AS name, spr.placetype AS placetype, spr.country AS country,
					spr.parent_id AS parent_id, spr.latitude AS lat, spr.longitude AS lon
				FROM ${PLACE_BBOX_TABLE} bbox JOIN spr ON spr.id = bbox.id
				WHERE ${where.join(" AND ")}
				ORDER BY (bbox.max_lat - bbox.min_lat) * (bbox.max_lon - bbox.min_lon) ASC
				LIMIT ?`
			),
			...params
		)
	}

	/**
	 * Descendants of `parentID` at one placetype tier, pre-filtered to a centroid window
	 * around the query point (a generous 4× the approximate cap, since polygon-holding
	 * children may legitimately have far centroids, e.g. a sprawling consolidated city).
	 *
	 * The caller applies the precise cap per candidate.
	 * It limits centroid-fallback steps only.
	 */
	#descendants(
		parentID: number,
		placetype: string,
		lat: number,
		lon: number,
		maxApproximateKm: number
	): CandidateRow[] {
		const window = bboxAround(lat, lon, maxApproximateKm * 4)

		return allRows<CandidateRow>(
			this.#admin.prepare(
				`SELECT s.id AS id, s.name AS name, s.placetype AS placetype, s.country AS country,
					s.parent_id AS parent_id, s.latitude AS lat, s.longitude AS lon
				FROM ancestors a JOIN spr s ON s.id = a.id
				WHERE a.ancestor_id = ? AND s.placetype = ? AND s.is_current != 0 AND s.is_deprecated = 0
					AND s.latitude BETWEEN ? AND ? AND s.longitude BETWEEN ? AND ?`
			),
			parentID,
			placetype,
			window.minLat,
			window.maxLat,
			window.minLon,
			window.maxLon
		)
	}

	/**
	 * Parsed GeoJSON geometry for a WOF id, or null when absent / unparseable / no polygon DB.
	 */
	#geometry(id: number): ParsedGeometry | null {
		if (!this.#polygons) return null
		const cached = this.#geometryCache.get(id)

		if (cached) return cached

		if (this.#geometryCache.size >= WOFReverseGeocoder.#GEOMETRY_CACHE_CAP) {
			this.#geometryCache.clear()
		}

		const row = this.#polygons.prepare(`SELECT geom FROM polygons WHERE id = ?`).get(id) as { geom: string } | undefined
		// Malformed row parses to null.
		// Treat it as no-polygon so the query doesn't fail.
		const geometry = row ? tryParsingJSON<ParsedGeometry>(row.geom) : null

		this.#geometryCache.set(id, geometry)

		return geometry
	}

	[Symbol.dispose](): void {
		if (this.#ownsAdmin) {
			this.#admin.destroy()
		}

		if (this.#ownsPolygons) {
			this.#polygons?.destroy()
		}
	}
}
