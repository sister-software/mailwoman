// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * `useGeocoderRuntime` — the app's runtime assembly.
 *
 * It builds the real {@link GeocoderRuntime} that `@mailwoman/react/map`'s geocoder consumes,
 * injecting the browser runtime's loaders into `@mailwoman/react`'s `useReleaseRuntime`
 * orchestration and wrapping the loaded assets with the map surface.
 *
 * This is application code on purpose.
 * `@mailwoman/react` keeps its runtime hook free of the ONNX, httpvfs and maplibre graph.
 * This assembly imports all three.
 */

import { openPlaceAutocompleteIndex } from "@mailwoman/browser-runtime/autocomplete-index"
import { parseStageLabelsFor, projectCascadeHits } from "@mailwoman/browser-runtime/classify"
import type { ReleaseInfo, ReleasesManifest } from "@mailwoman/browser-runtime/manifest"
import { fetchReleasesManifest } from "@mailwoman/browser-runtime/manifest"
import { postcodeFallbackKeys } from "@mailwoman/browser-runtime/postcode-fallback"
import type { ParseTraceLike } from "@mailwoman/browser-runtime/types"
import type { PostalStandard } from "@mailwoman/codex/address/standardize"
import type { LoadLedgerSnapshot } from "@mailwoman/core/asset/load-ledger"
import { startEarly } from "@mailwoman/core/async/promises"
import { walkNodes } from "@mailwoman/core/decoder"
import type {
	ParseResult,
	ParsedComponent,
	ResolvedPlaceView,
	ComponentMatch,
} from "@mailwoman/core/pipeline/client-result"
import type { ReleaseManifest } from "@mailwoman/react"
import { useReleaseRuntime } from "@mailwoman/react"
import type {
	AutocompleteRequestOptions,
	GeocoderRuntime,
	MapBias,
	PlaceTarget,
	ResolvedMapPlace,
	Suggestion,
} from "@mailwoman/react/map"
import type { PlaceGeometry } from "@mailwoman/react/map/overlays/geometry"
import type { PlaceHierarchyStep } from "@mailwoman/react/pipeline/ResolvedPlace"
import {
	type AddressLayerRegionEntry,
	selectAddressLayerRegion,
	subdivisionOfResolvedTree,
} from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import type { ResolveBias } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import { resolvedSpanResults, runCascade, statedStreetScope } from "@mailwoman/resolver-wof-wasm/browser-cascade"
import { resolveStreet, type StreetResolution } from "@mailwoman/resolver-wof-wasm/httpvfs/street"
import { RemoteAutocompleteLookup } from "@mailwoman/resolver-wof-wasm/remote/autocomplete"
import { LandmarkSource } from "@mailwoman/resolver-wof-wasm/remote/landmark"
import {
	readStreetFromTable,
	RemoteStreetTable,
	type StreetTableAnswer,
} from "@mailwoman/resolver-wof-wasm/remote/street"
import { AbortKind, AbortReason } from "@mailwoman/sdk/async/abort"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import { postPruneMessage } from "@mailwoman/service-worker-cache/prune"
import type { Coordinates2D } from "@mailwoman/spatial"
import { isLatLonBounds, type LatLonBounds } from "@mailwoman/spatial/bbox"
import type { ServiceRegistry } from "async-init"
import { INTERP_RADIUS_CALIBRATION, interpCalibrationForRegion } from "mailwoman/street/interp-calibration"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { EarthConfig } from "#config"
import { pageSearchParam } from "#routes"
import type { PolygonDB } from "#runtime/basemap"
import { putBoundedLRU } from "#runtime/bounded-lru"
import { ClosingLRU } from "#runtime/closing-lru"
import { buildCrossingCandidate, resolveLocalCrossing } from "#runtime/crossing-lookup"
import type { LocalFallbackRuntime } from "#runtime/local-fallback"
import { GazetteerService, PolygonDatabaseService, retireFailedHandle } from "#runtime/page-services"
import {
	landmarkLayer,
	lookupPlaceAncestors,
	lookupPlaceWikidataID,
	placeTargetResult,
	resolvePlaceTarget,
} from "#runtime/place/target"
import { locatePointQuery, pointQueryResult } from "#runtime/point/place"
import { loadPointReader } from "#runtime/point/point-reader"
import {
	buildStreetResolutionCandidate,
	buildTableStreetCandidates,
	projectLocalStandardized,
} from "#runtime/project-standardized"
import {
	ancestorSubdivisionOfPlaces,
	loadAddressLayerManifest,
	localityNamesOfTree,
	OPEN_STREET_EXTRACT_LIMIT,
	openStreetLookups,
	type StreetLookups,
} from "#runtime/street-lookups"
import { loadUnderseaIndex, underseaPlaceView } from "#runtime/undersea"
import {
	usePageScope,
	useReleaseAssetLoader,
	useStackReloads,
	type WorkerReleaseAssets,
} from "#runtime/use/gazetteer-reload"
import { useGeoBias, type GeoBiasControl } from "#runtime/use/geo-bias"
import {
	AUTOCOMPLETE_LIMIT,
	mergeUnderseaSuggestions,
	queryLocalEarthAutocomplete,
} from "#runtime/use/local-autocomplete"
import { useEarthMapStyle, useEarthOverlays } from "#runtime/use/map-surface"
import { readWOFPlace } from "#runtime/wof-place"

