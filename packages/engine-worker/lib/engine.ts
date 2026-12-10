// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The engine behind the Worker's `/v1/parse` and `/v1/geocode`: Earth's browser pipeline
 *   for the parse, and the gazetteer cascade over a place lookup for the coordinate.
 *
 *   The serve engine's `extractGeocodeResult` projects the resolved tree,
 *   so a geocode answer has the serve engine's shape at the admin tier.
 */

import type { MailwomanAPIEngine } from "@mailwoman/api/engine"
import { type AddressNode, type AddressTree, decodeAsTuples, decodeAsXML, walkNodes } from "@mailwoman/core/decoder"
import type { SourceCorroboration } from "@mailwoman/core/geocode"
import type { AddressPositionPreference, ResolveOpts } from "@mailwoman/core/resolver"
import { OutcomeRefusal, OutcomeRequestError } from "@mailwoman/core/resolver/outcome"
import type { AddressPointWorkerHit, AddressPointWorkerQuery } from "@mailwoman/gazetteer-worker/address-points"
import { subdivisionOfResolvedTree } from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import {
	CandidateResolverBackend,
	type MailwomanLookupLike,
	statedStreetScope,
} from "@mailwoman/resolver-wof-wasm/browser-cascade"
import {
	readStreetFromTable,
	type RemoteStreetTable,
	type StreetRouteResponse,
} from "@mailwoman/resolver-wof-wasm/remote/street"
import { resolvedUnitPostcodeNode } from "@mailwoman/resolver/admin/winner"
import { createWOFResolver } from "@mailwoman/resolver/resolve"
import { extractCrossingPair } from "@mailwoman/resolver/street/crossing"
import { applyAddressPoint, streetNumberPairs } from "@mailwoman/resolver/street/tier"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import type { SourceOrder } from "mailwoman/geocode/options/source-order"
import { extractGeocodeResult } from "mailwoman/geocode/result"
import { resolvedCountryOf } from "mailwoman/geocode/tree-reads"
import { assembleStreetName } from "mailwoman/street/name-assembly"

type StreetQuery = Parameters<RemoteStreetTable["findStreets"]>[0] & { sourceOrder?: SourceOrder }

type StreetHit = Awaited<ReturnType<RemoteStreetTable["findStreets"]>>[number]

type CrossingQuery = Parameters<RemoteStreetTable["findCrossings"]>[0] & { sourceOrder?: SourceOrder }

type CrossingHit = Awaited<ReturnType<RemoteStreetTable["findCrossings"]>>[number]

/**
 * Minimum reported street-tier uncertainty radius in meters, matching Earth's local runtime.
 */
const STREET_MIN_RADIUS_METERS = 25

/**
 * Search radius in meters around a resolved postcode or place coordinate for crossing lookups,
 * matching Node's `StreetTableCentroidLookup` near radius and staying within the Worker's 20 km cap.
 */
const CROSSING_NEAR_RADIUS_METERS = 15_000

/**
 * Dataset versions reported on `GET /health`.
 */
export interface EngineDataVersions {
	adminGazetteer?: string
	wofPolygons?: string
	osmRelease?: string
	pairIndex?: string
}

/**
 * Exact address-point RPC surface provided by `mailwoman-gazetteer`.
 */
export interface EngineAddressPointLookup {
	find(query: AddressPointWorkerQuery): Promise<AddressPointWorkerHit | null>
}

/**
 * Street and crossing table RPC surface provided by `mailwoman-gazetteer`.
 */
export interface EngineStreetLookup {
	findStreets(query: StreetQuery): Promise<StreetRouteResponse<StreetHit>>
	findCrossings?(query: CrossingQuery): Promise<StreetRouteResponse<CrossingHit>>
}

/**
 * The loaded parse stack of one release.
 */
export interface ReleasePipeline {
	/**
	 * The release's version, such as `10.8.0`.
	 */
	version: string

	/**
	 * Parses an address into its decoded tree.
	 */
	parse(input: string): Promise<AddressTree>
}

export interface EngineWorkerEngineOptions {
	/**
	 * Resolves the pipeline, loading it on the first call.
	 * Every request awaits the same load.
	 */
	pipeline: () => Promise<ReleasePipeline>

	/**
	 * The place lookup the cascade sends each gazetteer query to, such as the gazetteer Worker's binding.
	 */
	lookup: MailwomanLookupLike

	/**
	 * The landmark layers a bare place name reads, such as the gazetteer Worker's `findLandmarks`.
	 */
	landmarkLayers?: Pick<ResolveOpts, "landmarks" | "osmPlaces">

	/**
	 * Optional exact address-point RPC lookup (such as `GAZETTEER.findAddressPoint`).
	 */
	addressPointLookup?: EngineAddressPointLookup

	/**
	 * Optional street and crossing RPC lookup (such as `GAZETTEER.findStreets` / `findCrossings`).
	 */
	streetLookup?: EngineStreetLookup

