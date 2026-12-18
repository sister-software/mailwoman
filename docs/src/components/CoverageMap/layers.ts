// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	COVERAGE_CEILING_SOURCE_LAYER,
	COVERAGE_FINE_SOURCE_LAYER,
	CoverageCeilingTileSetID,
	CoverageFineTileSetID,
	CoverageSequentialRamp,
	createCoverageSource,
} from "@mailwoman/cartographer/coverage"
import {
	createJurisdictionSource,
	JURISDICTION_SOURCE_LAYER,
	JurisdictionTileSetID,
} from "@mailwoman/cartographer/jurisdictions"
import { supportTargetsFor, type SupportTarget } from "@mailwoman/codex/support"
import type { OverlaySpec } from "@mailwoman/react/map"
import type { ExpressionSpecification, FillLayerSpecification, LineLayerSpecification } from "maplibre-gl"

import { REGION_PRESETS, type CoverageMode } from "./modes.ts"

export interface CameraTarget {
	longitude: number
	latitude: number
	zoom: number
}

/**
 * Default global camera framing for the homepage coverage map.
 */
export const WORLD_VIEW: CameraTarget = {
	longitude: REGION_PRESETS[0]!.longitude,
	latitude: REGION_PRESETS[0]!.latitude,
	zoom: REGION_PRESETS[0]!.zoom,
}

/**
 * Regional admin-1 coverage tiles appear once the user zooms into a continent or country.
 */
const REGIONAL_CEILING_MIN_ZOOM = 4

/**
 * Fine H3 rooftop and street tiles mount only once the user zooms into a city or metro region.
 */
export const FINE_CELLS_MIN_ZOOM = 7.5

const TILE_HOST = "https://tiles.mailwoman.post"

const JURISDICTIONS_URL = `${TILE_HOST}/jurisdictions-v3.json`
const CEILING_URL = `${TILE_HOST}/coverage-ceiling-v8.json`
const FINE_URL = `${TILE_HOST}/coverage-fine-v8.json`

/**
 * Hosted OpenStreetMap rooftop layers served beside the 26 permissive national registers.
 *
 * country-branch: mirrors the 5 hosted OSM rooftop bundles (`de, gb, id, pk, vn`).
 */
const HOSTED_OSM_ROOFTOP_ISO2 = ["DE", "GB", "ID", "PK", "VN"] as const

/**
 * Style layer IDs managed by the homepage coverage map.
 */
export const COVERAGE_MAP_LAYER_ID = {
	osmCountryFill: "mw-home-osm-country-fill",
	parsingFill: "mw-home-parsing-fill",
	jurisdictionBorder: "mw-home-jurisdiction-border",
	selectedOutline: "mw-home-selected-outline",
	ceilingAdminFill: "mw-home-ceiling-admin-fill",
	ceilingAdminBorder: "mw-home-ceiling-admin-border",
	ceilingCellsFill: "mw-home-ceiling-cells-fill",
	fineCellsFill: "mw-home-fine-cells-fill",
} as const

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
	lookupLevel: string | null
	parserFamiliarity: string | null
	rooftopPct: number | null
	streetPct: number | null
	postcodePct: number | null
	hasPermissiveRooftop: boolean
	hasOSMRooftop: boolean
	draws: number | null
	dataBlockerNote: string | null
}

const BORDER_COLORS = {
	light: {
		subtle: "rgba(24, 30, 44, 0.22)",
		selected: "#161922",
	},
	dark: {
		subtle: "rgba(235, 240, 252, 0.22)",
		selected: "#ffffff",
	},
} as const

function buildOSMLookupFillExpression(colorMode: "light" | "dark"): ExpressionSpecification {
	const ramp = CoverageSequentialRamp[colorMode]

	return [
		"case",
		["any", ["==", ["get", "rooftop_layer"], true], ["in", ["get", "iso2"], ["literal", [...HOSTED_OSM_ROOFTOP_ISO2]]]],
		ramp.rooftop,
		["any", ["==", ["get", "street_layer"], true], [">", ["coalesce", ["get", "draws"], 0], 0]],
		ramp.street,
		ramp.admin,
	]
}

function buildParsingFillExpression(colorMode: "light" | "dark"): ExpressionSpecification {
	const ramp = CoverageSequentialRamp[colorMode]

	return [
		"match",
		["get", "parser_familiarity"],
		"familiar",
		ramp.rooftop,
		"thin",
		ramp.street,
		"unfamiliar",
		ramp.postcode,
		ramp.neutral,
	]
}

