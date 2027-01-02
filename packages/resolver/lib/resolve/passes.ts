// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { PlacetypeMap } from "@mailwoman/codex/labels/placetype-map"
import { isShapeExcludedPostcode, walkNodes } from "@mailwoman/core/decoder"
import {
	type DefaultCountry,
	EMPTY_PLACE_FIELDS,
	formatPlaceID,
	type FormerDivisionLookup,
	type FormerDivisionMatch,
	hardCountryOf,
	type LandmarkLookup,
	memoizeResolverBackend,
	type ParentPlaceScope,
	type ResolveCandidateTrace,
	type ResolveNodeTrace,
	type ResolvedPlace,
	type ResolveOpts,
	type ResolverBackend,
	type ResolverLookupCache,
	type ResolverLookupCacheOptions,
	type ResolveSwitches,
	ScopeStrength,
} from "@mailwoman/core/resolver"
import type { ResolveOutcome } from "@mailwoman/core/resolver/outcome"
import { PLACETYPE_SPECIFICITY } from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"
import type { LatLonBounds } from "@mailwoman/spatial"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { decorateNode, isResolvedWithCoord, placeOfNode } from "#decorate-node"
import { resolvedNodeExtent } from "#extent-winner"
import { findRescoreCandidate, hasResolvedPlace, postcodeCodeSubset } from "#span-rescore"
import { applyStreetCrossing } from "#street/crossing"
import { applyAddressPointStreetCentroid, applyStreetCentroid } from "#street/tier"

const TRACE_CANDIDATE_CAP = 10

const FINEST_DIAGNOSTIC_BAND = PLACETYPE_SPECIFICITY["microhood"]!

const COARSEST_DIAGNOSTIC_BAND = PLACETYPE_SPECIFICITY["country"]!

/**
 * {@link ResolveOpts} with every {@link ResolveSwitches} key resolved against its default.
 */
export type ResolvedOpts = ResolveOpts & ResolveSwitches

/**
 * Optional settings for `createWOFResolver`.
 */
export interface WOFResolverOptions {
	/**
	 * Opt-in bounded in-process memoization for `findPlace` lookups.
	 *
	 * Pass `true` for default caps, an options object for custom caps, or an existing
	 * {@link ResolverLookupCache} instance to share or clear externally.
	 *
	 * @defaultValue `false`
	 */
	cache?: boolean | ResolverLookupCache | ResolverLookupCacheOptions
}

/**
 * One lookup's pick: the place, its runners-up, and the metadata the walk stamps on the node.
 */
export interface LookupPick {
	top: ResolvedPlace
	alternatives: ResolvedPlace[]
	metadata?: Record<string, unknown>
}

/**
 * Wraps `backend` with {@link memoizeResolverBackend} when `opts.cache` is enabled.
 */
export function maybeMemoizeBackend(backend: ResolverBackend, opts?: WOFResolverOptions): ResolverBackend {
	return opts?.cache ? memoizeResolverBackend(backend, opts.cache === true ? undefined : opts.cache) : backend
}

/**
 * The admin placetypes from country to microhood that `ResolveOpts.diagnoseUnreachable`
 * re-probes, coarse to fine.
 *
 * The list derives from `PLACETYPE_SPECIFICITY`, so a new placetype in that range is probed automatically.
 */
export const DIAGNOSTIC_BANDS: readonly string[] = Object.entries(PLACETYPE_SPECIFICITY)
	.filter(([, rank]) => rank != null && rank <= FINEST_DIAGNOSTIC_BAND && rank >= COARSEST_DIAGNOSTIC_BAND)
	.toSorted((a, b) => (a[1] as number) - (b[1] as number))
	.map(([placetype]) => placetype)

/**
 * Probes other admin bands that match the same value, keeping country scope and clearing parent scope.
 */