	/**
	 * Optional retrieval source order forwarded to street, crossing, and landmark lookups when set.
	 */
	sourceOrder?: SourceOrder

	/**
	 * Fallback model version reported by `GET /health` before the pipeline loads on the first parse.
	 */
	modelVersion?: string

	/**
	 * Dataset versions reported by `GET /health`.
	 */
	dataVersions?: EngineDataVersions
}

function hasStreetResolution(roots: readonly AddressNode[]): boolean {
	for (const node of walkNodes(roots)) {
		const tier = node.metadata?.["resolution_tier"]

		if (tier === "address_point" || tier === "interpolated" || tier === "intersection" || tier === "street") {
			return true
		}
	}

	return false
}

async function applyWorkerAddressPointLookup(
	resolved: AddressTree,
	addressPointLookup: EngineAddressPointLookup,
	sourceOrder?: SourceOrder,
	positionOptions?: { includePositions?: boolean; positionPreference?: AddressPositionPreference }
): Promise<SourceCorroboration | null> {
	if (hasStreetResolution(resolved.roots)) return null

	if (!streetNumberPairs(resolved.roots).length) return null

	const country = resolvedCountryOf(resolved)

	if (!country) return null

	const subdivision = subdivisionOfResolvedTree(resolved.roots)
	const { postcodePoint } = statedStreetScope(resolved.roots)

	const resolvedRegion = [...walkNodes(resolved.roots)].find(
		(node) => node.tag === "region" && node.lat != null && node.lon != null
	)

	const fallbackNear =
		postcodePoint ??
		(resolvedRegion?.lat != null && resolvedRegion.lon != null
			? { lat: resolvedRegion.lat, lon: resolvedRegion.lon }
			: null)

	let matchedCorroboration: SourceCorroboration | null = null

	await applyAddressPoint(
		resolved.roots,
		{
			find: async (query) => {
				const hit = await addressPointLookup.find({
					...query,
					country,
					...(subdivision ? { subdivision } : {}),
					...(!query.near && fallbackNear ? { near: fallbackNear } : {}),
					...(sourceOrder ? { sourceOrder } : {}),
				})

				if (hit?.corroboration) {
					matchedCorroboration = hit.corroboration
				}

				return hit
			},
		},
		undefined,
		positionOptions
	)

	return matchedCorroboration
}

async function applyWorkerStreetLookup(
	resolved: AddressTree,
	streetLookup: EngineStreetLookup,
	sourceOrder?: SourceOrder
): Promise<SourceCorroboration | null> {
	const { roots } = resolved

	if (hasStreetResolution(roots)) return null

	const { places, postcodePoint, country: scopedCountry } = statedStreetScope(roots)

	if (!places.length && !postcodePoint) return null

	const country = resolvedCountryOf(resolved) ?? scopedCountry?.trim().toUpperCase() ?? null
	const crossingPair = extractCrossingPair(roots)

	if (crossingPair && streetLookup.findCrossings && (places.length || postcodePoint != null)) {
		const nearAnchor = postcodePoint ?? places[0]!
		const near = { lat: nearAnchor.lat, lon: nearAnchor.lon, radiusM: CROSSING_NEAR_RADIUS_METERS }

		const response = await streetLookup.findCrossings({
			first: crossingPair.first,
			second: crossingPair.second,
			...(country ? { country } : {}),
			...(places.length ? { places: places.map((place) => place.id) } : {}),
			near,
			...(sourceOrder ? { sourceOrder } : {}),
		})

		if (response.hits.length) {
			const sortAnchor = places[0] ?? postcodePoint!

			const nearest = response.hits.toSorted(
				(a, b) =>
					haversine(sortAnchor.lat, sortAnchor.lon, a.lat, a.lon, "meters") -
					haversine(sortAnchor.lat, sortAnchor.lon, b.lat, b.lon, "meters")
			)[0]!

			crossingPair.target.metadata = {
				...crossingPair.target.metadata,
				street_crossing: {
					lat: nearest.lat,
					lon: nearest.lon,
					source: response.source,
					release: response.release ?? response.osmRelease ?? null,
					nodes: nearest.nodes,
				},
				resolution_tier: "intersection",
				uncertainty_m: STREET_MIN_RADIUS_METERS,
			}

			return response.corroboration ?? null
		}
	}

	const streetNodes: AddressNode[] = []

	for (const node of walkNodes(roots)) {
		if (node.tag === "street") {
			streetNodes.push(node)
		}
	}

	if (!streetNodes.length) return null

	const primaryStreet = streetNodes[0]!
	const streetNames = streetNodes.map((node) => assembleStreetName(node)).filter((name) => name.length > 0)

	if (!streetNames.length) return null

	// An exact unit-grade postcode locates a building or walk more tightly than
	// an un-interpolated street midpoint.
	if (resolvedUnitPostcodeNode(roots)) return null

	let matchedSource: string | null = null
	let matchedRelease: string | null = null
	let matchedCorroboration: SourceCorroboration | null = null

	const answer = await readStreetFromTable(
		{
			findStreets: async (query) => {
				const response = await streetLookup.findStreets({
					...query,
					...(country && !query.country ? { country } : {}),
					...(sourceOrder ? { sourceOrder } : {}),
				})

				if (response.hits.length) {
					matchedSource = response.source
					matchedRelease = response.release ?? response.osmRelease ?? null
					matchedCorroboration = response.corroboration ?? null
				}

				return response.hits
			},
			findCrossings: async (query) => {
				if (!streetLookup.findCrossings) return []

				return (
					await streetLookup.findCrossings({
						...query,
						...(country && !query.country ? { country } : {}),
						...(sourceOrder ? { sourceOrder } : {}),
					})
				).hits
			},
		},
		{
			street: streetNames[0]!,
			country,
			places,
			postcodePoint,
		}
	)

	if (!answer) return null

	primaryStreet.metadata = {
		...primaryStreet.metadata,
		street_centroid: {
			lat: answer.lat,
			lon: answer.lon,
			...(matchedSource ? { source: matchedSource } : {}),
			...(matchedRelease ? { release: matchedRelease } : {}),
		},
		resolution_tier: "street",
		uncertainty_m: Math.max(STREET_MIN_RADIUS_METERS, Math.round(answer.meters / 2)),
	}

	return matchedCorroboration
}

