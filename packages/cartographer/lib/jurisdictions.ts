// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Jurisdiction coverage overlays rendered from `mailwoman coverage jurisdictions`.
 *
 * Each feature stores one Natural Earth map unit with parser familiarity and data signals.
 * Each fill is a default-off layer served from `jurisdictions-v3.pmtiles`.
 */

import type {
	ExpressionSpecification,
	FillLayerSpecification,
	LineLayerSpecification,
	VectorSourceSpecification,
} from "@maplibre/maplibre-gl-style-spec"
import { interpolateSinebow, interpolateViridis } from "d3-scale-chromatic"

import { withLayerToggle } from "#layer-toggles"
import { TileSetSourceID } from "#styles/sources"

/**
 * MapLibre source ID for the v3 jurisdiction tiles.
 */
export const JurisdictionTileSetID = TileSetSourceID("jurisdictions-v3")

/**
 * Source-layer name stored in the jurisdiction archive.
 */
export const JURISDICTION_SOURCE_LAYER = "jurisdictions"

/**
 * Registered canvas sprite IDs for the etched parser-familiarity pattern channel.
 */
export const ParserPatternID = {
	thin: "mw-parser-thin-stipple",
	unfamiliar: "mw-parser-unfamiliar-hatch",
} as const

/**
 * The fill for a jurisdiction with no reading for the active measure.
 */
const NO_READING_COLOR = "#9e9e9e"

/**
 * The opacity of every standalone jurisdiction choropleth fill.
 */
const FILL_OPACITY = 0.7

/**
 * IDs for the jurisdiction layers.
 *
 * Each layer shares the `jurisdictions-` prefix.
 */
export const JurisdictionLayerID = {
	parserFamiliarity: "jurisdictions-parser-familiarity",
	parserHatch: "jurisdictions-parser-hatch",
	parserHit: "jurisdictions-parser-hit",
	supportTarget: "jurisdictions-support-target",
	draws: "jurisdictions-draws",
	sources: "jurisdictions-sources",
	addressSystem: "jurisdictions-address-system",
	shapes: "jurisdictions-shapes",
	outline: "jurisdictions-outline",
} as const

/**
 * Create a vector source from its TileJSON URL.
 */
export function createJurisdictionSource(url: string): VectorSourceSpecification {
	return { type: "vector", url }
}

function jurisdictionFill(id: string, color: ExpressionSpecification): FillLayerSpecification {
	return {
		id,
		type: "fill",
		source: JurisdictionTileSetID,
		"source-layer": JURISDICTION_SOURCE_LAYER,
		layout: { visibility: "none" },
		paint: { "fill-color": color, "fill-opacity": FILL_OPACITY },
	}
}

/**
 * One legend row: a swatch color and what it stands for.
 */
export interface JurisdictionLegendEntry {
	color: string
	label: string
}

/**
 * The legend for one jurisdiction fill: its title, its rows, and a note for a
 * fill with more classes than the legend lists.
 */
export interface JurisdictionLegend {
	title: string
	entries: JurisdictionLegendEntry[]
	note?: string
}

/**
 * A stepped fill: grey below the first stop, then one viridis color per stop.
 *
 * The paint expression and the legend are both built from the same stops, so the two cannot disagree.
 */
function viridisSteps(
	property: string,
	stops: ReadonlyArray<readonly [number, string]>,
	title: string,
	noReading: string
): { color: ExpressionSpecification; legend: JurisdictionLegend } {
	const colors = stops.map((_, index) => interpolateViridis(index / Math.max(1, stops.length - 1)))
	const steps = stops.flatMap(([stop], index) => [stop, colors[index]!])

	return {
		color: ["step", ["coalesce", ["get", property], 0], NO_READING_COLOR, ...steps] as ExpressionSpecification,
		legend: {
			title,
			entries: [
				{ color: NO_READING_COLOR, label: noReading },
				...stops.map(([, label], index) => ({ color: colors[index]!, label })),
			],
		},
	}
}