export async function probeOtherBands(
	backend: ResolverBackend,
	query: Parameters<ResolverBackend["findPlace"]>[0],
	probed: string
): Promise<NonNullable<ResolveNodeTrace["reachableIn"]>> {
	const found: NonNullable<ResolveNodeTrace["reachableIn"]> = []

	for (const band of DIAGNOSTIC_BANDS) {
		if (band === probed) continue

		try {
			const hits = await backend.findPlace({
				...query,
				placetype: band,
				parentID: undefined,
				parentQualifierID: undefined,
			})

			if (hits.length) {
				found.push({ placetype: band, n: hits.length })
			}
		} catch {
			continue
		}
	}

	return found
}

/**
 * Collects the trace for one placetype lookup and emits it as a `ResolveNodeTrace`;
 * the walk always calls one and uses {@link NOOP_TRACE_RECORDER} when no trace
 * sink is set, so the hot path has no per-event branches.
 */
export interface NodeTraceRecorder {
	bind(
		node: AddressNode,
		placetype: string,
		query: {
			country?: string
			parentID?: string | number
			parentQualifierID?: number
			postcode?: string | null
			regionQualifier?: string | null
			limit?: number
		},
		defaultLimit: number
	): void
	check(name: string): void
	stage(name: string, order: readonly ResolvedPlace[]): void
	reachable(bands: NonNullable<ResolveNodeTrace["reachableIn"]>): void
	emit(picked: NonNullable<ResolveNodeTrace["picked"]> | null): void
}

/**
 * A {@link NodeTraceRecorder} that records no events, for walks without a trace sink.
 */
export const NOOP_TRACE_RECORDER: NodeTraceRecorder = Object.freeze({
	bind() {},
	check() {},
	stage() {},
	reachable() {},
	emit() {},
})

/**
 * Creates a {@link NodeTraceRecorder} that sends one `ResolveNodeTrace` to `sink` on `emit`,
 * listing at most ten candidates from the last stage with each candidate's rank in every stage.
 */
export function createNodeTraceRecorder(sink: (record: ResolveNodeTrace) => void): NodeTraceRecorder {
	const checks: string[] = []
	const stageOrders: Array<[string, readonly ResolvedPlace[]]> = []

	let reachableIn: ResolveNodeTrace["reachableIn"] = null

	let ctx: {
		node: AddressNode
		placetype: string
		query: Parameters<NodeTraceRecorder["bind"]>[2]
		defaultLimit: number
	} | null = null

	return {
		bind(node, placetype, query, defaultLimit) {
			ctx = { node, placetype, query, defaultLimit }
		},
		check(name) {
			checks.push(name)
		},
		stage(name, order) {
			stageOrders.push([name, order])
		},
		reachable(bands) {
			reachableIn = bands
		},
		emit(picked) {
			if (!ctx) return

			const rankMap = new Map<ResolvedPlace, Record<string, number>>()

			for (const [stage, order] of stageOrders) {
				order.forEach((candidate, index) => {
					let ranks = rankMap.get(candidate)

					if (!ranks) {
						ranks = {}
						rankMap.set(candidate, ranks)
					}

					ranks[stage] = index + 1
				})
			}

			const finalOrder = stageOrders.at(-1)?.[1] ?? []

			const rows: ResolveCandidateTrace[] = finalOrder.slice(0, TRACE_CANDIDATE_CAP).map((c) => ({
				id: c.id,
				name: c.name,
				country: c.country,
				placetype: c.placetype,
				score: c.score,
				scoreUnmeasured: c.scoreUnmeasured ?? null,
				prominence: c.prominence ?? null,
				importance: c.importance ?? null,
				population: c.population ?? null,
				exactMatch: c.exactMatch ?? null,
				containedByQualifier: c.containedByQualifier ?? null,
				ranks: rankMap.get(c) ?? {},
			}))

			sink({
				tag: ctx.node.tag,
				value: ctx.node.value,
				placetype: ctx.placetype,
				query: {
					country: ctx.query.country || null,
					parentID: ctx.query.parentID ?? null,
					parentQualifierID: ctx.query.parentQualifierID ?? null,
					postcode: ctx.query.postcode || null,
					regionQualifier: ctx.query.regionQualifier || null,
					limit: ctx.query.limit ?? ctx.defaultLimit,
				},
				checks,
				reachableIn,
				candidates: rows,
				candidatesTruncated: Math.max(0, finalOrder.length - TRACE_CANDIDATE_CAP),
				picked,
			})
		},
	}
}

