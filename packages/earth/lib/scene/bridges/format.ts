// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact z14 binary bridge-deck tile format (`MWBR1`) encoder and decoder.
 *
 * Centerline vertices use unclipped signed 16-bit tile units (`4096` per z14 tile)
 * so spans crossing tile boundaries retain exact geometry and elevation slopes.
 */

import { pointToTileFraction } from "@mailwoman/cartographer/tiles/coords"

/**
 * Four-byte ASCII magic prefix identifying a compact bridge tile payload.
 */
export const COMPACT_BRIDGE_TILE_MAGIC = "MWBR"

/**
 * Format version encoded in byte 4 of an `MWBR1` payload.
 */
export const COMPACT_BRIDGE_TILE_VERSION = 1

/**
 * Coordinate units per tile edge for unclipped `int16` bridge centerline coordinates.
 */
export const COMPACT_BRIDGE_TILE_EXTENT = 4096

/**
 * Native slippy-tile zoom level for compact bridge-deck tiles.
 */
export const COMPACT_BRIDGE_ZOOM = 14

/**
 * Provenance grade recorded on each decoded bridge span.
 */
export const BridgeProvenanceGrade = {
	Heuristic: 0,
	NBIClearance: 1,
	Lidar3DEP: 2,
	SurveyLandmark: 3,
} as const

export type BridgeProvenanceGrade = (typeof BridgeProvenanceGrade)[keyof typeof BridgeProvenanceGrade]

/**
 * One centerline point along a raised bridge deck or approach ramp.
 */
export interface CompactBridgePoint {
	readonly lon: number
	readonly lat: number
	readonly elevationM: number
}

/**
 * One raised roadway or walkway span decoded from an `MWBR1` tile.
 */
export interface CompactBridgeSpan {
	readonly osmWayID: number
	readonly layer: number
	readonly halfWidthM: number
	readonly provenanceGrade: BridgeProvenanceGrade
	readonly points: readonly CompactBridgePoint[]
}

/**
 * Decoded z14 compact bridge tile.
 */
export interface DecodedBridgeTile {
	readonly z: number
	readonly x: number
	readonly y: number
	readonly spans: readonly CompactBridgeSpan[]
}

const HEADER_BYTES = 8
const SPAN_HEADER_BYTES = 14
const POINT_BYTES = 6
const DECIMETERS_PER_METER = 10
const MIN_SPAN_POINTS = 2
const UINT32_MODULO = 2 ** 32
const INT16_MIN = -32_768
const INT16_MAX = 32_767
const UINT16_MAX = 65_535
const MAX_PROVENANCE_GRADE = 3
const RAD_TO_DEG = 180 / Math.PI
const DEGREES_PER_CIRCLE = 360
const HALF_CIRCLE_DEGREES = 180

function clampInt16(value: number): number {
	return Math.max(INT16_MIN, Math.min(INT16_MAX, Math.round(value)))
}

function tileUnitsToLonLat(z: number, tileX: number, tileY: number, ux: number, uy: number): [number, number] {
	const scale = 2 ** z
	const lon = ((tileX + ux / COMPACT_BRIDGE_TILE_EXTENT) / scale) * DEGREES_PER_CIRCLE - HALF_CIRCLE_DEGREES
	const mercY = Math.PI * (1 - (2 * (tileY + uy / COMPACT_BRIDGE_TILE_EXTENT)) / scale)
	const lat = Math.atan(Math.sinh(mercY)) * RAD_TO_DEG

	return [lon, lat]
}

function lonLatToTileUnits(z: number, tileX: number, tileY: number, lon: number, lat: number): [number, number] {
	const [, fx, fy] = pointToTileFraction(z, lon, lat)

	return [clampInt16((fx - tileX) * COMPACT_BRIDGE_TILE_EXTENT), clampInt16((fy - tileY) * COMPACT_BRIDGE_TILE_EXTENT)]
}

/**
 * Encodes one {@link DecodedBridgeTile} into the compact `MWBR1` little-endian binary format.
 */