/**
 * The most other streets the candidate list shows after the street table's answer.
 */
const STREET_ALTERNATIVE_LIMIT = 4

/**
 * The smallest radius a street table answer draws, so a short street stays visible on the map.
 */
const STREET_MIN_RADIUS_METERS = 25

/**
 * Maximum number of fetched place polygons kept resident in React state.
 */
export const POLYGON_CACHE_LIMIT = 64

/**
 * Spans that together make up the street name — assembled in source order for the situs/interp query.
 */
const STREET_COMPONENT_TAGS = new Set(["street", "street_prefix", "street_prefix_particle", "street_suffix"])

/**
 * Spans that name the two roads of an intersection.
 */
const CROSSING_COMPONENT_TAGS = new Set(["intersection_a", "intersection_b"])

interface CandidateExtras {
	bbox: ResolvedPlaceView["bbox"] | null
	tier: "address_point" | "interpolated" | null
	uncertaintyM: number | null
}

export interface GeocoderRuntimeHandle {
	runtime: GeocoderRuntime
	releases: ReleaseInfo[]
	geoBias: GeoBiasControl
	calibrator: ((raw: number) => number) | null
	/**
	 * Resolves `null` when the classifier bundle predates the `traceParse` hook or the trace fails.
	 * Feature-detect via {@link supportsTrace}.
	 */
	traceParse: (input: string) => Promise<ParseTraceLike | null>
	supportsTrace: boolean
	/**
	 * Why the gazetteer failed to open for the loaded release, or `null`.
	 *
	 * Parses still run without it, so the page shows the failure as a degraded state.
	 */
	gazetteerError: string | null
	/**
	 * The ledger of the current or last release load, `null` before a load reports one.
	 */
	loadLedger: LoadLedgerSnapshot | null
	/**
	 * Loads the release's classifier and gazetteer again without a page reload,
	 * or `null` when the runtime loads no release in the page.
	 */
	reloadStack: (() => void) | null
	/**
	 * Reopens the gazetteer and keeps the loaded classifier, or `null`
	 * when the runtime has no gazetteer to reopen.
	 */
	reloadGazetteer: (() => Promise<void>) | null
	/**
	 * Reloads the classifier and keeps the open gazetteer, or `null` when there's no gazetteer to keep.
	 */
	reloadModel: (() => void) | null
	/**
	 * Resolves the Wikidata QID for a resolved place, reading any side-channel QID first
	 * and falling back to the gazetteer's `concordances` table by `spr_id`.
	 */
	lookupWikidataID: (place: ResolvedPlaceView) => Promise<string | null>
	/**
	 * Reads the WOF containment chain of `sprID` from its immediate parent upward.
	 */
	lookupAncestors: (sprID: number) => Promise<ReadonlyArray<PlaceHierarchyStep>>
	/**
	 * Mounts a deferred overlay `<Source>` on demand when the user enables one of its layers.
	 */
	activateOverlay?: (overlayID: string, visibleLayerIDs: readonly string[]) => void
}

export interface GeocoderRuntimeOptions {
	config: EarthConfig
	/**
	 * Initial map center as `[lon, lat]`.
	 */
	initialCenter: Coordinates2D
	/**
	 * Initial map zoom.
	 * Defaults to 3.
	 */
	initialZoom?: number
	/**
	 * Shared page service scope when another runtime owns `CandidateDatabaseService`,
	 * `GazetteerService`, and `CandidateLookupService`.
	 */
	pageScope?: () => ServiceRegistry
}

/**
 * The entry module starts this releases-manifest fetch before React mounts.
 * The first manifest load takes this promise.
 */
let earlyManifest: Promise<ReleasesManifest | null> | null = null

/**
 * Start the releases-manifest fetch ahead of the first render, so the model download
 * begins as soon as the manifest arrives rather than after the app has mounted.
 *
 * The first manifest load of {@link useGeocoderRuntime} takes this promise.
 * Every later load fetches afresh.
 */
export function prefetchReleasesManifest(): void {
	if (modelDisabled()) return

	// The hook awaits and reports a failure, so the early promise must not report it a second time.
	earlyManifest ??= startEarly(fetchReleasesManifest())
}

/**
 * Returns true when the page URL contains `?no-model`.
 *
 * Map-style work needs the basemap only, and the model download is tens of megabytes per load.
 * With the flag the runtime receives no manifest, so it loads no release and the geocoder stays idle.
 */