/**
 * The options and mutable state that one `resolveTree` call passes through its tree walk.
 */
/**
 * A caller's parent place as the walk reads it: the scope, the place's record, and its ancestors' ids.
 */
export interface ResolvedParentPlace {
	scope: ParentPlaceScope
	place: ResolvedPlace
	ancestorIDs: ReadonlySet<number>
}

/**
 * Default candidate window for `subregion` (`county`) lookups without an explicit cap.
 *
 * Measured on `candidate.db` (488,696 county/macrocounty keys, 7,206 cross-country):
 * 92 cross-country keys bury their first foreign candidate past rank 5
 * (such as `Lyon` in France at rank 6), the worst cross-country rank is 26 (`Lincoln`),
 * and the largest US single-country county homonym group is 32 (`Washington`).
 */
export const SUBREGION_CANDIDATES_PER_LOOKUP = 32

/**
 * Candidate window for one walk lookup.
 *
 * Uses {@link ResolutionState.subregionCandidatesPerLookup} for `subregion` (`county`) lookups
 * and {@link ResolutionState.candidatesPerLookup} everywhere else.
 */
export function lookupLimitFor(node: AddressNode, placetype: string, state: ResolutionState): number {
	return node.tag === "subregion" && placetype === "county"
		? state.subregionCandidatesPerLookup
		: state.candidatesPerLookup
}

export interface ResolutionState {
	lookupsRemaining: number
	placetypeMap: PlacetypeMap
	minWinningScore: number

	/**
	 * The count of lookups rejected by {@link ResolutionState.minWinningScore}.
	 *
	 * A nonzero count skips the span-rescore pass.
	 * That pass would otherwise treat the refused node as unresolved and repeat the rejected lookup.
	 */
	minScoreRefusals: number
	candidatesPerLookup: number
	/**
	 * Candidate window for `subregion` (`county`) lookups.
	 *
	 * Uses {@link SUBREGION_CANDIDATES_PER_LOOKUP} unless the caller passed `candidatesPerLookup`.
	 */
	subregionCandidatesPerLookup: number
	/**
	 * The default country scope, or null for none.
	 *
	 * `country` lookups ignore an inferred default.
	 */
	defaultCountry: DefaultCountry | null

	/**
	 * The tree's only node with a value when it maps to `locality`, or null otherwise.
	 *
	 * Its lookup also probes countries and regions of the same name, because the locality
	 * placetype filter cannot reach a country that the parser tagged as a locality.
	 */
	bareLocalityNode: AddressNode | null

	/**
	 * The tree's only node with a value when it maps to `region`, or null otherwise.
	 *
	 * Its lookup also probes localities and countries of the same name so bare cities and capitals tagged
	 * `region` (`Kharkiv`, `Riyadh`, `Tokyo`) resolve to the city rather than the region centroid.
	 */
	bareRegionNode: AddressNode | null

	/**
	 * The tree's only node with a value when it maps to `country`, or null otherwise.
	 *
	 * Allows a bare national-capital name that matched a country only via a non-primary
	 * alias (`Tunis` → `Tunisia`) to arbitrate against the capital city.
	 */
	bareCountryNode: AddressNode | null
	parentFallback: boolean

	/**
	 * The tree's first postcode value.
	 *
	 * Locality lookups send it to the backend.
	 * The backend can then favor candidates closer to the postcode.
	 */
	postcode?: string | null

	/**
	 * The countries implied by the postcode's format.
	 *
	 * A `postalcode` lookup without a country scope probes only these countries
	 * and abstains if all of them miss.
	 * An unscoped probe of a space-stripped code can match another country's postcode system.
	 */
	postcodeFormatCountries?: readonly string[]

	/**
	 * The locale hint's country, sent as `fuzzyCountry` on every lookup.
	 * It scopes only the typo-fuzzy tier.
	 */
	fuzzyCountryScope?: string

