// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Where each attached spatial layer lives under the data root, one list shared by the geocode session
 *   and `mailwoman doctor` so a layer the doctor describes is a layer the session would attach.
 */

import { coastalDatabaseRoot } from "@mailwoman/coastal/paths"
import { type SelectionScope, ServingRole } from "@mailwoman/core/layers"
import { floodDatabaseRoot } from "@mailwoman/flood/paths"
import { databaseRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { poiDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { soilDatabaseRoot } from "@mailwoman/soil/paths"
import { zoningDatabaseRoot } from "@mailwoman/zoning/paths"
import { basename, type PathBuilder, type PathBuilderLike } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { LayerCatalog } from "#data/catalog"

/**
 * The layer databases the session attaches when present, keyed by the layer's short id
 * and each naming its directory through the owning package's `paths` export.
 *
 * Jurisdiction-scoped overlays are keyed by country/subdivision in `LayerCatalog`,
 * with neutral conventional filenames when no catalog selection is present.
 */
const LAYER_DATABASES = {
	flood: {
		label: "Flood zones",
		directory: floodDatabaseRoot,
		filename: "flood.db",
		role: ServingRole.FloodOverlay,
	},
	soil: {
		label: "Soil capability",
		directory: soilDatabaseRoot,
		filename: "soil.db",
		role: ServingRole.SoilOverlay,
	},
	coastal: {
		label: "Coastal erosion",
		directory: coastalDatabaseRoot,
		filename: "coastal.db",
		role: ServingRole.CoastalErosionOverlay,
	},
	zoning: {
		label: "Zoning",
		directory: zoningDatabaseRoot,
		filename: "zoning.db",
		role: ServingRole.ZoningOverlay,
	},
	poi: { label: "POI layer", directory: poiDatabaseRoot, filename: "poi.db", role: ServingRole.POI },
} as const satisfies Record<
	string,
	{ label: string; directory: (dataRoot: PathBuilderLike) => PathBuilder; filename: string; role: ServingRole }
>

export type LayerID = keyof typeof LAYER_DATABASES

/**
 * A layer database as the doctor enumerates it.
 */
export interface LayerDatabaseRef {
	id: LayerID
	label: string
	path: string
}

/**
 * The absolute conventional path of one layer database under `dataRoot`.
 *
 * When `country` is supplied, keys the filename by lowercase ISO 3166-1 alpha-2 code
 * (`<id>-<cc>.db`) rather than using a jurisdiction-specific literal.
 */
export function layerDatabasePath(dataRoot: PathBuilderLike, id: LayerID, country?: string | null): string {
	const { directory, filename } = LAYER_DATABASES[id]

	if (country?.trim()) {
		return directory(dataRoot)(`${id}-${country.trim().toLowerCase()}.db`).toString()
	}

	return directory(dataRoot)(filename).toString()
}

/**
 * Lists `.db` files directly inside `id`'s layer directory, sorted by filename.
 */
async function listLayerDirectoryFiles(dataRoot: PathBuilderLike, id: LayerID): Promise<string[]> {
	const { directory } = LAYER_DATABASES[id]

	try {
		return await Globerator.files("db", {
			cwd: directory(dataRoot),
			absolute: false,
			recursive: false,
		}).toSorted()
	} catch {
		return []
	}
}

/**
 * The layer database a reader opens: the one the active selection lists for the layer's role
 * and scope, else the first country-scoped catalog selection for the role, else the conventional
 * path (or sole `.db` in the layer directory when the conventional file isn't present).
 *
 * @throws {@link UnreadableArtifactError} when the selection or the selected file cannot be read.
 */
export async function resolveLayerDatabasePath(
	dataRoot: PathBuilderLike,
	id: LayerID,
	catalog?: LayerCatalog,
	scope?: Partial<SelectionScope>
): Promise<string> {
	const snapshot = catalog ?? (await LayerCatalog.read(dataRoot))
	const role = LAYER_DATABASES[id].role
	const country = scope?.country ? scope.country.trim().toUpperCase() : null
	const subdivision = scope?.subdivision ? scope.subdivision.trim().toUpperCase() : null

	const exact = await snapshot.firstPath(role, { country, subdivision })

	if (exact) return exact

	if (country) {
		const countryWide = subdivision ? await snapshot.firstPath(role, { country, subdivision: null }) : null

		if (countryWide) return countryWide

		const countryConventional = layerDatabasePath(dataRoot, id, country)

		if (await pathExists(countryConventional)) return countryConventional
	} else {
		// Check any jurisdiction-keyed selection entry registered for this overlay role in `LayerCatalog`.
		for (const entry of snapshot.selection?.entries ?? []) {
			if (entry.role !== role) continue

			const scoped = await snapshot.firstPath(role, entry.scope)

			if (scoped) return scoped
		}
	}

	const conventional = layerDatabasePath(dataRoot, id)

	if (await pathExists(conventional)) return conventional

	if (id !== "poi") {
		const files = await listLayerDirectoryFiles(dataRoot, id)

		if (files.length === 1) {
			return LAYER_DATABASES[id].directory(dataRoot)(files[0]!).toString()
		}
	}

	return conventional
}

/**
 * Resolves all active country/jurisdiction-scoped database paths for an overlay layer from
 * `LayerCatalog`, keyed by uppercase scope (`US`, `GB`, `IE`, or `"*"` for unscoped).
 *
 * @public
 */
export async function resolveOverlayDatabasePaths(
	dataRoot: PathBuilderLike,
	id: Exclude<LayerID, "poi">,
	catalog?: LayerCatalog
): Promise<Map<string, string>> {
	const snapshot = catalog ?? (await LayerCatalog.read(dataRoot))
	const role = LAYER_DATABASES[id].role
	const paths = new Map<string, string>()

	for (const entry of snapshot.selection?.entries ?? []) {
		if (entry.role !== role) continue

		const resolved = await snapshot.firstPath(role, entry.scope)

		if (!resolved) continue

		const key = entry.scope.subdivision?.toUpperCase() ?? entry.scope.country?.toUpperCase() ?? "*"

		if (!paths.has(key)) {
			paths.set(key, resolved)
		}
	}

	if (!paths.size) {
		const fallback = await resolveLayerDatabasePath(dataRoot, id, snapshot)

		if (await pathExists(fallback)) {
			paths.set("*", fallback)
		}
	}

	return paths
}

/**
 * Every layer database the session would attach, in a stable order, at the path the session
 * reads: the selected file when the active selection lists one, else the conventional path.
 */
export async function layerDatabases(dataRoot: PathBuilderLike): Promise<LayerDatabaseRef[]> {
	const catalog = await LayerCatalog.read(dataRoot)
	const ids = Object.keys(LAYER_DATABASES) as LayerID[]

	return Promise.all(
		ids.map(async (id) => ({
			id,
			label: LAYER_DATABASES[id].label,
			path: await resolveLayerDatabasePath(dataRoot, id, catalog),
		}))
	)
}

/**
 * The `.db` files in a layer's directory that are not the file the session attaches,
 * so the doctor reads an alternate name as a name mismatch rather than a coverage fact.
 */
export async function layerDatabaseAlternates(dataRoot: PathBuilderLike, id: LayerID): Promise<string[]> {
	const activeName = basename(await resolveLayerDatabasePath(dataRoot, id))
	const files = await listLayerDirectoryFiles(dataRoot, id)

	return files.filter((name) => name !== activeName)
}

/**
 * A per-country address-point database the doctor enumerates from disk.
 */
export interface AddressPointDatabaseRef {
	/**
	 * `address-points-<cc>-<slug>`, the file's basename without its extension.
	 */
	id: string
	label: string
	path: string
}

/**
 * Every `address-points-*.db` under `<dataRoot>/db/osm`, sorted by name.
 *
 * The directory holds one database per country, written by `@mailwoman/osm`'s builder
 * from an OpenStreetMap extract or by the G-NAF rooftop build.
 * Each records its own license in its `layer_manifest`, so the doctor reports the
 * file's recorded terms rather than assuming them from the directory.
 *
 * The location comes from core's `databaseRootPath` because `@mailwoman/osm`,
 * which owns the directory, is an optional peer this package cannot import statically.
 *
 * An absent directory yields an empty list: the operator has built no address-point database.
 */
export async function addressPointDatabases(dataRoot: PathBuilderLike): Promise<AddressPointDatabaseRef[]> {
	const directory = databaseRootPath(dataRoot)("osm")

	if (!(await pathExists(directory))) return []

	const names = await Globerator.files("db", { cwd: directory, absolute: false, recursive: false }).toSorted()

	return names
		.filter((name) => name.startsWith("address-points-"))
		.map((name) => {
			const id = name.replace(/\.db$/, "")

			return { id, label: `Address points (${id})`, path: directory(name).toString() }
		})
}
