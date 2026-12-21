// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Unified manifest- and catalog-driven national address-point and street-centroid provider.
 *
 *   Discovers national open-register and Overture address-point databases across all countries from:
 *   1. `LayerCatalog` active selection (`ServingRole.AddressPoints` and `ServingRole.StreetCentroids`).
 *   2. Conventional national register directories (`db/ban/` and `db/address-points/`).
 *
 *   Reads `localityLevel`, `countries`, and `sourceLocations` from each artifact's
 *   `layer_manifest` and enforces `MAILWOMAN_DATA_POLICY` before attaching.
 */

import { banDatabaseRoot } from "@mailwoman/ban/paths"
import { banExtractCountryFor } from "@mailwoman/ban/street-locale"
import { sortedGlob } from "@mailwoman/core/fs/readers"
import { isDirectory, pathExists } from "@mailwoman/core/fs/readers/stat"
import {
	LayerManifestState,
	probeLayerManifest,
	ServingRole,
	type LayerManifest,
	type layerschemadatabase,
} from "@mailwoman/core/layers"
import type {
	RegionDatabaseProvider,
	RegionDatabases,
	RegionLayerDatabase,
	SourceLocation,
} from "@mailwoman/core/resolver"
import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { parseDataPolicy } from "@mailwoman/license/refusals"
import {
	AddressPointSqliteLookup,
	isAddressLayerLookupDatabase,
	openAddressLayerLookup,
	StreetCentroidSqliteLookup,
} from "@mailwoman/resolver-wof-sqlite"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { addressPointDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { basename, dirname, resolvePath, resolvePathBuilder, type PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { $public } from "#env"
import { isNationalAddressPointArtifact, isNationalStreetArtifact } from "#geocode/layers/osm"

const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/u
const ADDRESS_POINTS_FILENAME = /^address-points-([a-z]{2})\.db$/u
const KEYED_ADDRESS_POINTS_DIRNAME = /^address-points-([a-z]{2})$/u
const STREET_CENTROIDS_FILENAME = /^street-centroids-([a-z]{2})\.db$/u

type RegisterAdmission = (manifest: LayerManifest, path: string) => void

interface ResolvedRegisterFile {
	path: string
	localityLevel: "place" | "finest"
	sourceLocations: Readonly<Record<string, SourceLocation>>
}

interface ResolvedCountryRegisters {
	addressPoints?: ResolvedRegisterFile
	streetCentroids?: ResolvedRegisterFile
}

function sourceLocationsFromManifest(manifest: LayerManifest | null): Readonly<Record<string, SourceLocation>> {
	if (!manifest?.source || !manifest.sourceURL) return {}

	return {
		[manifest.source]: {
			title: manifest.attribution?.trim() || manifest.source,
			url: manifest.sourceURL,
		},
	}
}

/**
 * Opens and caches national open-register address-point and street-centroid lookups by country.
 *
 * Discovers artifacts dynamically from `LayerCatalog`, `db/ban/`, and `db/address-points/`,
 * reading `localityLevel`, `countries`, and `sourceLocations` from each database's `layer_manifest`.
 *
 * Use {@link NationalRegisterDatabaseProvider.create} or {@link openNationalRegisterDatabases},
 * because `for` answers only from the paths `warm` verified on disk.
 *
 * @public
 */
export class NationalRegisterDatabaseProvider implements RegionDatabaseProvider<string, RegionDatabases> {
	readonly #dataRoot: PathBuilderLike
	readonly #catalog: LayerCatalog | undefined
	readonly #admit: RegisterAdmission | undefined
	readonly #cache = new Map<string, RegionDatabases>()
	readonly #resolved = new Map<string, ResolvedCountryRegisters>()
	readonly #aliases = new Map<string, string>()
	#warmPromise?: Promise<void>

	constructor(dataRoot: PathBuilderLike, options: { catalog?: LayerCatalog; admit?: RegisterAdmission } = {}) {
		this.#dataRoot = dataRoot
		this.#catalog = options.catalog
		this.#admit = options.admit
	}

	/**
	 * Constructs a provider and warms its verified register map before answering queries.
	 *
	 * @throws When an admission policy refuses an on-disk database or cannot read its manifest.
	 */
	static async create(
		dataRoot: PathBuilderLike,
		options: { catalog?: LayerCatalog; admit?: RegisterAdmission } = {}
	): Promise<NationalRegisterDatabaseProvider> {
		const provider = new NationalRegisterDatabaseProvider(dataRoot, options)

		await provider.warm()

		return provider
	}

	readonly warm = (): Promise<void> => (this.#warmPromise ??= this.#probe())

	#record(
		cc: string,
		tier: "addressPoints" | "streetCentroids",
		file: ResolvedRegisterFile,
		coveredCountries: readonly string[] | null
	): void {
		const existing = this.#resolved.get(cc) ?? {}

		if (existing[tier]) return

		existing[tier] = file
		this.#resolved.set(cc, existing)

		if (coveredCountries) {
			for (const covered of coveredCountries) {
				const lowered = covered.toLowerCase()

				if (COUNTRY_CODE_PATTERN.test(lowered) && lowered !== cc && !this.#aliases.has(lowered)) {
					this.#aliases.set(lowered, cc)
				}
			}
		}
	}

	async #verifyDatabase(
		rawPath: string,
		options: { defaultLocalityLevel: "place" | "finest"; requiredTable?: string }
	): Promise<{ file: ResolvedRegisterFile; countries: readonly string[] | null } | null> {
		if (!(await pathExists(rawPath))) return null

		const path = (await isDirectory(rawPath)) ? resolvePath(rawPath, "lookup.db") : rawPath

		if (!(await pathExists(path))) return null

		using db = new DatabaseClient<layerschemadatabase>(path, { readOnly: true })

		if (options.requiredTable && !tableExists(db, options.requiredTable)) {
			return null
		}

		const read = await probeLayerManifest(db)

		if (this.#admit) {
			if (read.state === LayerManifestState.Absent) {
				throw new Error(
					`MAILWOMAN_DATA_POLICY is set, and ${path} can't be checked against it: ${read.reason}. ` +
						"Rebuild the layer, or update MAILWOMAN_DATA_POLICY."
				)
			}

			this.#admit(read.manifest, path)
		}

		const manifest = read.state === LayerManifestState.Present ? read.manifest : null

		return {
			file: {
				path,
				localityLevel: manifest?.localityLevel ?? options.defaultLocalityLevel,
				sourceLocations: sourceLocationsFromManifest(manifest),
			},
			countries: manifest?.countries ?? null,
		}
	}

	async #probe(): Promise<void> {
		const catalog = this.#catalog ?? (await LayerCatalog.read(this.#dataRoot))

		// 1. Active LayerCatalog selections for whole-country address points and street centroids.
		const catalogAddressCountries = new Set<string>()
		const catalogStreetCountries = new Set<string>()

		for (const entry of catalog.selection?.entries ?? []) {
			if (!entry.scope.country || entry.scope.subdivision !== null) continue

			const lowered = entry.scope.country.toLowerCase()

			if (!COUNTRY_CODE_PATTERN.test(lowered)) continue

			if (entry.role === ServingRole.AddressPoints) {
				catalogAddressCountries.add(lowered)
			} else if (entry.role === ServingRole.StreetCentroids) {
				catalogStreetCountries.add(lowered)
			}
		}

		for (const cc of [...catalogAddressCountries].toSorted(compareByScalarValue)) {
			const selected = await catalog.firstPath(
				ServingRole.AddressPoints,
				{ country: cc.toUpperCase(), subdivision: null },
				isNationalAddressPointArtifact
			)

			if (!selected) continue

			const verified = await this.#verifyDatabase(selected, { defaultLocalityLevel: "finest" })

			if (verified) {
				this.#record(cc, "addressPoints", verified.file, verified.countries)
			}
		}

		for (const cc of [...catalogStreetCountries].toSorted(compareByScalarValue)) {
			const selected = await catalog.firstPath(
				ServingRole.StreetCentroids,
				{ country: cc.toUpperCase(), subdivision: null },
				isNationalStreetArtifact
			)

			if (!selected) continue

			// Attach only `street_centroid`-schema extracts here.
			// Full `street`/`street_name` tables belong to `NationalStreetDatabaseProvider`.
			const verified = await this.#verifyDatabase(selected, {
				defaultLocalityLevel: "place",
				requiredTable: "street_centroid",
			})

			if (verified) {
				this.#record(cc, "streetCentroids", verified.file, verified.countries)
			}
		}

		// 2. Conventional national register directory `db/ban/` (keyed `address-points-<cc>/lookup.db`
		// preferred ahead of legacy flat `address-points-<cc>.db`, plus street centroids).
		const banRoot = banDatabaseRoot(this.#dataRoot)

		if (await pathExists(banRoot)) {
			for (const entry of await sortedGlob(banRoot, "address-points-*/lookup.db")) {
				const match = KEYED_ADDRESS_POINTS_DIRNAME.exec(basename(dirname(entry.toString())))

				if (!match?.[1] || this.#resolved.get(match[1])?.addressPoints) continue

				const verified = await this.#verifyDatabase(entry.toString(), { defaultLocalityLevel: "place" })

				if (verified) {
					this.#record(match[1], "addressPoints", verified.file, verified.countries)
				}
			}

			for (const entry of await sortedGlob(banRoot, "address-points-*.db")) {
				const match = ADDRESS_POINTS_FILENAME.exec(basename(entry.toString()))

				if (!match?.[1] || this.#resolved.get(match[1])?.addressPoints) continue

				const verified = await this.#verifyDatabase(entry.toString(), { defaultLocalityLevel: "place" })

				if (verified) {
					this.#record(match[1], "addressPoints", verified.file, verified.countries)
				}
			}

			for (const entry of await sortedGlob(banRoot, "street-centroids-*.db")) {
				const match = STREET_CENTROIDS_FILENAME.exec(basename(entry.toString()))

				if (!match?.[1] || this.#resolved.get(match[1])?.streetCentroids) continue

				const verified = await this.#verifyDatabase(entry.toString(), {
					defaultLocalityLevel: "place",
					requiredTable: "street_centroid",
				})

				if (verified) {
					this.#record(match[1], "streetCentroids", verified.file, verified.countries)
				}
			}
		}

		// 3. Conventional national register / Overture directory `db/address-points/`
		// (keyed `address-points-<cc>/lookup.db` preferred ahead of legacy flat `address-points-<cc>.db`).
		const addressPointsRoot = addressPointDatabaseRoot(this.#dataRoot)

		if (await pathExists(addressPointsRoot)) {
			for (const entry of await sortedGlob(addressPointsRoot, "address-points-*/lookup.db")) {
				const match = KEYED_ADDRESS_POINTS_DIRNAME.exec(basename(dirname(entry.toString())))

				if (!match?.[1] || this.#resolved.get(match[1])?.addressPoints) continue

				const verified = await this.#verifyDatabase(entry.toString(), { defaultLocalityLevel: "finest" })

				if (verified) {
					this.#record(match[1], "addressPoints", verified.file, verified.countries)
				}
			}

			for (const entry of await sortedGlob(addressPointsRoot, "address-points-*.db")) {
				const match = ADDRESS_POINTS_FILENAME.exec(basename(entry.toString()))

				if (!match?.[1] || this.#resolved.get(match[1])?.addressPoints) continue

				const verified = await this.#verifyDatabase(entry.toString(), { defaultLocalityLevel: "finest" })

				if (verified) {
					this.#record(match[1], "addressPoints", verified.file, verified.countries)
				}
			}
		}
	}

	#resolveCountryKey(country: string): string {
		const lowered = country.trim().toLowerCase()

		if (this.#resolved.has(lowered)) return lowered

		const manifestAlias = this.#aliases.get(lowered)

		if (manifestAlias) return manifestAlias

		const banAlias = banExtractCountryFor(lowered)

		if (banAlias && this.#resolved.has(banAlias)) return banAlias

		return lowered
	}

	/**
	 * Returns the rooftop and street-centroid lookups for an ISO 3166-1 alpha-2 country,
	 * or `{}` when no national register database is available for that country.
	 */
	readonly for = (country: string): RegionDatabases => {
		const cc = this.#resolveCountryKey(country)
		const cached = this.#cache.get(cc)

		if (cached) return cached

		const entry: RegionDatabases = {}
		const target = this.#resolved.get(cc)

		if (target) {
			const streetLocale = streetLocaleForCountry(cc)

			if (target.addressPoints) {
				entry.addressPoints = isAddressLayerLookupDatabase(target.addressPoints.path)
					? openAddressLayerLookup(target.addressPoints.path, cc)
					: new AddressPointSqliteLookup(target.addressPoints.path, {
							streetLocale,
							localityLevel: target.addressPoints.localityLevel,
						})
			}

			if (target.streetCentroids) {
				entry.streetCentroids = new StreetCentroidSqliteLookup(target.streetCentroids.path, { streetLocale })
			}
		}

		this.#cache.set(cc, entry)

		return entry
	}

	/**
	 * The address-point and street-centroid files `for(country)` reads, from the record `warm` made.
	 */
	readonly layerDatabases = (country: string): RegionLayerDatabase[] => {
		const cc = this.#resolveCountryKey(country)
		const target = this.#resolved.get(cc)

		if (!target) return []

		const files: RegionLayerDatabase[] = []

		if (target.addressPoints) {
			files.push({
				tier: "addressPoints",
				path: target.addressPoints.path,
				sourceLocations: target.addressPoints.sourceLocations,
			})
		}

		if (target.streetCentroids) {
			files.push({
				tier: "streetCentroids",
				path: target.streetCentroids.path,
				sourceLocations: target.streetCentroids.sourceLocations,
			})
		}

		return files
	};

	[Symbol.dispose](): void {
		for (const entry of this.#cache.values()) {
			;(entry.addressPoints as Disposable | undefined)?.[Symbol.dispose]()
			;(entry.streetCentroids as Disposable | undefined)?.[Symbol.dispose]()
		}

		this.#cache.clear()
	}
}

/**
 * Opens national open-register and Overture databases under `dataRoot`, enforcing `MAILWOMAN_DATA_POLICY`.
 *
 * @param catalog One reading of the active selection, read from `dataRoot` when omitted.
 * @throws When `MAILWOMAN_DATA_POLICY` refuses a database's license or cannot read its manifest.
 */
export async function openNationalRegisterDatabases(
	dataRoot: PathBuilderLike,
	catalog?: LayerCatalog
): Promise<NationalRegisterDatabaseProvider> {
	const refuse = parseDataPolicy($public.MAILWOMAN_DATA_POLICY)

	return NationalRegisterDatabaseProvider.create(resolvePathBuilder(dataRoot), {
		catalog,
		admit: refuse.length ? (manifest, path) => assertLayerObligationsAccepted(manifest, path, refuse) : undefined,
	})
}
