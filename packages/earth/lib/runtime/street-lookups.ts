// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The street tier's manifest-driven address-layer lookups, opened by byte ranges through the shared
 *   `AddressKeyPointLookup`, with lazy `detail.db` and manifest-driven range interpolation fallback.
 */

import {
	fetchAddressLayerIndex,
	fetchAddressLayerManifestByPath,
	fetchInterpolationIndex,
	fetchInterpolationManifestByPath,
} from "@mailwoman/browser-runtime/manifest"
import { addressLayerFileURL, interpolationFileURL } from "@mailwoman/browser-runtime/resources"
import { allKeyed } from "@mailwoman/core/async/promises"
import { walkNodes } from "@mailwoman/core/decoder"
import type { AddressPointLookup } from "@mailwoman/core/resolver"
import {
	type AddressLayerManifestLike,
	type AddressLayerRegionEntry,
	subdivisionFromRegionName,
} from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import type { CountryLayerIndex } from "@mailwoman/resolver-wof-sqlite/country-index"
import {
	type InterpolationLayerManifest,
	selectInterpolationLayerRegion,
} from "@mailwoman/resolver-wof-sqlite/labels/street/interpolation/manifest"
import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import type { HTTPVFSInterpolator } from "@mailwoman/resolver-wof-wasm/httpvfs/street"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"

/**
 * One region's street lookups, opened together from its address-layer manifest entry.
 *
 * `detail.db` and any country interpolation extract open lazily on first need
 * so single-hit rooftop queries issue range reads only against `lookup.db`.
 */
export interface StreetLookups {
	situs: AddressPointLookup
	interp: Pick<HTTPVFSInterpolator, "find"> | null
	/**
	 * Ends the range workers behind every database this region opened.
	 */
	close(): void
}

/**
 * The count of street regions Earth holds open at once.
 *
 * Each region keeps one range-database handle for `lookup.db`, plus optional lazy
 * handles for `detail.db` and `interp.db` when needed.
 */
export const OPEN_STREET_EXTRACT_LIMIT = 2

let addressIndexPromise: Promise<CountryLayerIndex | null> | null = null
let interpolationIndexPromise: Promise<CountryLayerIndex | null> | null = null
const manifestCache = new Map<string, Promise<AddressLayerManifestLike | null>>()
const interpolationManifestCache = new Map<string, Promise<InterpolationLayerManifest | null>>()

function loadAddressLayerIndex(): Promise<CountryLayerIndex | null> {
	addressIndexPromise ??= fetchAddressLayerIndex().catch((error: unknown) => {
		console.warn("[mailwoman earth] address-layer catalog unavailable", error)

		addressIndexPromise = null

		return null
	})

	return addressIndexPromise
}

function loadInterpolationIndex(): Promise<CountryLayerIndex | null> {
	interpolationIndexPromise ??= fetchInterpolationIndex().catch((error: unknown) => {
		console.warn("[mailwoman earth] interpolation catalog unavailable", error)

		interpolationIndexPromise = null

		return null
	})

	return interpolationIndexPromise
}

/**
 * Loads and caches a country's address-layer manifest discovered through `addresses/index.json`.
 *
 * Returns `null` when `addresses/index.json` is absent, omits `country`, or cannot be read.
 */
export async function loadAddressLayerManifest(country: string): Promise<AddressLayerManifestLike | null> {
	const cc = country.trim().toUpperCase()
	const index = await loadAddressLayerIndex()
	const entry = index?.countries[cc]

	if (!entry) return null

	const key = `${cc}:${entry.version}`
	const existing = manifestCache.get(key)

	if (existing) return existing

	const loaded = fetchAddressLayerManifestByPath(entry.manifest).catch((error: unknown) => {
		console.warn(`[mailwoman earth] address-layer manifest for ${cc} unavailable`, error)

		manifestCache.delete(key)

		return null
	})

	manifestCache.set(key, loaded)

	return loaded
}

async function loadInterpolationLayerManifest(country: string): Promise<InterpolationLayerManifest | null> {
	const cc = country.trim().toUpperCase()
	const index = await loadInterpolationIndex()
	const entry = index?.countries[cc]

	if (!entry) return null

	const key = `${cc}:${entry.version}`
	const existing = interpolationManifestCache.get(key)

	if (existing) return existing

	const loaded = fetchInterpolationManifestByPath(entry.manifest).catch((error: unknown) => {
		console.warn(`[mailwoman earth] interpolation manifest for ${cc} unavailable`, error)

		interpolationManifestCache.delete(key)

		return null
	})

	interpolationManifestCache.set(key, loaded)

	return loaded
}

