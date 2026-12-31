// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * 3D catenary overhead power-line network and utility-pole alignment from `infrastructure` tiles.
 *
 * Snaps vertices to loaded poles and stitches overlapping tile stubs into pole-to-pole spans.
 * Multi-conductor wires attach to per-pole crossarm bisectors so corners meet without overhang.
 */

import { PathLayer } from "@deck.gl/layers"
import { clamp } from "@mailwoman/core/math/numeric"
import { metersPerDegreeAt } from "@mailwoman/spatial/distance"
import { linearPolylines } from "@mailwoman/spatial/geometries/line-string"
import {
	extractGeoSegments,
	findNearestGeoSegment,
	type GeoSegment,
	type LinearFeatureLike,
} from "@mailwoman/spatial/geometries/segments"
import type { Map as MapInstance } from "maplibre-gl"

import { StreetProp } from "./meshes.ts"
import { resolveRoadsSourceID } from "./roads-source-cache.ts"

/**
 * Crossarm attachment elevation in meters on the procedural concrete utility pole in `meshes.ts`.
 */
const POLE_CROSSARM_Z_METERS = 10.85

/**
 * MapLibre style layer ID of the flat 2D power-line stroke hidden in favor of 3D overhead wires.
 */
export const FLAT_POWER_LINES_LAYER_ID = "planet.v4/infrastructure-power-lines"

/**
 * MapLibre style layer ID of the flat 2D power/telecom tower circles hidden below 3D pole zoom.
 */
export const FLAT_POWER_TOWERS_LAYER_ID = "planet.v4/infrastructure-towers"

const TRANSMISSION_OFFSETS_METERS = [-0.82, 0, 0.82] as const
const DISTRIBUTION_OFFSETS_METERS = [0] as const
const CATENARY_SEGMENTS = 8
const CATENARY_SAG_RATIO = 0.028
const MIN_CATENARY_SAG_METERS = 0.35
const MAX_CATENARY_SAG_METERS = 2.4
const MIN_SPAN_METERS = 1.5
const MAX_SPAN_METERS = 400
const POLE_SNAP_METERS = 3.5
const POLE_LINE_SNAP_METERS = 6
const COLLINEAR_DOT_MIN = 0.996
const COLLINEAR_MAX_PERP_METERS = 1.5
const STUB_OVERLAP_MIN_METERS = 1
const STUB_TOUCH_MAX_METERS = 2.5
const MAX_MITER_SCALE = 1.45
const DEG_PER_RAD = 180 / Math.PI
const MIN_VECTOR_LEN = 1e-6
const OVERHEAD_WIRE_RGB: readonly [number, number, number] = [72, 78, 84]
const OVERHEAD_WIRE_MAX_ALPHA = 220
const TRANSMISSION_WIRE_WIDTH_PX = 1.4
const DISTRIBUTION_WIRE_WIDTH_PX = 1

/**
 * One stitched 3D overhead conductor span between two power-line nodes.
 */
export interface OverheadPowerSpan {
	readonly key: string
	readonly position: [number, number]
	readonly isTransmission: boolean
	readonly path: ReadonlyArray<readonly [number, number, number]>
}

/**
 * Stitched overhead power-line network plus per-pole crossarm headings.
 */
export interface OverheadPowerNetwork {
	readonly spans: readonly OverheadPowerSpan[]
	readonly poleHeadings: ReadonlyMap<string, number>
}

/**
 * Indexed power-line segments used as fallback heading lookup for poles without matched vertices.
 */
export interface PowerLineSegmentIndex {
	readonly segments: readonly GeoSegment<boolean>[]
}

interface RawPowerSpan {
	aLon: number
	aLat: number
	bLon: number
	bLat: number
	aAnchored: boolean
	bAnchored: boolean
	readonly isTransmission: boolean
}

interface NodeCrossarm {
	readonly perpEast: number
	readonly perpNorth: number
	readonly headingDeg: number
	readonly miterScale: number
}

function coordKey(lon: number, lat: number): string {
	return `${lon.toFixed(6)},${lat.toFixed(6)}`
}

