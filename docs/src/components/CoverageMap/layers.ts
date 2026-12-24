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
 * Fine H3 rooftop and street tiles mount only once the user zooms into a city or metro region.
 */
export const FINE_CELLS_MIN_ZOOM = 7.5

const TILE_HOST = "https://tiles.mailwoman.post"

const JURISDICTIONS_URL = `${TILE_HOST}/jurisdictions-v3.json`
const CEILING_URL = `${TILE_HOST}/coverage-ceiling-v9.json`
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
		subtle: "rgba(24, 30, 44, 0.24)",
		selected: "#161922",
	},
	dark: {
		subtle: "rgba(235, 240, 252, 0.22)",
		selected: "#ffffff",
	},
} as const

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

function buildCeilingTierFillExpression(
	colorMode: "light" | "dark",
	mode: "osm" | "permissive"
): ExpressionSpecification {
	const ramp = CoverageSequentialRamp[colorMode]

	const baseTierMatch: ExpressionSpecification = [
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

	if (mode === "osm") {
		return ["case", ["in", ["get", "iso2"], ["literal", [...HOSTED_OSM_ROOFTOP_ISO2]]], ramp.rooftop, baseTierMatch]
	}

	return baseTierMatch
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
 *
 * Both `osm` and `permissive` modes read from the single measured `coverage-ceiling-v9` / `coverage-fine-v8`
 * tier hierarchy (countries z0, states and provinces z1–8, settlement cells z8–12) without stacking
 * translucent fills, so every shaded polygon matches its legend swatch across every zoom band.
 */
export function buildCoverageOverlays({ mode, colorMode, zoom, selectedCountry }: BuildOverlaysOptions): OverlaySpec[] {
	const borders = BORDER_COLORS[colorMode]
	const isLookupMode = mode === "osm" || mode === "permissive"
	const showJurisdictions = mode === "parsing" || selectedCountry != null
	const showCeiling = isLookupMode
	const showFineCells = isLookupMode && zoom >= FINE_CELLS_MIN_ZOOM

	const jurisdictionLayers: Array<FillLayerSpecification | LineLayerSpecification> = []

	if (mode === "parsing") {
		jurisdictionLayers.push({
			id: COVERAGE_MAP_LAYER_ID.parsingFill,
			type: "fill",
			source: JurisdictionTileSetID,
			"source-layer": JURISDICTION_SOURCE_LAYER,
			paint: {
				"fill-color": buildParsingFillExpression(colorMode),
				"fill-opacity": 0.84,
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
				"line-width": 1.15,
			},
		})
	}

	const ceilingFill = buildCeilingTierFillExpression(colorMode, mode === "osm" ? "osm" : "permissive")

	const ceilingLayers: Array<FillLayerSpecification | LineLayerSpecification> = [
		{
			id: COVERAGE_MAP_LAYER_ID.ceilingAdminFill,
			type: "fill",
			source: CoverageCeilingTileSetID,
			"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
			filter: ADMIN_FILTER,
			paint: {
				"fill-color": ceilingFill,
				"fill-outline-color": ceilingFill,
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.2, 0.84, 8.2, 0],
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
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.5, 0, 8.3, 0.82],
			},
		},
		{
			id: COVERAGE_MAP_LAYER_ID.ceilingAdminBorder,
			type: "line",
			source: CoverageCeilingTileSetID,
			"source-layer": COVERAGE_CEILING_SOURCE_LAYER,
			filter: ADMIN_FILTER,
			paint: {
				"line-color": borders.subtle,
				"line-width": 0.65,
				"line-opacity": ["interpolate", ["linear"], ["zoom"], 7.2, 0.9, 8.2, 0],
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
				"fill-opacity": ["interpolate", ["linear"], ["zoom"], 7.5, 0, 8.3, 0.84],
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

	const ids: string[] = [COVERAGE_MAP_LAYER_ID.ceilingAdminFill, COVERAGE_MAP_LAYER_ID.ceilingCellsFill]

	if (zoom >= FINE_CELLS_MIN_ZOOM) {
		ids.unshift(COVERAGE_MAP_LAYER_ID.fineCellsFill)
	}

	return ids
}

/**
 * Returns plain-English legend entries derived from the exact colorblind-safe paint ramp.
 */
export function getCoverageLegend(mode: CoverageMode, colorMode: "light" | "dark"): CoverageLegend {
	const ramp = CoverageSequentialRamp[colorMode]

	if (mode === "osm") {
		return {
			title: "Address lookup with OpenStreetMap",
			entries: [
				{ color: ramp.rooftop, label: "Exact building" },
				{ color: ramp.street, label: "Street level" },
				{ color: ramp.postcode, label: "Postal area" },
				{ color: ramp.admin, label: "City & region" },
			],
			note: "National registers plus OpenStreetMap rooftop bundles. Zoom in or pick a region to inspect states and provinces.",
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
			note: "Permissively licensed public datasets only (no ODbL). Zoom in to inspect state, province, and neighborhood detail.",
		}
	}

	return {
		title: "Address parsing coverage",
		entries: [
			{ color: ramp.rooftop, label: "High accuracy" },
			{ color: ramp.street, label: "Supported" },
			{ color: ramp.postcode, label: "General fallback" },
		],
		note: "The embedded neural parser runs worldwide with no map database required.",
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
	const kind = readString(properties, "kind")
	const featureName = readString(properties, "name")
	const regionNames = getRegionDisplayNames(locale)
	const countryName = iso2 ? (regionNames.of(iso2) ?? null) : null

	const name =
		kind === "region" && featureName
			? countryName && featureName.toLowerCase() !== countryName.toLowerCase()
				? `${featureName}, ${countryName}`
				: featureName
			: (countryName ?? featureName ?? iso2)

	if (!name) {
		return null
	}

	const rawTier = readString(properties, "tier")
	const rooftopPct = readNumber(properties, "rooftop_pct")
	const streetPct = readNumber(properties, "street_pct")
	const postcodePct = readNumber(properties, "postcode_pct")
	const hasPermissiveRooftop = readBoolean(properties, "rooftop_layer") || rawTier === "rooftop"
	const hasOSMRooftop = iso2 != null && (HOSTED_OSM_ROOFTOP_ISO2 as readonly string[]).includes(iso2)
	const draws = readNumber(properties, "draws")

	let lookupLevel: string | null = rawTier ? (LOOKUP_TIER_LABELS[rawTier] ?? rawTier) : null

	if (mode === "osm" && hasOSMRooftop) {
		lookupLevel = "Exact building"
	} else if (!lookupLevel && mode === "osm") {
		if (hasPermissiveRooftop) {
			lookupLevel = "Exact building"
		} else if (readBoolean(properties, "street_layer")) {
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
		rooftopPct,
		streetPct,
		postcodePct,
		hasPermissiveRooftop,
		hasOSMRooftop,
		draws,
		dataBlockerNote: readString(properties, "data_blocker_note"),
	}
}
