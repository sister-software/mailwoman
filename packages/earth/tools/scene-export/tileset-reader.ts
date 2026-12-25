// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Split-tileset tile reader supporting HTTP (`tiles.mailwoman.post`) and local PMTiles archives
 * under `$MAILWOMAN_DATA_ROOT`, plus dynamic attribution tracking for `scene.meta.json`.
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { PMTiles, type RangeResponse, type Source } from "pmtiles"

import { PRODUCTION_CONFIG } from "#config"

import type { SceneAttributionEntry } from "./camera.ts"

const GZIP_MAGIC_0 = 0x1f
const GZIP_MAGIC_1 = 0x8b
const HTTP_NO_CONTENT = 204
const HTTP_NOT_FOUND = 404

/**
 * Split archive keys matching `PRODUCTION_CONFIG.splitTilesets`.
 */
export type SplitTilesetKey = "geography" | "streets" | "buildings" | "districts" | "nature" | "trees" | "buildings3d"

function tilesetNameFromURL(url: URL | undefined, fallback: string): string {
	if (!url) return fallback

	return url.pathname.replace(/^\/+/u, "").replace(/\.json$/u, "")
}

/**
 * Resolves the seven split tileset names from `PRODUCTION_CONFIG`.
 */
export function resolveSplitTilesetNames(): Record<SplitTilesetKey, string> {
	const split = PRODUCTION_CONFIG.splitTilesets

	return {
		geography: tilesetNameFromURL(PRODUCTION_CONFIG.basemapTileJSONURL, "planet-2026-12-16-geography"),
		streets: tilesetNameFromURL(split?.streetsTileJSONURL, "planet-2026-12-16-streets"),
		buildings: tilesetNameFromURL(split?.buildingsTileJSONURL, "planet-2026-12-buildings"),
		districts: tilesetNameFromURL(split?.districtsTileJSONURL, "planet-2026-12-districts"),
		nature: tilesetNameFromURL(split?.natureTileJSONURL, "planet-2026-12-16-nature"),
		trees: tilesetNameFromURL(split?.treesTileJSONURL, "planet-2026-12-14-trees"),
		buildings3d: split?.buildings3dTileset ?? "planet-2026-12-buildings3d",
	}
}

/**
 * Decompresses gzip-wrapped bytes when the two-byte gzip header (`0x1f 0x8b`) is present.
 */
export async function gunzipIfNeeded(raw: Uint8Array): Promise<Uint8Array> {
	if (raw.byteLength >= 2 && raw[0] === GZIP_MAGIC_0 && raw[1] === GZIP_MAGIC_1) {
		const stream = new Blob([raw.slice()]).stream().pipeThrough(new DecompressionStream("gzip"))

		return new Uint8Array(await new Response(stream).arrayBuffer())
	}

	return raw
}

class LocalBufferPMTilesSource implements Source {
	readonly #key: string
	readonly #buffer: Uint8Array

	constructor(key: string, buffer: Uint8Array) {
		this.#key = key
		this.#buffer = buffer
	}

	getKey(): string {
		return this.#key
	}