	/**
	 * Proximity-bias points, such as a viewport or user location, that every
	 * lookup uses to reorder candidates.
	 */
	bias?: Array<{ lat: number; lon: number; weight?: number }>

	/**
	 * The postcode anchor's posterior over countries, used to re-rank region and locality candidates.
	 *
	 * When set, it also replaces the importance re-rank and capital promotion.
	 */
	anchorPosterior?: Record<string, number>

	/**
	 * The weight on {@link ResolutionState.anchorPosterior} in the re-rank key.
	 */
	anchorWeight: number

	/**
	 * The callback that receives one trace record per lookup.
	 * The walk records no events when it is absent.
	 */
	traceSink?: ((record: ResolveNodeTrace) => void) | null

	/**
	 * The request's outcome hint, filter and head order, and the span they apply to,
	 * with the landmark layers that span also reads.
	 *
	 * Absent, every lookup runs today's sequence.
	 */
	outcome?: {
		request: ResolveOutcome
		target: AddressNode
		layers: readonly LandmarkLookup[]
	}

	/**
	 * Whether an empty lookup re-probes the other admin bands and traces which ones hold the value.
	 *
	 * It is set only when a trace sink exists.
	 * It never affects the pick.
	 */
	diagnoseUnreachable?: boolean

	/**
	 * The soft country scope: a prior on region and locality candidates that applies
	 * while {@link ResolutionState.defaultCountry} is null and no anchor posterior applies.
	 *
	 * {@link ResolutionState.defaultCountry} holds only a hard scope.
	 */
	softCountry: DefaultCountry | null

	/**
	 * The weight of {@link ResolutionState.softCountry}, in log10-population units.
	 */
	softCountryWeight: number

	/**
	 * Whether a soft scope acts inside retrieval, and a hard default country
	 * probes for the places it excluded.
	 */
	scopeCountryRetrieval: boolean

	/**
	 * The caller's parent place with its record and the ids of its ancestors, or null.
	 */
	parentPlace: ResolvedParentPlace | null

	/**
	 * Returns a candidate's capital level for bounded capital promotion.
	 * Capital promotion is off when it is absent.
	 */
	capitalLevel?: (place: { name: string; country: string | null; lat: number; lon: number }) => number

	/**
	 * The country scope applied to a lookup when no parent, default country, or node hint supplies one.
	 */
	hardCountry?: string

	/**
	 * Whether each resolved node gets its ancestor lineage in metadata, when the backend supports it.
	 */
	includeAncestors: boolean

	/**
	 * Whether a `locality` node is looked up as its region's WOF `county` when no locality in
	 * the region matches it and its value is written with its country's county designator.
	 */
	countyDesignatorFallback: boolean

	/**
	 * The former divisions a `subregion` or `region` value is checked against when no
	 * current division answers it, present only under the `formerDivisions` switch.
	 */
	formerDivisionLookup?: FormerDivisionLookup

	/**
	 * The walked nodes no current division answered, with the former divisions their values name.
	 */
	pendingFormerDivisions?: Map<AddressNode, readonly FormerDivisionMatch[]>

	/**
	 * The tree's first region value.
	 *
	 * The region and locality nodes are siblings, so the walk wouldn't otherwise
	 * pass the region to the locality lookup.
	 * It applies when no caller-supplied default country is set.
	 */
	regionQualifier?: string | null

	/**
	 * Scope pair set when an explicit `country` node holds a sovereign state (`FR`)
	 * alongside an overseas territory postcode (`97425` → `RE`).
	 *
	 * The country node resolves under `sovereign`, and child lookups resolve inside `territory`.
	 */
	overseasTerritoryScope?: { sovereign: string; territory: string } | null
}

/**
 * Returns the first postcode value anywhere in the tree, skipping shape-excluded postcodes.
 *
 * A locality lookup uses it because the postcode node is a sibling in the tree shape this pass expects.
 */
export function firstPostcodeValue(roots: readonly AddressNode[]): string | null {
	for (const n of walkNodes(roots)) {
		if (n.tag === "postcode" && !isShapeExcludedPostcode(n) && n.value.trim()) return n.value.trim()
	}

	return null
}

