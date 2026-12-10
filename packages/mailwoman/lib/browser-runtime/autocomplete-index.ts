// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The place autocomplete index a page reads without the engine: one sealed
 *   `@mailwoman/ancestrie` per leading character of the folded place name, published
 *   under `autocomplete/<generation>/` beside a manifest that lists the files.
 *
 *   A query folds the typed text with the same function the index was keyed with,
 *   fetches the one file its first token selects, and walks it.
 *   The home page's hero is the first reader.
 */

import { Ancestrie, autocomplete } from "@mailwoman/ancestrie"
import { memoizeResettable } from "@mailwoman/core/async/memoize"
import { isPresent } from "@mailwoman/core/values/objects"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { z } from "zod"

import { fetchWithRetry } from "#browser-runtime/fetch"
import { autocompleteIndexManifestURL, autocompleteIndexURL } from "#browser-runtime/resources"

/**
 * The payload stored beside every entry, with one-letter keys because every entry of a file repeats them.
 */
export const PlaceSuggestionPayloadSchema = z.object({
	/**
	 * The place id, a Who's On First id or an Overture-minted one.
	 *
	 * It sits in the payload because an Overture-minted id exceeds the 32-bit entry id a trie allows.
	 */
	i: z.number(),
	/**
	 * The place's display name.
	 */
	n: z.string().min(1),
	/**
	 * The Who's On First placetype.
	 */
	t: z.string().min(1),
	/**
	 * The ISO alpha-2 country code.
	 */
	c: z.string(),
	/**
	 * Latitude.
	 */
	y: z.number(),
	/**
	 * Longitude.
	 */
	x: z.number(),
	/**
	 * The parent chain, nearest first, joined by a comma and a space.
	 * Empty for a country.
	 */
	p: z.string(),
	/**
	 * Optional map from folded alias key to display form for native-script or exonym aliases
	 * whose display text differs from `n` (such as `"東京": "東京"` or `"munchen": "München"`).
	 */
	a: z.record(z.string(), z.string()).optional(),
})

export type PlaceSuggestionPayload = z.infer<typeof PlaceSuggestionPayloadSchema>

/**
 * One completed place, with what a search box needs to show it and hand it on.
 */
export interface PlaceSuggestion {
	/**
	 * The place id, a Who's On First id or an Overture-minted one.
	 */
	id: number
	name: string
	placetype: string
	country: string
	latitude: number
	longitude: number
	/**
	 * The parent chain, nearest first, as one comma-joined string.
	 */
	parents: string
	/**
	 * The resolver's rank for the place, higher first.
	 */
	rank: number
	/**
	 * The matched alias spelling when distinct from `name` (such as `"東京"` for `"Tokyo"`).
	 */
	matchedAlias?: string
}

/**
 * Optional query-time viewport and country bias for {@link PlaceAutocompleteIndex.query}.
 */
export interface PlaceAutocompleteQueryOptions {
	near?: { lat: number; lon: number }
	zoom?: number
	country?: string
}

/**
 * Options for {@link PlaceAutocompleteIndex}.
 */
export interface PlaceAutocompleteIndexOptions {
	/**
	 * Maximum decoded partition tries held in memory with LRU eviction.
	 *
	 * Omit for unbounded browser caching, or set (for example `8`) on Workers to bound RAM.
	 */
	maxPartitions?: number
}

/**
 * What one generation holds, as `index.json` records it.
 */
export interface AutocompleteIndexManifest {
	version: string
	/**
	 * The population floor a place needed to enter the index.
	 * Countries and regions enter regardless.
	 */
	floor: number
	entries: number
	/**
	 * Per partition file, its entries and its byte length before encoding.
	 */
	files: Record<string, { entries: number; bytes: number }>
}

const DEFAULT_LIMIT = 8

/**
 * The BFS collects three times the limit, so the rank-descending order has choices after the dedupe by id.
 */
const CANDIDATE_MULTIPLIER = 3

/**
 * The count of tokens past the typed prefix a suggestion may run, enough for a several-word place name.
 */
const MAX_EXPANSION_DEPTH = 4

/**
 * The tokens of a place name as the index keys them: the shared locality fold, split on spaces.
 *
 * The builder and the query both call this, so a query and an entry never disagree on what a token is.
 */
export function autocompleteTokens(text: string): string[] {
	return String(normalizeLocalityForKey(text)).split(" ").filter(isPresent)
}

const HAN_BUCKET_COUNT = 8
const ZOOM_WORLD_MAX = 4
const ZOOM_REGION_MAX = 8
const ZOOM_METRO_MAX = 12

/**
 * Legacy 256-code-point hex partition name from generations prior to script buckets.
 *
 * It remains a read fallback when loading an older published manifest like `2026-10-24c`.
 */
export function legacyAutocompletePartitionOf(firstToken: string): string {
	const first = firstToken.codePointAt(0)

	if (first === undefined) return "_"

	if (first >= 0x30 && first <= 0x39) return "0"

	if (first >= 0x61 && first <= 0x7a) return String.fromCodePoint(first)

	return `u${(first >> 8).toString(16).padStart(2, "0")}`
}

