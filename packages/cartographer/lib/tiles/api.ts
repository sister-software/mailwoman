// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { APIClient, pluckResponseData } from "@mailwoman/core/api"
import type { VectorSourceSpecification } from "@maplibre/maplibre-gl-style-spec"

import type { TileSetSourceID, TileSetSourceRecord } from "#styles/sources"
import type { TileJSON } from "#tiles/schema"

/**
 * API Client for fetching Protomap tile data.
 */
export const TileAPI = new APIClient({
	displayName: "TileAPI",
	axios: {
		baseURL: "https://tiles.mailwoman.post",
	},
})

export function fetchTileSetSourceSpec(
	tileSetID: TileSetSourceID
): Promise<[TileSetSourceID, VectorSourceSpecification]> {
	return TileAPI.fetch<TileJSON>({ url: `/${tileSetID}.json` })
		.then(pluckResponseData)
		.then((metadata) => {
			const sourceSpec: VectorSourceSpecification = {
				type: "vector",
				scheme: metadata.scheme,
				tiles: metadata.tiles,
				minzoom: metadata.minzoom,
				maxzoom: metadata.maxzoom,
				attribution: metadata.attribution || "Sister Software. et al.",
				bounds: metadata.bounds,
			}

			return [tileSetID, sourceSpec] as const
		})
}

export async function fetchTileSetSources(tileSetIDs: TileSetSourceID[]): Promise<TileSetSourceRecord> {
	const tileSetPromises = tileSetIDs.map(fetchTileSetSourceSpec)

	const tileSetPairs = await Promise.all(tileSetPromises)
	const tileSetSources: TileSetSourceRecord = {}

	for (const [tileSetID, sourceSpec] of tileSetPairs) {
		tileSetSources[tileSetID] = sourceSpec
	}

	return tileSetSources
}
