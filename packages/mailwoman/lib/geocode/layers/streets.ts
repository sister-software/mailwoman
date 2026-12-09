// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Opens permissive national street-table databases such as OS Open Roads (`streets-gb-os-open-roads.db`).
 *
 * Each discovered database is checked against `MAILWOMAN_REFUSE_OBLIGATIONS` before attaching.
 * Installations refusing share-alike terms serve permissive street tables and reject share-alike files.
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
import { parseObligationRefusals } from "@mailwoman/license/refusals"
import { StreetTableCentroidLookup } from "@mailwoman/resolver-wof-sqlite/labels/street/table/centroid"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { resolvePathBuilder, type PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { $public } from "#env"
import { isNationalStreetArtifact } from "#geocode/layers/osm"

const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/u

interface ConventionalNationalStreetEntry {
	filename: string
	defaultSource: string
	sourceLocations: Readonly<Record<string, SourceLocation>>
}

const OS_OPEN_ROADS_SOURCE_LOCATIONS: Readonly<Record<string, SourceLocation>> = {
	"os-open-roads": {
		title: "Ordnance Survey OS Open Roads",
		url: "https://osdatahub.os.uk/downloads/open/OpenRoads",
	},
}

// country-branch: OS Open Roads is Great Britain's permissive road network stored under `db/wof/`.
// A read of the layer catalog's national street-centroid artifacts would replace this conventional map.
const CONVENTIONAL_NATIONAL_STREET_FILES: Readonly<Record<string, ConventionalNationalStreetEntry>> = {
	gb: {
		filename: "streets-gb-os-open-roads.db",
		defaultSource: "os-open-roads:gb",
		sourceLocations: OS_OPEN_ROADS_SOURCE_LOCATIONS,
	},
}

type StreetLayerAdmission = (manifest: LayerManifest, path: string) => void

/**
 * Opens and caches permissive national street-table lookups by country.
 *
 * Reads `ServingRole.StreetCentroids` entries selected in `LayerCatalog`,
 * excluding OpenStreetMap and customer builds.
 * Skips non-street-table schemas such as BAN's `street_centroid` table.
 *
 * Falls back to conventional permissive street-table files under `<data-root>/db/wof/`.
 *
 * Use {@link NationalStreetDatabaseProvider.create} or {@link openNationalStreetDatabases}.
 * `for` answers only from the paths `warm` verified on disk.
 *
 * @public
 */
export class NationalStreetDatabaseProvider implements RegionDatabaseProvider<string, RegionDatabases> {
	readonly #dataRoot: PathBuilderLike
	readonly #catalog: LayerCatalog | undefined
	readonly #admit: StreetLayerAdmission | undefined
	readonly #cache = new Map<string, RegionDatabases>()
	readonly #resolved = new Map<string, { path: string; defaultSource: string; release?: string }>()
	#warmPromise?: Promise<void>

	constructor(dataRoot: PathBuilderLike, options: { catalog?: LayerCatalog; admit?: StreetLayerAdmission } = {}) {
		this.#dataRoot = dataRoot
		this.#catalog = options.catalog
		this.#admit = options.admit
	}

	/**
	 * Constructs a provider and warms its verified street-table map before answering queries.
	 *
	 * @throws When an admission policy refuses an on-disk database or cannot read its manifest.
	 */
	static async create(
		dataRoot: PathBuilderLike,
		options: { catalog?: LayerCatalog; admit?: StreetLayerAdmission } = {}
	): Promise<NationalStreetDatabaseProvider> {
		const provider = new NationalStreetDatabaseProvider(dataRoot, options)

		await provider.warm()

		return provider
	}

	readonly warm = (): Promise<void> => (this.#warmPromise ??= this.#probe())

	async #probe(): Promise<void> {
		const catalog = this.#catalog ?? (await LayerCatalog.read(this.#dataRoot))
		const countries = new Set<string>(Object.keys(CONVENTIONAL_NATIONAL_STREET_FILES))

		for (const entry of catalog.selection?.entries ?? []) {
			if (entry.role === ServingRole.StreetCentroids && entry.scope.country && entry.scope.subdivision === null) {
				const lowered = entry.scope.country.toLowerCase()

				if (COUNTRY_CODE_PATTERN.test(lowered)) {
					countries.add(lowered)
				}
			}
		}

		for (const cc of [...countries].toSorted()) {
			const selected = await catalog.firstPath(
				ServingRole.StreetCentroids,
				{ country: cc.toUpperCase(), subdivision: null },
				isNationalStreetArtifact
			)

			const conventional = CONVENTIONAL_NATIONAL_STREET_FILES[cc]
			const path = selected ?? (conventional ? wofDatabaseRoot(this.#dataRoot)(conventional.filename).toString() : null)

			if (!path || !(await pathExists(path))) continue

			using db = new DatabaseClient<layerschemadatabase>(path, { readOnly: true })

			// Catalog-selected StreetCentroids entries include BAN's `street_centroid` table.
			// BANRegionDatabaseProvider reads that table with StreetCentroidSqliteLookup.
			// Skip non-street-table schemas when selected through the catalog so BAN keeps its own entries.
			if (selected && !(tableExists(db, "street") && tableExists(db, "street_name"))) {
				continue
			}

			const read = await probeLayerManifest(db)

			if (this.#admit) {
				if (read.state === LayerManifestState.Absent) {
					throw new Error(
						`MAILWOMAN_REFUSE_OBLIGATIONS is set, and ${path} can't be checked against it: ${read.reason}. ` +
							"Rebuild the layer, or unset MAILWOMAN_REFUSE_OBLIGATIONS."
					)
				}

				this.#admit(read.manifest, path)
			}

			const manifest = read.state === LayerManifestState.Present ? read.manifest : null

			this.#resolved.set(cc, {
				path,
				defaultSource: manifest?.source ?? conventional?.defaultSource ?? "",
				...(manifest?.version ? { release: manifest.version } : {}),
			})
		}
	}

	/**
	 * Returns the street-table lookup for an ISO 3166-1 alpha-2 country, or `{}`
	 * when no permissive national street table is available for that country.
	 */
	readonly for = (country: string): RegionDatabases => {
		const cc = country.toLowerCase()
		const cached = this.#cache.get(cc)

		if (cached) return cached

		const entry: RegionDatabases = {}
		const target = this.#resolved.get(cc)

		if (target) {
			entry.streetCentroids = new StreetTableCentroidLookup(target.path, {
				source: target.defaultSource,
				...(target.release ? { release: target.release } : {}),
			})
		}

		this.#cache.set(cc, entry)

		return entry
	}

	/**
	 * The street-table file `for(country)` reads, from the record `warm` made.
	 */
	readonly layerDatabases = (country: string): RegionLayerDatabase[] => {
		const cc = country.toLowerCase()
		const target = this.#resolved.get(cc)

		if (!target) return []

		const sourceLocations = CONVENTIONAL_NATIONAL_STREET_FILES[cc]?.sourceLocations ?? {}

		return [{ tier: "streetCentroids", path: target.path, sourceLocations }]
	};

	[Symbol.dispose](): void {
		for (const entry of this.#cache.values()) {
			;(entry.streetCentroids as Disposable | undefined)?.[Symbol.dispose]()
		}

		this.#cache.clear()
	}
}

/**
 * Opens permissive national street-table databases under `dataRoot`, enforcing
 * `MAILWOMAN_REFUSE_OBLIGATIONS` against each database's recorded `layer_manifest`.
 *
 * @param catalog One reading of the active selection, read from `dataRoot` when omitted.
 * @throws When `MAILWOMAN_REFUSE_OBLIGATIONS` refuses a database's recorded license
 * or cannot read its manifest.
 */
export async function openNationalStreetDatabases(
	dataRoot: PathBuilderLike,
	catalog?: LayerCatalog
): Promise<NationalStreetDatabaseProvider> {
	const refuse = parseObligationRefusals([$public.MAILWOMAN_REFUSE_OBLIGATIONS ?? ""])

	return NationalStreetDatabaseProvider.create(resolvePathBuilder(dataRoot), {
		catalog,
		admit: refuse.length ? (manifest, path) => assertLayerObligationsAccepted(manifest, path, refuse) : undefined,
	})
}
