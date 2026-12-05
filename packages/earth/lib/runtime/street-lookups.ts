// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The street tier's manifest-driven address-layer lookups, opened by byte ranges through the
 *   shared `AddressKeyPointLookup`, with lazy `detail.db` and optional TIGER interpolation fallback.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import type { AddressPointLookup } from "@mailwoman/core/resolver"
import type {
	AddressLayerManifestLike,
	AddressLayerRegionEntry,
} from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import type { HTTPVFSInterpolator } from "@mailwoman/resolver-wof-wasm/httpvfs/street"
import { fetchAddressLayerManifest } from "mailwoman/browser-runtime/manifest"
import {
	addressLayerFileURL,
	addressLayerVersionForCountry,
	streetExtractURL,
} from "mailwoman/browser-runtime/resources"

/**
 * One region's street lookups, opened together from its address-layer manifest entry.
 *
 * `detail.db` and `interp.db` open lazily on first need so single-hit rooftop
 * queries issue range reads only against `lookup.db`.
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

const manifestCache = new Map<string, Promise<AddressLayerManifestLike | null>>()

/**
 * Loads and caches a country's address-layer manifest (`addresses/<cc>/<version>/manifest.json`).
 *
 * Returns `null` when no address-layer version is pinned for `country` or when the manifest cannot be read.
 */
export function loadAddressLayerManifest(country: string): Promise<AddressLayerManifestLike | null> {
	const cc = country.trim().toUpperCase()
	const version = addressLayerVersionForCountry(cc)

	if (!version) return Promise.resolve(null)

	const key = `${cc}:${version}`
	const existing = manifestCache.get(key)

	if (existing) return existing

	const loaded = fetchAddressLayerManifest(cc, version).catch((error: unknown) => {
		console.warn(`[mailwoman earth] address-layer manifest for ${cc} unavailable`, error)

		manifestCache.delete(key)

		return null
	})

	manifestCache.set(key, loaded)

	return loaded
}

function usInterpolationSlug(country: string, region: AddressLayerRegionEntry): string | null {
	// country-branch: TIGER range interpolation extracts exist only for United States
	// subdivisions until the interpolation layer is rekeyed.
	if (country.trim().toUpperCase() !== "US") return null

	const match = /^US-([A-Z]{2})$/iu.exec(region.subdivision ?? "")

	return match?.[1]?.toLowerCase() ?? null
}

/**
 * Opens the manifest-listed `lookup.db` for `region` through the shared `AddressKeyPointLookup`,
 * opening `detail.db` and TIGER `interp.db` lazily only when a lookup needs them.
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

	const interpSlug = usInterpolationSlug(country, region)

	const interp: Pick<HTTPVFSInterpolator, "find"> | null = interpSlug
		? {
				async find(query) {
					if (closed) return null

					interpPromise ??= openRangeDatabase(streetExtractURL(interpSlug, "interp"), sqliteRuntimeBaseURL)
						.then((db) => {
							if (closed) {
								db.close?.()

								return null
							}

							interpDB = db

							return new HTTPVFSInterpolator(db)
						})
						.catch((error: unknown) => {
							console.warn(`[mailwoman earth] interpolation extract for ${interpSlug} unavailable`, error)

							return null
						})

					const loaded = await interpPromise

					return loaded ? loaded.find(query) : null
				},
			}
		: null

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