/**
 * Builds a segment index from loaded `kind=power` line features.
 */
export function buildPowerLineSegmentIndex(features: readonly LinearFeatureLike[]): PowerLineSegmentIndex {
	return {
		segments: extractGeoSegments(features, (feature) => String(feature.properties?.["kind_detail"] ?? "") === "line"),
	}
}

/**
 * Returns the clockwise wire heading for a pole near a power line, or `null` if none is within 6 m.
 */
export function inferPoleHeadingFromPowerLines(lon: number, lat: number, index: PowerLineSegmentIndex): number | null {
	if (!index.segments.length) return null

	const hit = findNearestGeoSegment(index.segments, lon, lat, POLE_LINE_SNAP_METERS)

	return hit ? hit.segmentBearingDeg : null
}

function snapToNearestPole(
	lon: number,
	lat: number,
	poles: ReadonlyArray<readonly [number, number]>
): { readonly lon: number; readonly lat: number; readonly anchored: boolean } {
	if (!poles.length) return { lon, lat, anchored: false }

	const { metersPerDegLon, metersPerDegLat } = metersPerDegreeAt(lat)
	let bestDist = POLE_SNAP_METERS
	let bestPole: readonly [number, number] | null = null

	for (const pole of poles) {
		const dx = (pole[0] - lon) * metersPerDegLon
		const dy = (pole[1] - lat) * metersPerDegLat
		const dist = Math.hypot(dx, dy)

		if (dist <= bestDist) {
			bestDist = dist
			bestPole = pole
		}
	}

	return bestPole ? { lon: bestPole[0], lat: bestPole[1], anchored: true } : { lon, lat, anchored: false }
}

function tryMergeCollinearPair(a: RawPowerSpan, b: RawPowerSpan): RawPowerSpan | null {
	if (a.isTransmission !== b.isTransmission) return null

	const refLat = (a.aLat + a.bLat + b.aLat + b.bLat) * 0.25
	const { metersPerDegLon, metersPerDegLat } = metersPerDegreeAt(refLat)
	const bx = (a.bLon - a.aLon) * metersPerDegLon
	const by = (a.bLat - a.aLat) * metersPerDegLat
	const lenA = Math.hypot(bx, by)

	if (lenA < MIN_SPAN_METERS) return null

	const ux = bx / lenA
	const uy = by / lenA
	const cx = (b.aLon - a.aLon) * metersPerDegLon
	const cy = (b.aLat - a.aLat) * metersPerDegLat
	const dx = (b.bLon - a.aLon) * metersPerDegLon
	const dy = (b.bLat - a.aLat) * metersPerDegLat
	const lenB = Math.hypot(dx - cx, dy - cy)

	if (lenB < MIN_SPAN_METERS) return null

	const vx = (dx - cx) / lenB
	const vy = (dy - cy) / lenB

	if (Math.abs(ux * vx + uy * vy) < COLLINEAR_DOT_MIN) return null

	const perpC = Math.abs(cx * -uy + cy * ux)
	const perpD = Math.abs(dx * -uy + dy * ux)

	if (perpC > COLLINEAR_MAX_PERP_METERS || perpD > COLLINEAR_MAX_PERP_METERS) return null

	const tC = cx * ux + cy * uy
	const tD = dx * ux + dy * uy
	const minB = Math.min(tC, tD)
	const maxB = Math.max(tC, tD)
	const overlap = Math.min(lenA, maxB) - Math.max(0, minB)
	const gap = Math.max(0, minB - lenA, -maxB)

	// Merge overlapping tile-clipped stubs or touching unanchored tile-clip endpoints,
	// while keeping real pole-to-pole spans separate at shared interior poles.
	const touchesAtUnanchored =
		gap <= STUB_TOUCH_MAX_METERS &&
		((Math.abs(minB - lenA) <= STUB_TOUCH_MAX_METERS && (!a.bAnchored || !(tC <= tD ? b.aAnchored : b.bAnchored))) ||
			(Math.abs(maxB) <= STUB_TOUCH_MAX_METERS && (!a.aAnchored || !(tC <= tD ? b.bAnchored : b.aAnchored))))

	if (overlap < STUB_OVERLAP_MIN_METERS && !touchesAtUnanchored) return null

	const candidates = [
		{ t: 0, lon: a.aLon, lat: a.aLat, anchored: a.aAnchored },
		{ t: lenA, lon: a.bLon, lat: a.bLat, anchored: a.bAnchored },
		{ t: tC, lon: b.aLon, lat: b.aLat, anchored: b.aAnchored },
		{ t: tD, lon: b.bLon, lat: b.bLat, anchored: b.bAnchored },
	].toSorted((p, q) => p.t - q.t)

	const first = candidates[0]!
	const last = candidates.at(-1)!
	const mergedLen = last.t - first.t

	if (mergedLen > MAX_SPAN_METERS) return null

	return {
		aLon: first.lon,
		aLat: first.lat,
		bLon: last.lon,
		bLat: last.lat,
		aAnchored:
			first.anchored || (Math.abs(candidates[1]!.t - first.t) <= STUB_TOUCH_MAX_METERS && candidates[1]!.anchored),
		bAnchored:
			last.anchored || (Math.abs(last.t - candidates[2]!.t) <= STUB_TOUCH_MAX_METERS && candidates[2]!.anchored),
		isTransmission: a.isTransmission,
	}
}

