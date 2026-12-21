// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The BAN rooftop extract provider the geocode cascade consults for the national
 *   open-register precision tier, ahead of the community OSM tier.
 *   The registry is deliberately FR-only today.
 */

import { isDirectory, pathExists } from "@mailwoman/core/fs/readers/stat"
import type {
	AddressPointLookup,
	RegionDatabaseProvider,
	RegionDatabases,
	RegionLayerDatabase,
} from "@mailwoman/core/resolver"
import {
	AddressPointSqliteLookup,
	isAddressLayerLookupDatabase,
	openAddressLayerLookup,
	StreetCentroidSqliteLookup,
} from "@mailwoman/resolver-wof-sqlite"
import { resolvePath, type PathBuilder } from "path-ts"

import { banDatabaseRoot } from "#paths"
import { BAN_SOURCE_LOCATIONS } from "#source"
import { banExtractCountryFor, streetLocaleForBANCountry, supportedBANCountries } from "#street-locale"

/**
 * The members of {@link RegionDatabases} a BAN extract supplies.
 *
 * Each handle is disposable so the provider can close both keyed and legacy flat databases.
 */
export interface BANExtracts extends Pick<RegionDatabases, "addressPoints" | "streetCentroids"> {
	addressPoints?: AddressPointLookup & Disposable
	/**
	 * The derived street-centroid tier, a `group BY street` roll-up for a street-only query.
	 */
	streetCentroids?: StreetCentroidSqliteLookup
}

/**
 * Opens and caches BAN rooftop lookups per country.
 * Call `warm` before the first `for`.
 */
/**
 * Extract paths chosen outside the provider, such as by an installation's active
 * selection, keyed by lowercase country code.
 *
 * A country listed here reads that file in place of its conventional path.
 */
export interface BANSelectedPaths {
	addressPoints?: ReadonlyMap<string, string>
	streetCentroids?: ReadonlyMap<string, string>
}

export class BANRegionDatabaseProvider implements RegionDatabaseProvider<string, BANExtracts> {
	readonly #dataRoot: PathBuilder
	readonly #selected: BANSelectedPaths
	readonly #cache = new Map<string, BANExtracts>()
	/**
	 * Resolved address-point path per country code {@linkcode warm} observed on disk,
	 * preferring keyed `address-points-<cc>/lookup.db` ahead of legacy `address-points-<cc>.db`.
	 */
	readonly #addressPointPaths = new Map<string, string>()
	/**
	 * Street-centroid extract paths {@linkcode warm} observed on disk.
	 */
	readonly #onDisk = new Set<string>()
	#warmPromise?: Promise<void>

	constructor(dataRoot: PathBuilder, selected: BANSelectedPaths = {}) {
		this.#dataRoot = dataRoot
		this.#selected = selected
	}

	/**
	 * Construct a provider and warm its existence map before answering.
	 *
	 * @param selected Paths chosen for some countries, read in place of their conventional paths.
	 */
	static async create(dataRoot: PathBuilder, selected: BANSelectedPaths = {}): Promise<BANRegionDatabaseProvider> {
		const provider = new BANRegionDatabaseProvider(dataRoot, selected)

		await provider.warm()

		return provider
	}

	#addressPointsCandidates(countryCode: string): string[] {
		const selected = this.#selected.addressPoints?.get(countryCode)

		if (selected) return [selected]

		const root = banDatabaseRoot(this.#dataRoot)

		return [
			root(`address-points-${countryCode}`, "lookup.db").toString(),
			root(`address-points-${countryCode}.db`).toString(),
		]
	}

	#streetCentroidPath(countryCode: string): PathBuilder | string {
		return (
			this.#selected.streetCentroids?.get(countryCode) ??
			banDatabaseRoot(this.#dataRoot)(`street-centroids-${countryCode}.db`)
		)
	}

	/**
	 * Preload extract existence for every country the provider may be asked for,
	 * caching the probe so every caller shares one pass.
	 */
	readonly warm = (): Promise<void> => (this.#warmPromise ??= this.#probeExtracts())

	async #probeExtracts(): Promise<void> {
		for (const cc of supportedBANCountries()) {
			for (const candidate of this.#addressPointsCandidates(cc)) {
				if (!(await pathExists(candidate))) continue

				const resolved = (await isDirectory(candidate)) ? resolvePath(candidate, "lookup.db") : candidate

				if (await pathExists(resolved)) {
					this.#addressPointPaths.set(cc, resolved)

					break
				}
			}

			const streetPath = this.#streetCentroidPath(cc)

			if (await pathExists(streetPath)) {
				this.#onDisk.add(streetPath.toString())
			}
		}
	}

	/**
	 * Resolve the BAN extracts for an ISO-3166 alpha-2 country from the map {@linkcode warm}
	 * preloaded, answering `{}` when none is registered.
	 *
	 * The five French overseas departments (`GP`, `MQ`, `GF`, `RE`, `YT`) share the `fr` extract handle.
	 */
	readonly for = (country: string): BANExtracts => {
		const cc = banExtractCountryFor(country)

		if (!cc) return {}

		const cached = this.#cache.get(cc)

		if (cached) return cached

		const entry: BANExtracts = {}

		// Street-key generation requires a registered street locale and an on-disk extract.
		const locale = streetLocaleForBANCountry(cc)
		const path = this.#addressPointPaths.get(cc)

		if (path) {
			entry.addressPoints = isAddressLayerLookupDatabase(path)
				? openAddressLayerLookup(path, cc)
				: new AddressPointSqliteLookup(path, { streetLocale: locale })
		}

		// The derived street tier is additive and opens only when its artifact is on disk.
		const streetPath = this.#streetCentroidPath(cc).toString()

		if (this.#onDisk.has(streetPath)) {
			entry.streetCentroids = new StreetCentroidSqliteLookup(streetPath, { streetLocale: locale })
		}

		this.#cache.set(cc, entry)

		return entry
	}

	/**
	 * The address-point and street-centroid files `for(country)` reads, from the record `warm` made.
	 */
	readonly layerDatabases = (country: string): RegionLayerDatabase[] => {
		const cc = banExtractCountryFor(country)

		if (!cc) return []

		const files: RegionLayerDatabase[] = []
		const points = this.#addressPointPaths.get(cc)
		const streets = this.#streetCentroidPath(cc).toString()

		if (points) {
			files.push({ tier: "addressPoints", path: points, sourceLocations: BAN_SOURCE_LOCATIONS })
		}

		if (this.#onDisk.has(streets)) {
			files.push({ tier: "streetCentroids", path: streets, sourceLocations: BAN_SOURCE_LOCATIONS })
		}

		return files
	}

	public [Symbol.dispose](): void {
		for (const entry of this.#cache.values()) {
			entry.addressPoints?.[Symbol.dispose]()
			entry.streetCentroids?.[Symbol.dispose]()
		}

		this.#cache.clear()
	}
}
