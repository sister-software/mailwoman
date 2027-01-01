// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Declarative manifest of `maxzoom`-capped companion sources derived from Earth's primary vector
 * and DEM sources so LOD transitions crossfade smoothly and DEM despiking covers every clone.
 */

import type { SourceSpecification } from "@maplibre/maplibre-gl-style-spec"

import {
	HillshadeCoarseZ4TileSetID,
	HillshadeCoarseZ5TileSetID,
	HillshadeTileSetID,
	TerrainTileSetID,
} from "#base/terrain"
import {
	MailwomanBaseCoarseTileSetID,
	MailwomanBaseGlobeTileSetID,
	MailwomanBaseTileSetID,
	MailwomanNatureTileSetID,
	MailwomanNatureZ11TileSetID,
	MailwomanNatureZ12TileSetID,
} from "#base/theme"
import type { TileSetSourceID } from "#styles/sources"

/**
 * Functional role of a derived companion source.
 */
export type DerivedSourceKind = "vector-lod" | "dem-lod" | "dem-mesh"

/**
 * One `maxzoom`-capped clone derived from a parent MapLibre source.
 */
export interface DerivedSourceSpec {
	readonly id: TileSetSourceID
	readonly parent: TileSetSourceID
	readonly kind: DerivedSourceKind
	readonly sourceType: "vector" | "raster-dem"
	readonly maxzoom: number
	readonly defaultParentMaxzoom: number
}

/**
 * Canonical registry of all seven `maxzoom`-capped companion sources.
 */
export const DERIVED_SOURCES: readonly DerivedSourceSpec[] = [
	{
		id: MailwomanBaseGlobeTileSetID,
		parent: MailwomanBaseTileSetID,
		kind: "vector-lod",
		sourceType: "vector",
		maxzoom: 1,
		defaultParentMaxzoom: 15,
	},
	{
		id: MailwomanBaseCoarseTileSetID,
		parent: MailwomanBaseTileSetID,
		kind: "vector-lod",
		sourceType: "vector",
		maxzoom: 5,
		defaultParentMaxzoom: 15,
	},
	{
		id: MailwomanNatureZ11TileSetID,
		parent: MailwomanNatureTileSetID,
		kind: "vector-lod",
		sourceType: "vector",
		maxzoom: 11,
		defaultParentMaxzoom: 13,
	},
	{
		id: MailwomanNatureZ12TileSetID,
		parent: MailwomanNatureTileSetID,
		kind: "vector-lod",
		sourceType: "vector",
		maxzoom: 12,
		defaultParentMaxzoom: 13,
	},
	{
		id: HillshadeCoarseZ4TileSetID,
		parent: HillshadeTileSetID,
		kind: "dem-lod",
		sourceType: "raster-dem",
		maxzoom: 4,
		defaultParentMaxzoom: 15,
	},
	{
		id: HillshadeCoarseZ5TileSetID,
		parent: HillshadeTileSetID,
		kind: "dem-lod",
		sourceType: "raster-dem",
		maxzoom: 5,
		defaultParentMaxzoom: 15,
	},
	{
		id: TerrainTileSetID,
		parent: HillshadeTileSetID,
		kind: "dem-mesh",
		sourceType: "raster-dem",
		maxzoom: 11,
		defaultParentMaxzoom: 15,
	},
] as const

const PARENT_BY_DERIVED_ID: ReadonlyMap<string, TileSetSourceID> = new Map(
	DERIVED_SOURCES.map((entry) => [entry.id, entry.parent])
)

/**
 * Returns the canonical parent source ID for any derived clone, or `sourceID` unchanged.
 */
export function parentSourceOf(sourceID: string): string {
	return PARENT_BY_DERIVED_ID.get(sourceID) ?? sourceID
}

/**
 * All hillshade DEM source IDs (primary + low-zoom LOD clones) that require Terrarium despiking.
 */
export const HILLSHADE_DEM_SOURCE_IDS: readonly TileSetSourceID[] = [
	HillshadeTileSetID,
	...DERIVED_SOURCES.filter((entry) => entry.kind === "dem-lod").map((entry) => entry.id),
]

/**
 * Derives `maxzoom`-capped companion sources from `sources` according to {@linkcode DERIVED_SOURCES}.
 */
export function deriveCompanionSources(
	sources: Readonly<Record<string, SourceSpecification>>,
	options: { includeLodClones?: boolean } = {}
): Record<string, SourceSpecification> {
	const includeLodClones = options.includeLodClones ?? true
	const derived: Record<string, SourceSpecification> = {}

	for (const entry of DERIVED_SOURCES) {
		if (!includeLodClones && entry.kind !== "dem-mesh") continue

		if (entry.id in sources) continue

		const parent = sources[entry.parent]

		if (!parent || parent.type !== entry.sourceType) continue

		derived[entry.id] = {
			...parent,
			maxzoom: Math.min(parent.maxzoom ?? entry.defaultParentMaxzoom, entry.maxzoom),
		}
	}

	return derived
}
