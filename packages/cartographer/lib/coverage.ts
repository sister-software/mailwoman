// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Address-coverage overlays rendered from `mailwoman coverage build`.
 *
 * The ceiling archive (`coverage-ceiling-v9`, `maxzoom: 9`) stores `admin_0` (`z0`),
 * `admin_1` (`z1–8`), and disjoint `GHS_SMOD >= 12` `res 7` settlement cells.
 * The fine archive (`coverage-fine-v8`, `maxzoom: 12`) holds occupied rooftop and street cells.
 *
 * Color encodes the permissive retrieval ceiling beneath the parser-familiarity hatch.
 */

import type {
	ExpressionSpecification,
	FillLayerSpecification,
	LineLayerSpecification,
	VectorSourceSpecification,
} from "@maplibre/maplibre-gl-style-spec"
import { interpolatePurples } from "d3-scale-chromatic"

import type { JurisdictionLegend } from "#jurisdictions"
import { withLayerToggle } from "#layer-toggles"
import { TileSetSourceID } from "#styles/sources"

/**
 * MapLibre source ID for the v9 retrieval-ceiling tiles (`z0–9`).
 */
export const CoverageCeilingTileSetID = TileSetSourceID("coverage-ceiling-v9")

/**
 * MapLibre source ID for the v8 fine rooftop and street H3 tiles (`z8–12`).
 */
export const CoverageFineTileSetID = TileSetSourceID("coverage-fine-v8")

/**
 * Source-layer name stored in the ceiling archive.
 */
export const COVERAGE_CEILING_SOURCE_LAYER = "coverage_ceiling"

/**
 * Source-layer name stored in the fine-cell archive.
 */
export const COVERAGE_FINE_SOURCE_LAYER = "coverage_fine"

/**
 * Colorblind-safe, luminance-monotonic retrieval ceiling palette designed over `#efede8` ground.
 */
export const CoveragePalette = {
	rooftop: "#0d9488",
	street: "#2b6cb0",
	postcode: "#b45309",
	admin: "#663399",
} as const

/**
 * Colorblind-safe, luminance-monotonic sequential coverage ramp (`Purples`) sampled for light and dark maps.
 *
 * Uses a single-hue monotonic lightness progression so all four precision tiers stay distinct under
 * deuteranopia, protanopia, tritanopia, and grayscale, and contrast with the blue ocean basemap.
 */
export const CoverageSequentialRamp = {
	light: {
		rooftop: interpolatePurples(0.95),
		street: interpolatePurples(0.74),
		postcode: interpolatePurples(0.5),
		admin: interpolatePurples(0.24),
		neutral: "#e4e6ed",
	},
	dark: {
		rooftop: "#8b6ce8",
		street: "#6349b3",
		postcode: "#413178",
		admin: "#28234a",
		neutral: "#1d2236",
	},
} as const

/**
 * IDs for the diagnostic (retrieval ceiling + parser hatch) and retrieval-only layers.
 */
export const CoverageLayerID = {
	diagnosticAdminFill: "coverage-diag-admin-fill",
	diagnosticAdminBorders: "coverage-diag-admin-borders",
	diagnosticCeilingCells: "coverage-diag-ceiling-cells",
	diagnosticFineCells: "coverage-diag-fine-cells",
	retrievalAdminFill: "coverage-ret-admin-fill",
	retrievalAdminBorders: "coverage-ret-admin-borders",
	retrievalCeilingCells: "coverage-ret-ceiling-cells",
	retrievalFineCells: "coverage-ret-fine-cells",
} as const

/**
 * Create a vector source from its TileJSON URL.
 */
export function createCoverageSource(url: string): VectorSourceSpecification {
	return { type: "vector", url }
}

const ADMIN_FILTER: ExpressionSpecification = ["in", ["get", "kind"], ["literal", ["country", "region"]]]
const CELL_FILTER: ExpressionSpecification = ["==", ["get", "kind"], "cell"]

const TIER_FILL_COLOR: ExpressionSpecification = [
	"match",
	["get", "tier"],
	"rooftop",
	CoveragePalette.rooftop,
	"street",
	CoveragePalette.street,
	"postcode",
	CoveragePalette.postcode,
	"admin",
	CoveragePalette.admin,
	CoveragePalette.admin,
]

const ADMIN_BASE_OPACITY: ExpressionSpecification = [
	"match",
	["get", "tier"],
	"rooftop",
	0.16,
	"street",
	0.32,
	"postcode",
	0.46,
	"admin",
	0.64,
	0,
]

const CEILING_CELL_BASE_OPACITY: ExpressionSpecification = [
	"match",
	["get", "tier"],
	"postcode",
	["+", 0.26, ["*", 0.28, ["coalesce", ["to-number", ["get", "sal"]], 0.5]]],
	"admin",
	["+", 0.3, ["*", 0.44, ["coalesce", ["to-number", ["get", "sal"]], 0.5]]],
	0,
]