/**
 * Recovers a locality from raw-text spans when the tree resolved no place,
 * appending a resolved `locality` node on a hit.
 *
 * When no span matches, it tries the postcode node's code part.
 *
 * A hard default country filters the probes, and a bare whole-input span reads it as a prior.
 * `softCountry` is a soft scope that acts inside retrieval: span probes read it only as a prior.
 */
export async function applySpanRescore(
	roots: AddressNode[],
	raw: string,
	backend: ResolverBackend,
	opts: ResolvedOpts,
	softCountry: string | null = null
): Promise<boolean> {
	if (hasResolvedPlace(roots)) return false

	const hardCountry = hardCountryOf(opts.defaultCountry)

	let hit

	try {
		hit = await findRescoreCandidate(raw, roots, backend, {
			...(hardCountry
				? { country: hardCountry }
				: softCountry
					? { country: softCountry, countryStrength: ScopeStrength.Soft }
					: {}),
			scopeCountryRetrieval: opts.scopeCountryRetrieval,
			postcode: firstPostcodeValue(roots),
			thresholdKm: opts.spanRescoreThresholdKm,
			...(opts.softCountryWeight != null ? { bareToponymCountryWeight: opts.softCountryWeight } : {}),
			...(opts.isVenueCategoryWord ? { isVenueCategoryWord: opts.isVenueCategoryWord } : {}),
		})
	} catch {
		return false
	}

	if (!hit) {
		try {
			return await recoverPostcodeNode(roots, backend, hardCountry, opts.traceSink)
		} catch {
			return false
		}
	}

	const node: AddressNode = {
		tag: "locality",
		value: hit.text,
		start: hit.start,
		end: hit.end,

		confidence: 0.5,
		children: [],
	}

	decorateNode(node, hit.place, hit.alternatives)

	// `rescore_drops_name` tells the geocode that this locality may scope a venue lookup.
	// It answers only when a venue answers near it.
	node.metadata = {
		...node.metadata,
		span_rescore: true,
		rescore_postcode_verified: hit.postcodeVerified,
		rescore_drops_name: hit.dropsName,
	}

	roots.push(node)

	if (opts.traceSink) {
		const rec = createNodeTraceRecorder(opts.traceSink)

		rec.bind(node, "locality", opts.defaultCountry ? { country: opts.defaultCountry.country } : {}, 1)
		rec.check("span_rescore")
		rec.check(hit.postcodeVerified ? "rescore_postcode_verified" : "rescore_postcode_unverified")
		rec.stage("rescore", [hit.place, ...hit.alternatives])
		rec.emit({ id: hit.place.id, name: hit.place.name, source: "span_rescore" })
	}

	return true
}

async function recoverPostcodeNode(
	roots: AddressNode[],
	backend: ResolverBackend,
	country: string | null,
	traceSink?: ((record: ResolveNodeTrace) => void) | null
): Promise<boolean> {
	let recovered = false

	for (const n of walkNodes(roots)) {
		if (n.tag === "postcode" && !n.placeID && n.value.trim()) {
			const code = postcodeCodeSubset(n.value)

			if (!code || code === n.value.trim()) continue

			const hits = await backend.findPlace({
				text: code,
				placetype: "postalcode",
				...(country ? { country } : {}),
				limit: 1,
			})

			const top = hits.find((h) => h.lat !== 0 || h.lon !== 0)

			if (top) {
				decorateNode(n, top, [])
				n.metadata = { ...n.metadata, postal_compound_recovered: true }
				recovered = true

				if (traceSink) {
					const rec = createNodeTraceRecorder(traceSink)

					rec.bind(n, "postalcode", { ...(country ? { country } : {}), limit: 1 }, 1)
					rec.check("postal_compound_recovery")
					rec.stage("recovery", hits)
					rec.emit({ id: top.id, name: top.name, source: "postal_compound_recovery" })
				}
			}

			return recovered
		}
	}

	return recovered
}