const PARSER_FAMILIARITY_COLORS = {
	familiar: "#0d9488",
	thin: "#d97706",
	unfamiliar: "#7c3aed",
} as const

const parserFamiliarityColor: ExpressionSpecification = [
	"match",
	["get", "parser_familiarity"],
	"familiar",
	PARSER_FAMILIARITY_COLORS.familiar,
	"thin",
	PARSER_FAMILIARITY_COLORS.thin,
	"unfamiliar",
	PARSER_FAMILIARITY_COLORS.unfamiliar,
	NO_READING_COLOR,
]

const parserHatchLayer: FillLayerSpecification = {
	id: JurisdictionLayerID.parserHatch,
	type: "fill",
	source: JurisdictionTileSetID,
	"source-layer": JURISDICTION_SOURCE_LAYER,
	filter: ["in", ["get", "parser_familiarity"], ["literal", ["thin", "unfamiliar"]]],
	layout: { visibility: "none" },
	paint: {
		"fill-pattern": [
			"match",
			["get", "parser_familiarity"],
			"thin",
			ParserPatternID.thin,
			"unfamiliar",
			ParserPatternID.unfamiliar,
			ParserPatternID.thin,
		],
		"fill-opacity": [
			"interpolate",
			["linear"],
			["zoom"],
			0,
			["match", ["get", "parser_familiarity"], "thin", 0.9, 0.95],
			7,
			["match", ["get", "parser_familiarity"], "thin", 0.9, 0.95],
			10,
			["match", ["get", "parser_familiarity"], "thin", 0.35, 0.38],
			13,
			["match", ["get", "parser_familiarity"], "thin", 0.12, 0.14],
		],
	},
}

const parserHitLayer: FillLayerSpecification = {
	id: JurisdictionLayerID.parserHit,
	type: "fill",
	source: JurisdictionTileSetID,
	"source-layer": JURISDICTION_SOURCE_LAYER,
	layout: { visibility: "none" },
	paint: { "fill-color": "#000000", "fill-opacity": 0 },
}

const supportTarget = viridisSteps(
	"support_target_rank",
	[
		[1, "country"],
		[2, "region"],
		[3, "locality"],
		[4, "postcode"],
		[5, "street"],
		[6, "address-point"],
	],
	"Tested to (support target)",
	"not targeted"
)

const draws = viridisSteps(
	"draws",
	[
		[1, "1–9"],
		[10, "10–99"],
		[100, "100–999"],
		[1000, "1,000–9,999"],
		[10_000, "10,000–99,999"],
		[100_000, "100,000–999,999"],
		[1_000_000, "1,000,000 or more"],
	],
	"Training rows drawn",
	"none drawn"
)

const sources = viridisSteps(
	"eligible_sources",
	[
		[1, "1"],
		[2, "2"],
		[3, "3"],
		[4, "4 or more"],
	],
	"Corpus-eligible sources",
	"none eligible"
)

const shapes = viridisSteps(
	"shape_forms",
	[
		[1, "1–2"],
		[3, "3–4"],
		[5, "5–6"],
		[7, "7–8"],
		[9, "9–10"],
		[11, "11 or more"],
	],
	"Address-shape forms drawn",
	"no rows drawn"
)

/**
 * The number of address-system ids the palette assigns a color.
 *
 * The registry's ids are append-only and number 39 today, so this leaves room for new systems.
 */
const ADDRESS_SYSTEM_PALETTE_SIZE = 64

/**
 * The color of address system `id`: sinebow hues stepped by the golden ratio,
 * so consecutive ids land far apart.
 */
export function addressSystemColor(id: number): string {
	return interpolateSinebow((id * 0.618) % 1)
}

/**
 * Builds the `match` fill over address-system ids.
 *
 * The tuple type requires at least one branch, so id 0's branch is written out
 * and the rest are spread after it.
 */
