// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Opens national open-register address-point databases stored under `<data-root>/db/address-points/`,
 *   such as Australia's Geoscape G-NAF (`address-points-au.db`), outside the OpenStreetMap directory.
 *
 *   Each registered country's database is checked against `MAILWOMAN_REFUSE_OBLIGATIONS`
 *   before attaching, so an installation that refuses share-alike terms still serves
 *   permissive registers and still stops if a share-alike artifact sits at a register path.
 */

import { pathExists } from "@mailwoman/core/fs/readers/stat"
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
import { GNAF_SOURCE_LOCATIONS } from "@mailwoman/corpus/au/adapters/gnaf/source"
import { parseObligationRefusals } from "@mailwoman/license/refusals"
import { AddressPointSqliteLookup } from "@mailwoman/resolver-wof-sqlite"
import { createStreetLocaleRegistry } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePathBuilder, type PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { $public } from "#env"
import { nationalAddressPointsPath } from "#geocode/layers/national-overture"
import { isNationalAddressPointArtifact } from "#geocode/layers/osm"

/**
 * The countries with a national open-register address-point database under
 * `db/address-points/`, in ISO 3166-1 alpha-2.
 */
// country-branch: the list records which non-Overture national registers live under `db/address-points/`.
// A read of the layer catalog's national address-point artifacts would replace it.
const NATIONAL_REGISTER_COUNTRIES = ["au"] as const

type NationalRegisterCountry = (typeof NATIONAL_REGISTER_COUNTRIES)[number]

const registry = createStreetLocaleRegistry(
	NATIONAL_REGISTER_COUNTRIES,
	"Build its national register address-point database and add it to NATIONAL_REGISTER_COUNTRIES in registers.ts."
)

const REGISTER_SOURCE_LOCATIONS: Readonly<Record<NationalRegisterCountry, Readonly<Record<string, SourceLocation>>>> = {
	au: GNAF_SOURCE_LOCATIONS,
}

type RegisterAdmission = (manifest: LayerManifest, path: string) => void

/**
 * Opens and caches national open-register address-point lookups by country.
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
	readonly #onDisk = new Set<string>()
	readonly #selected = new Map<string, string>()
	#warmPromise?: Promise<void>

	constructor(dataRoot: PathBuilderLike, options: { catalog?: LayerCatalog; admit?: RegisterAdmission } = {}) {
		this.#dataRoot = dataRoot
		this.#catalog = options.catalog
		this.#admit = options.admit
	}

	/**
	 * Constructs a provider and warms its on-disk map before answering queries.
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

	#path(cc: string): string {
		return this.#selected.get(cc) ?? nationalAddressPointsPath(this.#dataRoot, cc)
	}

	async #probe(): Promise<void> {
		const catalog = this.#catalog ?? (await LayerCatalog.read(this.#dataRoot))

		for (const cc of registry.supported()) {
			const selected = await catalog.firstPath(
				ServingRole.AddressPoints,
				{ country: cc.toUpperCase(), subdivision: null },
				isNationalAddressPointArtifact
			)

			if (selected) {
				this.#selected.set(cc, selected)
			}

			const path = this.#path(cc)

			if (!(await pathExists(path))) continue

			if (this.#admit) {
				using db = new DatabaseClient<layerschemadatabase>(path, { readOnly: true })
				const read = await probeLayerManifest(db)

				if (read.state === LayerManifestState.Absent) {
					throw new Error(
						`MAILWOMAN_REFUSE_OBLIGATIONS is set, and ${path} can't be checked against it: ${read.reason}. ` +
							"Rebuild the layer, or unset MAILWOMAN_REFUSE_OBLIGATIONS."
					)
				}

				this.#admit(read.manifest, path)
			}

			this.#onDisk.add(path)
		}
	}

	/**
	 * Returns the rooftop lookup for an ISO 3166-1 alpha-2 country, or `{}`
	 * when the country is unsupported or its database isn't on disk.
	 */
	readonly for = (country: string): RegionDatabases => {
		const cc = country.toLowerCase()
		const cached = this.#cache.get(cc)

		if (cached) return cached

		const entry: RegionDatabases = {}

		if (registry.supported().includes(cc)) {
			const path = this.#path(cc)

			if (this.#onDisk.has(path)) {
				// G-NAF stores suburb-level locality names in `locality_norm`, which can be a part of
				// the broader city an address line gives (for example `city` under `Canberra ACT 2601`).
				entry.addressPoints = new AddressPointSqliteLookup(path, {
					streetLocale: registry.localeFor(cc),
					localityLevel: "finest",
				})
			}
		}

		this.#cache.set(cc, entry)

		return entry
	}

	/**
	 * The address-point file `for(country)` reads, from the record `warm` made.
	 */
	readonly layerDatabases = (country: string): RegionLayerDatabase[] => {
		const cc = country.toLowerCase()

		if (!registry.supported().includes(cc)) return []

		const path = this.#path(cc)

		if (!this.#onDisk.has(path)) return []

		const sourceLocations = REGISTER_SOURCE_LOCATIONS[cc as NationalRegisterCountry] ?? {}

		return [{ tier: "addressPoints", path, sourceLocations }]
	};

	[Symbol.dispose](): void {
		for (const entry of this.#cache.values()) {
			;(entry.addressPoints as Disposable | undefined)?.[Symbol.dispose]()
		}

		this.#cache.clear()
	}
}

/**
 * Opens the national open-register address-point databases under `dataRoot`, enforcing
 * `MAILWOMAN_REFUSE_OBLIGATIONS` against each database's recorded `layer_manifest`.
 *
 * @param catalog One reading of the active selection, read from `dataRoot` when omitted.
 * @throws When `MAILWOMAN_REFUSE_OBLIGATIONS` refuses a database's recorded license
 * or cannot read its manifest.
 */
export async function openNationalRegisterDatabases(
	dataRoot: PathBuilderLike,
	catalog?: LayerCatalog
): Promise<NationalRegisterDatabaseProvider> {
	const refuse = parseObligationRefusals([$public.MAILWOMAN_REFUSE_OBLIGATIONS ?? ""])

	return NationalRegisterDatabaseProvider.create(resolvePathBuilder(dataRoot), {
		catalog,
		admit: refuse.length ? (manifest, path) => assertLayerObligationsAccepted(manifest, path, refuse) : undefined,
	})
}
