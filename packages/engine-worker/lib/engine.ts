// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The engine behind the Worker's `/parse` and `/geocode`: Earth's browser pipeline for
 *   the parse, and the gazetteer cascade over a place lookup for the coordinate.
 *
 *   The serve engine's `extractGeocodeResult` projects the resolved tree,
 *   so a geocode answer has the serve engine's shape at the admin tier.
 */

import type { MailwomanAPIEngine } from "@mailwoman/api/engine"
import { decodeAsTuples, decodeAsXML, walkNodes } from "@mailwoman/core/decoder"
import type { SourceCorroboration } from "@mailwoman/core/geocode"
import type { InputModeSelection } from "@mailwoman/core/pipeline"
import type { AddressPositionPreference, ResolveOpts } from "@mailwoman/core/resolver"
import { OutcomeRefusal, OutcomeRequestError } from "@mailwoman/core/resolver/outcome"
import { WORK_BUDGET_WORKER_DEFAULT, type WorkBudget, WorkBudgetTracker } from "@mailwoman/core/resolver/work-budget"
import type { WorkerReverseQuery, WorkerReverseResult } from "@mailwoman/gazetteer-worker"
import type { AddressPointWorkerHit, AddressPointWorkerQuery } from "@mailwoman/gazetteer-worker/address-points"
import type { CorrectionRankerQuery } from "@mailwoman/gazetteer-worker/correction-ranker"
import type { SpanIndexSearchHit } from "@mailwoman/gazetteer-worker/span-index"
import { ConsoleLogger } from "@mailwoman/logger"
import type { CachedViterbiDecodeState } from "@mailwoman/neural/decode/constrained"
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
import type { LearnedCandidateRankerArtifact, RankerAddressScript } from "@mailwoman/resolver/ranking/learned-ranker"
import { createWOFResolver } from "@mailwoman/resolver/resolve"
import { blockAddressNumberPairs } from "@mailwoman/resolver/street/block"
import { extractCrossingPair } from "@mailwoman/resolver/street/crossing"
import { applyAddressPoint, streetNumberPairs } from "@mailwoman/resolver/street/tier"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import {
	finalizeLearned,
	isExactDeterministicMatch,
	type LearnedRoutingDiagnostic,
	type LearnedRoutingTelemetry,
} from "mailwoman/geocode/correction/learned-routing"
import { hasLearnedRoutingCalls } from "mailwoman/geocode/correction/learned-routing/helpers"
import type { SourceOrder } from "mailwoman/geocode/options/source-order"
import { extractGeocodeResult } from "mailwoman/geocode/result"
import {
	buildStandardizedProjection,
	buildTreeFromComponents,
	renderComponentInput,
	validateStandardizationPolicy,
} from "mailwoman/geocode/result/standardized"
import { resolvedCountryOf } from "mailwoman/geocode/tree-reads"
import { assembleStreetName } from "mailwoman/street/name-assembly"

import { createWorkerSpanRetriever, type EngineSpanIndexLookup } from "#span-index"

type StreetQuery = Parameters<RemoteStreetTable["findStreets"]>[0] & {
	sourceOrder?: SourceOrder
	excludeOSMSources?: boolean
}

type StreetHit = Awaited<ReturnType<RemoteStreetTable["findStreets"]>>[number]

type CrossingQuery = Parameters<RemoteStreetTable["findCrossings"]>[0] & {
	sourceOrder?: SourceOrder
	excludeOSMSources?: boolean
}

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
 * Reverse-geocoding RPC surface provided by `mailwoman-gazetteer`.
 */
export interface EngineReverseLookup {
	reverse(query: WorkerReverseQuery): Promise<WorkerReverseResult>
}

/**
 * Per-parse options accepted by {@link ReleasePipeline.parse}.
 */
interface ReleasePipelineParseOptions {
	/**
	 * Optional input register forwarded from `/parse`, `/geocode`, or `/standardize`.
	 */
	inputMode?: InputModeSelection
	/**
	 * Receives a lightweight read-only handle to the parse's cached Viterbi objective
	 * and unconstrained score for opt-in constrained candidate rescoring.
	 */
	onViterbiDecodeState?: (state: CachedViterbiDecodeState) => void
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
	 * Optional release locale directory from `releases.json` (for example `"global"` or `"en-us"`).
	 */
	locale?: string

