// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Local-mode Earth autocomplete over partitioned `.anct` tries and hosted `/v1/autocomplete`.
 *
 * It replaces the legacy `fst-en-US-slim.bin` reader with global multi-script completion.
 */

import { suggestionDetail, type PlaceAutocompleteIndex } from "@mailwoman/browser-runtime/autocomplete-index"
import type { AutocompleteRequestOptions, Suggestion } from "@mailwoman/react/map"
import type { RemoteAutocompleteLookup } from "@mailwoman/resolver-wof-wasm/remote/autocomplete"

import { loadUnderseaIndex } from "#runtime/undersea"

/**
 * The most suggestions the search field lists.
 */
export const AUTOCOMPLETE_LIMIT = 6

/**
 * Merges undersea feature suggestions after admin place suggestions without repeating names.
 */
export async function mergeUnderseaSuggestions(
	places: readonly Suggestion[],
	underseaFeaturesURL: URL,
	query: string,
	limit = AUTOCOMPLETE_LIMIT
): Promise<Suggestion[]> {
	const undersea = await loadUnderseaIndex(underseaFeaturesURL).catch(() => null)
	const names = new Set(places.map((place) => place.value))

	const features = (undersea?.suggest(query, limit) ?? [])
		.filter((feature) => !names.has(feature.displayName))
		.map((feature) => ({ value: feature.displayName, placetype: feature.genericTerm.toLowerCase() }))

	return [...places, ...features].slice(0, limit)
}

/**
 * Queries partitioned `.anct` first, then falls back to `/v1/autocomplete` when hits are short.
 */
export async function queryLocalEarthAutocomplete(options: {
	query: string
	limit?: number
	requestOptions?: AutocompleteRequestOptions
	localIndex: PlaceAutocompleteIndex
	remoteLookup: RemoteAutocompleteLookup
}): Promise<Suggestion[]> {
	const { query, requestOptions, localIndex, remoteLookup } = options
	const limit = options.limit ?? AUTOCOMPLETE_LIMIT
	let places: Suggestion[]

	try {
		const fast = await localIndex.query(query, limit, {
			...(requestOptions?.near ? { near: requestOptions.near } : {}),
			...(typeof requestOptions?.zoom === "number" ? { zoom: requestOptions.zoom } : {}),
		})

		places = fast.map((hit) => {
			const primary =
				hit.matchedAlias && hit.matchedAlias.toLowerCase() !== hit.name.toLowerCase()
					? `${hit.name} (${hit.matchedAlias})`
					: hit.name

			const context = hit.parents || (hit.placetype !== "country" ? hit.country : "")
			const label = context ? `${primary}, ${context}` : primary

			return {
				id: hit.id,
				value: hit.name,
				label,
				subtitle: suggestionDetail(hit),
				kind: "place",
				placetype: hit.placetype,
				lat: hit.latitude,
				lon: hit.longitude,
				...(hit.country ? { countryCode: hit.country } : {}),
				source: "whosonfirst",
				action: "select",
			}
		})
	} catch {
		places = []
	}

	if (places.length < limit && !requestOptions?.signal?.aborted) {
		try {
			const remote = await remoteLookup.suggest(query, {
				limit,
				...(requestOptions?.near ? { near: requestOptions.near } : {}),
				...(typeof requestOptions?.zoom === "number" ? { zoom: requestOptions.zoom } : {}),
				...(requestOptions?.signal ? { signal: requestOptions.signal } : {}),
			})

			if (remote.length) {
				places = remote.map((suggestion) => ({
					id: suggestion.id,
					value: suggestion.value,
					...(suggestion.label ? { label: suggestion.label } : {}),
					...(suggestion.subtitle ? { subtitle: suggestion.subtitle } : {}),
					...(suggestion.kind ? { kind: suggestion.kind } : {}),
					placetype: suggestion.placetype,
					lat: suggestion.lat,
					lon: suggestion.lon,
					...(suggestion.country ? { countryCode: suggestion.country } : {}),
					...(suggestion.source ? { source: suggestion.source } : {}),
					...(suggestion.action ? { action: suggestion.action } : {}),
				}))
			}
		} catch (error) {
			if (requestOptions?.signal?.aborted) throw error
		}
	}

	return places
}