function buildCeilingTierFillExpression(colorMode: "light" | "dark"): ExpressionSpecification {
	const ramp = CoverageSequentialRamp[colorMode]

	return [
		"match",
		["get", "tier"],
		"rooftop",
		ramp.rooftop,
		"street",
		ramp.street,
		"postcode",
		ramp.postcode,
		"admin",
		ramp.admin,
		ramp.admin,
	]
}

const ADMIN_FILTER: ExpressionSpecification = ["in", ["get", "kind"], ["literal", ["country", "region"]]]
const REGION_ONLY_FILTER: ExpressionSpecification = ["==", ["get", "kind"], "region"]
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
	const borders = BORDER_COLORS[colorMode]
	const showJurisdictions = mode === "osm" || mode === "parsing" || selectedCountry != null
	const showCeiling = mode === "permissive" || (mode === "osm" && zoom >= REGIONAL_CEILING_MIN_ZOOM)
	const showFineCells = (mode === "permissive" || mode === "osm") && zoom >= FINE_CELLS_MIN_ZOOM

	const jurisdictionLayers: Array<FillLayerSpecification | LineLayerSpecification> = []

	if (mode === "osm") {
		jurisdictionLayers.push({
			id: COVERAGE_MAP_LAYER_ID.osmCountryFill,
			type: "fill",
			source: JurisdictionTileSetID,
			"source-layer": JURISDICTION_SOURCE_LAYER,
			paint: {
				"fill-color": buildOSMLookupFillExpression(colorMode),
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], 3.8, 0.78, 4.4, 0.28],
			},
		})
	} else if (mode === "parsing") {
		jurisdictionLayers.push({
			id: COVERAGE_MAP_LAYER_ID.parsingFill,
			type: "fill",
			source: JurisdictionTileSetID,
			"source-layer": JURISDICTION_SOURCE_LAYER,
			paint: {
				"fill-color": buildParsingFillExpression(colorMode),
				"fill-opacity": 0.78,
			},
		})
	}

	if (mode === "osm" || mode === "parsing") {
		jurisdictionLayers.push({
			id: COVERAGE_MAP_LAYER_ID.jurisdictionBorder,
			type: "line",
			source: JurisdictionTileSetID,
			"source-layer": JURISDICTION_SOURCE_LAYER,
			paint: {
				"line-color": borders.subtle,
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
				"line-color": borders.selected,
				"line-width": 2.25,
			},
		})
	}

	const ceilingFill = buildCeilingTierFillExpression(colorMode)
	const adminFilter = mode === "osm" ? REGION_ONLY_FILTER : ADMIN_FILTER

	const ceilingLayers: Array<FillLayerSpecification | LineLayerSpecification> = [
		{
			id: COVERAGE_MAP_LAYER_ID.ceilingAdminFill,
			type: "fill",
			source: CoverageCeilingTileSetID,
			"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
			filter: adminFilter,
			paint: {
				"fill-color": ceilingFill,
				"fill-opacity":
					mode === "osm"
						? ["interpolate", ["linear"], ["zoom"], 4, 0.15, 4.5, 0.56, 7.2, 0.56, 8.2, 0]
						: ["interpolate", ["linear"], ["zoom"], 7.2, 0.74, 8.2, 0],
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
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.5, 0, 8.3, 0.68],
			},
		},
		{
			id: COVERAGE_MAP_LAYER_ID.ceilingAdminBorder,
			type: "line",
			source: CoverageCeilingTileSetID,
			"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
			filter: adminFilter,
			paint: {
				"line-color": borders.subtle,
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
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.5, 0, 8.3, 0.72],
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
	if (mode === "parsing") {
		return [COVERAGE_MAP_LAYER_ID.parsingFill]
	}

	if (mode === "osm") {
		const ids: string[] = [COVERAGE_MAP_LAYER_ID.osmCountryFill]

		if (zoom >= REGIONAL_CEILING_MIN_ZOOM) {
			ids.unshift(COVERAGE_MAP_LAYER_ID.ceilingAdminFill, COVERAGE_MAP_LAYER_ID.ceilingCellsFill)
		}

		if (zoom >= FINE_CELLS_MIN_ZOOM) {
			ids.unshift(COVERAGE_MAP_LAYER_ID.fineCellsFill)
		}

		return ids
	}

	const ids: string[] = [COVERAGE_MAP_LAYER_ID.ceilingAdminFill, COVERAGE_MAP_LAYER_ID.ceilingCellsFill]

	if (zoom >= FINE_CELLS_MIN_ZOOM) {
		ids.unshift(COVERAGE_MAP_LAYER_ID.fineCellsFill)
	}

	return ids
}

