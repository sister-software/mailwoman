// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Spatial overlap unification for multi-part `MWB2` building records within one tile.
 *
 * Stacked or nested parts share one flat-mode hue while neighboring buildings stay distinct.
 */

import { clamp } from "@mailwoman/core/math/numeric"

const OVERLAP_GRID_CELLS = 32
const MAX_OVERLAP_MERGE_SPAN_METERS = 220
const MIN_OVERLAP_INSET_METERS = 1.5
const COMMERCIAL_TINT_BIT = 0x80
const UNKNOWN_DISTRICT = 0xff

/**
 * Parsed `MWB2` building record geometry and metadata prior to GPU buffer emission.
 */
export interface ParsedBuildingRecord {
	readonly recordIndex: number
	readonly assemblyID: number
	readonly roofBiasMm: number
	readonly base: number
	readonly top: number
	readonly wallTop: number
	readonly wallTag: number
	readonly roofTag: number
	district: number
	colorSeedID: number
	readonly floors: number
	readonly buildingFlags: number
	readonly style: Uint8Array
	readonly ringSizes: number[]
	readonly vertexCount: number
	readonly exterior: number
	readonly roofCount: number
	readonly xs: Int16Array
	readonly ys: Int16Array
	readonly roofZ: Uint16Array
	readonly edgeFlags: Uint8Array
	readonly triangles: Uint16Array
	readonly minX: number
	readonly maxX: number
	readonly minY: number
	readonly maxY: number
	readonly centroidX: number
	readonly centroidY: number
	readonly areaUnits2: number
	readonly maxSpanM: number
}

function pointInCompactRing(px: number, py: number, xs: Int16Array, ys: Int16Array, count: number): boolean {
	let inside = false

	for (let i = 0, j = count - 1; i < count; j = i++) {
		const xi = xs[i]!
		const yi = ys[i]!
		const xj = xs[j]!
		const yj = ys[j]!

		if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
			inside = !inside
		}
	}

	return inside
}

function recordsOverlapStacked(a: ParsedBuildingRecord, b: ParsedBuildingRecord, minInsetUnits: number): boolean {
	const overlapW = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
	const overlapH = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY)

	if (overlapW < minInsetUnits || overlapH < minInsetUnits) return false

	const [small, large] = a.areaUnits2 <= b.areaUnits2 ? [a, b] : [b, a]

	return pointInCompactRing(small.centroidX, small.centroidY, large.xs, large.ys, large.exterior)
}

function districtRank(rec: ParsedBuildingRecord): number {
	if (rec.district === UNKNOWN_DISTRICT) return 0

	return (rec.district & COMMERCIAL_TINT_BIT) !== 0 ? 2 : 1
}

function beatsColorWinner(candidate: ParsedBuildingRecord, current: ParsedBuildingRecord): boolean {
	const candRank = districtRank(candidate)
	const curRank = districtRank(current)

	if (candRank !== curRank) return candRank > curRank

	if (candidate.top !== current.top) return candidate.top > current.top

	return candidate.areaUnits2 > current.areaUnits2
}

/**
 * Unifies `district` and `colorSeedID` across stacked or shared-assembly building records.
 */
export function unifyOverlappingBuildingDistricts(
	records: ParsedBuildingRecord[],
	tileExtent: number,
	metersPerUnit: number
): void {
	const n = records.length

	if (n <= 1) return

	const parent = new Int32Array(n)

	for (let i = 0; i < n; i++) {
		parent[i] = i
	}

	const find = (idx: number): number => {
		let cur = idx

		while (parent[cur] !== cur) {
			parent[cur] = parent[parent[cur]!]!
			cur = parent[cur]!
		}

		return cur
	}

	const union = (a: number, b: number) => {
		const ra = find(a)
		const rb = find(b)

		if (ra !== rb) {
			parent[rb] = ra
		}
	}

	const firstByAssembly = new Map<number, number>()
	const grid = new Map<number, number[]>()
	const cellUnits = tileExtent / OVERLAP_GRID_CELLS
	const minInsetUnits = MIN_OVERLAP_INSET_METERS / Math.max(metersPerUnit, 1e-4)

	const linkCell = (cell: number, index: number, rec: ParsedBuildingRecord) => {
		const bucket = grid.get(cell)

		if (!bucket) {
			grid.set(cell, [index])

			return
		}

		for (const otherIdx of bucket) {
			if (find(otherIdx) === find(index)) continue

			if (recordsOverlapStacked(rec, records[otherIdx]!, minInsetUnits)) {
				union(otherIdx, index)
			}
		}

		bucket.push(index)
	}

	for (let i = 0; i < n; i++) {
		const rec = records[i]!
		const prev = firstByAssembly.get(rec.assemblyID)

		if (prev != null) {
			union(prev, i)
		} else {
			firstByAssembly.set(rec.assemblyID, i)
		}

		if (rec.maxSpanM >= MAX_OVERLAP_MERGE_SPAN_METERS) continue

		const gx0 = clamp(Math.floor(rec.minX / cellUnits), 0, OVERLAP_GRID_CELLS - 1)
		const gx1 = clamp(Math.floor(rec.maxX / cellUnits), 0, OVERLAP_GRID_CELLS - 1)
		const gy0 = clamp(Math.floor(rec.minY / cellUnits), 0, OVERLAP_GRID_CELLS - 1)
		const gy1 = clamp(Math.floor(rec.maxY / cellUnits), 0, OVERLAP_GRID_CELLS - 1)

		for (let gy = gy0; gy <= gy1; gy++) {
			for (let gx = gx0; gx <= gx1; gx++) {
				linkCell(gy * OVERLAP_GRID_CELLS + gx, i, rec)
			}
		}
	}

	const winnerByRoot = new Map<number, ParsedBuildingRecord>()

	for (const rec of records) {
		const root = find(rec.recordIndex)
		const current = winnerByRoot.get(root)

		if (!current || beatsColorWinner(rec, current)) {
			winnerByRoot.set(root, rec)
		}
	}

	for (const rec of records) {
		const winner = winnerByRoot.get(find(rec.recordIndex))!
		rec.district = winner.district
		rec.colorSeedID = winner.assemblyID
	}
}