	async getBytes(offset: number, length: number): Promise<RangeResponse> {
		const end = Math.min(this.#buffer.byteLength, offset + length)

		return { data: this.#buffer.slice(offset, end).buffer }
	}
}

/**
 * Unified HTTP and local-PMTiles reader for Mailwoman's seven split tilesets,
 * Terrarium terrain PNGs, and gzipped landmark `.glb` models.
 */
export class SceneTilesetReader {
	readonly #origin: string
	readonly #local: boolean
	readonly #names: Record<SplitTilesetKey, string>
	readonly #localArchives = new Map<string, PMTiles | null>()
	readonly #usedLayers = new Set<string>()

	constructor(options?: { readonly tilesOrigin?: string; readonly local?: boolean }) {
		this.#origin = (options?.tilesOrigin ?? PRODUCTION_CONFIG.tileWorkerURL.href).replace(/\/$/u, "")
		this.#local = Boolean(options?.local)
		this.#names = resolveSplitTilesetNames()
	}

	/**
	 * Fetches a raw vector (`.mvt`) or compact building (`.bin`) tile from one split archive.
	 */
	async readSplitTile(
		archive: SplitTilesetKey,
		z: number,
		x: number,
		y: number,
		extension: "mvt" | "bin" = "mvt"
	): Promise<Uint8Array | null> {
		const name = this.#names[archive]

		if (this.#local) {
			const pmtiles = await this.#openLocalArchive(name)

			if (pmtiles) {
				const entry = await pmtiles.getZxy(z, x, y)

				if (entry?.data) {
					this.#usedLayers.add(archive)

					return gunzipIfNeeded(new Uint8Array(entry.data))
				}

				return null
			}
		}

		const url = `${this.#origin}/${name}/${z}/${x}/${y}.${extension}`
		const res = await fetch(url)

		if (res.status === HTTP_NO_CONTENT || res.status === HTTP_NOT_FOUND || !res.ok) return null

		this.#usedLayers.add(archive)

		return gunzipIfNeeded(new Uint8Array(await res.arrayBuffer()))
	}

	/**
	 * Fetches a Terrarium elevation PNG tile from `/terrain/terrarium/{z}/{x}/{y}.png`.
	 */
	async readTerrariumPNG(z: number, x: number, y: number): Promise<Uint8Array | null> {
		const url = `${this.#origin}/terrain/terrarium/${z}/${x}/${y}.png`
		const res = await fetch(url)

		if (res.status === HTTP_NO_CONTENT || res.status === HTTP_NOT_FOUND || !res.ok) return null

		this.#usedLayers.add("terrain")

		return new Uint8Array(await res.arrayBuffer())
	}

	/**
	 * Fetches a landmark `.glb` asset from `/landmarks/*.glb`, transparently gunzipping compressed payloads.
	 */
	async readLandmarkGLB(relativePath: string): Promise<Uint8Array | null> {
		const cleanPath = relativePath.replace(/^\/+/u, "")
		const url = `${this.#origin}/${cleanPath}`
		const res = await fetch(url)

		if (!res.ok) return null

		this.#usedLayers.add("landmarks")

		return gunzipIfNeeded(new Uint8Array(await res.arrayBuffer()))
	}

	/**
	 * Builds the dynamic source attribution list covering every dataset fetched during export.
	 */
	buildAttributions(): SceneAttributionEntry[] {
		const out: SceneAttributionEntry[] = []

		if (this.#usedLayers.has("geography") || this.#usedLayers.has("streets") || this.#usedLayers.has("trees")) {
			out.push({
				layer: "basemap, streets, trees",
				source: "OpenStreetMap",
				license: "ODbL-1.0",
				creditText: "© OpenStreetMap contributors",
			})
		}

		if (this.#usedLayers.has("buildings") || this.#usedLayers.has("buildings3d") || this.#usedLayers.has("districts")) {
			out.push({
				layer: "buildings, districts",
				source: "Overture Maps Foundation",
				license: "ODbL-1.0 / CDLA-Permissive-2.0",
				creditText: "© Overture Maps Foundation",
			})
		}

		if (this.#usedLayers.has("terrain")) {
			out.push({
				layer: "terrain",
				source: "Mapzen / AWS Open Data Terrarium",
				license: "Public Domain / CC-BY-4.0",
				creditText: "Terrain elevation via AWS Open Data Terrarium & SRTM/USGS",
			})
		}

		if (this.#usedLayers.has("geography")) {
			out.push({
				layer: "ocean bathymetry",
				source: "NOAA ETOPO 2022",
				license: "Public Domain",
				creditText: "Bathymetry via NOAA NCEI ETOPO 2022",
			})
		}

		if (this.#usedLayers.has("nature")) {
			out.push({
				layer: "nature landcover & habitat scatter",
				source: "ESA WorldCover 10m",
				license: "CC-BY-4.0",
				creditText: "© ESA WorldCover project",
			})
		}

		if (this.#usedLayers.has("landmarks")) {
			out.push({
				layer: "3D landmarks",
				source: "Mailwoman Structures Register / PLATEAU / Wikimedia",
				license: "Per packages/structures/data/landmarks.json",
				creditText: "3D landmarks per Mailwoman structures register",
			})
		}

		return out
	}

	async #openLocalArchive(name: string): Promise<PMTiles | null> {
		if (this.#localArchives.has(name)) {
			return this.#localArchives.get(name) ?? null
		}

		const candidate = dataRootPath("tiles", `${name}.pmtiles`)

		if (!(await pathExists(candidate))) {
			this.#localArchives.set(name, null)

			return null
		}

		const buffer = await readLocalBuffer(candidate)
		const archive = new PMTiles(new LocalBufferPMTilesSource(String(candidate), buffer))
		this.#localArchives.set(name, archive)

		return archive
	}
}