/**
 * Measures each resolved locality and dependent locality against `anchor`,
 * a point the tree places the address at.
 *
 * A node farther than `thresholdKm` is re-picked to its nearest alternative
 * within the threshold when one exists.
 *
 * When no alternative lies within the threshold, `findNear` may return more same-name
 * candidates for the node, and the nearest of those within the threshold is taken instead.
 *
 * Returns each node that lay beyond the threshold, with its distance before any re-pick.
 * The caller decides what an unreconciled node means for its anchor.
 */
async function reconcileLocalitiesToAnchor(
	roots: readonly AddressNode[],
	anchor: { lat: number; lon: number },
	thresholdKm: number,
	findNear?: (node: AddressNode) => Promise<readonly ResolvedPlace[]>,
	anchorBounds?: LatLonBounds | null
): Promise<Array<{ node: AddressNode; gapKm: number; repicked: boolean }>> {
	const far: Array<{ node: AddressNode; gapKm: number; repicked: boolean }> = []

	const nearest = (places: readonly ResolvedPlace[]) =>
		places
			.filter((a) => a.lat !== 0 || a.lon !== 0)
			.map((a) => ({ a, d: haversine(anchor.lat, anchor.lon, a.lat, a.lon) }))
			.filter((x) => x.d <= thresholdKm)
			// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly-built array. toSorted would double-allocate on a hot path
			.sort((x, y) => x.d - y.d)[0]

	for (const node of walkNodes(roots)) {
		if ((node.tag !== "locality" && node.tag !== "dependent_locality") || !isResolvedWithCoord(node)) continue

		// A locality whose coordinate lies inside the postcode's own bounding box is spatially
		// consistent with a wide rural postcode even when their centroids sit far apart.
		if (anchorBounds && latLonBoundsContain(anchorBounds, node.lat!, node.lon!)) continue

		const gapKm = haversine(anchor.lat, anchor.lon, node.lat!, node.lon!)

		if (gapKm <= thresholdKm) continue

		const alts = (node.alternatives as ResolvedPlace[] | null) ?? []

		let reconciling = nearest(alts)

		if (!reconciling && findNear) {
			reconciling = nearest(
				(await findNear(node)).filter(
					(a) => (typeof a.id === "number" ? formatPlaceID(a.id) : `wof:${a.id}`) !== node.placeID
				)
			)
		}

		if (reconciling) {
			const displaced: ResolvedPlace = placeOfNode(node) ?? {
				...EMPTY_PLACE_FIELDS,
				id: 0,
				name: String(node.metadata?.["resolver_name"] ?? node.value),
				placetype: "locality",
				country: reconciling.a.country,
				lat: node.lat!,
				lon: node.lon!,
				score: 0,
			}

			const rest = alts.filter((a) => a !== reconciling.a)
			decorateNode(node, reconciling.a, [displaced, ...rest])
		}

		far.push({ node, gapKm, repicked: !!reconciling })
	}

	return far
}

/**
 * The count of same-name localities {@link applyRooftopConsistency} asks the
 * backend for, ranked by distance to the rooftop.
 */
const ROOFTOP_NAMESAKE_LIMIT = 25

/**
 * Reconciles each resolved locality that lies farther than `thresholdKm` from the street's
 * address-point coordinate, re-picking the nearest alternative within the threshold.
 *
 * The resolved candidates are the most prominent namesakes, so the namesake
 * nearest the rooftop can lie outside them.
 * With a `backend`, the pass asks it for same-name localities ranked by distance
 * to the rooftop and takes the nearest within the threshold.
 *
 * A rooftop row is an observed point, so an unreconciled locality is never moved onto it.
 * The node records the distance as `rooftop_outside_locality_km`, and the result
 * reports the locality as a component the answer didn't follow.
 */