	/**
	 * Optional integrity record for `correction-ranker.json` declared in `releases.json`.
	 */
	rankerIntegrity?: { readonly bytes: number; readonly sha256: string } | null

	/**
	 * Parses an address into its decoded tree.
	 */
	parse(input: string, opts?: ReleasePipelineParseOptions): Promise<AddressTree>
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
	 * Optional reverse-geocoding RPC lookup (such as `GAZETTEER.reverse`).
	 */
	reverseLookup?: EngineReverseLookup

	/**
	 * Optional per-country span-index RPC lookup (such as `GAZETTEER.searchSpanIndexByText` or `searchSpanIndex`).
	 *
	 * Called lazily only on non-exact fallback misses when `neuralSpanRetrieval` is `true`.
	 */
	spanIndexLookup?: EngineSpanIndexLookup

	/**
	 * Optional lazy span encoder used with vector `spanIndexLookup.search`.
	 *
	 * Omitted in production where `mailwoman-gazetteer` runs `span-embed-v1.mwn1` via `searchSpanIndexByText`.
	 */
	embedSpan?: (text: string) => Promise<Float32Array>

	/**
	 * Enables `GAZETTEER` span-index fallback retrieval on non-exact misses.
	 *
	 * Defaults to `true` for Latin correction and stays deterministic without `spanIndexLookup`.
	 * Deterministic exact matches always execute zero span-index calls.
	 */
	neuralSpanRetrieval?: boolean

	/**
	 * Enables calibrated GBDT candidate ranking and `FIX` vetoing on non-exact paths.
	 *
	 * Defaults to `true` for Latin correction and stays deterministic without a ranker source.
	 * Deterministic exact matches execute zero ranker loads and zero ranker calls.
	 */
	learnedRanker?: boolean

	/**
	 * Preloaded calibrated GBDT ranker artifact consulted when `learnedRanker` is `true`.
	 */
	learnedRankerArtifact?: LearnedCandidateRankerArtifact | null

	/**
	 * Optional lazy isolate-scoped loader resolving `correction-ranker.json` on fallback misses.
	 *
	 * Never invoked on deterministic exact matches.
	 * Errors degrade to deterministic resolution with HTTP 200.
	 */
	loadLearnedRankerArtifact?: (query?: CorrectionRankerQuery) => Promise<LearnedCandidateRankerArtifact | null>

	/**
	 * Optional script allowlist restricting automatic `FIX` promotion when learned routing is opted in.
	 *
	 * Pass `null` to defer script selection to `learnedRankerArtifact.allowedScripts`.
	 */
	allowedScripts?: readonly RankerAddressScript[] | null

	/**
	 * Controls non-mutating `CONFIRM` and `ABSTAIN` retrieval independently from
	 * automatic `FIX` authorization when learned switches are opted in.
	 */
	allowConfirmSuggestions?: boolean

	/**
	 * Optional script allowlist restricting non-mutating `CONFIRM` retrieval.
	 */
	confirmRetrievalScripts?: readonly RankerAddressScript[] | null

	/**
	 * Optional hint stating whether a permissive address register is installed for the resolved country.
	 */
	hasInstalledAddressRegister?: boolean | null

	/**
	 * Optional top-K candidate count requested from `spanIndexLookup` when `neuralSpanRetrieval` is `true`.
	 */
	retrievalTopK?: number

	/**
	 * Optional callback receiving admissible `searchSpanIndex` hits on opt-in fallback passes.
	 */
	onSpanRetrievalHits?: (hits: readonly SpanIndexSearchHit[]) => void

	/**
	 * Optional diagnostic callback for opt-in learned routing degradation warnings and telemetry.
	 */
	onLearnedRoutingDiagnostic?: (diagnostic: LearnedRoutingDiagnostic) => void

	/**
	 * Optional counter object tracking learned routing calls for zero-overhead verification.
	 */
	learnedRoutingTelemetry?: LearnedRoutingTelemetry

