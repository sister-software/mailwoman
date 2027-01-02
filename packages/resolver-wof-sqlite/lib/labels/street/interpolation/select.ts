// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Browser-, Worker-, and Node-safe SQL statements and parity-aware linear interpolation
 * shared by `StreetInterpolator` and `HTTPVFSInterpolator`.
 */

import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { clampFraction, pointAlong } from "@mailwoman/spatial/polyline"

/**
 * Column projection read from `street_segment`.
 */
export const SEGMENT_COLUMNS = "from_hn, to_hn, min_hn, max_hn, parity, postcode, geometry, source, release"

/**
 * Postcode-scoped covering-segment lookup query.
 */
export const SEGMENTS_BY_POSTCODE_SQL = `SELECT ${SEGMENT_COLUMNS} FROM street_segment WHERE postcode = ? AND street_norm = ? AND min_hn <= ? AND max_hn >= ?`

/**
 * Unscoped covering-segment lookup query.
 */
export const SEGMENTS_BY_STREET_SQL = `SELECT ${SEGMENT_COLUMNS} FROM street_segment WHERE street_norm = ? AND min_hn <= ? AND max_hn >= ?`

/**
 * Row shape returned by {@link SEGMENTS_BY_POSTCODE_SQL} and {@link SEGMENTS_BY_STREET_SQL}.
 */
export interface SegmentRow {
	readonly from_hn: number
	readonly to_hn: number
	readonly min_hn: number
	readonly max_hn: number
	readonly parity: string
	readonly postcode: string | null
	readonly geometry: string
	readonly source: string
	readonly release: string
}

/**
 * Acceptance geometry for the `near` tie-break: the winning group must be within this
 * number of kilometers and the runner-up at least {@link NEAR_DOMINANCE} times farther.
 */
const NEAR_MAX_KM = 25

const NEAR_DOMINANCE = 2

/**
 * The postcode group nearest `near`, or `null` when no group qualifies within the dominance geometry.
 */
export function nearestPostcodeGroup(
	pool: readonly SegmentRow[],
	near: { lat: number; lon: number }
): SegmentRow[] | null {
	const groups = new Map<string, { rows: SegmentRow[]; km: number }>()

	for (const row of pool) {
		const key = row.postcode ?? ""
		let km = Number.POSITIVE_INFINITY

		try {
			const [firstVertex] = parseJSONStrict<[number, number][]>(row.geometry)

			if (firstVertex) {
				km = haversine(near.lat, near.lon, firstVertex[1], firstVertex[0])
			}
		} catch {
			// Unparseable geometry: this row cannot be sited, so it cannot win the tie-break.
		}

		const group = groups.get(key)

		if (group) {
			group.rows.push(row)
			group.km = Math.min(group.km, km)
		} else {
			groups.set(key, { rows: [row], km })
		}
	}

	const ranked = [...groups.values()].toSorted((a, b) => a.km - b.km)
	const [winner, runnerUp] = ranked

	if (!winner || winner.km > NEAR_MAX_KM) return null

	if (runnerUp && runnerUp.km < winner.km * NEAR_DOMINANCE) return null

	return winner.rows
}

/**
 * Result of selecting and linearly interpolating the tightest covering segment row.
 */
export interface InterpolatedSegmentResult {
	readonly lat: number
	readonly lon: number
	readonly parityMatched: boolean
	readonly uncertaintyM: number
	readonly best: SegmentRow
}

/**
 * Selects the best covering segment row by parity preference (exact side → `mixed` → opposite fallback)
 * and tightest house-number range, enforcing postcode uniqueness when unscoped, and linearly interpolates `n`.
 */
export function interpolateSegmentRows(
	rows: readonly SegmentRow[],
	n: number,
	options?: { readonly hasPostcode?: boolean; readonly near?: { lat: number; lon: number } | undefined }
): InterpolatedSegmentResult | null {
	if (!rows.length) return null

	const wantOdd = n % 2 === 1
	const exact = rows.filter((r) => r.parity === (wantOdd ? "odd" : "even"))
	const mixed = rows.filter((r) => r.parity === "mixed")
	const preferred = exact.length ? exact : mixed
	let pool: readonly SegmentRow[] = preferred.length ? preferred : rows
	const parityMatched = preferred.length > 0

	if (!options?.hasPostcode) {
		const postcodes = new Set(pool.map((r) => r.postcode ?? ""))

		if (postcodes.size > 1) {
			const scoped = options?.near ? nearestPostcodeGroup(pool, options.near) : null

			if (!scoped) return null

			pool = scoped
		}
	}

	let best = pool[0]!

	for (const candidate of pool) {
		if (Number(candidate.max_hn) - Number(candidate.min_hn) < Number(best.max_hn) - Number(best.min_hn)) {
			best = candidate
		}
	}

	const polyline = parseJSONStrict<[number, number][]>(String(best.geometry))
	const span = Number(best.to_hn) - Number(best.from_hn)
	const t = span === 0 ? 0.5 : clampFraction((n - Number(best.from_hn)) / span)
	const [lon, lat, lengthKm] = pointAlong(polyline, t)

	return {
		lat,
		lon,
		parityMatched,
		uncertaintyM: Math.round((lengthKm * 1000) / 2),
		best,
	}
}