/**
 * Returns plain-English legend entries derived from the exact `d3-scale-chromatic` paint ramp.
 */
export function getCoverageLegend(mode: CoverageMode, colorMode: "light" | "dark"): CoverageLegend {
	const ramp = CoverageSequentialRamp[colorMode]

	if (mode === "osm") {
		return {
			title: "Address lookup with OpenStreetMap",
			entries: [
				{ color: ramp.rooftop, label: "Exact building" },
				{ color: ramp.street, label: "Street level" },
				{ color: ramp.admin, label: "City & region" },
			],
			note: "Mailwoman parses addresses worldwide. Hover any country to inspect parsing and lookup precision.",
		}
	}

	if (mode === "permissive") {
		return {
			title: "Open data only (no OpenStreetMap)",
			entries: [
				{ color: ramp.rooftop, label: "Exact building" },
				{ color: ramp.street, label: "Street level" },
				{ color: ramp.postcode, label: "Postal area" },
				{ color: ramp.admin, label: "City & region" },
			],
			note: "Strict zero-ODbL public datasets only. Zoom in to inspect regional and neighborhood detail.",
		}
	}

	return {
		title: "Address parsing coverage",
		entries: [
			{ color: ramp.rooftop, label: "High accuracy" },
			{ color: ramp.street, label: "Supported" },
			{ color: ramp.postcode, label: "General fallback" },
		],
		note: "The embedded neural parser runs everywhere with no map database required.",
	}
}

function readString(properties: Record<string, unknown>, key: string): string | null {
	const value = properties[key]

	return typeof value === "string" && value.trim().length ? value : null
}

function readNumber(properties: Record<string, unknown>, key: string): number | null {
	const value = properties[key]

	return typeof value === "number" && Number.isFinite(value) ? value : null
}

function readBoolean(properties: Record<string, unknown>, key: string): boolean {
	return properties[key] === true
}

const regionDisplayCache = new Map<string, Intl.DisplayNames>()

function getRegionDisplayNames(locale?: string): Intl.DisplayNames {
	const key = locale ?? "__default__"
	let cached = regionDisplayCache.get(key)

	if (!cached) {
		try {
			cached = new Intl.DisplayNames(locale ? [locale] : undefined, { type: "region" })
		} catch {
			cached = new Intl.DisplayNames(undefined, { type: "region" })
		}

		regionDisplayCache.set(key, cached)
	}

	return cached
}

const LOOKUP_TIER_LABELS: Readonly<Record<string, string>> = {
	rooftop: "Exact building",
	street: "Street level",
	postcode: "Postal area",
	admin: "City & region",
}

/**
 * Normalizes rendered tile properties into customer inspection fields.
 */
export function inspectRenderedFeature(
	properties: Record<string, unknown>,
	mode: CoverageMode,
	locale?: string
): FeatureInspection | null {
	const rawISO = readString(properties, "iso2")
	const iso2 = rawISO ? rawISO.toUpperCase() : null
	const regionNames = getRegionDisplayNames(locale)
	const name = (iso2 ? regionNames.of(iso2) : null) ?? readString(properties, "name") ?? iso2

	if (!name) {
		return null
	}

	const hasPermissiveRooftop = readBoolean(properties, "rooftop_layer")

	const hasOSMRooftop = iso2 != null && (HOSTED_OSM_ROOFTOP_ISO2 as readonly string[]).includes(iso2)
	const rawTier = readString(properties, "tier")
	const draws = readNumber(properties, "draws")

	let lookupLevel: string | null = rawTier ? (LOOKUP_TIER_LABELS[rawTier] ?? rawTier) : null

	if (!lookupLevel && mode === "osm") {
		if (hasPermissiveRooftop || hasOSMRooftop) {
			lookupLevel = "Exact building"
		} else if (readBoolean(properties, "street_layer") || (draws != null && draws > 0)) {
			lookupLevel = "Street level"
		} else {
			lookupLevel = "City & region"
		}
	}

	return {
		name,
		iso2,
		supportTargets: iso2 ? supportTargetsFor(iso2) : [],
		lookupLevel,
		parserFamiliarity: readString(properties, "parser_familiarity"),
		rooftopPct: readNumber(properties, "rooftop_pct"),
		streetPct: readNumber(properties, "street_pct"),
		postcodePct: readNumber(properties, "postcode_pct"),
		hasPermissiveRooftop,
		hasOSMRooftop,
		draws,
		dataBlockerNote: readString(properties, "data_blocker_note"),
	}
}
