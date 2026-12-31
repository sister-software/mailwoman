// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { cellToLatLng, type H3Cell } from "@sister.software/h3"

import { GeoPoint } from "#geometries/point"
import type { PointLiteral } from "#geometries/point/coordinates"
import { type H3CellShort, expandH3Cell } from "#h3/cell"

export * from "#h3/cell"
export * from "#h3/hierarchy"
export * from "#h3/interior-cells"
export * from "#h3/polygon-cells"

/**
 * Given a short cell address and the resolution it was captured at, return the center of that cell.
 */
export function shortCellToPoint(shortCell: H3CellShort, resolution = 15): GeoPoint {
	const cell = expandH3Cell(shortCell, resolution)

	// Convert the H3 cell index back to latitude and longitude
	const [latitude, longitude] = cellToLatLng(cell)

	return new GeoPoint([longitude, latitude])
}

export function cellToPointLiteral(cell: H3Cell): PointLiteral {
	const [latitude, longitude] = cellToLatLng(cell)

	return {
		type: "Point",
		coordinates: [longitude, latitude],
	}
}
