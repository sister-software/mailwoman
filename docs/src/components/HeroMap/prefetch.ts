// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Computes and warms the browser HTTP cache for the hero map's intercontinental flights.
 */

import { pointToTileFraction } from "@mailwoman/cartographer/tiles/coords"

import { PLANET_MAX_ZOOM, PLANET_TILE_TEMPLATE } from "../../shared/maplibre/basemap.ts"
import type { TourStop } from "./tour.ts"

const LANDING_OFFSETS = [-1, 0, 1] as const
const QUAD_OFFSETS = [0, 1] as const
const DESCENT_ZOOMS = [14, 13, 12, 10, 8, 6, 4] as const
const ASCENT_QUAD_ZOOM = 12
const ASCENT_SINGLE_ZOOMS = [8, 4] as const
const CRUISE_ZOOM = 3
const OVERVIEW_Z1_WIDTH = 2
const OVERVIEW_Z2_WIDTH = 4
const OVERVIEW_Z2_MAX_Y = 2
const HALF_LONGITUDE_SPAN = 180
const FULL_LONGITUDE_SPAN = 360
const HTTP_OK = 200
const PREFETCH_CONCURRENCY = 6

const prefetchedTileURLs = new Set<string>()

function formatTileURL(zoom: number, x: number, y: number): string | null {
	const scale = 2 ** zoom

	if (y < 0 || y >= scale) return null

	const wrappedX = ((x % scale) + scale) % scale

	return PLANET_TILE_TEMPLATE.replace("{z}", String(zoom)).replace("{x}", String(wrappedX)).replace("{y}", String(y))
}

function addTile(urls: Set<string>, zoom: number, x: number, y: number): void {
	const url = formatTileURL(zoom, x, y)

	if (url != null) {
		urls.add(url)
	}
}

function addCenteredQuad(urls: Set<string>, zoom: number, longitude: number, latitude: number): void {
	const [, fx, fy] = pointToTileFraction(zoom, longitude, latitude)
	const baseX = Math.floor(fx - 0.5)
	const baseY = Math.floor(fy - 0.5)

	for (const dx of QUAD_OFFSETS) {
		for (const dy of QUAD_OFFSETS) {
			addTile(urls, zoom, baseX + dx, baseY + dy)
		}
	}
}

function shortestMidpoint(from: readonly [number, number], to: readonly [number, number]): readonly [number, number] {
	const [lon1, lat1] = from
	const [lon2, lat2] = to
	let deltaLon = lon2 - lon1

	if (deltaLon > HALF_LONGITUDE_SPAN) {
		deltaLon -= FULL_LONGITUDE_SPAN
	} else if (deltaLon < -HALF_LONGITUDE_SPAN) {
		deltaLon += FULL_LONGITUDE_SPAN
	}

	let midLon = lon1 + deltaLon / 2

	if (midLon > HALF_LONGITUDE_SPAN) {
		midLon -= FULL_LONGITUDE_SPAN
	} else if (midLon < -HALF_LONGITUDE_SPAN) {
		midLon += FULL_LONGITUDE_SPAN
	}

	return [midLon, (lat1 + lat2) / 2]
}

/**
 * Lists the low-zoom global overview tiles (z0 through z2) crossed during intercontinental flights.
 */
export function collectOverviewTileURLs(): string[] {
	const urls = new Set<string>()

	addTile(urls, 0, 0, 0)

	for (let x = 0; x < OVERVIEW_Z1_WIDTH; x++) {
		for (let y = 0; y < OVERVIEW_Z1_WIDTH; y++) {
			addTile(urls, 1, x, y)
		}
	}

	for (let x = 0; x < OVERVIEW_Z2_WIDTH; x++) {
		for (let y = 0; y <= OVERVIEW_Z2_MAX_Y; y++) {
			addTile(urls, 2, x, y)
		}
	}

	return [...urls]
}

/**
 * Lists vector tiles along a flight from `fromStop` to `toStop`.
 *
 * Covers the landing grid, descent pyramid, midpoint cruise tiles, and ascent tiles.
 */
export function collectFlightTileURLs(fromStop: TourStop, toStop: TourStop): string[] {
	const urls = new Set<string>()
	const [fromLon, fromLat] = fromStop.coordinates
	const [toLon, toLat] = toStop.coordinates
	const landingZoom = Math.min(toStop.zoom, PLANET_MAX_ZOOM)
	const [, landingX, landingY] = pointToTileFraction(landingZoom, toLon, toLat)
	const centerX = Math.floor(landingX)
	const centerY = Math.floor(landingY)

	for (const dx of LANDING_OFFSETS) {
		for (const dy of LANDING_OFFSETS) {
			addTile(urls, landingZoom, centerX + dx, centerY + dy)
		}
	}

	for (const zoom of DESCENT_ZOOMS) {
		addCenteredQuad(urls, zoom, toLon, toLat)
	}

	const [, destCruiseX, destCruiseY] = pointToTileFraction(CRUISE_ZOOM, toLon, toLat)
	addTile(urls, CRUISE_ZOOM, Math.floor(destCruiseX), Math.floor(destCruiseY))

	const [midLon, midLat] = shortestMidpoint(fromStop.coordinates, toStop.coordinates)
	addCenteredQuad(urls, CRUISE_ZOOM, midLon, midLat)

	addCenteredQuad(urls, ASCENT_QUAD_ZOOM, fromLon, fromLat)

	for (const zoom of ASCENT_SINGLE_ZOOMS) {
		const [, fx, fy] = pointToTileFraction(zoom, fromLon, fromLat)
		addTile(urls, zoom, Math.floor(fx), Math.floor(fy))
	}

	return [...urls]
}

type TileFetch = (url: string, init?: RequestInit) => Promise<Pick<Response, "status" | "arrayBuffer">>

/**
 * Warms the browser HTTP cache for each uncached tile URL using the same CORS credentials mode
 * as MapLibre's tile worker and drains each 200 response body so the cache commits the payload.
 */
export async function prefetchTileURLs(
	urls: readonly string[],
	options: {
		signal?: AbortSignal
		fetchFn?: TileFetch
		cache?: Set<string>
	} = {}
): Promise<void> {
	const fetchFn = options.fetchFn ?? globalThis.fetch
	const cache = options.cache ?? prefetchedTileURLs
	const pending = [...new Set(urls)].filter((url) => !cache.has(url))

	if (!pending.length) return

	let cursor = 0

	const worker = async (): Promise<void> => {
		while (cursor < pending.length) {
			if (options.signal?.aborted) return

			const url = pending[cursor++]!

			if (cache.has(url)) continue
			cache.add(url)

			try {
				const response = await fetchFn(url, {
					mode: "cors",
					credentials: "same-origin",
					...(options.signal ? { signal: options.signal } : {}),
				})

				if (response.status === HTTP_OK) {
					await response.arrayBuffer()
				}
			} catch {
				cache.delete(url)
			}
		}
	}

	const workerCount = Math.min(PREFETCH_CONCURRENCY, pending.length)
	await Promise.all(Array.from({ length: workerCount }, () => worker()))
}
