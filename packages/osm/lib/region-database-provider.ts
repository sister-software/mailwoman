// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The OSM rooftop extract provider, the injection point the geocode cascade
 *   consults for the opt-in international precision tier.
 *
 *   Given a data root, it opens the extract the caller's active selection names for a country,
 *   else `osm/address-points-<cc>-<cc>.db`, with the country's street-normalization locale.
 *   Probe-side keying then matches the extract the builder wrote.
 *
 *   The provider caches open country handles in an LRU map capped at 16 files.
 *   Each handle allocates an 8 MiB SQLite page cache (128 MiB maximum across all handles).
 *
 *   When the cap is exceeded, the provider disposes the least recently used handle synchronously.
 *   Wire its bound `for` into `GeocodeDeps.osmExtracts`.
 *
 *   The extracts it opens are OpenStreetMap Derivative Databases under ODbL 1.0,
 *   each built locally by the operator.
 *   `README.md` states the licensing boundary.
 *
 *   A caller that applies a license policy passes `admit`, which sees each extract's manifest
 *   before the provider attaches it and throws to refuse it.
 *   Under that policy an extract without a `layer_manifest` table records no license to check,
 *   so the provider leaves it unattached and lists it in `unreadExtracts`.
 */

import { sortedGlob } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import {
	LayerManifestState,
	probeLayerManifest,
	type LayerManifest,
	type layerschemadatabase,
} from "@mailwoman/core/layers"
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
} from "@mailwoman/resolver-wof-sqlite"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { basename, dirname, type PathBuilder } from "path-ts"

import { osmDatabaseRoot } from "#paths"
import { OSM_SOURCE_LOCATIONS } from "#source"

const OSM_EXTRACT_FILENAME = /^address-points-([a-z]{2})-\1\.db$/u
const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/u

/**
 * The member of {@link RegionDatabases} an OSM extract supplies, narrowed to a disposable
 * lookup so the provider can close both flat and keyed address handles.
 */
export interface OSMExtracts extends Pick<RegionDatabases, "addressPoints"> {
	addressPoints?: AddressPointLookup & Disposable
}

/**
 * Inspects an extract's manifest before the provider attaches it, and throws to refuse the extract.
 *
 * The error propagates out of {@linkcode OSMRegionDatabaseProvider.create}, so a refused
 * extract stops the session that would have read it rather than being skipped.
 * A skipped extract would make its country read as having no OpenStreetMap data.
 */
export type OSMExtractAdmission = (manifest: LayerManifest, path: string) => void

/**
 * An extract on disk that the provider didn't attach because it couldn't read the extract's manifest.
 */
export interface OSMUnreadExtract {
	/**
	 * Lowercase ISO 3166-1 alpha-2 country.
	 */
	country: string
	path: string
	reason: string
}

/**
 * Default maximum number of concurrently open per-country OSM address-point handles.
 *
 * At 8 MiB per handle ({@link DEFAULT_OSM_CACHE_SIZE_KIB}), 16 open handles bound
 * SQLite page cache memory to 128 MiB across all countries.
 */
export const DEFAULT_OSM_MAX_OPEN_FILES = 16

/**
 * Default SQLite page cache size in KiB per open OSM address-point handle (8 MiB).
 */
export const DEFAULT_OSM_CACHE_SIZE_KIB = 8192

/**
 * Options for {@linkcode OSMRegionDatabaseProvider.create}.
 */
export interface OSMRegionDatabaseProviderOptions {
	admit?: OSMExtractAdmission
	/**
	 * Lowercase alpha-2 country to the extract path an installation selected for it.
	 *
	 * A country listed here reads that file in place of its conventional
	 * `address-points-<cc>-<cc>.db`, and every other country reads the conventional path.
	 * The caller reads the selection, because the selection's records belong to
	 * the package that installs data.
	 */
	selected?: ReadonlyMap<string, string>
	/**
	 * Maximum number of concurrently open country handles retained in the LRU cache.
	 *
	 * A new country beyond this limit evicts and synchronously disposes the least recently used handle.
	 * Countries without an on-disk extract do not occupy a slot.
	 *
	 * @defaultValue {@link DEFAULT_OSM_MAX_OPEN_FILES} (16)
	 */
	maxOpenFiles?: number
	/**
	 * SQLite page cache budget in KiB per open country handle (`PRAGMA cache_size = -<KiB>`).
	 *
	 * @defaultValue {@link DEFAULT_OSM_CACHE_SIZE_KIB} (8192 KiB / 8 MiB)
	 */
	cacheSizeKiB?: number
}