const FINE_CELL_BASE_OPACITY: ExpressionSpecification = ["match", ["get", "tier"], "rooftop", 0.2, "street", 0.36, 0]

function adminFillLayer(id: string): FillLayerSpecification {
	return {
		id,
		type: "fill",
		source: CoverageCeilingTileSetID,
		"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
		filter: ADMIN_FILTER,
		layout: { visibility: "none" },
		paint: {
			"fill-color": TIER_FILL_COLOR,
			"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.2, ADMIN_BASE_OPACITY, 8.2, 0],
		},
	}
}

function adminBordersLayer(id: string): LineLayerSpecification {
	return {
		id,
		type: "line",
		source: CoverageCeilingTileSetID,
		"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
		filter: ADMIN_FILTER,
		layout: { visibility: "none" },
		paint: {
			"line-color": "rgba(40, 20, 60, 0.30)",
			"line-width": 0.75,
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 7.2, 1, 8.2, 0],
		},
	}
}

function ceilingCellsLayer(id: string): FillLayerSpecification {
	return {
		id,
		type: "fill",
		source: CoverageCeilingTileSetID,
		"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
		filter: CELL_FILTER,
		layout: { visibility: "none" },
		paint: {
			"fill-color": TIER_FILL_COLOR,
			"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.5, 0, 8.3, CEILING_CELL_BASE_OPACITY],
		},
	}
}

function fineCellsLayer(id: string): FillLayerSpecification {
	return {
		id,
		type: "fill",
		source: CoverageFineTileSetID,
		"source-layer": COVERAGE_FINE_SOURCE_LAYER,
		filter: CELL_FILTER,
		layout: { visibility: "none" },
		paint: {
			"fill-color": TIER_FILL_COLOR,
			"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.5, 0, 8.3, FINE_CELL_BASE_OPACITY],
		},
	}
}

/**
 * Retrieval-ceiling swatches shared by the diagnostic and retrieval-only modes.
 */
export const COVERAGE_RETRIEVAL_ENTRIES = [
	{ color: "rgba(13, 148, 136, 0.45)", label: "Rooftop points (≤10 m)" },
	{ color: "rgba(43, 108, 176, 0.55)", label: "Street network / interpolation" },
	{ color: "rgba(180, 83, 9, 0.62)", label: "Postcode centroid only" },
	{ color: "rgba(102, 51, 153, 0.74)", label: "Admin gazetteer only" },
] as const

/**
 * Legends for the diagnostic and retrieval-only coverage views.
 */
export const CoverageLegends: Record<string, JurisdictionLegend> = {
	diagnostic: {
		title: "Permissive serving ceiling",
		entries: [...COVERAGE_RETRIEVAL_ENTRIES],
		note: "Countries z0, states and provinces z1–8, GHSL settlements & H3 cells z8–12. Hosted Earth may also match OSM streets under ODbL.",
	},
	retrieval: {
		title: "Permissive serving ceiling (retrieval only)",
		entries: [...COVERAGE_RETRIEVAL_ENTRIES],
		note: "Parser familiarity pattern hidden. Hover any region or cell for tier shares, POIs, and data blockers.",
	},
}

/**
 * Layers from the ceiling archive (`admin_0`, `admin_1`, and disjoint `GHS_SMOD >= 12` cells).
 */
export const CoverageCeilingLayers: Array<FillLayerSpecification | LineLayerSpecification> = [
	withLayerToggle(adminFillLayer(CoverageLayerID.diagnosticAdminFill), "coverage-diagnostic"),
	withLayerToggle(ceilingCellsLayer(CoverageLayerID.diagnosticCeilingCells), "coverage-diagnostic"),
	withLayerToggle(adminBordersLayer(CoverageLayerID.diagnosticAdminBorders), "coverage-diagnostic"),
	withLayerToggle(adminFillLayer(CoverageLayerID.retrievalAdminFill), "coverage-retrieval"),
	withLayerToggle(ceilingCellsLayer(CoverageLayerID.retrievalCeilingCells), "coverage-retrieval"),
	withLayerToggle(adminBordersLayer(CoverageLayerID.retrievalAdminBorders), "coverage-retrieval"),
]

/**
 * Fine-cell archive layers (`res 7` `z8–9`, `res 8` `z10–11`, `res 9` `z12` occupied rooftop/street cells).
 */
export const CoverageFineLayers: FillLayerSpecification[] = [
	withLayerToggle(fineCellsLayer(CoverageLayerID.diagnosticFineCells), "coverage-diagnostic"),
	withLayerToggle(fineCellsLayer(CoverageLayerID.retrievalFineCells), "coverage-retrieval"),
]

/**
 * All coverage style layers across both v8 archives.
 */
export const CoverageLayers: Array<FillLayerSpecification | LineLayerSpecification> = [
	...CoverageCeilingLayers,
	...CoverageFineLayers,
]
