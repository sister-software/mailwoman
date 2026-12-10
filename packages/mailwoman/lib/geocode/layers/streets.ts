// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Opens permissive national street-table databases under `<data-root>`.
 *
 * Discovers tables from `LayerCatalog`, `db/streets/index.json`, `db/streets/<cc>/`,
 * and deprecated compatibility files `db/wof/streets-<cc>-*.db`.
 *
 * Each discovered database is checked against `MAILWOMAN_REFUSE_OBLIGATIONS` before attaching.
 * Provenance (`source`, `release`, `license`, `sourceLocations`) is read from manifests.
 */

import { databaseRootPath } from "@mailwoman/core/data-root"
import { sortedGlob, tryReadLocalJSONFile } from "@mailwoman/core/fs/readers"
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
	StreetCentroidHit,
	StreetCentroidLookup,
	StreetCrossingHit,
} from "@mailwoman/core/resolver"
import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { parseObligationRefusals } from "@mailwoman/license/refusals"
import {
	parseStreetIndex,
	parseStreetLayerManifest,
	type StreetLayerManifest,
} from "@mailwoman/resolver-wof-sqlite/labels/street/manifest"
import { StreetTableCentroidLookup } from "@mailwoman/resolver-wof-sqlite/labels/street/table/centroid"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { type LatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { basename, resolvePathBuilder, type PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { $public } from "#env"
import { isNationalStreetArtifact } from "#geocode/layers/osm"

const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/u
const DEPRECATED_WOF_STREET_FILE_PATTERN = /^streets-([a-z]{2})-[^/]+\.db$/u

type StreetLayerAdmission = (manifest: LayerManifest, path: string) => void

interface ResolvedStreetTableFile {
	path: string
	defaultSource: string
	release?: string
	bbox?: LatLonBounds
	sourceLocations: Readonly<Record<string, SourceLocation>>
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

function resolveLocalStreetAssetPath(dataRoot: PathBuilderLike, relativePath: string): string {
	const normalized = relativePath.replace(/^\/+/u, "")
	const dbRoot = databaseRootPath(dataRoot)

	if (normalized.startsWith("streets/")) {
		return dbRoot(normalized).toString()
	}

	return dbRoot("streets", normalized).toString()
}

function bboxArea(bounds: LatLonBounds): number {
	return Math.max(0, bounds.maxLat - bounds.minLat) * Math.max(0, bounds.maxLon - bounds.minLon)
}

/**
 * Dispatches street and crossing lookups across regional permissive street-table files
 * for a multi-region country manifest (such as state-partitioned tables).
 */
class MultiRegionStreetCentroidLookup implements StreetCentroidLookup, Disposable {
	readonly #entries: ReadonlyArray<{ lookup: StreetTableCentroidLookup; bbox?: LatLonBounds }>

	constructor(files: readonly ResolvedStreetTableFile[]) {
		this.#entries = files.map((file) => ({
			lookup: new StreetTableCentroidLookup(file.path, {
				source: file.defaultSource,
				...(file.release ? { release: file.release } : {}),
			}),
			bbox: file.bbox,
		}))
	}

	#selectEntries(near?: { lat: number; lon: number }): ReadonlyArray<{ lookup: StreetTableCentroidLookup }> {
		if (near) {
			const matching = this.#entries
				.filter((entry) => entry.bbox != null && latLonBoundsContain(entry.bbox, near.lat, near.lon))
				.toSorted((left, right) => bboxArea(left.bbox!) - bboxArea(right.bbox!))

			if (matching.length) return matching
		}

		return this.#entries
	}

	find(query: Parameters<StreetCentroidLookup["find"]>[0]): StreetCentroidHit | null {
		for (const { lookup } of this.#selectEntries(query.near)) {
			const hit = lookup.find(query)

			if (hit) return hit
		}

		return null
	}

	findCrossings(query: Parameters<NonNullable<StreetCentroidLookup["findCrossings"]>>[0]): StreetCrossingHit[] {
		for (const { lookup } of this.#selectEntries(query.near)) {
			const hits = lookup.findCrossings(query)

			if (hits.length) return hits
		}

		return []
	}

	[Symbol.dispose](): void {
		for (const { lookup } of this.#entries) {
			lookup[Symbol.dispose]()
		}
	}
}

