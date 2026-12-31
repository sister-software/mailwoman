// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The register sources each map layer reads, and the credits a map must show for them.
 */

import { STRUCTURE_SOURCE_REGISTER } from "#register"
import type { StructureSourceRegister } from "#types"

/**
 * The basemap tilesets a map can load.
 */
export const Basemap = {
	/**
	 * A `mailwoman/basemaps` build, served by the tile worker from `tiles/<name>.pmtiles` in `mailwoman-tiles`.
	 *
	 * The planet at `tiles.mailwoman.post/planet.v4.json` is one: a 323 GiB archive
	 * built on 2026-10-23 with Overture buildings.
	 * Its TileJSON still states Protomaps' default description of OpenStreetMap and Natural Earth.
	 */
	MailwomanBuild: "mailwoman-build",
} as const

/**
 * One of the {@link Basemap} values.
 */
export type Basemap = (typeof Basemap)[keyof typeof Basemap]

/**
 * The register sources each basemap's tiles are built from.
 */
export const BASEMAP_INPUTS: Readonly<Record<Basemap, readonly string[]>> = {
	[Basemap.MailwomanBuild]: [
		"international-osm",
		"international-overture-buildings",
		"international-overture-base",
		"international-overture-divisions",
		"international-koppen-geiger-2023",
		"international-meta-wri-chm",
		"international-esa-worldcover-2021",
		"international-copernicus-dem-glo30",
		"international-nasa-blue-marble-ng",
		"international-daylight",
		"international-natural-earth",
	],
}

/**
 * The register sources used when commercial corridor analysis (`ENABLE_COMMERCIAL=true`)
 * enriches building tiles.
 */
export const COMMERCIAL_INPUTS: readonly string[] = ["international-overture-places"]

/**
 * The register sources the hillshade layer reads.
 */
export const HILLSHADE_INPUTS: readonly string[] = ["international-terrain-tiles"]

/**
 * The register sources the ocean bathymetry layer reads.
 */
export const BATHYMETRY_INPUTS: readonly string[] = ["international-etopo-2022"]

/**
 * The register sources of the 3D city models the map draws over the basemap.
 */
export const CITY_MODEL_INPUTS: readonly string[] = ["jp-plateau-lod2-tilesets"]

/**
 * The register sources each infrastructure feature collection layer reads, keyed by collection id.
 */
export const FEATURE_COLLECTION_INPUTS: Readonly<Record<string, readonly string[]>> = {
	power: ["international-osm-power"],
}

/**
 * A credit a map shows for one source: the attribution text and the page it links to.
 */
export interface MapCredit {
	sourceID: string
	text: string
	url: string
}

/**
 * The credits for a set of register sources, one per source, in the order given.
 *
 * @throws When a source id is missing from the register or its record lacks attribution,
 * because a map that draws a source must show a credit for it.
 */
export function creditsFor(
	sourceIDs: readonly string[],
	register: StructureSourceRegister = STRUCTURE_SOURCE_REGISTER
): MapCredit[] {
	const credits: MapCredit[] = []

	for (const sourceID of new Set(sourceIDs)) {
		const source = register.sources.find((entry) => entry.sourceID === sourceID)

		if (!source) throw new Error(`source ${sourceID} is not in the structure-source register`)

		if (!source.attribution) throw new Error(`source ${sourceID} records no attribution text`)

		credits.push({ sourceID, text: source.attribution, url: source.attributionURL ?? source.datasetURL })
	}

	return credits
}