/**
 * The balanced partition file a first token is filed under.
 *
 * A Latin letter is its own file and the ten digits share `"0"`.
 * Non-Latin scripts use balanced script buckets rather than 256-code-point `uXX` hex files.
 *
 * Han maps across `han-0`..`han-7`, and each other major script occupies one bucket.
 */
export function autocompletePartitionOf(firstToken: string): string {
	const first = firstToken.codePointAt(0)

	if (first === undefined) return "_"

	if (first >= 0x30 && first <= 0x39) return "0"

	if (first >= 0x61 && first <= 0x7a) return String.fromCodePoint(first)

	// CJK Unified Ideographs (BMP + Extension A + Extensions B–F) split into 8 balanced buckets.
	if (
		(first >= 0x4e_00 && first <= 0x9f_ff) ||
		(first >= 0x34_00 && first <= 0x4d_bf) ||
		(first >= 0x2_00_00 && first <= 0x2_eb_ef)
	) {
		return `han-${first % HAN_BUCKET_COUNT}`
	}

	if (first >= 0x30_40 && first <= 0x30_ff) return "kana"

	if (
		(first >= 0xac_00 && first <= 0xd7_af) ||
		(first >= 0x11_00 && first <= 0x11_ff) ||
		(first >= 0x31_30 && first <= 0x31_8f)
	) {
		return "hangul"
	}

	if (first >= 0x04_00 && first <= 0x05_2f) return "cyrillic"

	if (
		(first >= 0x06_00 && first <= 0x06_ff) ||
		(first >= 0x07_50 && first <= 0x07_7f) ||
		(first >= 0x08_a0 && first <= 0x08_ff)
	) {
		return "arabic"
	}

	if (first >= 0x09_00 && first <= 0x09_7f) return "devanagari"

	if (first >= 0x03_70 && first <= 0x03_ff) return "greek"

	if (first >= 0x05_90 && first <= 0x05_ff) return "hebrew"

	if (first >= 0x0e_00 && first <= 0x0e_7f) return "thai"

	return "other"
}

function viewportScaleKm(zoom: number | undefined): number {
	if (typeof zoom !== "number" || !Number.isFinite(zoom)) return 250

	if (zoom <= ZOOM_WORLD_MAX) return 2000

	if (zoom <= ZOOM_REGION_MAX) return 200

	if (zoom <= ZOOM_METRO_MAX) return 50

	return 10
}

function viewportProximityWeight(zoom: number | undefined): number {
	if (typeof zoom !== "number" || !Number.isFinite(zoom)) return 1.8

	if (zoom <= ZOOM_WORLD_MAX) return 1

	if (zoom <= ZOOM_REGION_MAX) return 1.8

	if (zoom <= ZOOM_METRO_MAX) return 2.8

	return 3.5
}

/**
 * A query interface over one generation of the index, loading each partition file once on first use.
 */
export class PlaceAutocompleteIndex {
	readonly #manifest: () => Promise<AutocompleteIndexManifest>
	readonly #load: (partition: string) => Promise<Ancestrie>
	readonly #files = new Map<string, Promise<Ancestrie>>()
	readonly #maxPartitions: number | null

	/**
	 * @param manifest Reads the generation's manifest.
	 * Called once, and again after a call that rejected.
	 * @param load Reads one partition file into a trie.
	 * Called once per partition, and again after a call that rejected.
	 */
	constructor(
		manifest: () => Promise<AutocompleteIndexManifest>,
		load: (partition: string) => Promise<Ancestrie>,
		options: PlaceAutocompleteIndexOptions = {}
	) {
		// A failed manifest read is retried by the next query, so one dropped request leaves completion working.
		this.#manifest = memoizeResettable(manifest)
		this.#load = load

		this.#maxPartitions =
			typeof options.maxPartitions === "number" && options.maxPartitions > 0 ? Math.trunc(options.maxPartitions) : null
	}

