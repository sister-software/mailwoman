// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Country- and subdivision-scoped address-point and interpolation database
 *   sources for the region provider.
 *
 *   Discovers files across all countries from:
 *   1. `LayerCatalog` active selection (`ServingRole.AddressPoints` and `ServingRole.Interpolation`).
 *   2. Manifest-driven interpolation catalogs (`db/interpolation/index.json`
 *      and `db/interpolation/<cc>/<version>/manifest.json`).
 *   3. Conventional subdivision files (`db/<family>/<family>-<cc>-<sub>(-<version>)?.db`)
 *      with `releases.json` version pinning.
 */

import { databaseRootPath } from "@mailwoman/core/data-root"
import { sortedGlob, tryReadLocalJSONFile } from "@mailwoman/core/fs/readers"
import { isDirectory, pathExists } from "@mailwoman/core/fs/readers/stat"
import { ServingRole } from "@mailwoman/core/layers"
import type { AddressPointLookup, InterpolationLookup } from "@mailwoman/core/resolver"
import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { isAddressLayerLookupDatabase } from "@mailwoman/resolver-wof-sqlite/address/keys/open"
import {
	type InterpolationLayerManifest,
	parseInterpolationIndex,
	parseInterpolationLayerManifest,
} from "@mailwoman/resolver-wof-sqlite/labels/street/interpolation/manifest"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import { addressPointDatabaseRoot, interpolationDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { type DatabaseFamily, readReleaseManifest, resolveDatabasePath } from "#data/catalog/release"
import type { RegionDatabaseFactory, RegionFile, RegionFileSource } from "#geocode/layers/regions"

const SUBDIVISION_FILENAME_PATTERNS: Record<DatabaseFamily, RegExp> = {
	"address-points": /^address-points-([a-z]{2})-([a-z0-9]+)(?:-.+)?\.db$/u,
	interpolation: /^interpolation-([a-z]{2})-([a-z0-9]+)(?:-.+)?\.db$/u,
}

const KEYED_SUBDIVISION_DIRNAME_PATTERN = /^address-points-([a-z]{2})-([a-z0-9]+)$/u

function resolveLocalInterpolationAssetPath(dataRoot: PathBuilderLike, relativePath: string): string {
	const normalized = relativePath.replace(/^\/+/u, "")
	const dbRoot = databaseRootPath(dataRoot)

	if (normalized.startsWith("interpolation/")) {
		return dbRoot(normalized).toString()
	}

	return dbRoot("interpolation", normalized).toString()
}

/**
 * Discovers subdivision files for one family from `LayerCatalog` and conventional on-disk files.
 *
 * Keys every entry by uppercase ISO 3166-2 code (`<CC>-<SUB>`).
 */
async function locateSubdivisionPaths(
	dataRoot: string,
	family: DatabaseFamily,
	catalog: LayerCatalog
): Promise<Map<string, string>> {
	const role = family === "address-points" ? ServingRole.AddressPoints : ServingRole.Interpolation
	const manifest = await readReleaseManifest(dataRoot)
	const subdivisions = new Set<string>()
	const paths = new Map<string, string>()

	// 1. Active LayerCatalog selection entries scoped to any subdivision.
	for (const entry of catalog.selection?.entries ?? []) {
		if (entry.role === role && entry.scope.subdivision) {
			subdivisions.add(entry.scope.subdivision.toUpperCase())
		}
	}

	// 2. Keyed subdivision directories (`db/address-points/address-points-<cc>-<sub>/lookup.db`),
	// preferred ahead of legacy flat files when no active catalog selection overrides them.
	const directory =
		family === "address-points" ? addressPointDatabaseRoot(dataRoot) : interpolationDatabaseRoot(dataRoot)

	const keyedSubdivisions = new Map<string, string>()

	if (await isDirectory(directory)) {
		if (family === "address-points") {
			for (const lookupPath of await sortedGlob(directory, "address-points-*-*/lookup.db")) {
				const match = KEYED_SUBDIVISION_DIRNAME_PATTERN.exec(basename(dirname(lookupPath)))

				if (match?.[1] && match[2]) {
					const subdivision = `${match[1].toUpperCase()}-${match[2].toUpperCase()}`

					subdivisions.add(subdivision)
					keyedSubdivisions.set(subdivision, lookupPath)
				}
			}
		}

		const pattern = SUBDIVISION_FILENAME_PATTERNS[family]

		for (const filePath of await sortedGlob(directory, `${family}-*-*.db`)) {
			const match = pattern.exec(basename(filePath))

			if (match?.[1] && match[2]) {
				subdivisions.add(`${match[1].toUpperCase()}-${match[2].toUpperCase()}`)
			}
		}
	}

	for (const subdivision of [...subdivisions].toSorted(compareByScalarValue)) {
		const country = subdivision.slice(0, 2)
		const selected = await catalog.firstPath(family, { country, subdivision })

		if (selected) {
			paths.set(subdivision, selected)

			continue
		}

		const keyed = keyedSubdivisions.get(subdivision)

		if (keyed) {
			paths.set(subdivision, keyed)

			continue
		}

		const resolved = await resolveDatabasePath(dataRoot, family, subdivision, manifest, catalog)

		if (resolved) {
			paths.set(subdivision, resolved)
		}
	}

	return paths
}

/**
 * Discovers manifest-driven interpolation databases under `<dataRoot>/db/interpolation/`,
 * reading `index.json` first and then versioned `<cc>/<version>/manifest.json` directories.
 */
async function locateManifestInterpolationPaths(dataRoot: string): Promise<Map<string, string>> {
	const files = new Map<string, string>()
	const interpolationRoot = databaseRootPath(dataRoot)("interpolation")

	const registerManifest = async (manifest: InterpolationLayerManifest): Promise<void> => {
		for (const region of manifest.regions) {
			const key = (region.subdivision ?? manifest.country).toUpperCase()

			if (files.has(key)) continue

			const filePath = resolveLocalInterpolationAssetPath(dataRoot, region.file.path)

			if (await pathExists(filePath)) {
				files.set(key, filePath)
			}
		}
	}

	const indexPath = interpolationRoot("index.json")
	const rawIndex = await tryReadLocalJSONFile<unknown>(indexPath)

	if (rawIndex !== null) {
		const index = parseInterpolationIndex(rawIndex)

		if (index) {
			for (const [, entry] of Object.entries(index.countries).toSorted(([left], [right]) =>
				compareByScalarValue(left, right)
			)) {
				const manifestPath = resolveLocalInterpolationAssetPath(dataRoot, entry.manifest)
				const rawManifest = await tryReadLocalJSONFile<unknown>(manifestPath)
				const parsed = rawManifest !== null ? parseInterpolationLayerManifest(rawManifest) : null

				if (parsed) {
					await registerManifest(parsed)
				}
			}
		}
	}

	if (await isDirectory(interpolationRoot)) {
		const versioned = await sortedGlob(interpolationRoot, "*/*/manifest.json")
		const direct = await sortedGlob(interpolationRoot, "*/manifest.json")

		for (const manifestPath of [...versioned.toReversed(), ...direct]) {
			const rawManifest = await tryReadLocalJSONFile<unknown>(manifestPath)
			const parsed = rawManifest !== null ? parseInterpolationLayerManifest(rawManifest) : null

			if (parsed) {
				await registerManifest(parsed)
			}
		}
	}

	return files
}

/**
 * The subdivision-scoped address-point and interpolation file sources across all countries.
 *
 * Each source discovers files from `LayerCatalog`, interpolation manifests, and conventional
 * `<family>-<cc>-<sub>.db` files keyed by ISO 3166-2 code (`<CC>-<SUB>`) or whole-country code.
 *
 * @param catalog One reading of the active selection, so every path comes from one generation.
 * Read from `dataRoot` when omitted.
 * @throws From `locate`, when the selection or a selected artifact exists and can't be read.
 */
export function subdivisionFileSources(
	factory: Pick<RegionDatabaseFactory, "AddressPointSqliteLookup" | "StreetInterpolator" | "openAddressLayerLookup">,
	dataRoot: PathBuilderLike,
	catalog?: LayerCatalog
): RegionFileSource[] {
	const root = resolvePath(dataRoot)
	// Without a snapshot each `locate` reads the selection as it stands, so a warmed provider sees a new one.
	const readCatalog = async (): Promise<LayerCatalog> => catalog ?? LayerCatalog.read(root)

	return [
		{
			tier: "addressPoints",
			async locate() {
				const files = new Map<string, RegionFile<AddressPointLookup>>()

				for (const [subdivision, path] of await locateSubdivisionPaths(root, "address-points", await readCatalog())) {
					const country = subdivision.slice(0, 2)

					files.set(subdivision, {
						path,
						open: () =>
							factory.openAddressLayerLookup && (basename(path) === "lookup.db" || isAddressLayerLookupDatabase(path))
								? factory.openAddressLayerLookup(path, country)
								: new factory.AddressPointSqliteLookup(path, { streetLocale: streetLocaleForCountry(country) }),
					})
				}

				return files
			},
		},
		{
			tier: "interpolation",
			async locate() {
				const files = new Map<string, RegionFile<InterpolationLookup>>()
				const currentCatalog = await readCatalog()

				for (const [subdivision, path] of await locateSubdivisionPaths(root, "interpolation", currentCatalog)) {
					files.set(subdivision, { path, open: () => new factory.StreetInterpolator({ dbPath: path }) })
				}

				for (const [regionKey, path] of await locateManifestInterpolationPaths(root)) {
					if (!files.has(regionKey)) {
						files.set(regionKey, { path, open: () => new factory.StreetInterpolator({ dbPath: path }) })
					}
				}

				return files
			},
		},
	]
}
