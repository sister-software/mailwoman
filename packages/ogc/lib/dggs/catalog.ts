// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Catalog of Discrete Global Grid Reference Systems (DGGRSs) exposed by
 * Mailwoman's opt-in OGC API - DGGS Part 1 bridge (`--serve-dggs`).
 */

import {
	digipinGridCodec,
	h3GridCodec,
	openLocationCodeGridCodec,
	SPATIAL_ID_MAX_ZOOM,
	SPATIAL_ID_MIN_ZOOM,
	SPATIAL_ID_REFERENCE_HEIGHT_M,
	spatialIDGridCodec,
	type SpatialGridCodec,
} from "@mailwoman/spatial"

import { DGGSHierarchySemantics, OGCDGGRSID, type OGCDGGRSAxisBounds, type OGCDGGRSResolution } from "#dggs/schema"
import { OGC_CRS84 } from "#schema"

/**
 * Deferred status note for South Korea's 3D Spatial Grid (`TTA 2026-0684`).
 *
 * @public
 */
export const KR_GRID3D_DEFERRED_NOTE =
	"South Korea 3D Spatial Grid (kr-grid3d-tta-2026-0684) is deferred pending an openly published normative encoding specification and reference test vectors for TTA 2026-0684 (see docs/superpowers/specs/2026-12-11-kr-3d-spatial-grid-tta-2026-0684-audit.md)."

/**
 * Deferred DGGRS identifier reserved for South Korea's 3D Spatial Grid (`TTA 2026-0684`).
 *
 * @public
 */
export const KR_GRID3D_DGGRS_ID = "kr-grid3d-tta-2026-0684"

/**
 * External specification link attached to a DGGRS definition.
 *
 * @public
 */
export interface OGCDGGRSSpecLink {
	readonly href: string
	readonly title: string
}

/**
 * Registered DGGRS metadata paired with its pure-arithmetic {@link SpatialGridCodec}.
 *
 * @public
 */
export interface OGCDGGRSCatalogEntry {
	readonly id: OGCDGGRSID
	readonly title: string
	readonly description: string
	readonly uri: string
	readonly codec: SpatialGridCodec
	readonly hierarchySemantics: DGGSHierarchySemantics
	readonly axisBounds: OGCDGGRSAxisBounds
	readonly resolutions: readonly OGCDGGRSResolution[]
	readonly specLinks: readonly OGCDGGRSSpecLink[]
	readonly notes: readonly string[]
}

/**
 * Nominal average edge lengths in meters for H3 v4 resolutions `0..15` (from H3 v4 tables).
 */
const H3_NOMINAL_EDGE_LENGTH_M: readonly number[] = [
	1_281_256.011, 483_056.839, 182_512.957, 68_979.222, 26_071.76, 9854.091, 3724.533, 1406.476, 531.414, 200.786,
	75.864, 28.664, 10.83, 4.092, 1.546, 0.584,
]

const H3_RESOLUTIONS: readonly OGCDGGRSResolution[] = H3_NOMINAL_EDGE_LENGTH_M.map((edgeM, level) => ({
	level,
	label: `Resolution ${level}`,
	nominal_horizontal_m: edgeM,
}))

const EARTH_EQUATORIAL_CIRCUMFERENCE_M = 40_075_016.68557849

const SPATIAL_ID_RESOLUTIONS: readonly OGCDGGRSResolution[] = Array.from(
	{ length: SPATIAL_ID_MAX_ZOOM - SPATIAL_ID_MIN_ZOOM + 1 },
	(_, zoom) => ({
		level: zoom,
		label: `Zoom ${zoom}`,
		nominal_horizontal_m: Number((EARTH_EQUATORIAL_CIRCUMFERENCE_M / 2 ** zoom).toFixed(4)),
		vertical_height_m: SPATIAL_ID_REFERENCE_HEIGHT_M / 2 ** zoom,
	})
)

const PLUS_CODES_RESOLUTIONS: readonly OGCDGGRSResolution[] = [
	{ level: 10, label: "10-digit full Plus Code (~1/8000 degree)", nominal_horizontal_m: 13.9 },
	{ level: 11, label: "11-digit refined Plus Code (4x5 sub-grid)", nominal_horizontal_m: 3.5 },
]

const DIGIPIN_RESOLUTIONS: readonly OGCDGGRSResolution[] = [
	{ level: 10, label: "10-character DIGIPIN (36 deg / 4^10)", nominal_horizontal_m: 3.8 },
]

/**
 * Registered DGGRSs served by Mailwoman's opt-in OGC API - DGGS Part 1 bridge.
 *
 * @public
 */
