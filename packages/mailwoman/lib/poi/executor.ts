// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressNode } from "@mailwoman/core/decoder"
import type { POIIntent, POIQueryResult, POIResult, POISearchMetadata } from "@mailwoman/core/pipeline"
import type { WOFAncestor } from "@mailwoman/core/resolver"
import type { POISearchHit, POISearchPage, POISearchQuery } from "@mailwoman/resolver-wof-sqlite/poi"
import { isLatLonBounds, type LatLonBounds } from "@mailwoman/spatial/bbox"

/**
 * The `POILookup` methods the executor calls, implemented by test stubs
 * because the class's private fields prevent structural matching.
 */
export interface POIExecutorLookup {
	search(query: POISearchQuery): POISearchHit[]
	/**
	 * Paginated search returning total-count and truncation metadata alongside hits.
	 */
	searchDetailed?(query: POISearchQuery): POISearchPage
	/**
	 * Artifact release tag read from `layer_manifest` (for example `"2026-10-26"`), when present.
	 */
	readonly release?: string | null
}

/**
 * Dependencies for {@link createPOIExecutor}.
 */
export interface POIExecutorOpts {
	/**
	 * The poi.db search, or `undefined` for the executor to return intents without searching.
	 */
	lookup: POIExecutorLookup | null

	/**
	 * Whether a category requires a locally built layer, injected so this module avoids the taxonomy lexicon.
	 */
	requiresBuildLocal: (categoryID: string) => boolean

	/**
	 * Maps a canonical category ID to the Overture leaf IDs stored in poi.db,
	 * re-tagging each hit with its canonical ID.
	 * The default maps each ID to itself.
	 */
	resolveOvertureCategories?: (categoryID: string) => string[]

	/**
	 * Looks up a result's WOF ancestry, deepest first.
	 *
	 * The lookup must be synchronous.
	 * A result's `ancestry` is `null` when it is missing or returns no entries.
	 */
	reverseGeocode?: (latitude: number, longitude: number) => ReadonlyArray<WOFAncestor> | null
}

/**
 * Builds the function that `createPOIIntentStage` calls to search for a matched POI subject,
 * abstaining with `requires_build_local_layer` for a build-local category with no lookup
 * or rows and `anchor_required` for a category or brand search with no center.
 */
export function createPOIExecutor(opts: POIExecutorOpts): (intent: POIIntent) => POIQueryResult {
	const { lookup, requiresBuildLocal, reverseGeocode } = opts

	const resolveOvertureCategories = opts.resolveOvertureCategories ?? ((categoryID: string) => [categoryID])

	const toResult = (hit: POISearchHit): POIResult => decorateAncestry(toPOIResult(hit), reverseGeocode)

	return (intent: POIIntent): POIQueryResult => {
		const { subject } = intent

		const paging: Partial<POISearchQuery> = {
			limit: intent.limit,
			...(typeof intent.offset === "number" ? { offset: intent.offset } : {}),
			...(typeof intent.anchor?.radiusM === "number" ? { radiusM: intent.anchor.radiusM } : {}),
		}

		const runQuery = (query: POISearchQuery): { hits: POISearchHit[]; search?: POISearchMetadata } => {
			if (lookup?.searchDetailed) {
				const page = lookup.searchDetailed(query)

				return {
					hits: page.hits,
					search: {
						scope: page.scope,
						totalMatched: page.totalMatched,
						returned: page.hits.length,
						offset: page.offset,
						limit: page.limit,
						truncated: page.truncated,
					},
				}
			}

			return { hits: lookup!.search(query) }
		}

		const buildLocalCategory = subject.kind === "category" && subject.categoryIDs.every(requiresBuildLocal)

		if (buildLocalCategory && !lookup) {
			return { type: "abstain", reason: "requires_build_local_layer" }
		}

		if (!lookup) {
			return { type: "intent", intent, results: null }
		}

		if (subject.kind === "name") {
			const center = resolvePOISearchCenter(intent)

			const { hits, search } = runQuery({
				name: subject.text,
				center,
				...paging,
			})

			return { type: "intent", intent, results: hits.map(toResult), ...(search ? { search } : {}) }
		}

		const center = resolvePOISearchCenter(intent)

		if (!center) {
			return { type: "abstain", reason: "anchor_required" }
		}

		const areaBBox = intent.relation === "in" && intent.anchor?.radiusM == null ? resolvePOISearchBBox(intent) : null
		const anchorCountry = areaBBox ? resolvePOIAnchorCountry(intent) : null

		if (subject.kind === "brand") {
			const query: POISearchQuery = subject.wikidata
				? {
						brandWikidata: subject.wikidata,
						center,
						...(areaBBox ? { bbox: areaBBox } : {}),
						...(anchorCountry ? { country: anchorCountry } : {}),
						...paging,
					}
				: { name: subject.name, center, ...paging }

			const { hits, search } = runQuery(query)

			return { type: "intent", intent, results: hits.map(toResult), ...(search ? { search } : {}) }
		}

		const canonicalByLeaf = resolveCanonicalByLeaf(subject.categoryIDs, resolveOvertureCategories)

		const { hits, search } = runQuery({
			categoryIDs: [...canonicalByLeaf.keys()],
			center,
			...(areaBBox ? { bbox: areaBBox } : {}),
			...(anchorCountry ? { country: anchorCountry } : {}),
			...paging,
		})

		if (buildLocalCategory && !hits.length) {
			return { type: "abstain", reason: "requires_build_local_layer" }
		}

		return {
			type: "intent",
			intent,
			...(search ? { search } : {}),

			results: hits.map((hit) => {
				const canonical = hit.categoryID ? canonicalByLeaf.get(hit.categoryID) : null

				return canonical ? { ...toResult(hit), categoryID: canonical } : toResult(hit)
			}),
		}
	}
}

