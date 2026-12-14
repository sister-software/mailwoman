// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	COVERAGE_CEILING_SOURCE_LAYER,
	COVERAGE_FINE_SOURCE_LAYER,
	CoverageCeilingTileSetID,
	CoverageFineTileSetID,
	CoveragePalette,
	createCoverageSource,
} from "@mailwoman/cartographer/coverage"
import {
	createJurisdictionSource,
	JURISDICTION_SOURCE_LAYER,
	JurisdictionTileSetID,
} from "@mailwoman/cartographer/jurisdictions"
import {
	SUPPORT_DEPTHS,
	SUPPORT_TARGETS,
	supportTargetsFor,
	type SupportDepth,
	type SupportTarget,
} from "@mailwoman/codex/support"
import type { OverlaySpec } from "@mailwoman/react/map"
import type { ExpressionSpecification, FillLayerSpecification, LineLayerSpecification } from "maplibre-gl"

import type { CoverageMode } from "./modes.ts"

export interface CameraTarget {
	longitude: number
	latitude: number
	zoom: number
}

/**
 * Default global camera framing for the homepage coverage map.
 */
export const WORLD_VIEW: CameraTarget = {
	longitude: 12,
	latitude: 22,
	zoom: 1.35,
}

/**
 * Fine H3 rooftop and street tiles mount only once the user zooms into a city or metro region.
 */
export const FINE_CELLS_MIN_ZOOM = 7.5

const TILE_HOST = "https://tiles.mailwoman.post"

const JURISDICTIONS_URL = `${TILE_HOST}/jurisdictions-v3.json`
const CEILING_URL = `${TILE_HOST}/coverage-ceiling-v8.json`
const FINE_URL = `${TILE_HOST}/coverage-fine-v8.json`

/**
 * Style layer IDs managed by the homepage coverage map.
 */
export const COVERAGE_MAP_LAYER_ID = {
	supportFill: "mw-home-support-fill",
	familiarityFill: "mw-home-familiarity-fill",
	jurisdictionBorder: "mw-home-jurisdiction-border",
	selectedOutline: "mw-home-selected-outline",
	ceilingAdminFill: "mw-home-ceiling-admin-fill",
	ceilingAdminBorder: "mw-home-ceiling-admin-border",
	ceilingCellsFill: "mw-home-ceiling-cells-fill",
	fineCellsFill: "mw-home-fine-cells-fill",
} as const

/**
 * Mainland framing for clicking a row in the homepage support-target table.
 *
 * Keeps multi-territory countries framed on their primary mainland instead of distant islands.
 * country-branch: geographic camera framing per supported country for table-to-map focus.
 */
export const FOCUS_VIEWPORTS: Readonly<Record<string, CameraTarget>> = {
	AT: { longitude: 13.3, latitude: 47.6, zoom: 5.5 },
	AU: { longitude: 134, latitude: -25.5, zoom: 3.1 },
	BE: { longitude: 4.5, latitude: 50.6, zoom: 6.4 },
	BR: { longitude: -51.9, latitude: -14.2, zoom: 3.1 },
	CA: { longitude: -96.8, latitude: 56.1, zoom: 2.6 },
	CH: { longitude: 8.2, latitude: 46.8, zoom: 6.4 },
	DE: { longitude: 10.4, latitude: 51.2, zoom: 4.9 },
	ES: { longitude: -3.7, latitude: 40.3, zoom: 4.9 },
	FR: { longitude: 2.3, latitude: 46.6, zoom: 4.7 },
	GB: { longitude: -2.4, latitude: 54.4, zoom: 4.9 },
	IN: { longitude: 79, latitude: 22, zoom: 3.7 },
	IT: { longitude: 12.6, latitude: 42.5, zoom: 4.9 },
	JP: { longitude: 138.2, latitude: 36.5, zoom: 4.5 },
	MX: { longitude: -102.5, latitude: 23.6, zoom: 4 },
	NL: { longitude: 5.3, latitude: 52.2, zoom: 6.3 },
	NO: { longitude: 10.5, latitude: 64, zoom: 3.8 },
	NZ: { longitude: 172.8, latitude: -41.4, zoom: 4.4 },
	PL: { longitude: 19.1, latitude: 52, zoom: 5 },
	PT: { longitude: -8.2, latitude: 39.6, zoom: 5.6 },
	SE: { longitude: 16, latitude: 62.2, zoom: 3.9 },
	US: { longitude: -97.5, latitude: 39.2, zoom: 3.2 },
	UY: { longitude: -55.8, latitude: -32.7, zoom: 5.6 },
	ZA: { longitude: 24.5, latitude: -29, zoom: 4.4 },
}