function modelDisabled(): boolean {
	return pageSearchParam("no-model") !== null
}

/**
 * Rethrows a range-read failure with its cause stated.
 *
 * Offline, the gazetteer answers only from the range chunks the service worker cached while online.
 * A read past them fails inside SQLite as `SQLITE_IOERR_READ`, a disk I/O error that hides the cause.
 */
export async function explainReadFailure(error: unknown): Promise<never> {
	const { isSQLiteReadFailure } = await import("@mailwoman/resolver-wof-wasm/httpvfs/database")

	if (isSQLiteReadFailure(error)) {
		throw new Error(
			"The gazetteer could not read the pages this query needs: they are not cached on this device, and the network did not answer.",
			{ cause: error }
		)
	}

	throw error
}

export function takeReleasesManifest(): Promise<ReleasesManifest | null> {
	if (modelDisabled()) return Promise.resolve(null)

	const early = earlyManifest

	earlyManifest = null

	return early ?? fetchReleasesManifest()
}

/**
 * Headless local parser and resolver state shared by {@link useGeocoderRuntime}
 * and {@link useHeadlessGeocoderRuntime}.
 *
 * Keeps map style and overlay hooks out of the core so an offline fallback mount
 * never re-fetches `planet.v4.json` or duplicates overlay state.
 */
