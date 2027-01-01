// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OGC API Common, Features, Search, and DGGS engine wiring over the shared `mailwoman serve` slot.
 *
 * The OGC routes share the server's {@link GeocodeSessionSlot}.
 * `/search` and `/collections` open no duplicate classifier or gazetteer handles.
 * `/reload` refreshes the session behind `/search`.
 */

import {
	type AncestorsOf,
	geocodeSearchHits,
	itemsRefusal,
	OGCCollectionID,
	type OGCEngine,
	type OGCItemSource,
	type OGCServedCollection,
	placeItemSource,
	regionLayerFiles,
	type RegionLayerProbe,
	servedCollections,
} from "@mailwoman/api/ogc"
import { worldCountries } from "@mailwoman/codex/country/sets"
import type { LayerTerms } from "@mailwoman/core/layers/provenance"
import { parseDataPolicy } from "@mailwoman/license/refusals"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import type { NamedPath } from "@mailwoman/platform-node/paths"
import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import {
	PostcodePlaceBrowser,
	wofDatabaseHoldsPostcodes,
} from "@mailwoman/resolver-wof-sqlite/candidate/postcode-browse"
import { WOFPlaceBrowser } from "@mailwoman/resolver-wof-sqlite/lookup/browse"
import type { PathBuilderLike } from "path-ts"

import { readSourceLocations, type SourceLocations } from "#data/terms/source-locations"
import { type ArtifactFreshness, ManifestState, readFreshness } from "#diagnostics/freshness"
import { existingWOFDatabasePaths, resolveCandidateDBPath } from "#engine/resolver-backend"
import { $public } from "#env"
import { resolveLayerDatabasePath } from "#geocode/layers/paths"
import type { GeocodeSessionSlot } from "#geocode/session/slot"

/**
 * Options for wiring the OGC API surface over a live {@link GeocodeSessionSlot}.
 */
export interface ServeOGCOptions {
	/**
	 * Serve `/collections/{collectionId}/items` for bulk browsing when permitted by `MAILWOMAN_DATA_POLICY`.
	 *
	 * @defaultValue `false`
	 */
	serveItems?: boolean
	/**
	 * Explicit `--candidate-db` override, or null/undefined to use the conventional path.
	 */
	candidateDB?: string | null
	/**
	 * Explicit `--poi-db` path when the operator supplied one.
	 */
	poiDB?: string | null
	/**
	 * Data root used to resolve conventional layer databases such as `poi.db`.
	 */
	dataRoot?: PathBuilderLike
}

/**
 * Live OGC engine plus its startup summary lines and disposable item browsers.
 */
export interface ServeOGC extends Disposable {
	engine: OGCEngine
	serveItems: boolean
	bannerLines: readonly string[]
}

function layerTermsOf(artifact: ArtifactFreshness): LayerTerms {
	return {
		name: artifact.version?.split("@")[0] ?? artifact.name,
		license: artifact.license,
		attribution: artifact.attribution,
		source: artifact.sources?.[0] ?? null,
	}
}

async function regionLayerTerms(
	probes: readonly RegionLayerProbe[],
	sourceLocations: SourceLocations["table"]
): Promise<Map<OGCCollectionID, Pick<OGCServedCollection, "layers" | "unreadRegions">>> {
	const files = regionLayerFiles(probes)
	const paths = [...new Set(files.map(({ path }) => path))]
	const { artifacts } = await readFreshness(paths.map((path) => ({ name: path, path })))
	const byPath = new Map(artifacts.map((artifact) => [artifact.path, artifact]))
	const terms = new Map<OGCCollectionID, { layers: Map<string, LayerTerms>; unread: Set<string> }>()

	for (const file of files) {
		const entry = terms.get(file.collection) ?? { layers: new Map(), unread: new Set() }
		const artifact = byPath.get(file.path)

		terms.set(file.collection, entry)

		if (artifact?.manifest !== ManifestState.Present) {
			entry.unread.add(file.region)

			continue
		}

		const layer = { ...layerTermsOf(artifact), sourceLocations: { ...sourceLocations, ...file.sourceLocations } }
		const key = `${layer.license} ${layer.source?.split(":")[0]} ${layer.attribution}`

		if (!entry.layers.has(key)) {
			entry.layers.set(key, layer)
		}
	}

	return new Map(
		[...terms].map(([collection, { layers, unread }]) => [
			collection,
			{ layers: [...layers.values()], ...(unread.size ? { unreadRegions: unread.size } : {}) },
		])
	)
}

interface OpenedItems {
	source: OGCItemSource | null
	disposable: Disposable | null
	bannerLines: string[]
}