export function encodeCompactBridgeTile(tile: DecodedBridgeTile): Uint8Array {
	const validSpans = tile.spans.filter((span) => span.points.length >= MIN_SPAN_POINTS)
	let totalBytes = HEADER_BYTES

	for (const span of validSpans) {
		totalBytes += SPAN_HEADER_BYTES + span.points.length * POINT_BYTES
	}

	const buffer = new Uint8Array(totalBytes)
	const view = new DataView(buffer.buffer)

	for (let i = 0; i < COMPACT_BRIDGE_TILE_MAGIC.length; i++) {
		buffer[i] = COMPACT_BRIDGE_TILE_MAGIC.charCodeAt(i)
	}

	view.setUint8(4, COMPACT_BRIDGE_TILE_VERSION)
	view.setUint8(5, 0)
	view.setUint16(6, validSpans.length, true)

	let offset = HEADER_BYTES

	for (const span of validSpans) {
		const wayID = Math.max(0, Math.floor(span.osmWayID))
		const lo = wayID % UINT32_MODULO
		const hi = Math.floor(wayID / UINT32_MODULO)
		const halfWidthDm = Math.max(0, Math.min(UINT16_MAX, Math.round(span.halfWidthM * DECIMETERS_PER_METER)))

		view.setUint32(offset, lo, true)
		view.setUint32(offset + 4, hi, true)
		view.setInt8(offset + 8, span.layer)
		view.setUint8(offset + 9, span.provenanceGrade)
		view.setUint16(offset + 10, halfWidthDm, true)
		view.setUint16(offset + 12, span.points.length, true)
		offset += SPAN_HEADER_BYTES

		for (const point of span.points) {
			const [ux, uy] = lonLatToTileUnits(tile.z, tile.x, tile.y, point.lon, point.lat)
			const elevDm = clampInt16(point.elevationM * DECIMETERS_PER_METER)

			view.setInt16(offset, ux, true)
			view.setInt16(offset + 2, uy, true)
			view.setInt16(offset + 4, elevDm, true)
			offset += POINT_BYTES
		}
	}

	return buffer
}

/**
 * Decodes an `MWBR1` binary payload for tile `(z, x, y)` into geographic centerline spans.
 *
 * @throws When the payload header is truncated, has an invalid magic prefix, or has an unsupported version.
 */
export function decodeCompactBridgeTile(bytes: Uint8Array, z: number, x: number, y: number): DecodedBridgeTile {
	if (bytes.byteLength < HEADER_BYTES) {
		throw new Error(`compact bridge tile truncated: expected at least ${HEADER_BYTES} bytes, got ${bytes.byteLength}`)
	}

	const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!)

	if (magic !== COMPACT_BRIDGE_TILE_MAGIC) {
		throw new Error(`compact bridge tile invalid magic: expected ${COMPACT_BRIDGE_TILE_MAGIC}, got ${magic}`)
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const version = view.getUint8(4)

	if (version !== COMPACT_BRIDGE_TILE_VERSION) {
		throw new Error(`compact bridge tile unsupported version: ${version}`)
	}

	const spanCount = view.getUint16(6, true)
	const spans: CompactBridgeSpan[] = []
	let offset = HEADER_BYTES

	for (let s = 0; s < spanCount; s++) {
		if (offset + SPAN_HEADER_BYTES > bytes.byteLength) {
			throw new Error(`compact bridge tile truncated at span ${s} header`)
		}

		const lo = view.getUint32(offset, true)
		const hi = view.getUint32(offset + 4, true)
		const osmWayID = hi * UINT32_MODULO + lo
		const layer = view.getInt8(offset + 8)
		const rawGrade = view.getUint8(offset + 9)
		const provenanceGrade = Math.min(MAX_PROVENANCE_GRADE, rawGrade) as BridgeProvenanceGrade
		const halfWidthM = view.getUint16(offset + 10, true) / DECIMETERS_PER_METER
		const pointCount = view.getUint16(offset + 12, true)
		offset += SPAN_HEADER_BYTES

		const pointsByteLength = pointCount * POINT_BYTES

		if (offset + pointsByteLength > bytes.byteLength) {
			throw new Error(`compact bridge tile truncated at span ${s} points`)
		}

		const points: CompactBridgePoint[] = []

		for (let p = 0; p < pointCount; p++) {
			const ux = view.getInt16(offset, true)
			const uy = view.getInt16(offset + 2, true)
			const elevationM = view.getInt16(offset + 4, true) / DECIMETERS_PER_METER
			offset += POINT_BYTES

			const [lon, lat] = tileUnitsToLonLat(z, x, y, ux, uy)
			points.push({ lon, lat, elevationM })
		}

		if (points.length >= MIN_SPAN_POINTS) {
			spans.push({
				osmWayID,
				layer,
				halfWidthM,
				provenanceGrade,
				points,
			})
		}
	}

	return { z, x, y, spans }
}
