// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Computes and warms the browser HTTP cache for the hero map's country overviews and street descents.
 */

import { pointToTileFraction } from "@mailwoman/cartographer/tiles/coords"

import {
	HERO_BUILDINGS_TILE_TEMPLATE,
	HERO_GEOGRAPHY_TILE_TEMPLATE,
	HERO_LAND_TEXTURE_MAX_ZOOM,
	HERO_LAND_TEXTURE_TILE_TEMPLATE,
	HERO_STREETS_TILE_TEMPLATE,
	PLANET_MAX_ZOOM,
} from "../../shared/maplibre/basemap.ts"
import type { TourStop } from "./tour.ts"

const LANDING_X_OFFSETS = [-2, -1, 0, 1, 2] as const
const LANDING_Y_OFFSETS = [-1, 0, 1] as const
const QUAD_OFFSETS = [0, 1] as const
const DESCENT_ZOOMS = [14, 12, 10, 8, 6] as const
const OVERVIEW_Z1_WIDTH = 2
const OVERVIEW_Z2_WIDTH = 4
const OVERVIEW_Z2_MAX_Y = 2
const HTTP_OK = 200
const PREFETCH_CONCURRENCY = 6

const prefetchedTileURLs = new Set<string>()

function formatTileURL(template: string, zoom: number, x: number, y: number): string | null {
	const scale = 2 ** zoom

	if (y < 0 || y >= scale) return null

	const wrappedX = ((x % scale) + scale) % scale

	return template.replace("{z}", String(zoom)).replace("{x}", String(wrappedX)).replace("{y}", String(y))
}

function addTile(urls: Set<string>, template: string, zoom: number, x: number, y: number): void {
	const url = formatTileURL(template, zoom, x, y)

	if (url != null) {
		urls.add(url)
	}
}

function addCenteredQuad(urls: Set<string>, template: string, zoom: number, longitude: number, latitude: number): void {
	const [, fx, fy] = pointToTileFraction(zoom, longitude, latitude)
	const baseX = Math.floor(fx - 0.5)
	const baseY = Math.floor(fy - 0.5)

	for (const dx of QUAD_OFFSETS) {
		for (const dy of QUAD_OFFSETS) {
			addTile(urls, template, zoom, baseX + dx, baseY + dy)
		}
	}
}

/**
 * Lists the low-zoom global overview tiles (z0 through z2) crossed between country views.
 */
export function collectOverviewTileURLs(): string[] {
	const urls = new Set<string>()
	const templates = [HERO_GEOGRAPHY_TILE_TEMPLATE, HERO_STREETS_TILE_TEMPLATE, HERO_LAND_TEXTURE_TILE_TEMPLATE]

	for (const template of templates) {
		addTile(urls, template, 0, 0, 0)

		for (let x = 0; x < OVERVIEW_Z1_WIDTH; x++) {
			for (let y = 0; y < OVERVIEW_Z1_WIDTH; y++) {
				addTile(urls, template, 1, x, y)
			}
		}

		for (let x = 0; x < OVERVIEW_Z2_WIDTH; x++) {
			for (let y = 0; y <= OVERVIEW_Z2_MAX_Y; y++) {
				addTile(urls, template, 2, x, y)
			}
		}
	}

	return [...urls]
}

/**
 * Lists vector and biome-raster tiles framing a stop's country overview camera.
 */
export function collectCountryTileURLs(stop: TourStop): string[] {
	const urls = new Set<string>()
	const [longitude, latitude] = stop.countryCenter
	const countryZoom = Math.max(0, Math.min(Math.round(stop.countryZoom), HERO_LAND_TEXTURE_MAX_ZOOM))

	for (const template of [HERO_GEOGRAPHY_TILE_TEMPLATE, HERO_STREETS_TILE_TEMPLATE, HERO_LAND_TEXTURE_TILE_TEMPLATE]) {
		addCenteredQuad(urls, template, countryZoom, longitude, latitude)
	}

	return [...urls]
}

/**
 * Lists vector and biome-raster tiles along the descent from a stop's country overview to its rooftop point.
 */
export function collectDescentTileURLs(stop: TourStop): string[] {
	const urls = new Set<string>()
	const [longitude, latitude] = stop.coordinates
	const landingZoom = Math.min(stop.zoom, PLANET_MAX_ZOOM)
	const [, landingX, landingY] = pointToTileFraction(landingZoom, longitude, latitude)
	const centerX = Math.floor(landingX)
	const centerY = Math.floor(landingY)

	for (const template of [HERO_GEOGRAPHY_TILE_TEMPLATE, HERO_STREETS_TILE_TEMPLATE, HERO_BUILDINGS_TILE_TEMPLATE]) {
		for (const dx of LANDING_X_OFFSETS) {
			for (const dy of LANDING_Y_OFFSETS) {
				addTile(urls, template, landingZoom, centerX + dx, centerY + dy)
			}
		}
	}

	for (const place of stop.places) {
		const placeZoom = Math.max(0, Math.min(Math.round(place.zoom), PLANET_MAX_ZOOM))

		addCenteredQuad(urls, HERO_GEOGRAPHY_TILE_TEMPLATE, placeZoom, place.center[0], place.center[1])
		addCenteredQuad(urls, HERO_STREETS_TILE_TEMPLATE, placeZoom, place.center[0], place.center[1])

		if (placeZoom <= HERO_LAND_TEXTURE_MAX_ZOOM) {
			addCenteredQuad(urls, HERO_LAND_TEXTURE_TILE_TEMPLATE, placeZoom, place.center[0], place.center[1])
		}
	}

	const minDescentZoom = Math.ceil(stop.countryZoom)

	for (const zoom of DESCENT_ZOOMS) {
		if (zoom <= minDescentZoom) continue

		addCenteredQuad(urls, HERO_GEOGRAPHY_TILE_TEMPLATE, zoom, longitude, latitude)
		addCenteredQuad(urls, HERO_STREETS_TILE_TEMPLATE, zoom, longitude, latitude)

		if (zoom <= HERO_LAND_TEXTURE_MAX_ZOOM) {
			addCenteredQuad(urls, HERO_LAND_TEXTURE_TILE_TEMPLATE, zoom, longitude, latitude)
		}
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