function mergeCollinearSpans(rawSpans: readonly RawPowerSpan[]): RawPowerSpan[] {
	const active: Array<RawPowerSpan | null> = rawSpans.map((span) => ({ ...span }))
	let mergedAny = true

	while (mergedAny) {
		mergedAny = false

		for (let i = 0; i < active.length; i++) {
			const spanA = active[i]

			if (!spanA) continue

			for (let j = i + 1; j < active.length; j++) {
				const spanB = active[j]

				if (!spanB) continue

				const merged = tryMergeCollinearPair(spanA, spanB)

				if (!merged) continue

				active[i] = merged
				active[j] = null
				mergedAny = true

				break
			}
		}
	}

	return active.filter((span): span is RawPowerSpan => span !== null)
}

function orientPerpendicular(east: number, north: number): readonly [number, number] {
	if (north < 0 || (north === 0 && east < 0)) {
		return [-east, -north]
	}

	return [east, north]
}

function computeNodeCrossarms(spans: readonly RawPowerSpan[]): {
	readonly crossarms: Map<string, NodeCrossarm>
	readonly poleHeadings: Map<string, number>
} {
	const incidentByNode = new Map<
		string,
		Array<{ readonly ux: number; readonly uy: number; readonly isTransmission: boolean }>
	>()

	const pushDir = (key: string, ux: number, uy: number, isTransmission: boolean): void => {
		let list = incidentByNode.get(key)

		if (!list) {
			list = []
			incidentByNode.set(key, list)
		}

		list.push({ ux, uy, isTransmission })
	}

	for (const span of spans) {
		const midLat = (span.aLat + span.bLat) * 0.5
		const { metersPerDegLon, metersPerDegLat } = metersPerDegreeAt(midLat)
		const dx = (span.bLon - span.aLon) * metersPerDegLon
		const dy = (span.bLat - span.aLat) * metersPerDegLat
		const len = Math.hypot(dx, dy)

		if (len < MIN_SPAN_METERS) continue

		const ux = dx / len
		const uy = dy / len
		pushDir(coordKey(span.aLon, span.aLat), ux, uy, span.isTransmission)
		pushDir(coordKey(span.bLon, span.bLat), -ux, -uy, span.isTransmission)
	}

	const crossarms = new Map<string, NodeCrossarm>()
	const poleHeadings = new Map<string, number>()

	for (const [key, rawDirs] of incidentByNode) {
		const txDirs = rawDirs.filter((dir) => dir.isTransmission)
		const dirs = txDirs.length ? txDirs : rawDirs
		let tx = dirs[0]!.ux
		let ty = dirs[0]!.uy
		let miterScale = 1

		if (dirs.length === 2) {
			const u0 = dirs[0]!
			const u1 = dirs[1]!
			const bx = u1.ux - u0.ux
			const by = u1.uy - u0.uy
			const blen = Math.hypot(bx, by)

			if (blen > MIN_VECTOR_LEN) {
				tx = bx / blen
				ty = by / blen
				const cosHalf = Math.abs(u0.ux * tx + u0.uy * ty)
				miterScale = Math.min(MAX_MITER_SCALE, 1 / Math.max(cosHalf, 1 / MAX_MITER_SCALE))
			}
		}

		const [perpEast, perpNorth] = orientPerpendicular(ty, -tx)
		const headingDeg = (((Math.atan2(tx, ty) * DEG_PER_RAD) % 360) + 360) % 360
		crossarms.set(key, { perpEast, perpNorth, headingDeg, miterScale })
		poleHeadings.set(key, headingDeg)
	}

	return { crossarms, poleHeadings }
}