function useLocalGeocoderCore({
	config,
	pageScope: sharedPageScope,
}: Pick<GeocoderRuntimeOptions, "config" | "pageScope">) {
	const { sqliteRuntimeBaseURL } = config

	const loadManifest = useCallback(async (): Promise<ReleaseManifest<ReleaseInfo> | null> => takeReleasesManifest(), [])

	const resolvedPageScope = usePageScope(sqliteRuntimeBaseURL, sharedPageScope)
	const activeScopeRef = useRef<ServiceRegistry | null>(null)

	/**
	 * The scope of the page's range-read handles, created on the first read after a mount or a base change.
	 */
	const pageScope = useCallback((): ServiceRegistry => {
		const scope = resolvedPageScope()

		activeScopeRef.current = scope

		return scope
	}, [resolvedPageScope])

	const { loadAssets, disposeAssets } = useReleaseAssetLoader(pageScope)
	const rt = useReleaseRuntime<WorkerReleaseAssets, ReleaseInfo>({ loadManifest, loadAssets, disposeAssets })
	const { reloadGazetteer, reloadModel } = useStackReloads(rt, pageScope)

	useEffect(() => {
		if (rt.selectedVersion) {
			postPruneMessage(rt.selectedVersion)
		}
	}, [rt.selectedVersion])

	/*
	 * These callbacks read `rt.assets` and name it as a dependency.
	 *
	 * A callback that parses with a bundle changes when the bundle changes.
	 * A ref mirror lost a child-first effect race (a ref written during render is a value React may discard).
	 */

	const geoBias = useGeoBias()

	// Per-candidate map-render extras, keyed by the candidate object `useParsePipeline` hands back verbatim.
	const extrasRef = useRef<WeakMap<ResolvedPlaceView, CandidateExtras>>(new WeakMap())
	// Lazy street-tier situs/interp lookups by parsed state/country slug, the least recently used closed past the limit.
	const [streetLookups] = useState(() => new ClosingLRU<StreetLookups>(OPEN_STREET_EXTRACT_LIMIT))
	// The cache is state rather than a ref so a landed polygon rebuilds `resolveMapPlace`
	// through `useGeocode`'s mapPlace memo.
	// Value `undefined` = unfetched, `null` = fetched-absent (fall through to bbox), geometry = present.
	const polygonInflightRef = useRef<Set<number>>(new Set())
	const [polygonCache, setPolygonCache] = useState<Map<number, PlaceGeometry | null>>(() => new Map())

	// URLs are version-scoped, so reset polygon state on version change.
	// The cleanup closes the polygon file's handle, and the next read opens it again.
	useEffect(() => {
		polygonInflightRef.current = new Set()
		// oxlint-disable-next-line react/set-state-in-effect -- Polygon IDs and cached geometry are scoped to the selected release.
		setPolygonCache(new Map())

		return () => {
			// The scope may already be disposed, as on unmount, and its disposal closes the file too.
			void activeScopeRef.current
				?.invalidate(PolygonDatabaseService, new AbortReason(AbortKind.Superseded))
				.catch(() => {})
		}
	}, [rt.selectedVersion])

	// Street extracts opened from this runtime base are closed when the base changes or the map unmounts.
	useEffect(
		() => () => {
			activeScopeRef.current = null
			streetLookups.clear()
		},
		[sqliteRuntimeBaseURL, streetLookups]
	)

	/**
	 * The boundary file, opened once.
	 *
	 * Its ids follow the gazetteer, so every model release reads one file.
	 *
	 * A failed open is forgotten so the next read tries again.
	 */
	const ensurePolygonDB = useCallback(
		(): Promise<PolygonDB> => pageScope().resolve(PolygonDatabaseService),
		[pageScope]
	)

	/**
	 * A `wof:` query's place, from the containment chain and the release's polygon.
	 *
	 * The polygon lands in the cache so the map draws it without a second read.
	 */
	const readWOF = useCallback(
		async (id: number): Promise<ResolvedPlaceView> => {
			const [gazetteer, polygons] = await Promise.all([pageScope().resolve(GazetteerService), ensurePolygonDB()])
			const { place, geometry } = await readWOFPlace(gazetteer, id, polygons)

			setPolygonCache((prev) => putBoundedLRU(prev, id, geometry, POLYGON_CACHE_LIMIT))

			return place
		},
		[ensurePolygonDB, pageScope]
	)

	const ensureStreetLookups = useCallback(
		async (country: string, region: AddressLayerRegionEntry): Promise<StreetLookups | null> =>
			streetLookups.get(region.lookup.path, () => openStreetLookups(country, region, sqliteRuntimeBaseURL)),
		[sqliteRuntimeBaseURL, streetLookups]
	)

	const getGazetteer = useCallback(
		() =>
			pageScope()
				.resolve(GazetteerService)
				.catch(() => null),
		[pageScope]
	)

	const lookupWikidataID = useCallback(
		(place: ResolvedPlaceView) => lookupPlaceWikidataID(place, getGazetteer),
		[getGazetteer]
	)

	const lookupAncestors = useCallback((sprID: number) => lookupPlaceAncestors(sprID, getGazetteer), [getGazetteer])

	const runParseWithBias = useCallback(
		async (
			input: string,
			bias: MapBias | null,
			hooks: {
				onStage: (stage: number) => void
				target?: PlaceTarget | null
				includeStandardized?: boolean
				postalStandard?: PostalStandard
			}
		): Promise<ParseResult> => {
			if (hooks.target) {
				hooks.onStage(0)

				const started = performance.now()

				const place = await resolvePlaceTarget(input, hooks.target, {
					getGazetteer: () =>
						pageScope()
							.resolve(GazetteerService)
							.catch(() => null),
					readWOF,
					underseaFeaturesURL: config.underseaFeaturesURL,
				})

				if (place) {
					if (place.bbox) {
						extrasRef.current.set(place, { bbox: place.bbox, tier: null, uncertaintyM: null })
					}

					return placeTargetResult(input, place, performance.now() - started)
				}
			}

			// A point query has its own decoder, so the classifier never reads it.
			// The reader takes trimmed text, so the typed input is trimmed here.
			const point = (await loadPointReader())(input.trim())

			if (point) {
				hooks.onStage(0)

				const started = performance.now()
				const place = await locatePointQuery(point, bias, readWOF).catch(explainReadFailure)

				return pointQueryResult(input, point, place, performance.now() - started)
			}

			const assets = rt.assets

			if (!assets) throw new Error("Classifier not ready")
			hooks.onStage(0)

			// The undersea index loads while the parse runs.
			// When the load fails, the search reads only the admin gazetteer.
			const underseaLoad = loadUnderseaIndex(config.underseaFeaturesURL).catch((error: unknown) => {
				console.warn("[mailwoman earth] undersea names unavailable", error)

				return null
			})

			const underseaPlaces = async (): Promise<ResolvedPlaceView[]> => {
				const places = ((await underseaLoad)?.match(input) ?? []).map(underseaPlaceView)

				for (const place of places) {
					extrasRef.current.set(place, { bbox: place.bbox, tier: null, uncertaintyM: null })
				}

				return places
			}

			// The classify front half runs inside the Parser Web Worker: query-shape/kind,
			// script family routing, pair-index selection, neural runPipeline, and tree flatten,
			// forwarding `onStage(1)` between shape and classify.
			const { tree, nodes, kindResult, knownFormats, timing, fstActive, fstProvenance } = await assets.client.classify(
				input,
				{ onClassifierStart: () => hooks.onStage(1) }
			)

			const localityNode = nodes.find((n) => n.tag === "locality")

			const stateNode = nodes
				.filter((n) => n.tag === "region")
				.toSorted((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))[0]

			const subregionNode = nodes.find((n) => n.tag === "subregion")
			const postcodeNode = nodes.find((n) => n.tag === "postcode")

			let streetResolution: StreetResolution | null = null

			const streetParts = nodes
				.filter((n) => STREET_COMPONENT_TAGS.has(n.tag) && String(n.value ?? "").trim())
				.toSorted((a, b) => (a.start ?? 0) - (b.start ?? 0))

			const streetValue = streetParts.map((n) => String(n.value).trim()).join(" ")
			const houseNumberNode = nodes.find((n) => n.tag === "house_number")

			const asView = (nds: typeof nodes): ParsedComponent[] =>
				nds.map((n) => ({
					tag: n.tag || "unknown",
					value: n.value,
					confidence: n.confidence,
					start: n.start,
					end: n.end,
				}))

			const wofLookup = assets?.lookup ?? null

			if (!wofLookup) {
				const undersea = await underseaPlaces()

				return {
					input,
					tree,
					nodes: asView(nodes),
					resolved: undersea[0] ?? null,
					candidates: undersea,
					kindResult,
					fstActive,
					fstProvenance,
					timing: { ...timing, resolve: null },
				}
			}

			hooks.onStage(2)

			// Open the polygon DB now (no await) so its worker spawn overlaps the cascade below.
			ensurePolygonDB()

			// Viewport bias: the map center as a population-ceilinged soft proximity hint,
			// with a granted device location joining as a weaker second hint.
			const resolveBias: ResolveBias = []

			if (bias) {
				resolveBias.push({ lat: bias.center[1], lon: bias.center[0], weight: 1 })
			}

			if (geoBias.locationRef.current) {
				resolveBias.push({ ...geoBias.locationRef.current, weight: 0.6 })
			}

			const tBeforeResolve = performance.now()

			let resolvedRoots: readonly AddressNode[] = []

			const cascadeHits = await runCascade(wofLookup, tree, input, resolveBias, {
				landmarks: landmarkLayer(config.landmarkAPIURL, LandmarkSource.Wikidata),
				osmPlaces: landmarkLayer(config.landmarkAPIURL, LandmarkSource.OpenStreetMap),
				onResolved: (roots) => {
					resolvedRoots = roots
				},
			}).catch(explainReadFailure)

			// Select the address-layer file from the resolved country's manifest using the
			// resolved subdivision or point, with no country or state list in code.
			// Countries without a published address-layer manifest read the street table instead.
			const { places, country, postcodePoint: statedPostcodePoint } = statedStreetScope(resolvedRoots)

			const subdivision =
				subdivisionOfResolvedTree(resolvedRoots) ?? (await ancestorSubdivisionOfPlaces(wofLookup, country, places))

			const resolvedLocalityNode = [...walkNodes([...resolvedRoots])].find(
				(n) => n.tag === "locality" && n.lat != null && n.lon != null
			)

			const resolvedRegionNode = [...walkNodes([...resolvedRoots])].find(
				(n) => n.tag === "region" && n.lat != null && n.lon != null
			)

			const localityExtent: LatLonBounds | null = isLatLonBounds(resolvedLocalityNode?.metadata?.["resolver_bbox"])
				? resolvedLocalityNode!.metadata!["resolver_bbox"]
				: null

			const localityBbox: LatLonBounds | null =
				resolvedLocalityNode?.lat != null && resolvedLocalityNode.lon != null
					? (localityExtent ?? {
							minLat: resolvedLocalityNode.lat - 0.25,
							maxLat: resolvedLocalityNode.lat + 0.25,
							minLon: resolvedLocalityNode.lon - 0.25,
							maxLon: resolvedLocalityNode.lon + 0.25,
						})
					: null

			const localities = localityNamesOfTree(resolvedRoots)

			const resolvedPoint =
				places[0] ??
				statedPostcodePoint ??
				(resolvedRegionNode?.lat != null && resolvedRegionNode.lon != null
					? { lat: resolvedRegionNode.lat, lon: resolvedRegionNode.lon }
					: null)

			let tableAnswer: StreetTableAnswer | null = null
			let streetNote: string | null = null
			let searchedAddressLayer = false

			if (streetValue && houseNumberNode?.value && country) {
				const manifest = await loadAddressLayerManifest(country)

				if (manifest) {
					const selectedRegion = selectAddressLayerRegion(manifest, { subdivision, point: resolvedPoint })

					if (selectedRegion) {
						searchedAddressLayer = true
						streetNote = `searched the ${selectedRegion.region} street data`

						try {
							const street = await ensureStreetLookups(country, selectedRegion)

							const unitNode = [...walkNodes([...resolvedRoots])].find((n) => n.tag === "unit" && n.value.trim())

							streetResolution = street
								? await resolveStreet(
										{
											street: streetValue,
											houseNumber: String(houseNumberNode.value),
											unit: unitNode?.value ? String(unitNode.value) : null,
											postcode: postcodeNode?.value ? String(postcodeNode.value) : null,
											locality: localityNode?.value ? String(localityNode.value) : null,
											localities,
											region: stateNode?.value ? String(stateNode.value) : null,
											subregion: subregionNode?.value ? String(subregionNode.value) : null,
											placeIDs: places.map((place) => place.id),
											bbox: localityBbox,
											near: resolvedPoint,
											extent: localityExtent,
											...(hooks.includeStandardized ? { includeRecord: true } : {}),
										},
										street.situs,
										street.interp ?? null,
										interpCalibrationForRegion(INTERP_RADIUS_CALIBRATION, selectedRegion.subdivision)
									)
								: null
						} catch (error) {
							console.warn("[mailwoman earth] street tier unavailable; falling back to admin cascade", error)
						}
					} else if (subdivision) {
						searchedAddressLayer = true
						streetNote = "no street data for this region"
					}
				}
			}

			let postcodePointResolved = false
			let cachedPostcodePoint: { lat: number; lon: number } | null = statedPostcodePoint

			const resolvePostcodePoint = async (): Promise<{ lat: number; lon: number } | null> => {
				if (postcodePointResolved) return cachedPostcodePoint

				postcodePointResolved = true

				if (!cachedPostcodePoint && postcodeNode?.value && assets.hasAnchorLookup) {
					cachedPostcodePoint = await assets.client.postcodeFallback(
						postcodeFallbackKeys(String(postcodeNode.value), input, knownFormats)
					)
				}

				return cachedPostcodePoint
			}

			const crossingAnswer = !streetResolution
				? await resolveLocalCrossing({
						landmarkAPIURL: config.landmarkAPIURL,
						resolvedRoots,
						country,
						places,
						resolvePostcodePoint,
					})
				: null

			if (streetValue && !streetResolution && !crossingAnswer && !searchedAddressLayer) {
				// The gazetteer's postcode answers first, and the release's postcode binaries cover the rest.
				const postcodePoint = await resolvePostcodePoint()

				try {
					tableAnswer = await readStreetFromTable(new RemoteStreetTable(config.landmarkAPIURL), {
						street: streetValue,
						country,
						places,
						postcodePoint,
					})
				} catch (error) {
					console.warn(`The street table did not answer for "${streetValue}"`, error)
				}

				streetNote = !tableAnswer
					? postcodePoint
						? "no street of this name near the postcode"
						: "searched the street table"
					: tableAnswer.postcodeDisagrees
						? "this street sits far from the stated postcode"
						: tableAnswer.alternatives.length
							? `${tableAnswer.alternatives.length} other streets could match`
							: null
			}

			const streetMatched = streetResolution !== null || tableAnswer !== null

			const matches: ComponentMatch[] = resolvedSpanResults(resolvedRoots).map((match) => {
				if (crossingAnswer && (CROSSING_COMPONENT_TAGS.has(match.tag) || STREET_COMPONENT_TAGS.has(match.tag))) {
					return { ...match, matched: true, placetype: "intersection", name: crossingAnswer.name, note: null }
				}

				if (!STREET_COMPONENT_TAGS.has(match.tag)) return match

				return {
					...match,
					value: streetValue,
					matched: streetMatched,
					placetype: streetResolution?.tier ?? (tableAnswer ? "street" : null),
					name: tableAnswer?.name ?? (streetResolution ? streetValue : null),
					note: streetResolution ? null : streetNote,
				}
			})

			const tResolve = performance.now()

			// Postcode-only dead end: answer the postcode's centroid from the release's postcode binaries.
			// The keys come from the parse's postcode node and from the postcode formats the query
			// shape read in the input, so a postcode the classifier labeled at low confidence,
			// or under a `vague` kind, still reaches the map.
			if (!cascadeHits.length && assets.hasAnchorLookup) {
				const keys = postcodeFallbackKeys(postcodeNode?.value ? String(postcodeNode.value) : null, input, knownFormats)
				const centroid = await assets.client.postcodeFallback(keys)

				if (centroid) {
					cascadeHits.push({
						id: 0,
						name: `${centroid.key} (anchor centroid)`,
						placetype: "postcode",
						lat: centroid.lat,
						lon: centroid.lon,
						score: 0,
					} as (typeof cascadeHits)[number])
				}
			}

			const candidates: ResolvedPlaceView[] = projectCascadeHits(cascadeHits)

			cascadeHits.forEach((c, i) => {
				extrasRef.current.set(candidates[i]!, { bbox: c.bbox ?? null, tier: null, uncertaintyM: null })
			})

			// A street-level coordinate wins the pin; `id: 0` marks a non-WOF synthesized place,
			// `tier` + `uncertaintyM` ride on the candidate so the result panel renders the precision row
			// instead of a `WOF id 0`, and the map render reads them back through `extrasRef`.
			if (streetResolution) {
				const streetCandidate = buildStreetResolutionCandidate(
					String(houseNumberNode!.value),
					streetValue,
					streetResolution
				)

				extrasRef.current.set(streetCandidate, {
					bbox: null,
					tier: streetResolution.tier,
					uncertaintyM: streetResolution.uncertaintyM,
				})

				candidates.unshift(streetCandidate)
			} else if (crossingAnswer) {
				const crossingCandidate = buildCrossingCandidate(crossingAnswer)

				extrasRef.current.set(crossingCandidate, { bbox: null, tier: null, uncertaintyM: crossingAnswer.uncertaintyM })
				candidates.unshift(crossingCandidate)
			} else if (tableAnswer) {
				// The table locates a street, so the answer holds a radius and no address tier.
				// Each other street that could match follows it in the candidate list.
				const houseNumber = houseNumberNode?.value ? `${String(houseNumberNode.value)} ` : ""

				const streetCandidates = buildTableStreetCandidates(
					houseNumber,
					tableAnswer,
					STREET_ALTERNATIVE_LIMIT,
					STREET_MIN_RADIUS_METERS
				).map(({ candidate, uncertaintyM }) => {
					extrasRef.current.set(candidate, { bbox: null, tier: null, uncertaintyM })

					return candidate
				})

				candidates.unshift(...streetCandidates)
			}

			// An input that equals an undersea feature's whole name answers that feature
			// ahead of the admin matches, after a street-level coordinate.
			candidates.splice(streetResolution || crossingAnswer || tableAnswer ? 1 : 0, 0, ...(await underseaPlaces()))

			const standardized = hooks.includeStandardized
				? projectLocalStandardized(input, resolvedRoots, streetResolution, {
						...(hooks.postalStandard ? { postalStandard: hooks.postalStandard } : {}),
						...(country ? { country } : {}),
					})
				: undefined

			return {
				input,
				tree,
				nodes: asView(nodes),
				matches,
				resolved: candidates[0] ?? null,
				candidates,
				kindResult,
				fstActive,
				fstProvenance,
				timing: { ...timing, resolve: tResolve - tBeforeResolve },
				...(standardized !== undefined ? { standardized } : {}),
			}
		},
		[
			config.landmarkAPIURL,
			config.underseaFeaturesURL,
			ensurePolygonDB,
			ensureStreetLookups,
			geoBias.locationRef,
			pageScope,
			readWOF,
			rt.assets,
		]
	)

	const runParse = useCallback(
		(input: string, hooks: { onStage: (stage: number) => void }) => runParseWithBias(input, null, hooks),
		[runParseWithBias]
	)

	const localAutocompleteIndex = useMemo(() => openPlaceAutocompleteIndex(), [])

	const remoteAutocompleteLookup = useMemo(
		() => new RemoteAutocompleteLookup(config.landmarkAPIURL),
		[config.landmarkAPIURL]
	)

	const autocomplete = useCallback(
		async (query: string, options?: AutocompleteRequestOptions): Promise<Suggestion[]> => {
			const places = await queryLocalEarthAutocomplete({
				query,
				limit: AUTOCOMPLETE_LIMIT,
				...(options ? { requestOptions: options } : {}),
				localIndex: localAutocompleteIndex,
				remoteLookup: remoteAutocompleteLookup,
			})

			return mergeUnderseaSuggestions(places, config.underseaFeaturesURL, query, AUTOCOMPLETE_LIMIT)
		},
		[localAutocompleteIndex, remoteAutocompleteLookup, config.underseaFeaturesURL]
	)

	const resolveMapPlace = useCallback(
		(candidate: ResolvedPlaceView): ResolvedMapPlace | null => {
			// The cascade's extras ride beside the candidate.
			// A candidate another path built, such as a decoded point, has its own box and radius.
			const extras = extrasRef.current.get(candidate) ?? null

			const place: ResolvedMapPlace = {
				...candidate,
				bbox: extras?.bbox ?? candidate.bbox,
				tier: extras?.tier ?? candidate.tier,
				uncertaintyM: extras?.uncertaintyM ?? candidate.uncertaintyM,
			}

			// Crisp admin polygon only for a real WOF place with no street tier, because
			// `computeMapPlaceRenderSpec` prefers `geometry` and the cache update re-runs this enricher.
			const polygons = candidate.id && !place.tier ? ensurePolygonDB() : null

			if (polygons) {
				const cached = polygonCache.get(candidate.id)

				if (cached != null) {
					place.geometry = cached
				} else if (!polygonCache.has(candidate.id) && !polygonInflightRef.current.has(candidate.id)) {
					polygonInflightRef.current.add(candidate.id)
					const placeID = candidate.id

					void (async () => {
						let database: PolygonDB | null = null

						try {
							database = await polygons

							const geom = await database.get(placeID)

							setPolygonCache((prev) => putBoundedLRU(prev, placeID, geom ?? null, POLYGON_CACHE_LIMIT))
						} catch (error) {
							console.error("Crisp polygon unavailable; falling back to bbox", error)

							setPolygonCache((prev) => putBoundedLRU(prev, placeID, null, POLYGON_CACHE_LIMIT))

							// A failed open has no handle, and the registry already forgot it.
							if (database) {
								retireFailedHandle(pageScope(), PolygonDatabaseService, database, error)
							}
						} finally {
							polygonInflightRef.current.delete(placeID)
						}
					})()
				}
			}

			return place
		},
		[ensurePolygonDB, pageScope, polygonCache]
	)

	const traceParse = useCallback(
		async (input: string): Promise<ParseTraceLike | null> => {
			if (!rt.assets?.supportsTrace) return null

			try {
				return await rt.assets.client.trace(input)
			} catch {
				return null
			}
		},
		[rt.assets]
	)

	const availableVersions = useMemo(
		() => (rt.manifest?.releases ?? []).map((r) => ({ version: r.version, label: r.label })),
		[rt.manifest]
	)

	const parseStageLabels = useMemo(
		() => parseStageLabelsFor(rt.selectedRelease?.hasWOFDB ?? false),
		[rt.selectedRelease]
	)

	const calibrator = useMemo<((raw: number) => number) | null>(() => {
		const c = rt.assets?.calibrator

		return c ? (raw: number) => c(raw) : null
	}, [rt.assets])

	return {
		rt,
		geoBias,
		runParse,
		runParseWithBias,
		autocomplete,
		resolveMapPlace,
		traceParse,
		availableVersions,
		parseStageLabels,
		calibrator,
		reloadGazetteer,
		reloadModel,
		lookupWikidataID,
		lookupAncestors,
	}
}