function openPlaceItems(
	serveItems: boolean,
	admin: ArtifactFreshness | undefined,
	ancestorsOf: AncestorsOf | undefined
): OpenedItems {
	if (!serveItems) {
		return {
			source: null,
			disposable: null,
			bannerLines: ["  items: off, because bulk browsing is opt-in; pass --serve-items to serve them"],
		}
	}

	if (!admin) {
		return {
			source: null,
			disposable: null,
			bannerLines: ["  places items: none, because no admin gazetteer database was found"],
		}
	}

	const adminDBPath = admin.path
	const license = admin.license
	const refusal = itemsRefusal(license, parseDataPolicy($public.MAILWOMAN_DATA_POLICY))

	if (refusal) {
		return {
			source: null,
			disposable: null,
			bannerLines: [`  places items: none, because ${refusal} in ${adminDBPath}`],
		}
	}

	try {
		const browser = new WOFPlaceBrowser({ databasePath: adminDBPath })

		return {
			source: placeItemSource(browser, ancestorsOf),
			disposable: browser,
			bannerLines: [`  places items: ${adminDBPath} (${license ?? "license unrecorded in layer_manifest"})`],
		}
	} catch (error) {
		return {
			source: null,
			disposable: null,
			bannerLines: [
				`  places items: none, because ${adminDBPath} can't be paged: ${error instanceof Error ? error.message : String(error)}`,
			],
		}
	}
}

interface OpenedPostcodeItems extends OpenedItems {
	held: boolean
}

function openPostcodeItems(
	serveItems: boolean,
	candidateDB: string | null,
	wofPaths: readonly string[],
	candidate: ArtifactFreshness | undefined,
	ancestorsOf: AncestorsOf | undefined
): OpenedPostcodeItems {
	if (!candidateDB) {
		const held = wofPaths.some((path) => wofDatabaseHoldsPostcodes(path))

		return {
			held,
			source: null,
			disposable: null,
			bannerLines: serveItems && held ? ["  postcodes items: none, because no candidate gazetteer was opened"] : [],
		}
	}

	let browser: PostcodePlaceBrowser

	try {
		browser = new PostcodePlaceBrowser({ databasePath: candidateDB })
	} catch (error) {
		return {
			held: true,
			source: null,
			disposable: null,
			bannerLines: serveItems
				? [
						`  postcodes items: none, because ${candidateDB} can't be paged: ${error instanceof Error ? error.message : String(error)}`,
					]
				: [],
		}
	}

	const held = browser.holdsPostcodes()

	if (!serveItems || !held) {
		browser[Symbol.dispose]()

		return { held, source: null, disposable: null, bannerLines: [] }
	}

	const license = candidate?.license ?? null
	const refusal = itemsRefusal(license, parseDataPolicy($public.MAILWOMAN_DATA_POLICY))

	if (refusal) {
		browser[Symbol.dispose]()

		return {
			held,
			source: null,
			disposable: null,
			bannerLines: [`  postcodes items: none, because ${refusal} in ${candidateDB}`],
		}
	}

	return {
		held,
		source: placeItemSource(browser, ancestorsOf),
		disposable: browser,
		bannerLines: [`  postcodes items: ${candidateDB} (${license ?? "license unrecorded in layer_manifest"})`],
	}
}

/**
 * Builds the grid-only OGC engine used when the server boots without a gazetteer.
 *
 * A parse-only container without `/data` mounted uses this engine.
 */
export function createStatelessOGCEngine(): OGCEngine {
	return {
		collections: [
			{ id: OGCCollectionID.PlusCodes, regions: null, layers: [] },
			{ id: OGCCollectionID.DIGIPIN, regions: null, layers: [] },
			{ id: OGCCollectionID.SpatialID, regions: null, layers: [] },
		],
		search: async () => [],
	}
}

/**
 * Builds the live OGC API engine over the shared {@link GeocodeSessionSlot}.
 */