/**
 * Builds a stitched 3D overhead power-line network from loaded `kind=power` lines and utility poles.
 */
export function buildOverheadPowerNetwork(
	features: readonly LinearFeatureLike[],
	polePoints: ReadonlyArray<readonly [number, number]>
): OverheadPowerNetwork {
	const rawSpans: RawPowerSpan[] = []

	for (const feature of features) {
		const lines = linearPolylines(feature.geometry)

		if (!lines) continue

		const isTransmission = String(feature.properties?.["kind_detail"] ?? "") === "line"

		for (const line of lines) {
			if (line.length < 2) continue

			const snapped = line.map((coord) => snapToNearestPole(coord[0]!, coord[1]!, polePoints))

			for (let i = 0; i < snapped.length - 1; i++) {
				const a = snapped[i]!
				const b = snapped[i + 1]!
				const midLat = (a.lat + b.lat) * 0.5
				const { metersPerDegLon, metersPerDegLat } = metersPerDegreeAt(midLat)
				const spanM = Math.hypot((b.lon - a.lon) * metersPerDegLon, (b.lat - a.lat) * metersPerDegLat)

				if (spanM < MIN_SPAN_METERS || spanM > MAX_SPAN_METERS) continue

				rawSpans.push({
					aLon: a.lon,
					aLat: a.lat,
					bLon: b.lon,
					bLat: b.lat,
					aAnchored: a.anchored,
					bAnchored: b.anchored,
					isTransmission,
				})
			}
		}
	}

	const merged = mergeCollinearSpans(rawSpans)
	const { crossarms, poleHeadings } = computeNodeCrossarms(merged)
	const spans: OverheadPowerSpan[] = []

	for (const span of merged) {
		const midLat = (span.aLat + span.bLat) * 0.5
		const { metersPerDegLon, metersPerDegLat } = metersPerDegreeAt(midLat)
		const dxM = (span.bLon - span.aLon) * metersPerDegLon
		const dyM = (span.bLat - span.aLat) * metersPerDegLat
		const spanM = Math.hypot(dxM, dyM)

		if (spanM < MIN_SPAN_METERS || spanM > MAX_SPAN_METERS) continue

		const [fallbackPerpE, fallbackPerpN] = orientPerpendicular(dyM / spanM, -dxM / spanM)
		const keyA = coordKey(span.aLon, span.aLat)
		const keyB = coordKey(span.bLon, span.bLat)
		const armA = crossarms.get(keyA)
		const armB = crossarms.get(keyB)
		const perpAE = armA ? armA.perpEast : fallbackPerpE
		const perpAN = armA ? armA.perpNorth : fallbackPerpN
		const miterA = armA ? armA.miterScale : 1
		let perpBE = armB ? armB.perpEast : fallbackPerpE
		let perpBN = armB ? armB.perpNorth : fallbackPerpN
		const miterB = armB ? armB.miterScale : 1

		// Keep both endpoints' crossarm vectors on the same side of the span so outer wires never twist.
		if (perpAE * perpBE + perpAN * perpBN < 0) {
			perpBE = -perpBE
			perpBN = -perpBN
		}

		const sagM = clamp(spanM * CATENARY_SAG_RATIO, MIN_CATENARY_SAG_METERS, MAX_CATENARY_SAG_METERS)
		const midPosition: [number, number] = [(span.aLon + span.bLon) * 0.5, midLat]
		const offsets = span.isTransmission ? TRANSMISSION_OFFSETS_METERS : DISTRIBUTION_OFFSETS_METERS

		for (let c = 0; c < offsets.length; c++) {
			const offsetM = offsets[c]!
			const startLon = span.aLon + (perpAE * offsetM * miterA) / metersPerDegLon
			const startLat = span.aLat + (perpAN * offsetM * miterA) / metersPerDegLat
			const endLon = span.bLon + (perpBE * offsetM * miterB) / metersPerDegLon
			const endLat = span.bLat + (perpBN * offsetM * miterB) / metersPerDegLat
			const path: Array<readonly [number, number, number]> = []

			for (let s = 0; s <= CATENARY_SEGMENTS; s++) {
				const u = s / CATENARY_SEGMENTS
				const zM = POLE_CROSSARM_Z_METERS - 4 * sagM * u * (1 - u)
				path.push([startLon + (endLon - startLon) * u, startLat + (endLat - startLat) * u, zM])
			}

			spans.push({
				key: `${keyA}|${keyB}:${span.isTransmission ? "t" : "d"}:${c}`,
				position: midPosition,
				isTransmission: span.isTransmission,
				path,
			})
		}
	}

	return { spans, poleHeadings }
}

