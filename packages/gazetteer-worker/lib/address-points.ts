// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Manifest-driven address-point reader for the gazetteer Worker, running the shared
 *   `AddressKeyPointLookup` over `R2Database` so Cloudflare Workers answer identically
 *   to Node (`DatabaseClient`) and Earth (`RangeDatabase`).
 */

import type { R2Bucket } from "@cloudflare/workers-types"
import type { AddressPointHit, AddressPointLookup } from "@mailwoman/core/resolver"
import { AddressKeyPointLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/point-lookup"
import {
	type AddressLayerManifestLike,
	type AddressLayerRegionEntry,
	parseAddressLayerManifest,
	selectAddressLayerRegion,
} from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import { addressLayerVersionForCountry } from "mailwoman/browser-runtime/resources"

import { openR2Database, R2ObjectAbsentError, type R2DatabaseOptions } from "#r2-database"

/**
 * One address-point lookup request sent to the gazetteer Worker over RPC.
 */
export type AddressPointWorkerQuery = Parameters<AddressPointLookup["find"]>[0] & {
	/**
	 * ISO 3166-1 alpha-2 country code whose address-layer manifest is consulted.
	 */
	country: string
	/**
	 * Optional ISO 3166-2 subdivision code (such as `US-WI`) used to select the manifest region.
	 */
	subdivision?: string | null
}

/**
 * Bucket-relative key of a country's address-layer manifest in `PUBLIC_BUCKET`.
 */
export function addressLayerManifestKey(country: string, version: string): string {
	return `mailwoman/addresses/${country.trim().toLowerCase()}/${version}/manifest.json`
}

/**
 * Bucket-relative key of a manifest-listed address-layer database in `PUBLIC_BUCKET`.
 */
export function addressLayerObjectKey(relativePath: string): string {
	return `mailwoman/${relativePath.replace(/^\/+/u, "")}`
}

const DEFAULT_MAX_OPEN_REGIONS = 2

/**
 * Reads per-country address-layer manifests and keyed `lookup.db` / `detail.db` files from
 * R2 behind a small bounded LRU so Worker isolate RAM stays within the 128 MiB limit.
 */
export class R2AddressPointReader {
	readonly #bucket: R2Bucket
	readonly #databaseOptions: R2DatabaseOptions
	readonly #maxOpenRegions: number
	readonly #manifests = new Map<string, Promise<AddressLayerManifestLike | null>>()
	readonly #regions = new Map<string, Promise<AddressKeyPointLookup | null>>()

	constructor(bucket: R2Bucket, options: { databaseOptions?: R2DatabaseOptions; maxOpenRegions?: number } = {}) {
		this.#bucket = bucket
		this.#databaseOptions = options.databaseOptions ?? { maxChunks: 64 }
		this.#maxOpenRegions = options.maxOpenRegions ?? DEFAULT_MAX_OPEN_REGIONS
	}

	async #readManifest(country: string): Promise<AddressLayerManifestLike | null> {
		const cc = country.trim().toUpperCase()
		const version = addressLayerVersionForCountry(cc)

		if (!version) return null

		const cacheKey = `${cc}:${version}`
		const cached = this.#manifests.get(cacheKey)

		if (cached) return cached

		const loaded = (async () => {
			const object = await this.#bucket.get(addressLayerManifestKey(cc, version))

			if (!object) return null

			return parseAddressLayerManifest(await object.json())
		})().catch((error: unknown) => {
			this.#manifests.delete(cacheKey)
			throw error
		})

		this.#manifests.set(cacheKey, loaded)

		return loaded
	}

	async #openRegion(country: string, region: AddressLayerRegionEntry): Promise<AddressKeyPointLookup | null> {
		const key = region.lookup.path
		const cached = this.#regions.get(key)

		if (cached) {
			this.#regions.delete(key)
			this.#regions.set(key, cached)

			return cached
		}

		const opened = (async () => {
			try {
				const lookupDB = await openR2Database(
					this.#bucket,
					addressLayerObjectKey(region.lookup.path),
					this.#databaseOptions
				)

				const detail = region.detail?.path
					? async () => {
							try {
								return await openR2Database(
									this.#bucket,
									addressLayerObjectKey(region.detail!.path),
									this.#databaseOptions
								)
							} catch (error) {
								if (error instanceof R2ObjectAbsentError) return null

								throw error
							}
						}
					: null

				return new AddressKeyPointLookup(lookupDB, { country, detail })
			} catch (error) {
				if (error instanceof R2ObjectAbsentError) return null

				throw error
			}
		})().catch((error: unknown) => {
			this.#regions.delete(key)
			throw error
		})

		this.#regions.set(key, opened)

		if (this.#regions.size > this.#maxOpenRegions) {
			const oldest = this.#regions.keys().next().value

			if (typeof oldest === "string") {
				this.#regions.delete(oldest)
			}
		}

		return opened
	}

	async find(query: AddressPointWorkerQuery): Promise<AddressPointHit | null> {
		const manifest = await this.#readManifest(query.country)

		if (!manifest) return null

		const point =
			query.near ??
			(query.bbox
				? {
						lat: (query.bbox.minLat + query.bbox.maxLat) / 2,
						lon: (query.bbox.minLon + query.bbox.maxLon) / 2,
					}
				: null)

		const region = selectAddressLayerRegion(manifest, { subdivision: query.subdivision, point })

		if (!region) return null

		const lookup = await this.#openRegion(manifest.country, region)

		return lookup ? lookup.find(query) : null
	}
}
