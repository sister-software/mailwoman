// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Binary record parser for decompressed `MWB2` and `MWB3` compact building tiles.
 */

import type { ParsedBuildingRecord } from "./assembly-colors.ts"
import { type FacadeRecipe, MAGIC_V3, parseRecipeTable } from "./recipe.ts"

const MAGIC = "MWB2"
const STYLE_BYTES = 16
const UNKNOWN_HEIGHT = 0xff_ff
const UNKNOWN_HEIGHT_DECIMETERS = 100
const ROOF_BIAS_RANGE_MM = 18
const HEIGHTLESS_CONCOURSE_MIN_SPAN_METERS = 240
const HEIGHTLESS_CONCOURSE_MAX_SOLIDITY = 0.45
const HEIGHTLESS_MEGA_SPAN_METERS = 350
const MIN_EXTERIOR_VERTICES = 3

function recordRoofBiasMm(id: number, recordIndex: number): number {
	const seed = (id | 0) ^ Math.trunc(id / 0x1_00_00_00_00) ^ Math.imul(recordIndex + 1, 0x9e_37_79_b1)
	const hash = Math.imul(seed, 2_654_435_761) >>> 0
	const span = ROOF_BIAS_RANGE_MM * 2 + 1

	return (hash % span) - ROOF_BIAS_RANGE_MM
}

function isHeightlessConcourse(
	height: number,
	floors: number,
	xs: Int16Array,
	ys: Int16Array,
	exteriorCount: number,
	metersPerUnit: number
): boolean {
	if (height !== UNKNOWN_HEIGHT || floors !== 0 || exteriorCount < MIN_EXTERIOR_VERTICES) return false

	let minX = Infinity
	let maxX = -Infinity
	let minY = Infinity
	let maxY = -Infinity
	let twiceArea = 0

	for (let i = 0; i < exteriorCount; i++) {
		const x = xs[i]!
		const y = ys[i]!
		const next = (i + 1) % exteriorCount

		minX = Math.min(minX, x)
		maxX = Math.max(maxX, x)
		minY = Math.min(minY, y)
		maxY = Math.max(maxY, y)
		twiceArea += x * ys[next]! - xs[next]! * y
	}

	const widthM = (maxX - minX) * metersPerUnit
	const heightM = (maxY - minY) * metersPerUnit
	const maxSpanM = Math.max(widthM, heightM)

	if (maxSpanM > HEIGHTLESS_MEGA_SPAN_METERS) return true

	if (maxSpanM < HEIGHTLESS_CONCOURSE_MIN_SPAN_METERS) return false

	const bboxArea = Math.max(1, (maxX - minX) * (maxY - minY))
	const solidity = (Math.abs(twiceArea) * 0.5) / bboxArea

	return solidity < HEIGHTLESS_CONCOURSE_MAX_SOLIDITY
}

/**
 * Parses all building records and any optional trailing `RECP` table from a decompressed tile.
 */
