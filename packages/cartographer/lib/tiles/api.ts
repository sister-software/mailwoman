// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import type { VectorSourceSpecification } from "@maplibre/maplibre-gl-style-spec"

import type { TileSetSourceID, TileSetSourceRecord } from "#styles/sources"
import type { TileJSON } from "#tiles/schema"

const TILES_ORIGIN = "https://tiles.mailwoman.post"

export async function fetchTileSetSourceSpec(
	tileSetID: TileSetSourceID
): Promise<[TileSetSourceID, VectorSourceSpecification]> {
	const response = await fetch(`${TILES_ORIGIN}/${tileSetID}.json`, {
		headers: { accept: "application/json" },
	})

	if (!response.ok) {
		throw new Error(`TileJSON fetch for "${tileSetID}" failed with HTTP ${response.status}`)
	}

	const metadata = parseJSONStrict<TileJSON>(await response.text())

	const sourceSpec: VectorSourceSpecification = {
		type: "vector",
		scheme: metadata.scheme,
		tiles: metadata.tiles,
		minzoom: metadata.minzoom,
		maxzoom: metadata.maxzoom,
		attribution: metadata.attribution || "Sister Software. et al.",
		bounds: metadata.bounds,
	}

	return [tileSetID, sourceSpec]
}

export async function fetchTileSetSources(tileSetIDs: TileSetSourceID[]): Promise<TileSetSourceRecord> {
	const tileSetPairs = await Promise.all(tileSetIDs.map(fetchTileSetSourceSpec))
	const tileSetSources: TileSetSourceRecord = {}

	for (const [tileSetID, sourceSpec] of tileSetPairs) {
		tileSetSources[tileSetID] = sourceSpec
	}

	return tileSetSources
}