export interface CoverageLegendEntry {
	color: string
	label: string
}

export interface CoverageLegend {
	title: string
	entries: readonly CoverageLegendEntry[]
	note: string
}

export interface FeatureInspection {
	name: string
	iso2: string | null
	supportTargets: readonly SupportTarget[]
	ceilingTier: string | null
	parserFamiliarity: string | null
	rooftopPct: number | null
	streetPct: number | null
	postcodePct: number | null
	draws: number | null
	dataBlockerNote: string | null
}

const SUPPORT_PALETTE = {
	light: {
		"address-point": "#0f766e",
		street: "#2146c7",
		postcode: "#c2410c",
		locality: "#7e22ce",
		region: "#6d28d9",
		country: "#64748b",
		untargeted: "#d8dee9",
		border: "rgba(22, 25, 34, 0.22)",
		selectedBorder: "#161922",
	},
	dark: {
		"address-point": "#2dd4bf",
		street: "#8ca8ff",
		postcode: "#fb923c",
		locality: "#c084fc",
		region: "#a78bfa",
		country: "#94a3b8",
		untargeted: "#292f46",
		border: "rgba(240, 242, 248, 0.22)",
		selectedBorder: "#ffffff",
	},
} as const

const CEILING_PALETTE = {
	light: {
		rooftop: CoveragePalette.rooftop,
		street: CoveragePalette.street,
		postcode: CoveragePalette.postcode,
		admin: CoveragePalette.admin,
		border: "rgba(40, 20, 60, 0.28)",
	},
	dark: {
		rooftop: "#2dd4bf",
		street: "#60a5fa",
		postcode: "#fbbf24",
		admin: "#a78bfa",
		border: "rgba(255, 255, 255, 0.22)",
	},
} as const

const FAMILIARITY_PALETTE = {
	light: {
		familiar: "#0f766e",
		thin: "#c2410c",
		unfamiliar: "#7e22ce",
		none: "#d8dee9",
	},
	dark: {
		familiar: "#2dd4bf",
		thin: "#fb923c",
		unfamiliar: "#c084fc",
		none: "#292f46",
	},
} as const

/**
 * Computes the deepest tested support target for each ISO-2 country directly from `SUPPORT_TARGETS`.
 */
export function buildSupportTargetDepthMap(): ReadonlyMap<string, SupportDepth> {
	const deepest = new Map<string, SupportDepth>()

	for (const target of SUPPORT_TARGETS) {
		const existing = deepest.get(target.country)

		if (!existing || SUPPORT_DEPTHS.indexOf(target.depth) < SUPPORT_DEPTHS.indexOf(existing)) {
			deepest.set(target.country, target.depth)
		}
	}

	return deepest
}

function buildSupportTargetFillExpression(colorMode: "light" | "dark"): ExpressionSpecification | string {
	const palette = SUPPORT_PALETTE[colorMode]
	const entries = [...buildSupportTargetDepthMap().entries()]
	const first = entries[0]

	if (!first) {
		return palette.untargeted
	}

	const rest = entries.slice(1).flatMap(([iso2, depth]) => [iso2, palette[depth]])

	return ["match", ["get", "iso2"], first[0], palette[first[1]], ...rest, palette.untargeted]
}

function buildSupportTargetOpacityExpression(): ExpressionSpecification {
	const deepest = buildSupportTargetDepthMap()
	const codes = [...deepest.keys()]

	return ["case", ["in", ["get", "iso2"], ["literal", codes]], 0.78, 0.35] as ExpressionSpecification
}

function buildFamiliarityFillExpression(colorMode: "light" | "dark"): ExpressionSpecification {
	const palette = FAMILIARITY_PALETTE[colorMode]

	return [
		"match",
		["get", "parser_familiarity"],
		"familiar",
		palette.familiar,
		"thin",
		palette.thin,
		"unfamiliar",
		palette.unfamiliar,
		palette.none,
	] as ExpressionSpecification
}

function buildCeilingTierFillExpression(colorMode: "light" | "dark"): ExpressionSpecification {
	const palette = CEILING_PALETTE[colorMode]

	return [
		"match",
		["get", "tier"],
		"rooftop",
		palette.rooftop,
		"street",
		palette.street,
		"postcode",
		palette.postcode,
		"admin",
		palette.admin,
		palette.admin,
	] as ExpressionSpecification
}

const ADMIN_FILTER: ExpressionSpecification = ["in", ["get", "kind"], ["literal", ["country", "region"]]]
const CELL_FILTER: ExpressionSpecification = ["==", ["get", "kind"], "cell"]

export interface BuildOverlaysOptions {
	mode: CoverageMode
	colorMode: "light" | "dark"
	zoom: number
	selectedCountry: string | null
}

