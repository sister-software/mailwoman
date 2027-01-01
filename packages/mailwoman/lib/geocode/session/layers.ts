// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The optional layers a geocode session opens from the data root: the observation routes
 *   over the sealed flood, soil, coastal and zoning layers, and the fork-to-entity probe
 *   over `poi.db`, the rail-station layer, the structures layer and the landmark layer.
 *
 *   Each loader answers an absent layer with `null` or an empty dependency set.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { dirname, resolvePath, type PathBuilderLike } from "path-ts"

import type { LayerCatalog } from "#data/catalog"
import type { GeocodeDeps } from "#geocode/core"
import { openCustomerEntityAliasDatabases } from "#geocode/layers/entity-aliases"
import { selectedStreetMorphologyPath } from "#geocode/layers/fst"
import { assertOSMLayerAccepted, openOSMPlaces, openOSMPOIs, openOSMStreets } from "#geocode/layers/osm"
import { layerDatabasePath, resolveLayerDatabasePath } from "#geocode/layers/paths"
import type { CoastalErosionRoute } from "#observations/coastal-route"
import type { AuthorityDesignationRoute } from "#observations/flood-route"
import type { SoilCapabilityRoute } from "#observations/soil-route"
import type { ZoningDesignationRoute } from "#observations/zoning-route"

/**
 * The file name of the rail-station POI layer, built by
 * `gazetteer build poi --source osm --rules stations` into the directory that holds `poi.db`.
 */
export const STATIONS_DATABASE_FILE = "stations.db"

/**
 * The file name of the structures layer, built by `gazetteer build structures` from
 * every registered official list of public structures (post offices, schools, hospitals,
 * emergency stations, government buildings) into the directory that holds `poi.db`.
 */
export const STRUCTURES_DATABASE_FILE = "structures.db"

/**
 * The file name of the landmark layer, built by `tools/dev-tools/landmarks/build.run.ts`
 * into the directory that holds `poi.db`.
 */
export const LANDMARK_DATABASE_FILE = "landmarks.db"

/**
 * The fork-to-entity probe's dependencies and the `poi.db` handle to dispose.
 */
export interface ForkEntityProbe {
	deps: Pick<
		GeocodeDeps,
		| "privatePOILookup"
		| "poiLookup"
		| "osmPOILookup"
		| "osmStreetTable"
		| "isStreetGeneric"
		| "rowFitsVenueHead"
		| "confirmDualUseVenueHead"
		| "isVenueCategoryWord"
		| "landmarks"
		| "osmPlaces"
	>

	/**
	 * The database handles behind `deps`, kept separately because lookup interfaces declare no disposal.
	 */
	handle?: Disposable
}

/**
 * The observation routes over the sealed layers, each `null` when its layer is missing or fails to open.
 */
export interface LayerRoutes {
	designation: AuthorityDesignationRoute | null
	soil: SoilCapabilityRoute | null
	coastal: CoastalErosionRoute | null
	zoning: ZoningDesignationRoute | null
}

type LayerDatabasePath = Awaited<ReturnType<typeof resolveLayerDatabasePath>>

/**
 * The route `open` builds over a sealed layer database, or `null` when the
 * database is absent or fails to open.
 */
async function openLayerRoute<Route>(
	databasePath: LayerDatabasePath,
	open: (databasePath: LayerDatabasePath) => Route | Promise<Route>
): Promise<Route | null> {
	if (!(await pathExists(databasePath))) return null

	try {
		return await open(databasePath)
	} catch {
		return null
	}
}

/**
 * The observation routes over the sealed layers in the data root: authority designation
 * from the flood layer, soil capability, coastal erosion from the England coastal layer,
 * and zoning from the Irish zoning layer.
 *
 * The four layer paths resolve before any route opens, so a path that fails to
 * resolve throws with no database handle open.
 * The routes then open in parallel.
 */
