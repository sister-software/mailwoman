// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Address-coverage overlays rendered from `mailwoman coverage build`.
 *
 *   Zooms 0–3 draw Natural Earth countries and zooms 4–7 draw states and provinces.
 *   Zooms 8–12 step through H3 resolutions 7, 8, and 9 on one precision-tier fog scale.
 *   Tiles are served from `coverage-v7.pmtiles`.
 */

import type { FillLayerSpecification, VectorSourceSpecification } from "@maplibre/maplibre-gl-style-spec"

import type { JurisdictionLegend } from "#jurisdictions"
import { TileSetSourceID } from "#styles/sources"

/**
 * MapLibre source ID for the v7 coverage tiles.
 * Keep it aligned with the archive and layer specs.
 */
export const CoverageTileSetID = TileSetSourceID("coverage-v7")

/**
 * Source-layer name stored in the coverage archive.
 */
export const COVERAGE_SOURCE_LAYER = "coverage"

/**
 * Near-black indigo used to mark unknown or unsurveyed areas.
 */
export const COVERAGE_FOG_COLOR = "#663399" // Rebecca Purple

/**
 * Maximum opacity for an uncovered cell.
 */
export const COVERAGE_MAX_FOG_OPACITY = 0.9

/**
 * IDs for the optimistic and observed-coverage layers.
 */
export const CoverageLayerID = {
	optimistic: "coverage-opt-fog",
	honest: "coverage-honest-fog",
} as const

/**
 * Create a vector source from its TileJSON URL.
 */
export function createCoverageSource(url: string): VectorSourceSpecification {
	return { type: "vector", url }
}

function fogFill(id: string, fogProperty: "fog" | "fog_opt"): FillLayerSpecification {
	return {
		id,
		type: "fill",
		source: CoverageTileSetID,
		"source-layer": COVERAGE_SOURCE_LAYER,
		// Keep coverage overlays hidden until selected.
		layout: { visibility: "none" },
		paint: {
			"fill-color": COVERAGE_FOG_COLOR,
			// Rows without coverage values render as clear.
			"fill-opacity": ["*", ["coalesce", ["to-number", ["get", fogProperty]], 0], COVERAGE_MAX_FOG_OPACITY],
			// Draw crisp boundaries on administrative polygons at z0–7 while keeping local H3 cells borderless.
			"fill-outline-color": [
				"case",
				["in", ["get", "kind"], ["literal", ["country", "region"]]],
				"rgba(40, 20, 60, 0.38)",
				"rgba(0, 0, 0, 0)",
			],
		},
	}
}

/**
 * Swatch legends for the two coverage fog readings, keyed by layer ID.
 */
export const CoverageLegends: Record<string, JurisdictionLegend> = {
	[CoverageLayerID.honest]: {
		title: "Coverage · measured (purple = gap)",
		entries: [
			{ color: "rgba(102, 51, 153, 0.05)", label: "Rooftop points (0–25% fog)" },
			{ color: "rgba(102, 51, 153, 0.40)", label: "Street network only (35–55% fog)" },
			{ color: "rgba(102, 51, 153, 0.68)", label: "Postcode only (75% fog)" },
			{ color: "rgba(102, 51, 153, 0.90)", label: "Admin only / uncovered (100% fog)" },
		],
		note: "Countries z0–3, regions z4–7, H3 cells z8–12. Hover for tier share and counts.",
	},
	[CoverageLayerID.optimistic]: {
		title: "Coverage · optimistic (purple = gap)",
		entries: [
			{ color: "rgba(102, 51, 153, 0.02)", label: "Rooftop points (clear)" },
			{ color: "rgba(102, 51, 153, 0.18)", label: "Street network only (faint fog)" },
			{ color: "rgba(102, 51, 153, 0.51)", label: "Postcode only (medium fog)" },
			{ color: "rgba(102, 51, 153, 0.90)", label: "Admin only / uncovered (dark fog)" },
		],
		note: "Squares residual fog so partial tiers stay lighter zoomed out. Hover for details.",
	},
}

/**
 * The two hidden fog layers, added beneath place labels by the demo.
 */
export const CoverageLayers: FillLayerSpecification[] = [
	fogFill(CoverageLayerID.optimistic, "fog_opt"),
	fogFill(CoverageLayerID.honest, "fog"),
]