/**
 * Opens and caches per-country OSM rooftop lookups behind an LRU handle cap.
 *
 * `for` is synchronous, so on-disk existence is probed asynchronously once instead of per
 * call. {@linkcode warm} awaits `pathExists` for every supported country's extract.
 * It records existing extracts.
 *
 * `for` consults that record.
 * Prefer {@linkcode OSMRegionDatabaseProvider.create}.
 * It constructs the provider and warms it before answering.
 *
 * A provider constructed directly must be warmed before its first `for`,
 * or it answers `{}` for every country.
 */
export class OSMRegionDatabaseProvider implements RegionDatabaseProvider<string, OSMExtracts> {
	readonly #dataRoot: PathBuilder
	/**
	 * Open country handles ordered from least recently used (first) to most recently used (last).
	 */
	readonly #openHandles = new Map<string, AddressPointLookup & Disposable>()
	readonly #maxOpenFiles: number
	readonly #cacheSizeKiB: number
	/**
	 * Resolved extract path per lowercase country code {@linkcode warm} observed on disk,
	 * the synchronous existence source `for` consults.
	 */
	readonly #resolvedPaths = new Map<string, string>()
	readonly #admit: OSMExtractAdmission | undefined
	readonly #selected: ReadonlyMap<string, string>
	readonly #unread: OSMUnreadExtract[] = []
	#warmPromise?: Promise<void>

	constructor(dataRoot: PathBuilder, options: OSMRegionDatabaseProviderOptions = {}) {
		const maxOpenFiles = options.maxOpenFiles ?? DEFAULT_OSM_MAX_OPEN_FILES
		const cacheSizeKiB = options.cacheSizeKiB ?? DEFAULT_OSM_CACHE_SIZE_KIB

		if (!Number.isInteger(maxOpenFiles) || maxOpenFiles < 1) {
			throw new RangeError(`OSMRegionDatabaseProvider maxOpenFiles must be a positive integer, got ${maxOpenFiles}`)
		}

		if (!Number.isInteger(cacheSizeKiB) || cacheSizeKiB < 1) {
			throw new RangeError(`OSMRegionDatabaseProvider cacheSizeKiB must be a positive integer, got ${cacheSizeKiB}`)
		}

		this.#dataRoot = dataRoot
		this.#admit = options.admit
		this.#selected = options.selected ?? new Map()
		this.#maxOpenFiles = maxOpenFiles
		this.#cacheSizeKiB = cacheSizeKiB
	}

	/**
	 * Construct a provider and warm its existence map before answering.
	 *
	 * A caller that constructs directly must {@linkcode warm} before the first `for`.
	 *
	 * @throws The error `options.admit` throws for an extract it refuses.
	 */
	static async create(
		dataRoot: PathBuilder,
		options: OSMRegionDatabaseProviderOptions = {}
	): Promise<OSMRegionDatabaseProvider> {
		const provider = new OSMRegionDatabaseProvider(dataRoot, options)

		await provider.warm()

		return provider
	}

	#candidatePaths(countryCode: string): string[] {
		const selected = this.#selected.get(countryCode)

		if (selected) return [selected]

		const root = osmDatabaseRoot(this.#dataRoot)

		return [
			root("address", countryCode, "lookup.db").toString(),
			root(`address-points-${countryCode}-${countryCode}.db`).toString(),
		]
	}