export async function loadLayerRoutes(
	options: { dataRoot: PathBuilderLike },
	catalog?: LayerCatalog
): Promise<LayerRoutes> {
	const paths = await allKeyed({
		flood: resolveLayerDatabasePath(options.dataRoot, "flood", catalog),
		soil: resolveLayerDatabasePath(options.dataRoot, "soil", catalog),
		coastal: resolveLayerDatabasePath(options.dataRoot, "coastal", catalog),
		zoning: resolveLayerDatabasePath(options.dataRoot, "zoning", catalog),
	})

	return allKeyed({
		designation: openLayerRoute(paths.flood, async (databasePath) =>
			(await import("#observations/flood-route")).createAuthorityDesignationRoute({ databasePath })
		),
		soil: openLayerRoute(paths.soil, async (databasePath) =>
			(await import("#observations/soil-route")).createSoilCapabilityRoute({ databasePath })
		),
		coastal: openLayerRoute(paths.coastal, async (databasePath) =>
			(await import("#observations/coastal-route")).createCoastalErosionRoute({ databasePath })
		),
		zoning: openLayerRoute(paths.zoning, async (databasePath) =>
			(await import("#observations/zoning-route")).createZoningDesignationRoute({ databasePath })
		),
	})
}

/**
 * Loads the fork-to-entity probe's POI lookup and street-generic test, neither
 * when `poi.db` is absent or the probe is disabled, because the probe needs the
 * street-generic test to keep street queries from matching venues.
 *
 * When `options.poiDB` is supplied, opens only that explicit POI database
 * (plus `osmStreets` for the street tier) without probing sibling station, structure,
 * landmark, or OSM POI databases under `dataRoot`.
 */