export const OGC_DGGRS_CATALOG: Readonly<Record<OGCDGGRSID, OGCDGGRSCatalogEntry>> = {
	[OGCDGGRSID.H3]: {
		id: OGCDGGRSID.H3,
		title: "H3 Hexagonal Hierarchical Spatial Index",
		description:
			"Uber H3 aperture-7 hexagonal/pentagonal global grid system (resolutions 0 to 15) used as Mailwoman's spatial-layer spine.",
		uri: "https://h3geo.org/docs/core-library/h3Indexing/",
		codec: h3GridCodec,
		hierarchySemantics: DGGSHierarchySemantics.IndexLineage,
		axisBounds: {
			crs: OGC_CRS84,
			horizontal_bbox: [-180, -90, 180, 90],
		},
		resolutions: H3_RESOLUTIONS,
		specLinks: [
			{ href: "https://h3geo.org/docs/core-library/h3Indexing/", title: "H3 Indexing Specification" },
			{ href: "https://docs.ogc.org/is/21-038r1/21-038r1.html", title: "OGC API - DGGS Part 1: Core" },
			{ href: "https://docs.ogc.org/per/25-031.html", title: "OGC DGGS Pilot Engineering Report (25-031)" },
		],
		notes: [
			"Parent and child links represent native H3 index lineage (cellToParent / cellToChildren).",
			"Geometric sub-zone overlap tests zone interiors independently of lineage; a fine cell near a coarse boundary overlaps multiple coarse cells.",
			"Geographic point-count summaries index each original point directly at the target resolution so each point contributes once.",
		],
	},
	[OGCDGGRSID.SpatialID]: {
		id: OGCDGGRSID.SpatialID,
		title: "Japan Ouranos Spatial ID v1.2",
		description:
			"Information-technology Promotion Agency, Japan (IPA) Ouranos Spatial ID v1.2 3D octree voxel system covering Web Mercator (z/f/x/y) and Polar Transverse Mercator (-z/f/x/y) zones.",
		uri: "https://www.ipa.go.jp/en/digital/architecture-guidelines/definition-of-spatial-id-and-spatial-voxel.html",
		codec: spatialIDGridCodec,
		hierarchySemantics: DGGSHierarchySemantics.Nested,
		axisBounds: {
			crs: OGC_CRS84,
			horizontal_bbox: [-180, -90, 180, 90],
			vertical_extent_m: [-SPATIAL_ID_REFERENCE_HEIGHT_M, SPATIAL_ID_REFERENCE_HEIGHT_M],
			vertical_datum: "Geoid (IPA Spatial ID v1.2, reference height H = 2^25 meters)",
		},
		resolutions: SPATIAL_ID_RESOLUTIONS,
		specLinks: [
			{
				href: "https://www.ipa.go.jp/en/digital/architecture-guidelines/definition-of-spatial-id-and-spatial-voxel.html",
				title: "IPA Spatial ID v1.2 Specification",
			},
			{ href: "https://docs.ogc.org/is/21-038r1/21-038r1.html", title: "OGC API - DGGS Part 1: Core" },
		],
		notes: [
			"Each zoom increment subdivides a parent voxel into eight nested octree child voxels.",
			"Percent-encode slashes when addressing a Spatial ID in `/dggs/spatial-id-v1.2/zones/{zoneId}` (for example, `20%2F0%2F931389%2F412906`).",
		],
	},
	[OGCDGGRSID.PlusCodes]: {
		id: OGCDGGRSID.PlusCodes,
		title: "Open Location Code (Plus Codes)",
		description:
			"Pure-arithmetic WGS 84 degree-grid reference system supporting full 10-digit codes and 11-digit 4x5 sub-grid refinements.",
		uri: "https://github.com/google/open-location-code/blob/main/docs/specification.md",
		codec: openLocationCodeGridCodec,
		hierarchySemantics: DGGSHierarchySemantics.Nested,
		axisBounds: {
			crs: OGC_CRS84,
			horizontal_bbox: [-180, -90, 180, 90],
		},
		resolutions: PLUS_CODES_RESOLUTIONS,
		specLinks: [
			{
				href: "https://github.com/google/open-location-code/blob/main/docs/specification.md",
				title: "Open Location Code Specification",
			},
			{ href: "https://docs.ogc.org/is/21-038r1/21-038r1.html", title: "OGC API - DGGS Part 1: Core" },
		],
		notes: [
			"Full 10-digit Plus Codes subdivide into 20 nested 11-digit child zones.",
			"Short local Plus Codes require an external reference coordinate and are excluded from stateless DGGRS zone lookup.",
		],
	},
	[OGCDGGRSID.DIGIPIN]: {
		id: OGCDGGRSID.DIGIPIN,
		title: "India Post DIGIPIN",
		description:
			"India Post 10-character hierarchical 4x4 postal-grid reference system covering latitude 2.5 to 38.5 degrees and longitude 63.5 to 99.5 degrees.",
		uri: "https://www.indiapost.gov.in/",
		codec: digipinGridCodec,
		hierarchySemantics: DGGSHierarchySemantics.SingleLevel,
		axisBounds: {
			crs: OGC_CRS84,
			horizontal_bbox: [63.5, 2.5, 99.5, 38.5],
		},
		resolutions: DIGIPIN_RESOLUTIONS,
		specLinks: [
			{ href: "https://www.indiapost.gov.in/", title: "India Post DIGIPIN" },
			{ href: "https://docs.ogc.org/is/21-038r1/21-038r1.html", title: "OGC API - DGGS Part 1: Core" },
		],
		notes: ["Accepts both compact (`39J49LL8T4`) and hyphenated display (`39J-49L-L8T4`) zone identifiers."],
	},
}

/**
 * Ordered list of registered DGGRS entries exposed by `GET /dggs`.
 *
 * @public
 */
export const OGC_DGGRS_LIST: readonly OGCDGGRSCatalogEntry[] = [
	OGC_DGGRS_CATALOG[OGCDGGRSID.H3],
	OGC_DGGRS_CATALOG[OGCDGGRSID.SpatialID],
	OGC_DGGRS_CATALOG[OGCDGGRSID.PlusCodes],
	OGC_DGGRS_CATALOG[OGCDGGRSID.DIGIPIN],
]

/**
 * Looks up a registered DGGRS catalog entry by its identifier, or `null` when unknown.
 *
 * @public
 */
export function lookupDGGRS(dggrsID: string): OGCDGGRSCatalogEntry | null {
	return (OGC_DGGRS_CATALOG as Readonly<Record<string, OGCDGGRSCatalogEntry | undefined>>)[dggrsID] ?? null
}