/**
 * The Worker's `MailwomanAPIEngine`: `parse`, `geocode` and `health`.
 *
 * The parse runs `runClassifyStage`, the same stage Earth runs in the browser,
 * so the request's `input_mode` has no effect.
 * Geocode resolves the parsed tree through the gazetteer cascade and optional address-point and street RPCs.
 */
export function createEngineWorkerEngine({
	pipeline,
	lookup,
	landmarkLayers = {},
	addressPointLookup,
	streetLookup,
	sourceOrder,
	modelVersion,
	dataVersions,
}: EngineWorkerEngineOptions): MailwomanAPIEngine {
	const resolver = createWOFResolver(new CandidateResolverBackend(lookup))
	let loadedModelVersion: string | null = null

	async function loadPipeline(): Promise<ReleasePipeline> {
		const loaded = await pipeline()

		loadedModelVersion = loaded.version

		return loaded
	}

	return {
		parse: async (address, opts) => {
			const tree = await (await loadPipeline()).parse(address)

			return {
				input: address,
				components: decodeAsTuples(tree).map(([tag, value]) => ({ tag, value })),
				tree,
				debug: opts.debug ? decodeAsXML(tree) : null,
			}
		},

		geocode: async (address, init) => {
			// The Worker reads its layers over HTTP, and they hold zero outcome tables.
			// The engine refuses rather than answering without them.
			if (init.outcomeHint != null || init.outcomeFilter) {
				throw new OutcomeRequestError(
					OutcomeRefusal.MissingOutcomeTables,
					"The Worker engine's data layers predate outcome kinds: they lack outcome_default and record_outcome."
				)
			}

			const tree = await (await loadPipeline()).parse(address)

			const resolved = await resolver.resolveTree(tree, {
				writtenInput: address,
				...landmarkLayers,
				...(sourceOrder ? { osmPlaceOrder: sourceOrder } : {}),
				...(init.bias.length ? { bias: init.bias.map((point) => ({ ...point })) } : {}),
				// A backend that can't read the parent's lineage makes the resolve throw rather than answer unscoped.
				...(init.parent ? { parentPlace: { id: init.parent.id, source: "caller", strength: init.parent.scope } } : {}),
			})

			let addressCorroboration: SourceCorroboration | null = null

			if (addressPointLookup) {
				const positionOptions =
					init.includePositions || init.positionPreference
						? {
								...(init.includePositions ? { includePositions: true } : {}),
								...(init.positionPreference ? { positionPreference: init.positionPreference } : {}),
							}
						: undefined

				addressCorroboration = await applyWorkerAddressPointLookup(
					resolved,
					addressPointLookup,
					sourceOrder,
					positionOptions
				)
			}

			let streetCorroboration: SourceCorroboration | null = null

			if (streetLookup) {
				try {
					streetCorroboration = await applyWorkerStreetLookup(resolved, streetLookup, sourceOrder)
				} catch {
					// A transient street-table lookup error falls back to the admin resolution already on the tree.
				}
			}

			const extracted = extractGeocodeResult(address, resolved)

			const corroboration =
				extracted.resolution_tier === "address_point"
					? addressCorroboration
					: extracted.resolution_tier === "intersection" || extracted.resolution_tier === "street"
						? streetCorroboration
						: null

			if (corroboration && !extracted.corroboration) {
				extracted.corroboration = corroboration
			}

			return { ...extracted, tree: init.includeTree ? tree : null }
		},

		health: async () => ({
			engine: "worker",
			modelVersion: loadedModelVersion ?? modelVersion ?? null,
			...(dataVersions ? { dataVersions } : {}),
		}),
	}
}