export async function loadForkEntityDeps(
	options: { dataRoot: PathBuilderLike; forkEntity: boolean; poiDB?: PathBuilderLike | null },
	catalog?: LayerCatalog
): Promise<ForkEntityProbe> {
	const osmStreets = await openOSMStreets(options.dataRoot, catalog)
	const osmStreetDeps = osmStreets ? { osmStreetTable: () => osmStreets } : {}

	if (options.forkEntity === false) {
		return { deps: osmStreetDeps, ...(osmStreets ? { handle: osmStreets } : {}) }
	}

	if (options.poiDB != null) {
		const [
			{ POILookup },
			{ loadStreetMorphologyFST },
			{ dualUseVenueHeadConfirmed, isVenueCategoryWord, rowFitsVenueHead },
		] = await Promise.all([
			import("@mailwoman/resolver-wof-sqlite/poi"),
			import("@mailwoman/resolver-wof-sqlite/labels/street"),
			import("#poi/venue-head-fit"),
		])

		const streetMorphologyPath = await selectedStreetMorphologyPath(options.dataRoot, catalog)
		const morphology = await loadStreetMorphologyFST(streetMorphologyPath ? { artifactPath: streetMorphologyPath } : {})
		const lookup = new POILookup({ databasePath: options.poiDB })

		return {
			deps: {
				poiLookup: {
					search: (query) => lookup.search(query),
					release: lookup.release ?? null,
				},
				isStreetGeneric: (token: string) => morphology.matcher.walk([token]) !== null,
				rowFitsVenueHead,
				confirmDualUseVenueHead: dualUseVenueHeadConfirmed,
				isVenueCategoryWord,
				...osmStreetDeps,
			},
			handle: {
				[Symbol.dispose]: () => {
					lookup[Symbol.dispose]()
					osmStreets?.[Symbol.dispose]()
				},
			},
		}
	}

	const poiDBPath = await resolveLayerDatabasePath(options.dataRoot, "poi", catalog)
	// The rail-station layer sits beside the conventional poi.db as its own sealed database,
	// because it is built from OSM under a different license and tier than the Overture places in poi.db.
	// It has no registry entry, so it stays at that path when the selection lists a POI database elsewhere.
	const stationsDBPath = resolvePath(dirname(layerDatabasePath(options.dataRoot, "poi")), STATIONS_DATABASE_FILE)
	// The structures layer sits beside poi.db under the same convention, as its own sealed
	// database whose manifest states its contributing sources' licenses.
	const structuresDBPath = resolvePath(dirname(layerDatabasePath(options.dataRoot, "poi")), STRUCTURES_DATABASE_FILE)
	const permissivePaths: string[] = []
	const osmPOIPaths: string[] = []

	for (const path of [poiDBPath, structuresDBPath]) {
		if (await pathExists(path)) {
			permissivePaths.push(path)
		}
	}

	if (await pathExists(stationsDBPath)) {
		await assertOSMLayerAccepted(stationsDBPath)
		osmPOIPaths.push(stationsDBPath)
	}

	// The landmark layer sits beside `poi.db` under the same convention as the stations layer, and answers without it.
	const landmarkDBPath = resolvePath(dirname(layerDatabasePath(options.dataRoot, "poi")), LANDMARK_DATABASE_FILE)

	const landmarkLayer = (await pathExists(landmarkDBPath))
		? new (await import("@mailwoman/resolver-wof-sqlite/landmark")).LandmarkSqliteLookup(landmarkDBPath)
		: null

	const [customerEntityAliases, osmPlaces, osmPOIs] = await Promise.all([
		openCustomerEntityAliasDatabases(options.dataRoot, catalog),
		openOSMPlaces(options.dataRoot, catalog),
		openOSMPOIs(options.dataRoot, catalog),
	])

	const hasAnyPOILookup =
		permissivePaths.length > 0 || osmPOIPaths.length > 0 || osmPOIs != null || customerEntityAliases.lookup != null

	const baseDeps = {
		...osmStreetDeps,
		...(landmarkLayer ? { landmarks: landmarkLayer } : {}),
		...(osmPlaces ? { osmPlaces } : {}),
	}

	const disposeBase = (): void => {
		customerEntityAliases[Symbol.dispose]()
		osmStreets?.[Symbol.dispose]()
		landmarkLayer?.[Symbol.dispose]()
		osmPlaces?.[Symbol.dispose]()
		osmPOIs?.[Symbol.dispose]()
	}

	if (!hasAnyPOILookup) {
		return {
			deps: baseDeps,
			handle: { [Symbol.dispose]: disposeBase },
		}
	}

	const [
		{ POILookup },
		{ loadStreetMorphologyFST },
		{ dualUseVenueHeadConfirmed, isVenueCategoryWord, rowFitsVenueHead },
	] = await Promise.all([
		import("@mailwoman/resolver-wof-sqlite/poi"),
		import("@mailwoman/resolver-wof-sqlite/labels/street"),
		import("#poi/venue-head-fit"),
	])

	// The street-morphology FST the active selection lists, else the loader's own data-root default.
	const streetMorphologyPath = await selectedStreetMorphologyPath(options.dataRoot, catalog)
	const morphology = await loadStreetMorphologyFST(streetMorphologyPath ? { artifactPath: streetMorphologyPath } : {})
	const permissiveLookups = permissivePaths.map((databasePath) => new POILookup({ databasePath }))
	const stationLookups = osmPOIPaths.map((databasePath) => new POILookup({ databasePath }))
	const allOSMLookups = [...stationLookups, ...(osmPOIs ? [osmPOIs] : [])]

	const uniformField = <T extends string>(values: ReadonlyArray<T | null | undefined>): T | null => {
		if (!values.length) return null

		const first = values[0] ?? null

		if (first == null) return null

		return values.every((value) => (value ?? null) === first) ? first : null
	}

	const mergePOILookups = (lookups: ReadonlyArray<InstanceType<typeof POILookup>>) => ({
		search: (query: Parameters<InstanceType<typeof POILookup>["search"]>[0]) =>
			lookups.flatMap((lookup) =>
				lookup.search(query).map((hit) => ({
					...hit,
					source: hit.source ?? lookup.source ?? null,
					license: hit.license ?? lookup.license ?? null,
				}))
			),
		release: uniformField(lookups.map((lookup) => lookup.release)),
		source: uniformField(lookups.map((lookup) => lookup.source)),
		license: uniformField(lookups.map((lookup) => lookup.license)),
	})

	return {
		deps: {
			...(customerEntityAliases.lookup ? { privatePOILookup: customerEntityAliases.lookup } : {}),
			...(permissiveLookups.length ? { poiLookup: mergePOILookups(permissiveLookups) } : {}),
			...(allOSMLookups.length ? { osmPOILookup: mergePOILookups(allOSMLookups) } : {}),
			isStreetGeneric: (token: string) => morphology.matcher.walk([token]) !== null,
			rowFitsVenueHead,
			confirmDualUseVenueHead: dualUseVenueHeadConfirmed,
			isVenueCategoryWord,
			...baseDeps,
		},
		handle: {
			[Symbol.dispose]: () => {
				for (const lookup of permissiveLookups) {
					lookup[Symbol.dispose]()
				}

				for (const lookup of stationLookups) {
					lookup[Symbol.dispose]()
				}

				disposeBase()
			},
		},
	}
}