export async function createServeOGC(slot: GeocodeSessionSlot, options: ServeOGCOptions = {}): Promise<ServeOGC> {
	const serveItems = options.serveItems === true
	const session = slot.session
	const { lookup, regionDatabases, nationalSources, osm } = session.services

	const ancestorsOf: AncestorsOf | undefined = lookup.ancestors
		? (wofID) => slot.session.services.lookup.ancestors?.(wofID) ?? []
		: undefined

	const countries = worldCountries()
	const countryCodeOf = (code: string): string => code.toUpperCase()

	const probes: RegionLayerProbe[] = [
		{ provider: regionDatabases, keys: regionDatabases.regions(), regionOf: countryCodeOf },
		...nationalSources.map((provider) => ({ provider, keys: countries, regionOf: countryCodeOf })),
		...(osm ? [{ provider: osm, keys: countries, regionOf: countryCodeOf }] : []),
	]

	const explicitWOF = $public.MAILWOMAN_WOF_DB ? extractDelimited($public.MAILWOMAN_WOF_DB) : null
	const wofPaths = await existingWOFDatabasePaths(explicitWOF)
	const candidateDB = await resolveCandidateDBPath(options.candidateDB ?? null)
	const adminDBPath = wofPaths[0]

	const gazetteerTargets: NamedPath[] = []

	if (candidateDB) {
		gazetteerTargets.push({ name: "gazetteer", path: candidateDB })
	} else {
		for (const [index, path] of wofPaths.entries()) {
			gazetteerTargets.push({ name: `gazetteer-database-${index}`, path })
		}
	}

	if (adminDBPath && !gazetteerTargets.some((artifact) => artifact.path === adminDBPath)) {
		gazetteerTargets.push({ name: "reverse-admin", path: adminDBPath })
	}

	const { artifacts } = await readFreshness(gazetteerTargets)
	const admin = artifacts.find((artifact) => artifact.path === adminDBPath)
	const candidate = artifacts.find((artifact) => artifact.path === candidateDB)
	const searchLayers = artifacts.filter((artifact) => artifact.name !== "reverse-admin").map(layerTermsOf)
	const placeLayers = artifacts.map(layerTermsOf)

	const placeItems = openPlaceItems(serveItems, admin, ancestorsOf)
	const postcodeItems = openPostcodeItems(serveItems, candidateDB, wofPaths, candidate, ancestorsOf)

	const itemsOf = (id: OGCCollectionID): OGCItemSource | null => {
		if (id === OGCCollectionID.Places) return placeItems.source

		if (id === OGCCollectionID.Postcodes) return postcodeItems.source

		return null
	}

	const regional = await regionLayerTerms(probes, (await readSourceLocations()).table)

	const venuesEnabled = session.services.forkEntity.deps.poiLookup != null

	let poiPath: string | null = options.poiDB ?? null

	if (!poiPath && venuesEnabled) {
		const conventionalPOIPath = await resolveLayerDatabasePath(
			options.dataRoot ?? dataRootPath(),
			"poi",
			session.services.selection.catalog
		)

		if (await pathExists(conventionalPOIPath)) {
			poiPath = conventionalPOIPath.toString()
		}
	}

	const poiArtifact = poiPath ? (await readFreshness([{ name: "poi", path: poiPath }])).artifacts[0] : undefined
	const poiLayers = poiArtifact?.manifest === ManifestState.Present ? [layerTermsOf(poiArtifact)] : undefined

	const layersOf = (id: OGCCollectionID): Pick<OGCServedCollection, "layers" | "unreadRegions"> => {
		switch (id) {
			case OGCCollectionID.Places:
				return { layers: placeLayers }
			case OGCCollectionID.Postcodes:
				return { layers: searchLayers }
			case OGCCollectionID.Venues:
				return poiLayers ? { layers: poiLayers } : {}
			case OGCCollectionID.PlusCodes:
			case OGCCollectionID.DIGIPIN:
			case OGCCollectionID.SpatialID:
				return { layers: [] }
			case OGCCollectionID.Addresses:
			case OGCCollectionID.Streets:
				return regional.get(id) ?? { layers: [] }
		}
	}

	const collections = servedCollections(probes, { postcodes: postcodeItems.held, venues: venuesEnabled }).map(
		(collection) => {
			const items = itemsOf(collection.id)

			return { ...collection, ...layersOf(collection.id), ...(items ? { items } : {}) }
		}
	)

	const engine: OGCEngine = {
		collections,
		async search(q, searchOptions) {
			return slot.run(async (activeSession) => {
				const { result: geocoded } = await activeSession.geocode(q, {
					...(searchOptions?.includePositions ? { includePositions: true } : {}),
					...(searchOptions?.positionPreference ? { positionPreference: searchOptions.positionPreference } : {}),
					...(searchOptions?.profile ? { profile: searchOptions.profile } : {}),
				})

				const activeAncestors = activeSession.services.lookup.ancestors?.bind(activeSession.services.lookup)

				return geocodeSearchHits(
					geocoded,
					activeAncestors,
					searchOptions?.includeISO19160Part4 ? { includeISO19160Part4: true } : undefined
				)
			})
		},
	}

	const bannerLines: string[] = [
		...collections.map(
			({ id, regions, items }) =>
				`  collection ${id}: ${regions ? regions.join(" ") : "worldwide"}${items ? ", serves items" : ""}`
		),
		...placeItems.bannerLines,
		...postcodeItems.bannerLines,
		"  dggs: on (h3, spatial-id-v1.2, plus-codes, digipin)",
	]

	const disposables = [placeItems.disposable, postcodeItems.disposable].filter(
		(handle): handle is Disposable => handle != null
	)

	return {
		engine,
		serveItems: placeItems.source != null || postcodeItems.source != null,
		bannerLines,
		[Symbol.dispose]: () => {
			for (const handle of disposables) {
				handle[Symbol.dispose]()
			}
		},
	}
}