	/**
	 * Optional per-request work budget override.
	 *
	 * Defaults to `WORK_BUDGET_WORKER_DEFAULT`.
	 */
	workBudget?: WorkBudget

	/**
	 * Optional retrieval source order forwarded to street, crossing, and landmark lookups when set.
	 */
	sourceOrder?: SourceOrder

	/**
	 * Optional `MAILWOMAN_DATA_POLICY` expression enforced for `allowOSMStandardization: true`.
	 */
	dataPolicy?: string | null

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
	budget: WorkBudgetTracker,
	sourceOrder?: SourceOrder,
	positionOptions?: {
		includePositions?: boolean
		positionPreference?: AddressPositionPreference
		includeRecord?: boolean
		excludeOSMSources?: boolean
	}
): Promise<SourceCorroboration | null> {
	if (hasStreetResolution(resolved.roots)) return null

	if (!streetNumberPairs(resolved.roots).length && !blockAddressNumberPairs(resolved.roots).length) return null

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
				// Strip the non-cloneable WorkBudgetTracker instance before crossing Worker RPC.
				const { budget: _queryBudget, ...rpcQuery } = query

				const hit = await addressPointLookup.find({
					...rpcQuery,
					country,
					...(subdivision ? { subdivision } : {}),
					...(!rpcQuery.near && fallbackNear ? { near: fallbackNear } : {}),
					...(sourceOrder && !positionOptions?.excludeOSMSources ? { sourceOrder } : {}),
					...(positionOptions?.excludeOSMSources ? { excludeOSMSources: true } : {}),
				})

				if (hit?.corroboration) {
					matchedCorroboration = hit.corroboration
				}

				return hit
			},
		},
		undefined,
		{
			...positionOptions,
			budget,
		}
	)

	return matchedCorroboration
}