function regionCenter(region: AddressLayerRegionEntry): { lat: number; lon: number } | null {
	if (!region.bbox) return null

	return {
		lat: (region.bbox.minLat + region.bbox.maxLat) / 2,
		lon: (region.bbox.minLon + region.bbox.maxLon) / 2,
	}
}

/**
 * Opens the manifest-listed `lookup.db` for `region` through the shared `AddressKeyPointLookup`,
 * opening `detail.db` and any manifest-listed interpolation extract lazily only when a lookup needs them.
 */
export async function openStreetLookups(
	country: string,
	region: AddressLayerRegionEntry,
	sqliteRuntimeBaseURL: string
): Promise<StreetLookups> {
	const {
		database: { openEarthRangeDatabase: openRangeDatabase },
		keys: { AddressKeyPointLookup },
		street: { HTTPVFSInterpolator },
	} = await allKeyed({
		database: import("#runtime/range-database"),
		keys: import("@mailwoman/resolver-wof-sqlite/address/keys/point-lookup"),
		street: import("@mailwoman/resolver-wof-wasm/httpvfs/street"),
	})

	const lookupDB = await openRangeDatabase(addressLayerFileURL(region.lookup.path), sqliteRuntimeBaseURL)
	let closed = false
	let detailDB: RangeDatabase | null = null
	let interpDB: RangeDatabase | null = null
	let interpPromise: Promise<HTTPVFSInterpolator | null> | null = null

	const openDetail = region.detail?.path
		? async (): Promise<RangeDatabase | null> => {
				if (closed) return null

				if (detailDB) return detailDB

				try {
					const db = await openRangeDatabase(addressLayerFileURL(region.detail!.path), sqliteRuntimeBaseURL)

					if (closed) {
						db.close?.()

						return null
					}

					detailDB = db

					return db
				} catch (error) {
					console.warn(`[mailwoman earth] detail.db for ${region.region} unavailable`, error)

					return null
				}
			}
		: null

	const situs = new AddressKeyPointLookup(lookupDB, {
		country,
		detail: openDetail,
	})

	const interp: Pick<HTTPVFSInterpolator, "find"> = {
		async find(query) {
			if (closed) return null

			interpPromise ??= (async () => {
				const interpManifest = await loadInterpolationLayerManifest(country)

				if (!interpManifest || closed) return null

				const interpRegion = selectInterpolationLayerRegion(interpManifest, {
					subdivision: region.subdivision,
					point: regionCenter(region),
				})

				if (!interpRegion || closed) return null

				const db = await openRangeDatabase(interpolationFileURL(interpRegion.file.path), sqliteRuntimeBaseURL)

				if (closed) {
					db.close?.()

					return null
				}

				interpDB = db

				return new HTTPVFSInterpolator(db, {
					source: interpManifest.source,
					release: interpManifest.release,
				})
			})().catch((error: unknown) => {
				console.warn(`[mailwoman earth] interpolation extract for ${region.region} unavailable`, error)

				return null
			})

			const loaded = await interpPromise

			return loaded ? loaded.find(query) : null
		},
	}

	return {
		situs,
		interp,
		close: () => {
			closed = true
			lookupDB.close?.()
			detailDB?.close?.()
			interpDB?.close?.()
		},
	}
}

/**
 * Collects written and resolved canonical locality names from `resolvedRoots`,
 * deduplicated case-insensitively so aliases such as `nyc` also probe `New York`.
 */
export function localityNamesOfTree(resolvedRoots: readonly AddressNode[]): string[] {
	const localities: string[] = []
	const seen = new Set<string>()

	for (const node of walkNodes([...resolvedRoots])) {
		if (node.tag !== "dependent_locality" && node.tag !== "locality") continue

		for (const candidate of [
			String(node.value ?? "").trim(),
			typeof node.metadata?.["resolver_name"] === "string" ? node.metadata["resolver_name"].trim() : "",
		]) {
			if (!candidate) continue

			const key = candidate.toLowerCase()

			if (!seen.has(key)) {
				seen.add(key)
				localities.push(candidate)
			}
		}
	}

	return localities
}

/**
 * Resolves an ISO 3166-2 subdivision from a resolved place's region ancestor
 * when the address omits an explicit region token.
 */
export async function ancestorSubdivisionOfPlaces(
	wofLookup: unknown,
	country: string | null,
	places: ReadonlyArray<{ id: number }>
): Promise<string | null> {
	const regionLookup = wofLookup as { regionNameForPlace?: (sprID: number) => Promise<string | null> }

	if (!country || !places.length || typeof regionLookup.regionNameForPlace !== "function") return null

	for (const place of places) {
		const regionName = await regionLookup.regionNameForPlace(place.id).catch(() => null)

		if (!regionName) continue

		const derived = subdivisionFromRegionName(country, regionName)

		if (derived) return derived
	}

	return null
}