	/**
	 * Preload extract existence for every country the provider may be asked for.
	 *
	 * Safe to call more than once: the probe promise is cached, so every caller
	 * (and {@linkcode OSMRegionDatabaseProvider.create}) shares one pass.
	 */
	readonly warm = (): Promise<void> => (this.#warmPromise ??= this.#probeExtracts())

	async #probeExtracts(): Promise<void> {
		const countries = new Set<string>()

		for (const cc of this.#selected.keys()) {
			const lowered = cc.toLowerCase()

			if (COUNTRY_CODE_PATTERN.test(lowered)) {
				countries.add(lowered)
			}
		}

		const root = osmDatabaseRoot(this.#dataRoot)

		if (await pathExists(root)) {
			for (const entry of await sortedGlob(root, "address/*/lookup.db")) {
				const cc = basename(dirname(entry.toString())).toLowerCase()

				if (COUNTRY_CODE_PATTERN.test(cc)) {
					countries.add(cc)
				}
			}

			for (const entry of await sortedGlob(root, "address-points-*-*.db")) {
				const match = OSM_EXTRACT_FILENAME.exec(basename(entry.toString()))

				if (match?.[1]) {
					countries.add(match[1])
				}
			}
		}

		for (const cc of [...countries].toSorted()) {
			let path: string | null = null

			for (const candidate of this.#candidatePaths(cc)) {
				if (await pathExists(candidate)) {
					path = candidate

					break
				}
			}

			if (!path) continue

			if (this.#admit) {
				using db = new DatabaseClient<layerschemadatabase>(path, { readOnly: true })
				const read = await probeLayerManifest(db)

				// An extract without a manifest has an unknown license class.
				// A refusal policy can't admit an unknown class.
				if (read.state === LayerManifestState.Absent) {
					this.#unread.push({
						country: cc,
						path,
						reason: `${read.reason}, so its license can't be checked against the refusal policy`,
					})

					continue
				}

				this.#admit(read.manifest, path)
			}

			this.#resolvedPaths.set(cc, path)
		}
	}

	/**
	 * The extracts {@linkcode warm} found on disk and left unattached because it couldn't read their manifest.
	 *
	 * A country listed here answers `{}` from `for`, as a country with no extract does.
	 * A caller reports the list, so the country doesn't read as having no OpenStreetMap data.
	 */
	get unreadExtracts(): readonly OSMUnreadExtract[] {
		return this.#unread
	}

	/**
	 * Number of country handles currently held open in the LRU cache.
	 */
	get openFileCount(): number {
		return this.#openHandles.size
	}

	/**
	 * Resolve the OSM extracts for an ISO-3166 alpha-2 country, or `{}` when none is shipped/registered.
	 *
	 * Synchronous: the on-disk answer comes from the map {@linkcode warm} preloaded,
	 * so no filesystem probe runs per call.
	 * A hit on an already-open country refreshes its LRU position.
	 *
	 * A miss beyond `maxOpenFiles` disposes the least recently used handle synchronously.
	 */
	readonly for = (country: string): OSMExtracts => {
		const cc = country.toLowerCase()
		const cached = this.#openHandles.get(cc)

		if (cached) {
			this.#openHandles.delete(cc)
			this.#openHandles.set(cc, cached)

			return { addressPoints: cached }
		}

		if (!COUNTRY_CODE_PATTERN.test(cc)) return {}

		const path = this.#resolvedPaths.get(cc)

		if (!path) return {}

		if (this.#openHandles.size >= this.#maxOpenFiles) {
			const oldestKey = this.#openHandles.keys().next().value

			if (oldestKey != null) {
				const oldestHandle = this.#openHandles.get(oldestKey)

				this.#openHandles.delete(oldestKey)
				oldestHandle?.[Symbol.dispose]()
			}
		}

		// Keyed address layers (`lookup.db` + sibling `detail.db`) open via `openAddressLayerLookup`.
		// Flat `address_point` extracts store `addr:suburb` before `addr:city`,
		// so a stored locality can be part of a place.
		const lookup = isAddressLayerLookupDatabase(path)
			? openAddressLayerLookup(path, cc)
			: new AddressPointSqliteLookup(path, {
					streetLocale: streetLocaleForCountry(cc),
					localityLevel: "finest",
					cacheSizeKiB: this.#cacheSizeKiB,
				})

		this.#openHandles.set(cc, lookup)

		return { addressPoints: lookup }
	}

	/**
	 * The address-point file `for(country)` reads, from the record `warm` made.
	 */
	readonly layerDatabases = (country: string): RegionLayerDatabase[] => {
		const cc = country.toLowerCase()

		if (!COUNTRY_CODE_PATTERN.test(cc)) return []

		const path = this.#resolvedPaths.get(cc)

		return path ? [{ tier: "addressPoints", path, sourceLocations: OSM_SOURCE_LOCATIONS }] : []
	};

	[Symbol.dispose](): void {
		for (const lookup of this.#openHandles.values()) {
			lookup[Symbol.dispose]()
		}

		this.#openHandles.clear()
	}
}
