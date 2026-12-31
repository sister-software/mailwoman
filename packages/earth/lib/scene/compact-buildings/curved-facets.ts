// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Detects tightly faceted curved drums in compact `MWB2` footprints to skip flat glazing.
 */

const CURVED_FACET_MAX_EDGE_METERS = 2.4
const CURVED_FACET_MIN_TURN_RAD = (3 * Math.PI) / 180
const CURVED_FACET_MAX_TURN_RAD = (42 * Math.PI) / 180
const CURVED_ARC_MIN_EDGES = 5
const CURVED_ARC_MIN_TOTAL_TURN_RAD = (55 * Math.PI) / 180

/**
 * Byte offset of the `styleFlags` byte inside the 14-byte per-wall style block.
 */
const WALL_STYLE_FLAGS_INDEX = 9

/**
 * Bit 0 of `styleFlags`, enabling procedural window glazing on non-party walls.
 */
const STYLE_FLAG_HAS_WINDOWS = 1
const UNRESOLVED_STYLE_BYTE = 0xff

/**
 * Flags exterior ring edges on curved drums where short chords turn monotonically.
 *
 * Flat walls, 90-degree corners, and stepped zigzags stay unmarked (`0`).
 */
export function curvedDrumEdges(xs: ArrayLike<number>, ys: ArrayLike<number>, metersPerUnit: number): Uint8Array {
	const count = xs.length
	const curved = new Uint8Array(count)

	if (count < CURVED_ARC_MIN_EDGES || metersPerUnit <= 0) return curved

	const lengths = new Float64Array(count)
	const turns = new Float64Array(count)

	for (let i = 0; i < count; i++) {
		const j = (i + 1) % count
		const k = (i + 2) % count
		const dx1 = xs[j]! - xs[i]!
		const dy1 = ys[j]! - ys[i]!
		const dx2 = xs[k]! - xs[j]!
		const dy2 = ys[k]! - ys[j]!
		const l1 = Math.hypot(dx1, dy1) * metersPerUnit
		const l2 = Math.hypot(dx2, dy2) * metersPerUnit
		lengths[i] = l1
		turns[i] = l1 > 0 && l2 > 0 ? Math.atan2(dx1 * dy2 - dy1 * dx2, dx1 * dx2 + dy1 * dy2) : 0
	}

	// Scan twice around the closed ring so a curved turret straddling vertex 0 stays unbroken.
	let runStart = 0
	let runLen = 0
	let runSign = 0
	let totalTurn = 0

	const commitRun = () => {
		if (runLen >= CURVED_ARC_MIN_EDGES && totalTurn >= CURVED_ARC_MIN_TOTAL_TURN_RAD) {
			for (let step = 0; step <= runLen; step++) {
				curved[(runStart + step) % count] = 1
			}
		}
	}

	for (let step = 0; step < count * 2; step++) {
		const i = step % count
		const angle = turns[i]!
		const absAngle = Math.abs(angle)
		const sign = angle > 0 ? 1 : angle < 0 ? -1 : 0

		const isCurvedFacet =
			lengths[i]! <= CURVED_FACET_MAX_EDGE_METERS &&
			absAngle >= CURVED_FACET_MIN_TURN_RAD &&
			absAngle <= CURVED_FACET_MAX_TURN_RAD

		if (isCurvedFacet && (runSign === 0 || sign === runSign) && runLen < count) {
			if (runLen === 0) {
				runStart = i
			}

			runLen++
			runSign = sign
			totalTurn += absAngle
		} else {
			commitRun()

			if (isCurvedFacet) {
				runStart = i
				runLen = 1
				runSign = sign
				totalTurn = absAngle
			} else {
				runLen = 0
				runSign = 0
				totalTurn = 0
			}
		}
	}

	commitRun()

	return curved
}

const WALL_BIAS_BUCKETS = 32
const WALL_NORMAL_OUTWARD_BIT = 0x80

/**
 * Returns `0x80` when a ring's outward wall normal keeps `+1`, or `0` when it flips.
 */
export function ringNormalOutwardBit(xs: Int16Array, ys: Int16Array, isExterior: boolean): number {
	let twiceArea = 0

	for (let i = 0; i < xs.length; i++) {
		const next = (i + 1) % xs.length
		twiceArea += xs[i]! * ys[next]! - xs[next]! * ys[i]!
	}

	return (isExterior ? twiceArea >= 0 : twiceArea < 0) ? WALL_NORMAL_OUTWARD_BIT : 0
}

/**
 * Deterministic 5-bit depth bias bucket separating coplanar walls of adjacent records.
 */
export function recordWallBiasBucket(id: number, recordIndex: number): number {
	const seed = (id | 0) ^ Math.trunc(id / 0x1_00_00_00_00) ^ Math.imul(recordIndex + 1, 0x85_eb_ca_6b)
	const hash = Math.imul(seed, 2_246_822_519) >>> 0

	return hash % WALL_BIAS_BUCKETS
}

/**
 * Returns a copy of a resolved 14-byte wall style block with bit 0 (`hasWindows`) cleared
 * so curved masonry drums render without repeating flat-facade window strips.
 */
export function withoutWallWindows(wallStyle: Uint8Array): Uint8Array {
	const flags = wallStyle[WALL_STYLE_FLAGS_INDEX]!

	if (flags === UNRESOLVED_STYLE_BYTE || (flags & STYLE_FLAG_HAS_WINDOWS) === 0) return wallStyle

	const copy = wallStyle.slice()
	copy[WALL_STYLE_FLAGS_INDEX] = flags & ~STYLE_FLAG_HAS_WINDOWS

	return copy
}
