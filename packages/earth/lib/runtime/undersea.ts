// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Earth's search and map-source loader over the GEBCO undersea gazetteer.
 *
 *   Both MapLibre's `undersea` GeoJSON source and the search `UnderseaIndex` share one fetched
 *   and parsed GeoJSON payload per URL, avoiding a second download and JSON parse.
 *
 *   The admin gazetteer holds administrative places only, so a query such as
 *   `Mariana Trench` finds no undersea feature there.
 *   It can match an admin place instead: the Northern Mariana Islands.
 *
 *   An input that equals a feature's whole display name therefore puts that feature first.
 *   A partial name only adds suggestions.
 */

import type { ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"

import { type UnderseaAsset, type UnderseaFeatureProperties, UnderseaIndex } from "#runtime/undersea/index"

/**
 * Shared empty GeoJSON FeatureCollection used as the initial MapLibre source data
 * until {@link loadUnderseaAsset} resolves once for both MapLibre and {@link UnderseaIndex}.
 */
export const EMPTY_UNDERSEA_ASSET: UnderseaAsset = {
	type: "FeatureCollection",
	attribution: "",
	sourceVintage: "",
	features: [],
}

/**
 * Shared raw GeoJSON load per asset URL so MapLibre and `UnderseaIndex` fetch and parse once.
 */
const assetLoads = new Map<string, Promise<UnderseaAsset>>()

/**
 * Shared index load per asset URL built from {@link loadUnderseaAsset}.
 */
const indexLoads = new Map<string, Promise<UnderseaIndex>>()

/**
 * Fetches and parses the undersea GeoJSON asset once per URL.
 *
 * A failed load is forgotten so the next caller retries instead of caching the failure.
 */
export function loadUnderseaAsset(assetURL: URL, fetchImpl: typeof fetch = fetch): Promise<UnderseaAsset> {
	const key = assetURL.href
	const held = assetLoads.get(key)

	if (held) return held

	const load = fetchImpl(key).then((response) => {
		if (!response.ok) throw new Error(`undersea asset: ${key} answered ${response.status}`)

		return response.json() as Promise<UnderseaAsset>
	})

	load.catch(() => assetLoads.delete(key))
	assetLoads.set(key, load)

	return load
}

/**
 * Loads the browser asset once per URL and indexes it.
 *
 * A failed load is forgotten, so the next search tries again rather than reading the failure forever.
 */
export function loadUnderseaIndex(assetURL: URL, fetchImpl: typeof fetch = fetch): Promise<UnderseaIndex> {
	const key = assetURL.href
	const held = indexLoads.get(key)

	if (held) return held

	const load = loadUnderseaAsset(assetURL, fetchImpl).then((asset) => new UnderseaIndex(asset))

	load.catch(() => indexLoads.delete(key))
	indexLoads.set(key, load)

	return load
}

/**
 * A gazetteer feature as a resolved place.
 *
 * The id is 0.
 * That id marks a place outside the Who's On First gazetteer.
 *
 * The result panel and the map then read no admin polygon for it.
 * The place type is the generic term in lowercase, such as `trench`.
 */
export function underseaPlaceView(feature: UnderseaFeatureProperties): ResolvedPlaceView {
	const [lon, lat] = feature.labelPoint
	const [west, south, east, north] = feature.bbox

	return {
		id: 0,
		name: feature.displayName,
		placetype: feature.genericTerm.toLowerCase(),
		lat,
		lon,
		score: 1,
		bbox: { minLat: south, maxLat: north, minLon: west, maxLon: east },
		tier: null,
		uncertaintyM: null,
	}
}