/**
 * Builds the declarative `<OverlayLayers>` specs for the active coverage mode, theme, and zoom.
 */
export function buildCoverageOverlays({ mode, colorMode, zoom, selectedCountry }: BuildOverlaysOptions): OverlaySpec[] {
	const supportColors = SUPPORT_PALETTE[colorMode]
	const ceilingColors = CEILING_PALETTE[colorMode]
	const showJurisdictions = mode === "support" || mode === "familiarity" || selectedCountry != null
	const showCeiling = mode === "ceiling"
	const showFineCells = mode === "ceiling" && zoom >= FINE_CELLS_MIN_ZOOM

	const jurisdictionLayers: Array<FillLayerSpecification | LineLayerSpecification> = []

	if (mode === "support") {
		jurisdictionLayers.push({
			id: COVERAGE_MAP_LAYER_ID.supportFill,
			type: "fill",
			source: JurisdictionTileSetID,
			"source-layer": JURISDICTION_SOURCE_LAYER,
			paint: {
				"fill-color": buildSupportTargetFillExpression(colorMode),
				"fill-opacity": buildSupportTargetOpacityExpression(),
			},
		})
	} else if (mode === "familiarity") {
		jurisdictionLayers.push({
			id: COVERAGE_MAP_LAYER_ID.familiarityFill,
			type: "fill",
			source: JurisdictionTileSetID,
			"source-layer": JURISDICTION_SOURCE_LAYER,
			paint: {
				"fill-color": buildFamiliarityFillExpression(colorMode),
				"fill-opacity": 0.72,
			},
		})
	}

	if (mode === "support" || mode === "familiarity") {
		jurisdictionLayers.push({
			id: COVERAGE_MAP_LAYER_ID.jurisdictionBorder,
			type: "line",
			source: JurisdictionTileSetID,
			"source-layer": JURISDICTION_SOURCE_LAYER,
			paint: {
				"line-color": supportColors.border,
				"line-width": 0.75,
			},
		})
	}

	if (selectedCountry) {
		jurisdictionLayers.push({
			id: COVERAGE_MAP_LAYER_ID.selectedOutline,
			type: "line",
			source: JurisdictionTileSetID,
			"source-layer": JURISDICTION_SOURCE_LAYER,
			filter: ["==", ["get", "iso2"], selectedCountry],
			paint: {
				"line-color": supportColors.selectedBorder,
				"line-width": 2.25,
			},
		})
	}

	const ceilingFill = buildCeilingTierFillExpression(colorMode)

	const ceilingLayers: Array<FillLayerSpecification | LineLayerSpecification> = [
		{
			id: COVERAGE_MAP_LAYER_ID.ceilingAdminFill,
			type: "fill",
			source: CoverageCeilingTileSetID,
			"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
			filter: ADMIN_FILTER,
			paint: {
				"fill-color": ceilingFill,
				"fill-opacity": [
					"interpolate",
					["linear"],
					["zoom"],
					7.2,
					["match", ["get", "tier"], "rooftop", 0.56, "street", 0.52, "postcode", 0.56, "admin", 0.44, 0],
					8.2,
					0,
				],
			},
		},
		{
			id: COVERAGE_MAP_LAYER_ID.ceilingCellsFill,
			type: "fill",
			source: CoverageCeilingTileSetID,
			"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
			filter: CELL_FILTER,
			paint: {
				"fill-color": ceilingFill,
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.5, 0, 8.3, 0.58],
			},
		},
		{
			id: COVERAGE_MAP_LAYER_ID.ceilingAdminBorder,
			type: "line",
			source: CoverageCeilingTileSetID,
			"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
			filter: ADMIN_FILTER,
			paint: {
				"line-color": ceilingColors.border,
				"line-width": 0.75,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 7.2, 1, 8.2, 0],
			},
		},
	]

	const fineLayers: FillLayerSpecification[] = [
		{
			id: COVERAGE_MAP_LAYER_ID.fineCellsFill,
			type: "fill",
			source: CoverageFineTileSetID,
			"source-layer": COVERAGE_FINE_SOURCE_LAYER,
			filter: CELL_FILTER,
			paint: {
				"fill-color": ceilingFill,
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.5, 0, 8.3, 0.54],
			},
		},
	]

	return [
		{
			id: CoverageCeilingTileSetID,
			source: createCoverageSource(CEILING_URL),
			layers: ceilingLayers,
			visible: showCeiling,
		},
		{
			id: CoverageFineTileSetID,
			source: createCoverageSource(FINE_URL),
			layers: fineLayers,
			visible: showFineCells,
		},
		{
			id: JurisdictionTileSetID,
			source: createJurisdictionSource(JURISDICTIONS_URL),
			layers: jurisdictionLayers,
			visible: showJurisdictions,
		},
	]
}