export async function applyRooftopConsistency(
	roots: readonly AddressNode[],
	thresholdKm: number,
	backend?: ResolverBackend
): Promise<void> {
	const street = [...walkNodes(roots)].find(
		(n) => n.metadata?.["resolution_tier"] === "address_point" && n.metadata?.["address_point"] != null
	)

	const point = street?.metadata?.["address_point"] as { lat: number; lon: number } | undefined

	if (!point) return

	const findNear = backend
		? async (node: AddressNode): Promise<readonly ResolvedPlace[]> => {
				if (node.tag !== "locality") return []

				const country = node.metadata?.["resolver_country"]

				return backend.findPlace({
					text: node.value,
					placetype: "locality",
					...(typeof country === "string" ? { country } : {}),
					bias: [point],
					limit: ROOFTOP_NAMESAKE_LIMIT,
				})
			}
		: undefined

	for (const { node, gapKm, repicked } of await reconcileLocalitiesToAnchor(roots, point, thresholdKm, findNear)) {
		node.metadata = repicked
			? { ...node.metadata, rooftop_repicked: true }
			: { ...node.metadata, rooftop_outside_locality_km: gapKm }
	}
}

/**
 * The farthest distance, in kilometers, that {@link applyPostcodeConsistency}
 * moves a locality onto its postcode's point.
 */
export const DEFAULT_POSTCODE_MAX_MOVE_KM = 300

/**
 * Reconciles each resolved locality that lies farther than `thresholdKm` from the tree's
 * resolved postcode point, re-picking the nearest alternative within the threshold and otherwise
 * moving the coordinate there, but skipping the move when the distance exceeds `maxMoveKm`.
 */
export async function applyPostcodeConsistency(
	roots: readonly AddressNode[],
	thresholdKm: number,
	maxMoveKm = DEFAULT_POSTCODE_MAX_MOVE_KM,
	respectPostcodeExtent = false
): Promise<void> {
	let anchorNode: AddressNode | null = null

	for (const n of walkNodes(roots)) {
		if (n.tag === "postcode" && !isShapeExcludedPostcode(n) && isResolvedWithCoord(n)) {
			anchorNode = n

			break
		}
	}

	if (!anchorNode) return

	const anchor = { lat: anchorNode.lat!, lon: anchorNode.lon! }
	const anchorBounds = respectPostcodeExtent ? resolvedNodeExtent(anchorNode) : null

	for (const { node, gapKm, repicked } of await reconcileLocalitiesToAnchor(
		roots,
		anchor,
		thresholdKm,
		undefined,
		anchorBounds
	)) {
		if (repicked) {
			node.metadata = { ...node.metadata, postcode_repicked: true }

			continue
		}

		if (gapKm > maxMoveKm) {
			node.metadata = { ...node.metadata, postcode_city_mismatch: true, postcode_move_refused_km: gapKm }

			continue
		}

		const originalLat = node.lat!
		const originalLon = node.lon!
		const originalExtent = resolvedNodeExtent(node)

		node.lat = anchor.lat
		node.lon = anchor.lon

		node.metadata = {
			...node.metadata,
			postcode_city_mismatch: true,
			coordinate_source: "postcode_fallback",
			postcode_moved_from: {
				lat: originalLat,
				lon: originalLon,
				...(originalExtent ? { bbox: originalExtent } : {}),
				gap_km: gapKm,
			},
		}
	}
}

/**
 * Runs the street-crossing, street-centroid, sublocality, and fallback street passes in order.
 */
export async function applyStreetResolutionTiers(
	roots: AddressNode[],
	rawInput: string,
	opts: Pick<
		ResolveOpts,
		"streetCentroids" | "fallbackStreetCentroids" | "addressPoints" | "streetCountryHints" | "budget"
	>,
	resolveSublocality: () => Promise<void>
): Promise<void> {
	const hints = opts.streetCountryHints ?? []

	if (opts.streetCentroids) {
		applyStreetCrossing(roots, opts.streetCentroids, hints)
		applyStreetCentroid(roots, rawInput, opts.streetCentroids, hints)
	}

	if (opts.fallbackStreetCentroids) {
		applyStreetCrossing(roots, opts.fallbackStreetCentroids, hints)
	}

	await resolveSublocality()

	if (opts.addressPoints) {
		await applyAddressPointStreetCentroid(roots, opts.addressPoints, opts.budget)
	}

	if (opts.fallbackStreetCentroids) {
		applyStreetCentroid(roots, rawInput, opts.fallbackStreetCentroids, hints, { fromFallback: true })
	}
}
