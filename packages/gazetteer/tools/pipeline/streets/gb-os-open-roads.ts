// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   OS Open Roads as a street network source, under the Open Government Licence v3.0.
 */

import type { LayerManifest } from "@mailwoman/core/layers"
import {
	createOpenRoadsReadStats,
	readOpenRoadsNetwork,
	type OpenRoadsReadStats,
} from "@mailwoman/corpus/sdk/gb/os-open/open/roads"
import { LayerTier } from "@mailwoman/license/publication"
import { STAGING_COVERAGE_H3_RESOLUTION } from "@mailwoman/osm/tools/staging/types"
import { osgb36ToWGS84 } from "@mailwoman/spatial/osgb36"
import type { PathBuilderLike } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { contributingLayerManifest } from "#tools/pipeline/manifest/stamp-manifest"
import type { StreetNetworkEdge } from "#tools/pipeline/streets"

const OS_OPEN_ROADS_LAYER_NAME = "streets-gb-os-open-roads"

/**
 * Provenance source identifier stamped into OS Open Roads street manifests.
 */
export const OS_OPEN_ROADS_SOURCE = "os-open-roads:gb"

/**
 * SPDX license identifier for Ordnance Survey Open Roads under the Open Government Licence v3.0.
 */
export const OS_OPEN_ROADS_LICENSE = "OGL-UK-3.0"

/**
 * Default Ordnance Survey Open Roads release vintage when `--release` is omitted.
 */
export const OS_OPEN_ROADS_DEFAULT_RELEASE = "2026-04"

/**
 * Ordnance Survey Open Roads download page recorded in `layer_manifest.source_url`.
 */
export const OS_OPEN_ROADS_SOURCE_URL = "https://osdatahub.os.uk/downloads/open/OpenRoads"
const OS_OPEN_ROADS_DEFAULT_COPYRIGHT_YEAR = 2026

export function openRoadsAttribution(year = OS_OPEN_ROADS_DEFAULT_COPYRIGHT_YEAR): string {
	return `Contains Ordnance Survey data © Crown copyright and database right ${year}.`
}

/**
 * Build provenance inputs for {@link openRoadsStreetLayerManifest}.
 */
export interface OpenRoadsStreetManifestInput {
	/**
	 * OS Open Roads release tag stored in `version` and `source_vintage` (for example `"2026-04"`).
	 */
	release: string
	/**
	 * Command recorded in `layer_manifest.build_cmd`.
	 */
	buildCmd: string
	/**
	 * Git SHA recorded in `layer_manifest.build_sha`.
	 */
	buildSHA: string
	/**
	 * ISO-8601 build timestamp recorded in `layer_manifest.created_at`.
	 */
	createdAt: string
	/**
	 * Crown copyright year stated in the archive's `doc/licence.txt`.
	 *
	 * @defaultValue `2026`
	 */
	copyrightYear?: number
}

/**
 * Composes the validated `layer_manifest` row for a Great Britain OS Open Roads street table.
 *
 * Stamps `OGL-UK-3.0`, tier `shipped`, source `os-open-roads:gb`, and res-6 H3 coverage spine keys.
 * Obligation refusal checks then admit the database, and geocode results record its provenance.
 */
export function openRoadsStreetLayerManifest(input: OpenRoadsStreetManifestInput): LayerManifest {
	const year = input.copyrightYear ?? OS_OPEN_ROADS_DEFAULT_COPYRIGHT_YEAR

	return {
		...contributingLayerManifest({
			name: OS_OPEN_ROADS_LAYER_NAME,
			version: input.release,
			tier: LayerTier.Shipped,
			license: OS_OPEN_ROADS_LICENSE,
			attribution: openRoadsAttribution(year),
			source: OS_OPEN_ROADS_SOURCE,
			sourceVintage: input.release,
			buildCmd: input.buildCmd,
			buildSHA: input.buildSHA,
			createdAt: input.createdAt,
			spineKeys: {
				street: { column: "name_key" },
				wofID: "place_id",
				h3: { column: "h3_cell", resolution: STAGING_COVERAGE_H3_RESOLUTION },
			},
		}),
		sourceURL: OS_OPEN_ROADS_SOURCE_URL,
	}
}

const toPoint = (vertices: Float64Array, vertex: number) => {
	const { latitude, longitude } = osgb36ToWGS84({ easting: vertices[vertex * 2]!, northing: vertices[vertex * 2 + 1]! })

	return { lat: latitude, lon: longitude }
}

/**
 * Streams every labeled road link under a directory of Open Roads GML tiles as a network edge.
 */
export async function* readOpenRoadsEdges(
	directory: PathBuilderLike,
	stats: OpenRoadsReadStats = createOpenRoadsReadStats()
): AsyncGenerator<StreetNetworkEdge> {
	const tiles = await Globerator.from("**/*.gml", { cwd: directory.toString(), absolute: true }).toArray()

	for (const tile of tiles.toSorted()) {
		for await (const link of readOpenRoadsNetwork(tile, stats)) {
			const vertexCount = link.vertices.length / 2

			yield {
				name: link.name,
				alternateName: link.alternateName,
				startNode: link.startNode,
				endNode: link.endNode,
				start: toPoint(link.vertices, 0),
				middle: toPoint(link.vertices, Math.floor(vertexCount / 2)),
				end: toPoint(link.vertices, vertexCount - 1),
				meters: link.meters,
			}
		}
	}
}