/**
 * Opens and caches permissive national street-table lookups by country.
 *
 * Discovery order per country:
 * 1. `ServingRole.StreetCentroids` entries selected in `LayerCatalog`.
 * 2. `<data-root>/db/streets/index.json` and its per-country manifests.
 * 3. Per-country manifests directly under `<data-root>/db/streets/<cc>/`.
 * 4. Deprecated compatibility scan `<data-root>/db/wof/streets-<cc>-*.db`.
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
	readonly #resolved = new Map<string, ResolvedStreetTableFile[]>()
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

	async #verifyDatabase(
		path: string,
		defaults?: { source?: string; release?: string; bbox?: LatLonBounds }
	): Promise<ResolvedStreetTableFile | null> {
		if (!(await pathExists(path))) return null

		using db = new DatabaseClient<layerschemadatabase>(path, { readOnly: true })

		// Skip non-street-table schemas such as BAN's `street_centroid` table.
		if (!(tableExists(db, "street") && tableExists(db, "street_name"))) {
			return null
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
		const release = manifest?.version || defaults?.release

		return {
			path,
			defaultSource: manifest?.source || defaults?.source || "",
			...(release ? { release } : {}),
			...(defaults?.bbox ? { bbox: defaults.bbox } : {}),
			sourceLocations: sourceLocationsFromManifest(manifest),
		}
	}

	async #registerManifest(manifest: StreetLayerManifest): Promise<void> {
		const cc = manifest.country.toLowerCase()

		if (!COUNTRY_CODE_PATTERN.test(cc) || this.#resolved.has(cc)) return

		const files: ResolvedStreetTableFile[] = []

		for (const region of manifest.regions) {
			const filePath = resolveLocalStreetAssetPath(this.#dataRoot, region.file.path)

			const verified = await this.#verifyDatabase(filePath, {
				source: manifest.source,
				release: manifest.release,
				bbox: region.bbox,
			})

			if (verified) {
				files.push(verified)
			}
		}

		if (files.length) {
			this.#resolved.set(cc, files)
		}
	}

	async #probeCatalog(): Promise<void> {
		const catalog = this.#catalog ?? (await LayerCatalog.read(this.#dataRoot))
		const countries = new Set<string>()

		for (const entry of catalog.selection?.entries ?? []) {
			if (entry.role === ServingRole.StreetCentroids && entry.scope.country && entry.scope.subdivision === null) {
				const lowered = entry.scope.country.toLowerCase()

				if (COUNTRY_CODE_PATTERN.test(lowered)) {
					countries.add(lowered)
				}
			}
		}

		for (const cc of [...countries].toSorted(compareByScalarValue)) {
			const selected = await catalog.firstPath(
				ServingRole.StreetCentroids,
				{ country: cc.toUpperCase(), subdivision: null },
				isNationalStreetArtifact
			)

			if (!selected) continue

			const verified = await this.#verifyDatabase(selected)

			if (verified) {
				this.#resolved.set(cc, [verified])
			}
		}
	}

	async #probeStreetIndex(): Promise<void> {
		const indexPath = databaseRootPath(this.#dataRoot)("streets", "index.json")
		const rawIndex = await tryReadLocalJSONFile<unknown>(indexPath)

		if (rawIndex === null) return

		const index = parseStreetIndex(rawIndex)

		if (!index) {
			throw new Error(`Invalid permissive street index JSON at ${indexPath}`)
		}

		for (const [code, entry] of Object.entries(index.countries).toSorted(([left], [right]) =>
			compareByScalarValue(left, right)
		)) {
			if (this.#resolved.has(code.toLowerCase())) continue

			const manifestPath = resolveLocalStreetAssetPath(this.#dataRoot, entry.manifest)
			const rawManifest = await tryReadLocalJSONFile<unknown>(manifestPath)

			if (rawManifest === null) continue

			const manifest = parseStreetLayerManifest(rawManifest)

			if (!manifest) {
				throw new Error(`Invalid permissive street manifest JSON at ${manifestPath}`)
			}

			await this.#registerManifest(manifest)
		}
	}

	async #probeStreetManifestDirectories(): Promise<void> {
		const streetsRoot = databaseRootPath(this.#dataRoot)("streets")

		if (!(await isDirectory(streetsRoot))) return

		const versioned = await sortedGlob(streetsRoot, "*/*/manifest.json")
		const direct = await sortedGlob(streetsRoot, "*/manifest.json")
		// Sort descending so the newest versioned directory under `db/streets/<cc>/<version>/` wins first.
		const candidates = [...versioned.toReversed(), ...direct]

		for (const manifestPath of candidates) {
			const rawManifest = await tryReadLocalJSONFile<unknown>(manifestPath)

			if (rawManifest === null) continue

			const manifest = parseStreetLayerManifest(rawManifest)

			if (!manifest) continue

			await this.#registerManifest(manifest)
		}
	}

	async #probeDeprecatedWOFFiles(): Promise<void> {
		const wofRoot = wofDatabaseRoot(this.#dataRoot)

		if (!(await isDirectory(wofRoot))) return

		const files = await sortedGlob(wofRoot, "streets-*-*.db")

		for (const filePath of files) {
			const match = DEPRECATED_WOF_STREET_FILE_PATTERN.exec(basename(filePath))

			if (!match) continue

			const cc = match[1]!

			if (this.#resolved.has(cc)) continue

			const verified = await this.#verifyDatabase(filePath)

			if (verified) {
				this.#resolved.set(cc, [verified])
			}
		}
	}

	async #probe(): Promise<void> {
		await this.#probeCatalog()
		await this.#probeStreetIndex()
		await this.#probeStreetManifestDirectories()
		await this.#probeDeprecatedWOFFiles()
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
		const targets = this.#resolved.get(cc)

		if (targets?.length === 1) {
			const target = targets[0]!

			entry.streetCentroids = new StreetTableCentroidLookup(target.path, {
				source: target.defaultSource,
				...(target.release ? { release: target.release } : {}),
			})
		} else if (targets && targets.length > 1) {
			entry.streetCentroids = new MultiRegionStreetCentroidLookup(targets)
		}

		this.#cache.set(cc, entry)

		return entry
	}

	/**
	 * The street-table files `for(country)` reads, from the record `warm` made.
	 */
	readonly layerDatabases = (country: string): RegionLayerDatabase[] => {
		const cc = country.toLowerCase()
		const targets = this.#resolved.get(cc)

		if (!targets?.length) return []

		return targets.map((target) => ({
			tier: "streetCentroids",
			path: target.path,
			sourceLocations: target.sourceLocations,
		}))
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