/**
 * Scales every vertex elevation in an overhead power-line span by `heightScale ∈ [0, 1]`.
 */
function scaleOverheadPowerPath(
	path: ReadonlyArray<readonly [number, number, number]>,
	heightScale: number
): Array<[number, number, number]> {
	return path.map(([lon, lat, z]) => [lon, lat, z * heightScale])
}

/**
 * Queries loaded `kind=power` line features from the active vector tile source.
 */
export function queryPowerLineFeatures(map: MapInstance) {
	const source = resolveRoadsSourceID(map)

	if (!source) return []

	return map.querySourceFeatures(source, {
		sourceLayer: "infrastructure",
		filter: ["==", ["get", "kind"], "power"],
	})
}

/**
 * Queries deduplicated loaded utility-pole `[lon, lat]` coordinates from `infrastructure`.
 */
export function queryPolePoints(map: MapInstance): Array<readonly [number, number]> {
	const source = resolveRoadsSourceID(map)

	if (!source) return []

	const seen = new Set<string>()
	const points: Array<readonly [number, number]> = []

	for (const feature of map.querySourceFeatures(source, {
		sourceLayer: "infrastructure",
		filter: ["==", ["get", "prop"], StreetProp.Pole],
	})) {
		if (feature.geometry.type !== "Point") continue

		const [lon, lat] = feature.geometry.coordinates as [number, number]
		const key = `${lon.toFixed(6)},${lat.toFixed(6)}`

		if (seen.has(key)) continue
		seen.add(key)
		points.push([lon, lat])
	}

	return points
}

/**
 * Builds the deck.gl `PathLayer` drawing stitched 3D overhead catenary power lines.
 */
export function createOverheadPowerLineLayer(
	spans: readonly OverheadPowerSpan[],
	powerRise: number,
	beforeID: string | undefined
): PathLayer<OverheadPowerSpan>[] {
	if (!spans.length) return []

	const placement = { beforeId: beforeID }

	return [
		new PathLayer<OverheadPowerSpan>({
			id: "overhead-power-lines",
			...placement,
			data: spans,
			billboard: true,
			widthUnits: "pixels",
			getPath: (d) => scaleOverheadPowerPath(d.path, powerRise),
			getWidth: (d) => (d.isTransmission ? TRANSMISSION_WIRE_WIDTH_PX : DISTRIBUTION_WIRE_WIDTH_PX),
			getColor: [
				OVERHEAD_WIRE_RGB[0],
				OVERHEAD_WIRE_RGB[1],
				OVERHEAD_WIRE_RGB[2],
				Math.round(OVERHEAD_WIRE_MAX_ALPHA * powerRise),
			],
			updateTriggers: { getPath: powerRise, getColor: powerRise },
		}),
	]
}