async function applyWorkerStreetLookup(
	resolved: AddressTree,
	streetLookup: EngineStreetLookup,
	sourceOrder?: SourceOrder,
	excludeOSMSources = false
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
			...(sourceOrder && !excludeOSMSources ? { sourceOrder } : {}),
			...(excludeOSMSources ? { excludeOSMSources: true } : {}),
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
					...(sourceOrder && !excludeOSMSources ? { sourceOrder } : {}),
					...(excludeOSMSources ? { excludeOSMSources: true } : {}),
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
						...(sourceOrder && !excludeOSMSources ? { sourceOrder } : {}),
						...(excludeOSMSources ? { excludeOSMSources: true } : {}),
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
	reverseLookup,
	spanIndexLookup,
	embedSpan,
	neuralSpanRetrieval = true,
	learnedRanker = true,
	learnedRankerArtifact,
	loadLearnedRankerArtifact,
	allowedScripts,
	allowConfirmSuggestions,
	confirmRetrievalScripts,
	hasInstalledAddressRegister,
	retrievalTopK,
	onSpanRetrievalHits,
	onLearnedRoutingDiagnostic,
	learnedRoutingTelemetry,
	workBudget,
	sourceOrder,
	dataPolicy,
	modelVersion,
	dataVersions,
}: EngineWorkerEngineOptions): MailwomanAPIEngine {
	const resolver = createWOFResolver(new CandidateResolverBackend(lookup))
	let loadedModelVersion: string | null = null
	let loadedPipelineLocale: string | null = null
	let loadedRankerIntegrity: { readonly bytes: number; readonly sha256: string } | null = null

	const hasRankerSource = learnedRanker && (learnedRankerArtifact != null || loadLearnedRankerArtifact != null)

	const hasRetrievalSource =
		neuralSpanRetrieval &&
		spanIndexLookup != null &&
		(spanIndexLookup.searchByText != null || (spanIndexLookup.search != null && embedSpan != null))

	async function loadPipeline(): Promise<ReleasePipeline> {
		const loaded = await pipeline()

		loadedModelVersion = loaded.version
		loadedPipelineLocale = loaded.locale ?? null
		loadedRankerIntegrity = loaded.rankerIntegrity ?? null

		return loaded
	}

	async function parseWithOptionalDecodeState(
		rawInput: string,
		inputMode?: InputModeSelection
	): Promise<{ tree: AddressTree; cachedViterbiDecodeState: CachedViterbiDecodeState | null }> {
		const activePipeline = await loadPipeline()

		if (!hasRankerSource) {
			return {
				tree: await activePipeline.parse(rawInput, inputMode ? { inputMode } : undefined),
				cachedViterbiDecodeState: null,
			}
		}

		let capturedDecodeState: CachedViterbiDecodeState | null = null

		const tree = await activePipeline.parse(rawInput, {
			...(inputMode ? { inputMode } : {}),
			onViterbiDecodeState: (state) => {
				capturedDecodeState = state
			},
		})

		return { tree, cachedViterbiDecodeState: capturedDecodeState }
	}

	async function resolveLazyRankerArtifact(): Promise<LearnedCandidateRankerArtifact | null> {
		if (!learnedRanker) return null

		if (learnedRankerArtifact != null) return learnedRankerArtifact

		if (!loadLearnedRankerArtifact) return null

		const version = loadedModelVersion ?? modelVersion

		try {
			return await loadLearnedRankerArtifact({
				...(loadedPipelineLocale ? { locale: loadedPipelineLocale } : {}),
				...(version ? { version } : {}),
				...(loadedRankerIntegrity?.sha256 ? { expectedSHA256: loadedRankerIntegrity.sha256 } : {}),
			})
		} catch (error) {
			ConsoleLogger.prefix("engine-worker").warn(
				{ err: error },
				"Degrading correction ranker load to deterministic mode"
			)

			return null
		}
	}

	async function resolveWorkerTree(
		address: string,
		tree: AddressTree,
		opts: {
			bias?: ReadonlyArray<{ lat: number; lon: number; weight?: number }>
			parent?: { id: number; scope: "hard" | "soft" } | null
			defaultCountry?: string | null
			includePositions?: boolean
			positionPreference?: AddressPositionPreference
			includeStandardized?: boolean
			postalStandard?: NonNullable<Parameters<typeof extractGeocodeResult>[2]>["postalStandard"]
			allowOSMStandardization?: boolean
			excludeOSMSources?: boolean
			cachedViterbiDecodeState?: CachedViterbiDecodeState | null
		}
	) {
		const excludeOSM = opts.excludeOSMSources === true
		const budget = new WorkBudgetTracker(workBudget ?? WORK_BUDGET_WORKER_DEFAULT)

		const activeLandmarks = excludeOSM
			? landmarkLayers.landmarks
				? { landmarks: landmarkLayers.landmarks }
				: {}
			: landmarkLayers

		const resolved = await resolver.resolveTree(tree, {
			writtenInput: address,
			budget,
			...activeLandmarks,
			...(excludeOSM ? { excludeOSMSources: true } : {}),
			...(sourceOrder && !excludeOSM ? { osmPlaceOrder: sourceOrder } : {}),
			...(opts.bias?.length ? { bias: opts.bias.map((point) => ({ ...point })) } : {}),
			...(opts.defaultCountry ? { defaultCountry: { country: opts.defaultCountry, source: "caller" } } : {}),
			// A backend that can't read the parent's lineage makes the resolve throw rather than answer unscoped.
			...(opts.parent ? { parentPlace: { id: opts.parent.id, source: "caller", strength: opts.parent.scope } } : {}),
		})

		let addressCorroboration: SourceCorroboration | null = null

		if (addressPointLookup && !budget.isSpent()) {
			const positionOptions =
				opts.includePositions || opts.positionPreference || opts.includeStandardized || excludeOSM
					? {
							...(opts.includePositions ? { includePositions: true } : {}),
							...(opts.positionPreference ? { positionPreference: opts.positionPreference } : {}),
							...(opts.includeStandardized ? { includeRecord: true } : {}),
							...(excludeOSM ? { excludeOSMSources: true } : {}),
						}
					: undefined

			addressCorroboration = await applyWorkerAddressPointLookup(
				resolved,
				addressPointLookup,
				budget,
				sourceOrder,
				positionOptions
			)
		}

		let streetCorroboration: SourceCorroboration | null = null

		if (streetLookup && !hasStreetResolution(resolved.roots) && budget.allowFallbackPass()) {
			try {
				streetCorroboration = await applyWorkerStreetLookup(resolved, streetLookup, sourceOrder, excludeOSM)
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

		const exactMatch = isExactDeterministicMatch(extracted, resolved)

		const activeRankerArtifact = exactMatch ? (learnedRankerArtifact ?? null) : await resolveLazyRankerArtifact()

		const spanEmbedRetriever = hasRetrievalSource
			? createWorkerSpanRetriever({
					result: extracted,
					resolved,
					spanIndexLookup: spanIndexLookup!,
					...(embedSpan ? { embedSpan } : {}),
					defaultCountry: opts.defaultCountry ?? null,
					excludeOSMSources: excludeOSM,
					budget,
					...(onSpanRetrievalHits ? { onSpanRetrievalHits } : {}),
				})
			: null

		// Exact deterministic matches skip lazy ranker RPC and JSON loading.
		// Preserve exact-path telemetry when no span retriever is wired beside the lazy ranker.
		if (exactMatch && hasRankerSource && activeRankerArtifact == null && spanEmbedRetriever == null) {
			if (learnedRoutingTelemetry) {
				learnedRoutingTelemetry.exactPathShortCircuited = !hasLearnedRoutingCalls(learnedRoutingTelemetry)
			}

			onLearnedRoutingDiagnostic?.({
				code: "exact_path_skipped",
				message: "Deterministic exact match succeeded; skipped GBDT ranker, span-embed, and RBQ1 retrieval.",
			})
		}

		await finalizeLearned(
			extracted,
			resolved,
			{
				learnedRanker,
				neuralSpanRetrieval,
				corruptionHeadRouting: false,
				allowOSMStandardization: Boolean(opts.allowOSMStandardization) && !excludeOSM,
			},
			{
				includeStandardized: Boolean(opts.includeStandardized),
				...(opts.postalStandard ? { postalStandard: opts.postalStandard } : {}),
				...(opts.defaultCountry ? { country: opts.defaultCountry } : {}),
				excludeOSMSources: excludeOSM,
				budget,
				...(activeRankerArtifact != null ? { learnedRankerArtifact: activeRankerArtifact } : {}),
				...(spanEmbedRetriever != null ? { spanEmbedRetriever } : {}),
				...(retrievalTopK != null ? { retrievalTopK } : {}),
				...(opts.cachedViterbiDecodeState != null ? { cachedViterbiDecodeState: opts.cachedViterbiDecodeState } : {}),
				...(allowedScripts === null || Array.isArray(allowedScripts) ? { allowedScripts } : {}),
				...(allowConfirmSuggestions != null ? { allowConfirmSuggestions } : {}),
				...(confirmRetrievalScripts === null || Array.isArray(confirmRetrievalScripts)
					? { confirmRetrievalScripts }
					: {}),
				...(hasInstalledAddressRegister != null ? { hasInstalledAddressRegister } : {}),
				...(onLearnedRoutingDiagnostic ? { onLearnedRoutingDiagnostic } : {}),
				...(learnedRoutingTelemetry ? { learnedRoutingTelemetry } : {}),
			}
		)

		return { extracted, resolved, budget }
	}

	const geocodeOne: NonNullable<MailwomanAPIEngine["geocode"]> = async (address, init) => {
		// The Worker reads its layers over HTTP, and they hold zero outcome tables.
		// The engine refuses rather than answering without them.
		if (init.outcomeHint != null || init.outcomeFilter) {
			throw new OutcomeRequestError(
				OutcomeRefusal.MissingOutcomeTables,
				"The Worker engine's data layers predate outcome kinds: they lack outcome_default and record_outcome."
			)
		}

		validateStandardizationPolicy(Boolean(init.allowOSMStandardization), dataPolicy)

		const { tree, cachedViterbiDecodeState } = await parseWithOptionalDecodeState(address, init.inputMode)

		const { extracted } = await resolveWorkerTree(address, tree, {
			bias: init.bias,
			parent: init.parent,
			includePositions: init.includePositions,
			positionPreference: init.positionPreference,
			includeStandardized: init.includeStandardized,
			postalStandard: init.postalStandard,
			allowOSMStandardization: init.allowOSMStandardization,
			excludeOSMSources: init.excludeOSMSources,
			cachedViterbiDecodeState,
		})

		return { ...extracted, tree: init.includeTree ? tree : null }
	}

	return {
		parse: async (address, opts) => {
			const tree = await (
				await loadPipeline()
			).parse(address, opts.inputMode ? { inputMode: opts.inputMode } : undefined)

			return {
				input: address,
				components: decodeAsTuples(tree).map(([tag, value]) => ({ tag, value })),
				tree,
				debug: opts.debug ? decodeAsXML(tree) : null,
			}
		},

		geocode: geocodeOne,

		batch: async (addresses, init) => {
			const results = []

			for (const address of addresses) {
				results.push(
					await geocodeOne(address, {
						inputMode: init.inputMode,
						bias: [],
						parent: null,
						includeTree: false,
						excludeOSMSources: init.excludeOSMSources ?? true,
						allowOSMStandardization: init.allowOSMStandardization ?? false,
					})
				)
			}

			return { results }
		},

		standardize: async (input, init) => {
			validateStandardizationPolicy(init.allowOSMStandardization, dataPolicy)

			const trimmedAddress = input.address?.trim() ?? ""
			const hasComponents = Boolean(input.components && Object.keys(input.components).length > 0)
			const rawInput = trimmedAddress || (hasComponents ? renderComponentInput(input.components!, input.country) : "")

			const { tree, cachedViterbiDecodeState } =
				!trimmedAddress && hasComponents
					? { tree: buildTreeFromComponents(input.components!, rawInput), cachedViterbiDecodeState: null }
					: await parseWithOptionalDecodeState(rawInput, init.inputMode)

			const { extracted, resolved, budget } = await resolveWorkerTree(rawInput, tree, {
				defaultCountry: input.country ?? null,
				includeStandardized: true,
				postalStandard: init.postalStandard,
				allowOSMStandardization: init.allowOSMStandardization,
				excludeOSMSources: !init.allowOSMStandardization,
				cachedViterbiDecodeState,
			})

			const standardized =
				extracted.standardized ??
				buildStandardizedProjection(extracted, resolved, {
					standard: init.postalStandard,
					allowOSMStandardization: init.allowOSMStandardization,
					...(input.country ? { country: input.country } : {}),
					...(budget.isTruncated() ? { budgetTruncated: true } : {}),
				})

			return {
				...standardized,
				input: rawInput,
				parsed_components: extracted.components,
				countryCode: extracted.countryCode,
				lat: extracted.lat,
				lon: extracted.lon,
				resolution_tier: extracted.resolution_tier,
				epistemic_status: extracted.epistemic_status,
			}
		},

		...(reverseLookup
			? {
					reverse: async (lat, lon, init) => {
						const result = await reverseLookup.reverse({
							lat,
							lon,
							...(init.layers?.length ? { layers: init.layers } : {}),
							...(init.limit != null ? { limit: init.limit } : {}),
							...(init.radius != null ? { radiusM: init.radius } : {}),
						})

						return {
							lat: result.lat,
							lon: result.lon,
							containment: result.containment,
							hierarchy: result.hierarchy,
							...(result.pois !== undefined
								? {
										pois: result.pois.map((poi) => ({
											name: poi.name,
											category: poi.categoryID,
											brandWikidata: poi.brandWikidata,
											lat: poi.lat,
											lon: poi.lon,
											country: poi.country,
											distanceM: poi.distanceM ?? 0,
											street: poi.street ?? null,
										})),
									}
								: {}),
							osmUsed: result.osmUsed,
							osmRelease: result.osmRelease,
						}
					},
				}
			: {}),

		health: async () => ({
			engine: "worker",
			modelVersion: loadedModelVersion ?? modelVersion ?? null,
			...(dataVersions ? { dataVersions } : {}),
		}),
	}
}