/**
 * Returns the layer IDs that respond to hover and click queries in the active mode.
 */
export function getInteractiveLayerIDs(mode: CoverageMode, zoom: number): string[] {
	if (mode === "support") {
		return [COVERAGE_MAP_LAYER_ID.supportFill]
	}

	if (mode === "familiarity") {
		return [COVERAGE_MAP_LAYER_ID.familiarityFill]
	}

	const ids: string[] = [COVERAGE_MAP_LAYER_ID.ceilingAdminFill, COVERAGE_MAP_LAYER_ID.ceilingCellsFill]

	if (zoom >= FINE_CELLS_MIN_ZOOM) {
		ids.push(COVERAGE_MAP_LAYER_ID.fineCellsFill)
	}

	return ids
}

/**
 * Returns the legend entries matching the exact paint colors for the active mode and theme.
 */
export function getCoverageLegend(mode: CoverageMode, colorMode: "light" | "dark"): CoverageLegend {
	if (mode === "support") {
		const palette = SUPPORT_PALETTE[colorMode]

		return {
			title: "Tested support targets",
			entries: [
				{ color: palette["address-point"], label: "Rooftop" },
				{ color: palette.street, label: "Street" },
				{ color: palette.postcode, label: "Postcode" },
				{ color: palette.locality, label: "City or town" },
				{ color: palette.untargeted, label: "Outside support targets" },
			],
			note: "Driven by the same support-target register as the table below. Click any country to inspect.",
		}
	}

	if (mode === "ceiling") {
		const palette = CEILING_PALETTE[colorMode]

		return {
			title: "Permissive geocoding ceiling",
			entries: [
				{ color: palette.rooftop, label: "Rooftop points" },
				{ color: palette.street, label: "Street network" },
				{ color: palette.postcode, label: "Postcode centroid" },
				{ color: palette.admin, label: "Admin gazetteer" },
			],
			note: "Countries z0–3, regions z4–8, settlement & H3 cells z8+. Click a region to inspect.",
		}
	}

	const palette = FAMILIARITY_PALETTE[colorMode]

	return {
		title: "Parser familiarity",
		entries: [
			{ color: palette.familiar, label: "Familiar" },
			{ color: palette.thin, label: "Thin exposure" },
			{ color: palette.unfamiliar, label: "Unfamiliar" },
		],
		note: "Summarizes training rows and address-shape coverage across 250 mapped jurisdictions.",
	}
}

export function getCountryViewport(iso2: string): CameraTarget {
	return FOCUS_VIEWPORTS[iso2.toUpperCase()] ?? WORLD_VIEW
}

function readString(properties: Record<string, unknown>, key: string): string | null {
	const value = properties[key]

	return typeof value === "string" && value.trim().length ? value : null
}

function readNumber(properties: Record<string, unknown>, key: string): number | null {
	const value = properties[key]

	return typeof value === "number" && Number.isFinite(value) ? value : null
}

const regionDisplayNames = new Intl.DisplayNames(["en"], { type: "region" })

/**
 * Normalizes rendered tile properties and support targets into a structured inspector summary.
 */
export function inspectRenderedFeature(properties: Record<string, unknown>): FeatureInspection | null {
	const rawISO = readString(properties, "iso2")
	const iso2 = rawISO ? rawISO.toUpperCase() : null
	const name = readString(properties, "name") ?? (iso2 ? (regionDisplayNames.of(iso2) ?? iso2) : null)

	if (!name) {
		return null
	}

	return {
		name,
		iso2,
		supportTargets: iso2 ? supportTargetsFor(iso2) : [],
		ceilingTier: readString(properties, "tier"),
		parserFamiliarity: readString(properties, "parser_familiarity"),
		rooftopPct: readNumber(properties, "rooftop_pct"),
		streetPct: readNumber(properties, "street_pct"),
		postcodePct: readNumber(properties, "postcode_pct"),
		draws: readNumber(properties, "draws"),
		dataBlockerNote: readString(properties, "data_blocker_note"),
	}
}

/**
 * Builds an inspector summary directly from a support-target ISO-2 code (used when selecting a table row).
 */
export function inspectCountryCode(iso2: string): FeatureInspection {
	const code = iso2.toUpperCase()

	return {
		name: regionDisplayNames.of(code) ?? code,
		iso2: code,
		supportTargets: supportTargetsFor(code),
		ceilingTier: null,
		parserFamiliarity: null,
		rooftopPct: null,
		streetPct: null,
		postcodePct: null,
		draws: null,
		dataBlockerNote: null,
	}
}