export function parseCompactTileRecords(
	bytes: ArrayBuffer,
	metersPerUnit: number
): { readonly records: ParsedBuildingRecord[]; readonly recipes: Map<number, FacadeRecipe> } {
	const view = new DataView(bytes)
	const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))

	if (magic !== MAGIC && magic !== MAGIC_V3) {
		throw new Error(`a compact building tile starts with ${MAGIC} or ${MAGIC_V3}, not ${magic}`)
	}

	const count = view.getUint32(4, true)
	const records: ParsedBuildingRecord[] = []
	let at = 8

	for (let building = 0; building < count; building++) {
		const assemblyID = view.getFloat64(at, true)
		const roofBiasMm = recordRoofBiasMm(assemblyID, building)
		at += 8
		const height = view.getUint16(at, true)
		const eave = view.getUint16(at + 2, true)
		const base = view.getUint16(at + 4, true)
		const wallTag = view.getUint32(at + 6, true)
		const roofTag = view.getUint32(at + 10, true)
		const district = view.getUint8(at + 14)
		const floors = view.getUint8(at + 15)
		const buildingFlags = view.getUint8(at + 17)
		const style = new Uint8Array(bytes, at + 18, STYLE_BYTES)
		const ringCount = view.getUint8(at + 18 + STYLE_BYTES)
		at += 19 + STYLE_BYTES

		const ringSizes: number[] = []

		for (let ring = 0; ring < ringCount; ring++, at += 2) {
			ringSizes.push(view.getUint16(at, true))
		}

		const vertexCount = ringSizes.reduce((sum, size) => sum + size, 0)
		const exterior = ringSizes[0] ?? 0
		const roofCount = view.getUint16(at + vertexCount * 4 + exterior, true)
		const xs = new Int16Array(vertexCount + roofCount)
		const ys = new Int16Array(vertexCount + roofCount)
		const roofZ = new Uint16Array(roofCount)

		for (let vertex = 0; vertex < vertexCount; vertex++, at += 4) {
			xs[vertex] = view.getInt16(at, true)
			ys[vertex] = view.getInt16(at + 2, true)
		}

		const edgeFlags = new Uint8Array(bytes, at, exterior)
		at += exterior + 2

		for (let vertex = 0; vertex < roofCount; vertex++, at += 6) {
			xs[vertexCount + vertex] = view.getInt16(at, true)
			ys[vertexCount + vertex] = view.getInt16(at + 2, true)
			roofZ[vertex] = view.getUint16(at + 4, true)
		}

		const triangleCount = view.getUint16(at, true)
		at += 2
		const triangles = new Uint16Array(triangleCount * 3)

		for (let index = 0; index < triangles.length; index++, at += 2) {
			triangles[index] = view.getUint16(at, true)
		}

		if (isHeightlessConcourse(height, floors, xs, ys, exterior, metersPerUnit)) continue

		let minX = Infinity
		let maxX = -Infinity
		let minY = Infinity
		let maxY = -Infinity
		let sumX = 0
		let sumY = 0
		let twiceArea = 0

		for (let i = 0; i < exterior; i++) {
			const x = xs[i]!
			const y = ys[i]!
			const next = (i + 1) % exterior
			minX = Math.min(minX, x)
			maxX = Math.max(maxX, x)
			minY = Math.min(minY, y)
			maxY = Math.max(maxY, y)
			sumX += x
			sumY += y
			twiceArea += x * ys[next]! - xs[next]! * y
		}

		const top = height === UNKNOWN_HEIGHT ? base + UNKNOWN_HEIGHT_DECIMETERS : height
		const wallTop = eave === UNKNOWN_HEIGHT ? top : eave

		records.push({
			recordIndex: records.length,
			assemblyID,
			roofBiasMm,
			base,
			top,
			wallTop,
			wallTag,
			roofTag,
			district,
			colorSeedID: assemblyID,
			floors,
			buildingFlags,
			style,
			ringSizes,
			vertexCount,
			exterior,
			roofCount,
			xs,
			ys,
			roofZ,
			edgeFlags,
			triangles,
			minX,
			maxX,
			minY,
			maxY,
			centroidX: exterior > 0 ? sumX / exterior : 0,
			centroidY: exterior > 0 ? sumY / exterior : 0,
			areaUnits2: Math.abs(twiceArea) * 0.5,
			maxSpanM: Math.max(maxX - minX, maxY - minY) * metersPerUnit,
		})
	}

	let recipes = new Map<number, FacadeRecipe>()

	if (magic === MAGIC_V3 && at < bytes.byteLength) {
		const parsed = parseRecipeTable(view, at, bytes.byteLength)
		recipes = parsed.recipes
		at = parsed.endOffset
	}

	if (at !== bytes.byteLength) {
		throw new Error(`a compact building tile of ${bytes.byteLength} bytes ended its records at byte ${at}`)
	}

	return { records, recipes }
}
