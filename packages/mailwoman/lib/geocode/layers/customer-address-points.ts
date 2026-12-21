// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Opens customer-local BYOD address-point databases (`custom-address-points` and `os-addressbase`)
 *   selected in the data root's active catalog.
 *
 *   Each selected database is checked against `MAILWOMAN_DATA_POLICY` before attaching,
 *   so customer private layers remain isolated from share-alike refusals and from OpenStreetMap layers.
 */

import { isDirectory, pathExists } from "@mailwoman/core/fs/readers/stat"
import {
	type ArtifactManifest,
	BuildRecipeName,
	type LayerManifest,
	LayerManifestState,
	probeLayerManifest,
	ServingRole,
	type layerschemadatabase,
} from "@mailwoman/core/layers"
import type { RegionDatabaseProvider, RegionDatabases, RegionLayerDatabase } from "@mailwoman/core/resolver"
import { parseDataPolicy } from "@mailwoman/license/refusals"
import {
	AddressPointSqliteLookup,
	isAddressLayerLookupDatabase,
	openAddressLayerLookup,
} from "@mailwoman/resolver-wof-sqlite"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath, resolvePathBuilder, type PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { $public } from "#env"

const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/u

/**
 * Whether an installed address-point artifact was built by one of the customer-local
 * BYOD recipes (`custom-address-points` or `os-addressbase`).
 */
export function isCustomerBuiltArtifact(manifest: ArtifactManifest): boolean {
	return manifest.recipe === BuildRecipeName.CustomAddressPoints || manifest.recipe === BuildRecipeName.OSAddressBase
}

type CustomerLayerAdmission = (manifest: LayerManifest, path: string) => void

/**
 * Opens and caches customer-local BYOD address-point lookups selected in `active.json`.
 *
 * Use {@link CustomerAddressPointDatabaseProvider.create} or {@link openCustomerAddressPointDatabases},
 * because `for` answers only from the paths `warm` verified on disk.
 *
 * @public
 */
export class CustomerAddressPointDatabaseProvider implements RegionDatabaseProvider<string, RegionDatabases> {
	readonly #dataRoot: PathBuilderLike
	readonly #catalog: LayerCatalog | undefined
	readonly #admit: CustomerLayerAdmission | undefined
	readonly #selected = new Map<string, string>()
	readonly #cache = new Map<string, RegionDatabases>()
	#warmPromise?: Promise<void>

	constructor(dataRoot: PathBuilderLike, options: { catalog?: LayerCatalog; admit?: CustomerLayerAdmission } = {}) {
		this.#dataRoot = dataRoot
		this.#catalog = options.catalog
		this.#admit = options.admit
	}

	/**
	 * Constructs a provider and warms its selected-layer map before answering queries.
	 *
	 * @throws When an admission policy refuses a selected customer database or cannot read its manifest.
	 */
	static async create(
		dataRoot: PathBuilderLike,
		options: { catalog?: LayerCatalog; admit?: CustomerLayerAdmission } = {}
	): Promise<CustomerAddressPointDatabaseProvider> {
		const provider = new CustomerAddressPointDatabaseProvider(dataRoot, options)

		await provider.warm()

		return provider
	}

	readonly warm = (): Promise<void> => (this.#warmPromise ??= this.#probe())

	async #probe(): Promise<void> {
		const catalog = this.#catalog ?? (await LayerCatalog.read(this.#dataRoot))
		const countries = new Set<string>()

		for (const entry of catalog.selection?.entries ?? []) {
			if (entry.role === ServingRole.AddressPoints && entry.scope.country && entry.scope.subdivision === null) {
				const lowered = entry.scope.country.toLowerCase()

				if (COUNTRY_CODE_PATTERN.test(lowered)) {
					countries.add(lowered)
				}
			}
		}

		for (const cc of [...countries].toSorted()) {
			const rawSelected = await catalog.firstPath(
				ServingRole.AddressPoints,
				{ country: cc.toUpperCase(), subdivision: null },
				isCustomerBuiltArtifact
			)

			if (!rawSelected || !(await pathExists(rawSelected))) continue

			const selected = (await isDirectory(rawSelected)) ? resolvePath(rawSelected, "lookup.db") : rawSelected

			if (!(await pathExists(selected))) continue

			if (this.#admit) {
				using db = new DatabaseClient<layerschemadatabase>(selected, { readOnly: true })
				const read = await probeLayerManifest(db)

				if (read.state === LayerManifestState.Absent) {
					throw new Error(
						`MAILWOMAN_DATA_POLICY is set, and ${selected} can't be checked against it: ${read.reason}. ` +
							"Rebuild the layer, or update MAILWOMAN_DATA_POLICY."
					)
				}

				this.#admit(read.manifest, selected)
			}

			this.#selected.set(cc, selected)
		}
	}

	/**
	 * Returns the customer rooftop lookup for an ISO 3166-1 alpha-2 country, or `{}`
	 * when no customer-built address-point layer is active for that country.
	 */
	readonly for = (country: string): RegionDatabases => {
		const cc = country.toLowerCase()
		const cached = this.#cache.get(cc)

		if (cached) return cached

		const entry: RegionDatabases = {}
		const path = this.#selected.get(cc)

		if (path) {
			entry.addressPoints = isAddressLayerLookupDatabase(path)
				? openAddressLayerLookup(path, cc)
				: new AddressPointSqliteLookup(path, {
						streetLocale: streetLocaleForCountry(cc),
						localityLevel: "finest",
					})
		}

		this.#cache.set(cc, entry)

		return entry
	}

	/**
	 * The active customer address-point database file `for(country)` reads, for OGC provenance reporting.
	 */
	readonly layerDatabases = (country: string): RegionLayerDatabase[] => {
		const path = this.#selected.get(country.toLowerCase())

		if (!path) return []

		return [{ tier: "addressPoints", path, sourceLocations: {} }]
	};

	[Symbol.dispose](): void {
		for (const entry of this.#cache.values()) {
			;(entry.addressPoints as Disposable | undefined)?.[Symbol.dispose]()
		}

		this.#cache.clear()
	}
}

/**
 * Opens customer-local BYOD address-point databases under `dataRoot`, enforcing `MAILWOMAN_DATA_POLICY`.
 *
 * @param catalog One reading of the active selection, read from `dataRoot` when omitted.
 * @throws When `MAILWOMAN_DATA_POLICY` refuses a database's license or cannot read its manifest.
 */
export async function openCustomerAddressPointDatabases(
	dataRoot: PathBuilderLike,
	catalog?: LayerCatalog
): Promise<CustomerAddressPointDatabaseProvider> {
	const refuse = parseDataPolicy($public.MAILWOMAN_DATA_POLICY)

	return CustomerAddressPointDatabaseProvider.create(resolvePathBuilder(dataRoot), {
		catalog,
		admit: refuse.length ? (manifest, path) => assertLayerObligationsAccepted(manifest, path, refuse) : undefined,
	})
}
