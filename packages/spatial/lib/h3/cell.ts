// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file H3 cell primitives — the index types and the widen/shorten conversions.

 */

import { cellToBoundary, cellToParent, isValidCell, type H3Cell } from "@sister.software/h3"

import type { LatLonBounds } from "#bbox"

/**
 * The finest resolution H3 defines.
 * Resolutions run `[0, H3_MAX_RESOLUTION]`.
 */
export const H3_MAX_RESOLUTION = 15

/**
 * Is `value` a real H3 cell index, delegating to the H3 library because the hex
 * surface shape is necessary but not sufficient.
 */
export function isH3Cell(value: string): value is H3Cell {
	return isValidCell(value)
}

declare const h3CellShortBrand: unique symbol

/**
 * Represents the low 52 bits of an H3 cell index with its mode and resolution nibbles removed.
 */
export type H3CellShort = string & { readonly [h3CellShortBrand]: true }

/**
 * Number of hex characters in the short form: 52 bits, a 7-bit base cell followed by fifteen 3-bit digits.
 */
const SHORT_CELL_HEX_LENGTH = 13

/**
 * Mask selecting the low 52 bits of a cell index — everything but the mode and resolution nibbles.
 */
const SHORT_CELL_MASK = 0xf_ff_ff_ff_ff_ff_ffn

/**
 * Strip the mode and resolution nibbles off a full H3 cell index, keeping the base cell
 * and the whole digit path, zero-padded to a fixed 13 characters so hex order matches integer order.
 */
export function shortenH3Cell(cell: H3Cell): H3CellShort {
	const cellBigInt = BigInt(`0x${cell}`)
	const h3CellShortBigInt = cellBigInt & SHORT_CELL_MASK

	return h3CellShortBigInt.toString(16).padStart(SHORT_CELL_HEX_LENGTH, "0") as H3CellShort
}

/**
 * Rebuild a full H3 cell index from a short cell captured at `resolution`, throwing
 * when the resolution is out of range or the pair doesn't name a valid cell.
 */
export function expandH3Cell(h3CellShort: H3CellShort, resolution = H3_MAX_RESOLUTION): H3Cell {
	if (!Number.isInteger(resolution) || resolution < 0 || resolution > H3_MAX_RESOLUTION) {
		throw new RangeError(`H3 resolution must be an integer in [0, ${H3_MAX_RESOLUTION}], received ${resolution}.`)
	}

	if (h3CellShort.length > SHORT_CELL_HEX_LENGTH) {
		throw new RangeError(
			`Short H3 cell "${h3CellShort}" is ${h3CellShort.length} hex characters, wider than the ${SHORT_CELL_HEX_LENGTH} a short cell holds.`
		)
	}

	// Accept an unpadded short cell too — an integer round-tripped through `toString(16)` loses its leading zeros.
	const shortHex = h3CellShort.padStart(SHORT_CELL_HEX_LENGTH, "0")
	const cell = `8${resolution.toString(16)}${shortHex}`

	if (!isH3Cell(cell)) {
		throw new Error(
			`Short H3 cell "${h3CellShort}" does not name a valid cell at resolution ${resolution} — it was captured at a different resolution.`
		)
	}

	return cell
}

/**
 * The full H3 index for a short cell held as an integer, stored at `resolution`,
 * through {@link expandH3Cell} so an invalid pair throws rather than reaching `compactCells`.
 */
export function expandShortCellInt(shortCell: number, resolution: number): H3Cell {
	return expandH3Cell(shortCell.toString(16).padStart(SHORT_CELL_HEX_LENGTH, "0") as H3CellShort, resolution)
}

/**
 * Pack an H3 cell into the short-cell integer used as a clustered B-tree key across layer databases —
 * 52 bits, inside `Number.MAX_SAFE_INTEGER` and SQLite's signed 64-bit integer column.
 */
export function shortCellToInt(cell: H3Cell): number {
	return Number(BigInt(`0x${shortenH3Cell(cell)}`))
}

/**
 * The one resolution a set of stored short cells was captured at, recovered by keeping
 * the resolution at which a short cell expands to a valid index.
 */
export function recoverShortCellResolution(cells: readonly number[], context = "layer coverage"): number {
	if (!cells.length) {
		throw new Error(`${context}: the coverage layer holds no cells — there is no resolution to recover`)
	}

	let recovered: number | null = null

	for (const cell of cells) {
		const short = BigInt(cell).toString(16).padStart(SHORT_CELL_HEX_LENGTH, "0") as H3CellShort
		const valid: number[] = []

		for (let resolution = 0; resolution <= H3_MAX_RESOLUTION; resolution++) {
			try {
				expandH3Cell(short, resolution)
				valid.push(resolution)
			} catch {
				// A resolution the short cell doesn't expand at — every cell expands at exactly one.
			}
		}

		if (valid.length !== 1) {
			throw new Error(
				`${context}: coverage cell ${cell} expands at ${valid.length} resolutions (${valid.join(", ") || "none"}) — it is not a short H3 cell this layer can be probed by`
			)
		}

		const resolution = valid[0]!

		if (recovered === null) {
			recovered = resolution

			continue
		}

		if (recovered !== resolution) {
			throw new Error(
				`${context}: the coverage table mixes resolutions (${recovered} and ${resolution}) — a single-resolution probe would read every cell at the other resolution as unsurveyed`
			)
		}
	}

	return recovered!
}

/**
 * Reconstruct a short-cell int's ancestor at a coarser resolution from the
 * stored cell itself rather than a centroid.
 * A centroid can land in a different parent.
 */
export function shortCellToParentInt(shortCell: number, from: number, to: number): number {
	return shortCellToInt(cellToParent(expandShortCellInt(shortCell, from), to))
}

/**
 * Computes the WGS-84 latitude and longitude bounding box enclosing a short H3
 * integer cell captured at `resolution`.
 */
export function shortCellBounds(shortCell: number, resolution: number): LatLonBounds {
	const vertices = cellToBoundary(expandShortCellInt(shortCell, resolution)) as number[][]

	let minLat = Infinity
	let maxLat = -Infinity
	let minLon = Infinity
	let maxLon = -Infinity

	for (const vertex of vertices) {
		const lat = vertex[0]!
		const lon = vertex[1]!

		if (lat < minLat) {
			minLat = lat
		}

		if (lat > maxLat) {
			maxLat = lat
		}

		if (lon < minLon) {
			minLon = lon
		}

		if (lon > maxLon) {
			maxLon = lon
		}
	}

	return { minLat, maxLat, minLon, maxLon }
}
