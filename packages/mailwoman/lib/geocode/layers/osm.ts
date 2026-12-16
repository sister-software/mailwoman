// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Opens the OpenStreetMap layers an operator built under the data root,
 *   for the geocode session and the Nominatim and Photon servers alike, so every path
 *   that serves OpenStreetMap rows applies the same license refusal.
 */

import { OSM_RELEASE } from "@mailwoman/browser-runtime/resources"
import { databaseRootPath } from "@mailwoman/core/data-root"
import { sortedGlob } from "@mailwoman/core/fs/readers"
import { isDirectory, pathExists } from "@mailwoman/core/fs/readers/stat"
import {
	type ArtifactManifest,
	BuildRecipeName,
	LayerManifestState,
	probeLayerManifest,
	ServingRole,
} from "@mailwoman/core/layers"
import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { parseObligationRefusals } from "@mailwoman/license/refusals"
import type { OSMRegionDatabaseProvider } from "@mailwoman/osm/region-database-provider"
import type { StreetTableCentroidLookup } from "@mailwoman/resolver-wof-sqlite/labels/street/table/centroid"
import type { LandmarkSqliteLookup } from "@mailwoman/resolver-wof-sqlite/landmark"
import type { POILookup } from "@mailwoman/resolver-wof-sqlite/poi"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { tableExists } from "@mailwoman/sqlite/introspection"
import { basename, PathBuilder, resolvePathBuilder, type PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { assertLayerObligationsAccepted } from "#data/terms/obligations"
import { $public } from "#env"
import { isCustomerBuiltArtifact } from "#geocode/layers/customer-address-points"

const PLANET_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u

/**
 * Whether an installed address-point artifact was built by the OpenStreetMap recipe.
 *
 * National registers, national Overture and OpenStreetMap builds all serve the
 * address-point role, and one selection entry may list several of them.
 * The session consults the national providers before the OpenStreetMap tier.
 *
 * Each provider therefore reads only its own sources from the entry, in the entry's order,
 * and the order between providers stays the session's.
 */
export function isOSMBuiltArtifact(manifest: ArtifactManifest): boolean {
	return manifest.recipe === BuildRecipeName.OSMAddressPoints
}

function isOSMArtifact(manifest: ArtifactManifest): boolean {
	if (isOSMBuiltArtifact(manifest)) return true

	if (manifest.recipe?.startsWith("osm")) return true

	return manifest.sources.some((source) => source.publisher.toLowerCase().includes("openstreetmap"))
}

/**
 * Whether an installed address-point artifact is one a national provider reads:
 * any source other than an OpenStreetMap build or a customer-local BYOD build.
 */
export function isNationalAddressPointArtifact(manifest: ArtifactManifest): boolean {
	return !isOSMBuiltArtifact(manifest) && !isCustomerBuiltArtifact(manifest)
}

/**
 * Whether an installed street-centroid artifact is a permissive national street source
 * rather than an OpenStreetMap or customer-local build.
 */
export function isNationalStreetArtifact(manifest: ArtifactManifest): boolean {
	return !isCustomerBuiltArtifact(manifest) && !isOSMArtifact(manifest)
}

/**
 * The file name of the place layer `tools/dev-tools/landmarks/osm/places.run.ts` builds under `db/osm`.
 */
export const OSM_PLACES_DATABASE_FILE = "places-osm.db"

const OSM_STREETS_DATABASE_FILE = "streets.db"
const OSM_POI_DATABASE_FILE = "poi-osm.db"

/**
 * Verifies that an OpenStreetMap-derived SQLite layer satisfies any active
 * `MAILWOMAN_REFUSE_OBLIGATIONS` policy.
 *
 * When `MAILWOMAN_REFUSE_OBLIGATIONS` is set, missing manifests and matching
 * obligation classes throw before the layer opens.
 */
export async function assertOSMLayerAccepted(path: PathBuilderLike): Promise<void> {
	const refuse = parseObligationRefusals([$public.MAILWOMAN_REFUSE_OBLIGATIONS ?? ""])

	if (!refuse.length) return

	using db = new DatabaseClient<never>(path, { readOnly: true })
	const read = await probeLayerManifest(db)

	if (read.state === LayerManifestState.Absent) {
		throw new Error(
			`MAILWOMAN_REFUSE_OBLIGATIONS is set, and ${path} can't be checked against it: ${read.reason}. ` +
				"Rebuild the layer, or unset MAILWOMAN_REFUSE_OBLIGATIONS."
		)
	}

	assertLayerObligationsAccepted(read.manifest, path.toString(), refuse)
}

async function resolveOSMPlanetFile(dataRoot: PathBuilderLike, filename: string): Promise<string | null> {
	const planetRoot = PathBuilder.from(resolvePathBuilder(dataRoot))("osm-planet")
	const pinned = planetRoot(OSM_RELEASE, filename)

	if (await pathExists(pinned)) return pinned.toString()

	if (!(await isDirectory(planetRoot))) return null

	const entries = await sortedGlob(planetRoot, "*", { onlyFiles: false })

	const datedDirs = entries
		.filter((entry) => PLANET_DATE_PATTERN.test(basename(entry)))
		.toSorted((left, right) => compareByScalarValue(basename(right), basename(left)))

	for (const directory of datedDirs) {
		const candidate = PathBuilder.from(directory)(filename)

		if (await pathExists(candidate)) return candidate.toString()
	}

	return null
}

async function resolveOSMDatabasePath(
	dataRoot: PathBuilderLike,
	options: {
		filename: string
		role: ServingRole
		requiredTable: string
		catalog?: LayerCatalog
	}
): Promise<string | null> {
	const snapshot = options.catalog ?? (await LayerCatalog.read(dataRoot))
	const selected = await snapshot.resolve(options.role, { country: null, subdivision: null })

	for (const entry of selected) {
		if (!isOSMArtifact(entry.manifest)) continue

		using db = new DatabaseClient<never>(entry.path, { readOnly: true })

		if (tableExists(db, options.requiredTable)) {
			return entry.path
		}
	}

	const conventional = databaseRootPath(dataRoot)("osm", options.filename)

	if (await pathExists(conventional)) return conventional.toString()

	return resolveOSMPlanetFile(dataRoot, options.filename)
}

/**
 * Opens the OpenStreetMap place layer an operator built, or returns `null` when absent.
 *
 * Checks `LayerCatalog`, then `db/osm/places-osm.db`, then `osm-planet/<OSM_RELEASE>/`.
 *
 * @throws When `MAILWOMAN_REFUSE_OBLIGATIONS` names a class of the layer's recorded license.
 */
export async function openOSMPlaces(
	dataRoot: PathBuilderLike,
	catalog?: LayerCatalog
): Promise<LandmarkSqliteLookup | null> {
	const path = await resolveOSMDatabasePath(dataRoot, {
		filename: OSM_PLACES_DATABASE_FILE,
		role: ServingRole.POI,
		requiredTable: "landmark_name",
		catalog,
	})

	if (!path) return null

	await assertOSMLayerAccepted(path)

	const { LandmarkSqliteLookup } = await import("@mailwoman/resolver-wof-sqlite/landmark")

	return new LandmarkSqliteLookup(path, "openstreetmap")
}

/**
 * Opens the OpenStreetMap street table as a `StreetCentroidLookup`, or returns `null` when absent.
 *
 * Checks the active `LayerCatalog` selection, then `db/osm/streets.db`, then
 * `osm-planet/<OSM_RELEASE>/streets.db` (or the latest dated planet directory).
 *
 * @throws When `MAILWOMAN_REFUSE_OBLIGATIONS` names a class of the layer's recorded license.
 */
export async function openOSMStreets(
	dataRoot: PathBuilderLike,
	catalog?: LayerCatalog
): Promise<StreetTableCentroidLookup | null> {
	const path = await resolveOSMDatabasePath(dataRoot, {
		filename: OSM_STREETS_DATABASE_FILE,
		role: ServingRole.StreetCentroids,
		requiredTable: "street",
		catalog,
	})

	if (!path) return null

	await assertOSMLayerAccepted(path)

	const { StreetTableCentroidLookup } = await import("@mailwoman/resolver-wof-sqlite/labels/street/table/centroid")

	return new StreetTableCentroidLookup(path)
}

/**
 * Opens the OpenStreetMap POI layer, or returns `null` when absent.
 *
 * Checks the active `LayerCatalog` selection, then `db/osm/poi-osm.db`, then
 * `osm-planet/<OSM_RELEASE>/poi-osm.db` (or the latest dated planet directory).
 *
 * @throws When `MAILWOMAN_REFUSE_OBLIGATIONS` names a class of the layer's recorded license.
 */
export async function openOSMPOIs(dataRoot: PathBuilderLike, catalog?: LayerCatalog): Promise<POILookup | null> {
	const path = await resolveOSMDatabasePath(dataRoot, {
		filename: OSM_POI_DATABASE_FILE,
		role: ServingRole.POI,
		requiredTable: "poi",
		catalog,
	})

	if (!path) return null

	await assertOSMLayerAccepted(path)

	const { POILookup } = await import("@mailwoman/resolver-wof-sqlite/poi")

	return new POILookup({ databasePath: path })
}

/**
 * Open the OpenStreetMap address-point layers under `dataRoot`, or return `null`
 * when `@mailwoman/osm`, an optional peer an operator installs to opt in, isn't installed.
 *
 * A country the active selection lists an OpenStreetMap build for reads that build.
 * Every other country reads its conventional `db/osm/address-points-<cc>-<cc>.db`.
 *
 * A country with no built layer answers no rooftop, so a deployment without
 * one serves no OpenStreetMap data.
 * A row from a built layer copies its `openstreetmap:<cc>` source into the result's `coordinate_source`.
 *
 * When `MAILWOMAN_REFUSE_OBLIGATIONS` names a class of an extract's recorded license,
 * the provider throws while it opens, and the error repeats the extract's recorded provenance.
 * The refusal stops the caller rather than leaving the country to read as uncovered.
 *
 * Under a refusal, an extract without a `layer_manifest` table has no license to check,
 * so the provider leaves it unattached and lists it in `unreadExtracts` for the caller to report.
 *
 * @param catalog One reading of the active selection, read from `dataRoot` when omitted.
 * @throws When the package fails to load for a reason other than its absence,
 * when the selection or a selected extract cannot be read, or when the refusal applies.
 */
export async function openOSMRegionDatabases(
	dataRoot: PathBuilderLike,
	catalog?: LayerCatalog
): Promise<OSMRegionDatabaseProvider | null> {
	const imported = await import("@mailwoman/osm/region-database-provider").catch((error: unknown) => {
		// Only an absent package means "no OSM layer".
		// Any other failure is a fault to report.
		if ((error as { code?: unknown } | null)?.code === "ERR_MODULE_NOT_FOUND") return null

		throw error
	})

	if (!imported) return null

	const snapshot = catalog ?? (await LayerCatalog.read(dataRoot))
	const selected = new Map<string, string>()
	const selectedCountries = new Set<string>()

	for (const entry of snapshot.selection?.entries ?? []) {
		if (entry.role === ServingRole.AddressPoints && entry.scope.country && entry.scope.subdivision === null) {
			selectedCountries.add(entry.scope.country.toLowerCase())
		}
	}

	for (const cc of selectedCountries) {
		const path = await snapshot.firstPath(
			ServingRole.AddressPoints,
			{ country: cc.toUpperCase(), subdivision: null },
			isOSMBuiltArtifact
		)

		if (path) {
			selected.set(cc, path)
		}
	}

	const refuse = parseObligationRefusals([$public.MAILWOMAN_REFUSE_OBLIGATIONS ?? ""])

	return imported.OSMRegionDatabaseProvider.create(resolvePathBuilder(dataRoot), {
		selected,
		admit: refuse.length ? (manifest, path) => assertLayerObligationsAccepted(manifest, path, refuse) : undefined,
	})
}