/**
 * Headless local parser and resolver runtime for offline fallback in hosted mode.
 *
 * Loads the release into the Parser Web Worker and shares the caller's `pageScope`
 * (`CandidateDatabaseService`) without calling {@link useEarthMapStyle} or {@link useEarthOverlays}.
 */
export function useHeadlessGeocoderRuntime(
	options: Pick<GeocoderRuntimeOptions, "config" | "pageScope">
): LocalFallbackRuntime {
	const { rt, runParse, runParseWithBias } = useLocalGeocoderCore(options)

	return useMemo<LocalFallbackRuntime>(
		() => ({
			ready: rt.ready,
			runParse,
			runParseWithBias,
		}),
		[rt.ready, runParse, runParseWithBias]
	)
}

/**
 * Build the real {@link GeocoderRuntime} by injecting the browser runtime's
 * loaders into `useReleaseRuntime`.
 */
export function useGeocoderRuntime({
	config,
	initialCenter,
	initialZoom = 3,
	pageScope,
}: GeocoderRuntimeOptions): GeocoderRuntimeHandle {
	const {
		rt,
		geoBias,
		runParse,
		runParseWithBias,
		autocomplete,
		resolveMapPlace,
		traceParse,
		availableVersions,
		parseStageLabels,
		calibrator,
		reloadGazetteer,
		reloadModel,
		lookupWikidataID,
		lookupAncestors,
	} = useLocalGeocoderCore({ config, pageScope })

	const mapStyle = useEarthMapStyle(config)
	const { overlays, activateOverlay } = useEarthOverlays(config)

	const runtime = useMemo<GeocoderRuntime>(() => {
		return {
			ready: rt.ready,
			runParse,
			parseStageLabels,
			// `?no-model` answers no manifest, so no release loads and the footer shows no loading status.
			loading: rt.manifestAbsent
				? null
				: {
						progress: rt.loadingProgress,
						stepLabels: rt.loadingStepLabels,
						stepIndex: rt.loadingStepIndex,
						byteFraction: rt.loadingByteFraction,
						ledger: rt.loadingLedger,
					},
			errorMessage: rt.errorMessage,
			retryLoad: rt.retry,
			mapStyle,
			overlays,
			initialCenter: [initialCenter[0], initialCenter[1]],
			initialZoom,
			runParseWithBias,
			autocomplete,
			calibrator,
			resolveMapPlace,
			availableVersions,
			selectedVersion: rt.selectedVersion ?? undefined,
			selectVersion: rt.selectVersion,
			activeBackend: rt.activeBackend,
		}
	}, [
		mapStyle,
		rt.ready,
		rt.manifestAbsent,
		rt.loadingProgress,
		rt.loadingStepLabels,
		rt.loadingStepIndex,
		rt.loadingByteFraction,
		rt.loadingLedger,
		rt.errorMessage,
		rt.retry,
		rt.selectedVersion,
		rt.activeBackend,
		rt.selectVersion,
		initialCenter,
		initialZoom,
		runParse,
		runParseWithBias,
		autocomplete,
		calibrator,
		resolveMapPlace,
		availableVersions,
		parseStageLabels,
		overlays,
	])

	return {
		runtime,
		releases: rt.manifest?.releases ?? [],
		geoBias: { active: geoBias.active, error: geoBias.error, toggle: geoBias.toggle },
		calibrator,
		traceParse,
		supportsTrace: rt.assets?.supportsTrace ?? false,
		gazetteerError: rt.assets?.gazetteerError ?? null,
		loadLedger: rt.loadingLedger,
		reloadStack: rt.manifestAbsent ? null : rt.retry,
		reloadGazetteer,
		reloadModel,
		lookupWikidataID,
		lookupAncestors,
		activateOverlay,
	}
}