function addressSystemMatch(): ExpressionSpecification {
	const branches = Array.from({ length: ADDRESS_SYSTEM_PALETTE_SIZE - 1 }, (_, index) => [
		index + 1,
		addressSystemColor(index + 1),
	]).flat()

	return [
		"match",
		["to-number", ["coalesce", ["get", "address_system"], -1]],
		0,
		addressSystemColor(0),
		...branches,
		NO_READING_COLOR,
	]
}

const addressSystemFill = addressSystemMatch()

/**
 * The legend for each jurisdiction fill, keyed by layer ID.
 */
export const JurisdictionLegends: Record<string, JurisdictionLegend> = {
	[JurisdictionLayerID.parserFamiliarity]: {
		title: "Parser familiarity (street grammar)",
		entries: [
			{ color: PARSER_FAMILIARITY_COLORS.familiar, label: "Familiar (≥1,000 street rows, ≥4 shapes)" },
			{ color: PARSER_FAMILIARITY_COLORS.thin, label: "Thin street grammar (limited rows or shapes)" },
			{ color: PARSER_FAMILIARITY_COLORS.unfamiliar, label: "Unfamiliar (admin-only training)" },
		],
		note: "Measured from street-level draws and distinct address shapes in the latest training run.",
	},
	[JurisdictionLayerID.parserHatch]: {
		title: "Parser familiarity pattern",
		entries: [
			{ color: "transparent", label: "Familiar (no pattern)" },
			{ color: "rgba(28, 18, 44, 0.34)", label: "Thin street grammar (stipple)" },
			{ color: "rgba(24, 14, 38, 0.46)", label: "Unfamiliar / admin-only (diagonal hatch)" },
		],
		note: "Overlaid on top of the retrieval ceiling in Coverage · diagnostic and faded above z10.",
	},
	[JurisdictionLayerID.supportTarget]: supportTarget.legend,
	[JurisdictionLayerID.draws]: draws.legend,
	[JurisdictionLayerID.sources]: sources.legend,
	[JurisdictionLayerID.shapes]: shapes.legend,
	[JurisdictionLayerID.addressSystem]: {
		title: "Address system",
		entries: [{ color: NO_READING_COLOR, label: "no layout recorded" }],
		note: "Each system has its own color. Hover a jurisdiction to read its component order.",
	},
}

const outline: LineLayerSpecification = {
	id: JurisdictionLayerID.outline,
	type: "line",
	source: JurisdictionTileSetID,
	"source-layer": JURISDICTION_SOURCE_LAYER,
	layout: { visibility: "none" },
	paint: { "line-color": "#424242", "line-width": 0.5 },
}

/**
 * The hidden jurisdiction layers: parser familiarity fill + hatch overlay,
 * specialist diagnostic choropleths, and the shared border outline.
 */
export const JurisdictionLayers: Array<FillLayerSpecification | LineLayerSpecification> = [
	withLayerToggle(
		jurisdictionFill(JurisdictionLayerID.parserFamiliarity, parserFamiliarityColor),
		"jurisdiction-parser-familiarity"
	),
	withLayerToggle(parserHitLayer, "coverage-diagnostic"),
	withLayerToggle(parserHatchLayer, "coverage-diagnostic"),
	withLayerToggle(
		jurisdictionFill(JurisdictionLayerID.supportTarget, supportTarget.color),
		"jurisdiction-support-target"
	),
	withLayerToggle(jurisdictionFill(JurisdictionLayerID.draws, draws.color), "jurisdiction-draws"),
	withLayerToggle(jurisdictionFill(JurisdictionLayerID.sources, sources.color), "jurisdiction-sources"),
	withLayerToggle(
		jurisdictionFill(JurisdictionLayerID.addressSystem, addressSystemFill),
		"jurisdiction-address-system"
	),
	withLayerToggle(jurisdictionFill(JurisdictionLayerID.shapes, shapes.color), "jurisdiction-shapes"),
	withLayerToggle(outline, "jurisdiction-borders"),
]
