// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Parts in a `z/x/y` tile coordinate.
 */
const TILE_COORD_PARTS = 3

/**
 * Literal type for a tile coord array.
 */
export type TileCoords = [zoom: number, xCoord: number, yCoord: number]

export function parseTileCoordParams({ z, x, y }: Record<string, string | undefined>): TileCoords | null {
	const coords = [z, x, y].map((n) => Number.parseInt(n!, 10)).filter((n) => !Number.isNaN(n))

	if (coords.length !== TILE_COORD_PARTS) return null

	return coords as TileCoords
}

/*
 * Get the precise fractional tile location for a point at a zoom level
 *
 */
export function pointToTileFraction(zoom: number, longitude: number, latitude: number): TileCoords {
	const sin = Math.sin((latitude * Math.PI) / 180)
	const z2 = Math.pow(2, zoom)
	let x = z2 * (longitude / 360 + 0.5)

	const y = z2 * (0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI)

	// Wrap Tile X
	x = x % z2

	if (x < 0) {
		x = x + z2
	}

	return [zoom, x, y]
}

const WEB_MERCATOR_CIRCUMFERENCE_METERS = 2 * Math.PI * 6_378_137

/**
 * Get the tile for a point at a specified zoom level
 */
export function pointToTile(zoom: number, longitude: number, latitude: number): TileCoords {
	const [, x, y] = pointToTileFraction(zoom, longitude, latitude)

	return [zoom, Math.floor(x), Math.floor(y)]
}

/**
 * Geographic WGS84 bounding box `[west, south, east, north]` in degrees for tile `(zoom, x, y)`.
 */
export function tileBoundsWGS84(
	zoom: number,
	x: number,
	y: number
): [west: number, south: number, east: number, north: number] {
	const scale = 2 ** zoom
	const west = (x / scale) * 360 - 180
	const east = ((x + 1) / scale) * 360 - 180
	const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / scale))) * 180) / Math.PI
	const south = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / scale))) * 180) / Math.PI

	return [west, south, east, north]
}

/**
 * Ground meters per vector-tile coordinate unit at slippy-tile row `tileY`, zoom `zoom`, and tile `extent`.
 */
export function tileUnitMeters(zoom: number, tileY: number, extent = 8192): number {
	const scale = 2 ** zoom
	const n = Math.PI - (2 * Math.PI * (tileY + 0.5)) / scale
	const latitude = Math.atan(Math.sinh(n))

	return (WEB_MERCATOR_CIRCUMFERENCE_METERS * Math.cos(latitude)) / scale / extent
}