	/**
	 * The places whose folded name starts with the typed text, strongest first, one per place.
	 *
	 * Text whose first token selects a partition the generation holds no file for answers an empty list.
	 */
	async query(
		text: string,
		limit = DEFAULT_LIMIT,
		options: PlaceAutocompleteQueryOptions = {}
	): Promise<PlaceSuggestion[]> {
		const tokens = autocompleteTokens(text)

		if (!tokens.length) return []

		const manifest = await this.#manifest()
		const preferredPartition = autocompletePartitionOf(tokens[0]!)
		const legacyPartition = legacyAutocompletePartitionOf(tokens[0]!)

		const partition =
			preferredPartition in manifest.files
				? preferredPartition
				: legacyPartition in manifest.files
					? legacyPartition
					: null

		if (!partition) return []

		const trie = await this.#file(partition)
		const candidateMultiplier = options.near || options.country ? CANDIDATE_MULTIPLIER * 2 : CANDIDATE_MULTIPLIER

		const result = autocomplete(trie, tokens, {
			maxSuggestions: limit * candidateMultiplier,
			maxExpansionDepth: MAX_EXPANSION_DEPTH,
			dedupe: (suggestion) => {
				const parsed = PlaceSuggestionPayloadSchema.safeParse(suggestion.payload)

				return parsed.success ? String(parsed.data.i) : String(suggestion.id)
			},
		})

		const out: Array<{ suggestion: PlaceSuggestion; score: number }> = []
		const scaleKm = viewportScaleKm(options.zoom)
		const proximityWeight = viewportProximityWeight(options.zoom)
		const targetCountry = options.country?.trim().toUpperCase() || null

		for (const suggestion of result.suggestions) {
			const payload = PlaceSuggestionPayloadSchema.safeParse(suggestion.payload)

			if (!payload.success) continue

			const matchedKey = suggestion.tokens.join(" ")
			const primaryKey = autocompleteTokens(payload.data.n).join(" ")
			const aliasDisplay = payload.data.a?.[matchedKey]

			const matchedAlias =
				aliasDisplay && aliasDisplay.toLowerCase() !== payload.data.n.toLowerCase()
					? aliasDisplay
					: matchedKey !== primaryKey && matchedKey.length
						? matchedKey
						: undefined

			const item: PlaceSuggestion = {
				id: payload.data.i,
				rank: suggestion.rank,
				name: payload.data.n,
				placetype: payload.data.t,
				country: payload.data.c,
				latitude: payload.data.y,
				longitude: payload.data.x,
				parents: payload.data.p,
				...(matchedAlias ? { matchedAlias } : {}),
			}

			let score = suggestion.rank

			if (!suggestion.completionTokens.length) {
				score += 0.35
			}

			if (targetCountry && item.country.toUpperCase() === targetCountry) {
				score += 0.8
			}

			if (options.near) {
				const distKm = haversine(options.near.lat, options.near.lon, item.latitude, item.longitude)
				const decay = 1 / (1 + distKm / scaleKm)

				score += decay * proximityWeight
			}

			out.push({ suggestion: item, score })
		}

		if (options.near || targetCountry) {
			out.sort((a, b) => b.score - a.score)
		}

		return out.slice(0, limit).map(({ suggestion }) => suggestion)
	}

	#file(partition: string): Promise<Ancestrie> {
		let loading = this.#files.get(partition)

		if (loading) {
			// Refresh LRU position on cache hit.
			this.#files.delete(partition)
			this.#files.set(partition, loading)

			return loading
		}

		const pending = this.#load(partition)

		loading = pending
		this.#files.set(partition, pending)

		if (this.#maxPartitions !== null && this.#files.size > this.#maxPartitions) {
			const oldest = this.#files.keys().next().value

			if (typeof oldest === "string") {
				this.#files.delete(oldest)
			}
		}

		// A failed read leaves the map, so the next query on this partition reads it again.
		pending.catch(() => {
			if (this.#files.get(partition) === pending) {
				this.#files.delete(partition)
			}
		})

		return loading
	}
}

/**
 * Reads one published partition file into a trie.
 *
 * @throws On a failed fetch or bytes that are not a sealed ancestrie, so a wrong version
 * pin fails on the first query rather than answering no suggestion to every query.
 */
export async function fetchAutocompletePartition(url: string): Promise<Ancestrie> {
	const response = await fetchWithRetry(url)

	if (!response.ok) {
		throw new Error(`autocomplete index: ${url} answered ${response.status}`)
	}

	return Ancestrie.from(new Uint8Array(await response.arrayBuffer()))
}

/**
 * Reads the published generation's manifest.
 */
export async function fetchAutocompleteManifest(url: string): Promise<AutocompleteIndexManifest> {
	const response = await fetchWithRetry(url)

	if (!response.ok) {
		throw new Error(`autocomplete index: ${url} answered ${response.status}`)
	}

	return (await response.json()) as AutocompleteIndexManifest
}

/**
 * The index over the published generation `AUTOCOMPLETE_INDEX_VERSION`.
 */
export function openPlaceAutocompleteIndex(): PlaceAutocompleteIndex {
	return new PlaceAutocompleteIndex(
		() => fetchAutocompleteManifest(autocompleteIndexManifestURL()),
		(partition) => fetchAutocompletePartition(autocompleteIndexURL(partition))
	)
}

/**
 * The one-line label a suggestion shows beside its name: the placetype, then the parent chain.
 *
 * A place whose gazetteer row lists no region or country above it, as London's does,
 * shows its country code in the chain's place.
 * A country shows its placetype by itself.
 */
export function suggestionDetail(suggestion: PlaceSuggestion): string {
	if (suggestion.parents) return `${suggestion.placetype} · ${suggestion.parents}`

	return suggestion.placetype === "country" ? suggestion.placetype : `${suggestion.placetype} · ${suggestion.country}`
}