function resolveCanonicalByLeaf(
	categoryIDs: ReadonlyArray<string>,
	resolveOvertureCategories: (categoryID: string) => string[]
): Map<string, string> {
	const canonicalByLeaf = new Map<string, string>()

	for (const canonical of categoryIDs) {
		for (const leaf of resolveOvertureCategories(canonical)) {
			if (!canonicalByLeaf.has(leaf)) {
				canonicalByLeaf.set(leaf, canonical)
			}
		}
	}

	return canonicalByLeaf
}

function decorateAncestry(result: POIResult, reverseGeocode: POIExecutorOpts["reverseGeocode"]): POIResult {
	if (!reverseGeocode) return result
	const ancestry = reverseGeocode(result.latitude, result.longitude)

	return ancestry && ancestry.length ? { ...result, ancestry } : result
}

/**
 * Returns the center of a POI search: the first child of an anchor root with a coordinate,
 * else the first root with one, else the caller's `biasPoint`.
 */
export function resolvePOISearchCenter(intent: POIIntent): { latitude: number; longitude: number } | null {
	const tree = intent.anchor?.tree

	if (tree) {
		const node = deepestGeoNode(tree.roots)

		if (node) return { latitude: node.lat!, longitude: node.lon! }
	}

	return intent.anchor?.biasPoint ?? null
}

/**
 * Returns the uppercase country code of the POI search center, or `null`
 * when neither that node nor the roots contain one.
 */
export function resolvePOIAnchorCountry(intent: POIIntent): string | null {
	const tree = intent.anchor?.tree

	if (!tree) return null

	const node = deepestGeoNode(tree.roots)

	const stamped = [node, ...tree.roots].find(
		(candidate) => typeof candidate?.metadata?.["resolver_country"] === "string"
	)

	const country = stamped?.metadata?.["resolver_country"]

	return typeof country === "string" && country ? country.toUpperCase() : null
}

/**
 * Returns the bounding box of the resolved POI anchor when `resolver_bbox` metadata is attached.
 */
export function resolvePOISearchBBox(intent: POIIntent): LatLonBounds | null {
	const tree = intent.anchor?.tree

	if (!tree) return null

	const node = deepestGeoNode(tree.roots)

	for (const candidate of [node, ...tree.roots]) {
		const bbox = candidate?.metadata?.["resolver_bbox"]

		if (isLatLonBounds(bbox)) return bbox
	}

	return null
}

function deepestGeoNode(roots: AddressNode[]): AddressNode | null {
	for (const root of roots) {
		for (const child of root.children) {
			if (typeof child.lat === "number" && typeof child.lon === "number") return child
		}
	}

	return roots.find((root) => typeof root.lat === "number" && typeof root.lon === "number") ?? null
}

function toPOIResult(hit: POISearchHit): POIResult {
	return {
		name: hit.name,
		categoryID: hit.categoryID,
		brandWikidata: hit.brandWikidata,
		latitude: hit.latitude,
		longitude: hit.longitude,
		country: hit.country,
		confidence: hit.confidence,
		gersID: hit.gersID,
		ancestry: null,
		distanceM: hit.distanceM,
		...(typeof hit.street === "string" || hit.street === null ? { street: hit.street } : {}),
	}
}
