// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ExpressionSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"
import { layers } from "@protomaps/basemaps"

import { buildingColor, BuildingLayers, NON_UNDERGROUND_BUILDING_FILTER } from "#base/buildings"
import { DistrictBoundaryLayer, DistrictLabelLayer } from "#base/districts"
import { NonRoadInfrastructureLayers, RoadMarkingLayers } from "#base/infrastructure"
import { OneWayArrowLayer, toGuideMapLabels } from "#base/labels"
import { LandUnderlayLayers, OceanCoastLayers, OceanIsobathLabelLayers, OceanLayers } from "#base/ocean"
import {
	ASPHALT_END_ZOOM,
	ASPHALT_START_ZOOM,
	expandGroundWidthLayers,
	legacyFilterToExpression,
	metersToPixelsCurve,
} from "#base/road-width"
import { HillshadeTileSetID } from "#base/terrain"
import {
	GuideMapPalette,
	MailwomanBaseFlavor,
	MailwomanBaseTileSetID,
	MailwomanBuildingsTileSetID,
	MailwomanCommercialTileSetID,
	MailwomanStreetsTileSetID,
} from "#base/theme"
import { NatureLandcoverLayer, TreeLayers } from "#base/trees"
import { MAP_FONT_MEDIUM } from "#styles/fonts"
import { LayerID } from "#styles/layers"

/**
 * Layer id for the primary multidirectional hillshade raster under the base map.
 */
export const HillsLayerID = LayerID(HillshadeTileSetID, "hills")

/**
 * Layer id for the slope-weighted secondary relief accent layer paired with {@link HillsLayerID}.
 */
export const HillsSlopeLayerID = LayerID(HillshadeTileSetID, "hills-slope")

/**
 * Splits `layers()` into non-label and label groups.
 *
 * The interval between base geometry and labels holds water outlines, infrastructure, footprints and trees.
 *
 * `@protomaps/basemaps@5.x` doesn't expose a `noLabels` helper.
 * `labelsOnly: true` gives only the label layers.
 *
 * The full list minus that set yields the non-label group.
 */
const allBaseLayers = layers(MailwomanBaseTileSetID, MailwomanBaseFlavor, { lang: "en" })
const labelLayers = layers(MailwomanBaseTileSetID, MailwomanBaseFlavor, { lang: "en", labelsOnly: true })
const labelLayerIDs = new Set(labelLayers.map((layer) => layer.id))

/**
 * Major-road color by administrative class.
 *
 * Protomaps files national and prefectural roads under one `major_road` kind
 * and keeps the OSM class in `kind_detail`.
 * In Japanese OSM data, national routes are tagged `trunk` or `primary` and prefectural
 * roads `secondary` or `tertiary`, so the class picks orange or yellow.
 */
const isPrefecturalRoad: ExpressionSpecification = [
	"any",
	["==", ["get", "kind_detail"], "secondary"],
	// A `tertiary` road is a prefectural road only when it includes a route number.
	// Unnumbered `tertiary` roads are municipal and draw as white streets.
	["all", ["==", ["get", "kind_detail"], "tertiary"], ["has", "ref"]],
]

const PAVEMENT_LABEL_LAYER_IDS = new Set(["roads_labels_major", "roads_labels_minor", "roads_oneway", "roads_shields"])

const majorRoadColor: ExpressionSpecification = [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	[
		"case",
		["in", ["get", "kind_detail"], ["literal", ["trunk", "primary"]]],
		GuideMapPalette.nationalRoad,
		isPrefecturalRoad,
		GuideMapPalette.prefecturalRoad,
		GuideMapPalette.road,
	],
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltMajor,
]

const highwayRoadColor: ExpressionSpecification = [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	GuideMapPalette.expressway,
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltMajor,
]

const minorRoadColor: ExpressionSpecification = [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	GuideMapPalette.road,
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltMinor,
]

const serviceRoadColor: ExpressionSpecification = [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	GuideMapPalette.road,
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltService,
]

/**
 * Edge color of a major road: the flavor's edge at city zoom, shifting to the
 * cream sidewalk apron at street zoom.
 */
const majorRoadEdge = (edge: unknown): ExpressionSpecification => [
	"interpolate-lab",
	["linear"],
	["zoom"],
	ASPHALT_START_ZOOM,
	[
		"case",
		["any", ["in", ["get", "kind_detail"], ["literal", ["trunk", "primary"]]], isPrefecturalRoad],
		edge as string,
		"rgba(0, 0, 0, 0)",
	],
	ASPHALT_END_ZOOM,
	GuideMapPalette.asphaltSidewalk,
]

/**
 * Ground-meter sidewalk apron width (2.2 m) scaling at exact base-2 lockstep through
 * z24 alongside `expandGroundWidthLayers`'s `line-gap-width`.
 */
const sidewalkApronWidth: ExpressionSpecification = metersToPixelsCurve(2.2, {
	rampFromZoom: ASPHALT_START_ZOOM,
	rampFromPixels: 1,
})

// Surface and bridge urban major roads receive cream sidewalk aprons at street zoom.
// Freeways, ramps, and tunnels are excluded so expressways and underground roads do not draw sidewalks.
const MAJOR_CASING_LAYER_IDS = new Set(["roads_major_casing_late", "roads_bridges_major_casing"])

/**
 * Surface railway width.
 *
 * The hatched line is widest at city zoom, where a line stands for a whole route.
 * At street zoom each track is its own feature, so the line thins to a single track.
 */
const railWidth: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 9, 1, 12, 2.5, 14, 3, 15, 1.5, 18, 1.5]

/**
 * Zoom above which surface track draws as a plain thin line rather than a hatched route line.
 */
const RAIL_HATCH_MAXZOOM = 15

const MAJOR_ROAD_LAYER_IDS = new Set(["roads_major", "roads_bridges_major", "roads_tunnels_major"])
const HIGHWAY_ROAD_LAYER_IDS = new Set(["roads_highway", "roads_bridges_highway", "roads_tunnels_highway"])
const LINK_ROAD_LAYER_IDS = new Set(["roads_link", "roads_bridges_link", "roads_tunnels_link"])
const MINOR_ROAD_LAYER_IDS = new Set(["roads_minor", "roads_bridges_minor", "roads_tunnels_minor"])

/**
 * Street casings below the major class that become rounded cream sidewalk aprons at street zoom.
 */
const MINOR_SIDEWALK_CASING_IDS = new Set([
	"roads_minor_casing",
	"roads_minor_service_casing",
	"roads_bridges_minor_casing",
])

/**
 * Edges of tunnels and surface freeways left hidden.
 */
const HIDDEN_CASING_LAYER_IDS = new Set([
	"roads_tunnels_minor_casing",
	"roads_tunnels_other_casing",
	"roads_tunnels_major_casing",
	"roads_highway_casing_late",
	"roads_link_casing",
])

/**
 * Bridge casings given architectural concrete parapet edges and soft blurred drop shadows.
 */
const BRIDGE_PARAPET_CASING_IDS = new Set([
	"roads_bridges_highway_casing",
	"roads_bridges_link_casing",
	"roads_bridges_other_casing",
])

const BRIDGE_PARAPET_COLOR = "#d4d0c7"
const BRIDGE_PEDESTRIAN_DECK_COLOR = "#f2efe8"

/**
 * Urban and managed ground uses kept in `landuse_park` while omitting large cadastral reserves
 * and natural landcover (`national_park`, `nature_reserve`, `protected_area`, `forest`, `wood`,
 * `scrub`, `grassland`, `glacier`) that `NatureLandcoverLayer` renders continuously from WorldCover.
 */
const URBAN_PARK_LANDUSE_KINDS = [
	"park",
	"cemetery",
	"golf_course",
	"grass",
	"sand",
	"military",
	"naval_base",
	"airfield",
]

/**
 * Footpaths and narrow lanes.
 *
 * The street map omits them until the blocks are large enough to show them.
 */
const PATH_LAYER_IDS = new Set(["roads_other", "roads_bridges_other", "roads_tunnels_other"])

// Pedestrian crossing lines fade out before the zebra crosswalk layer appears at ASPHALT_START_ZOOM.
// Separately mapped sidewalks remain softly visible as pale paving.
const pathOpacity: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	13,
	0,
	15,
	1,
	15.5,
	1,
	ASPHALT_START_ZOOM,
	["case", ["==", ["get", "kind_detail"], "crossing"], 0, 1],
]

function bridgeShadowLayers(casing: LayerSpecification): LayerSpecification[] {
	if (casing.type !== "line") return []

	const gapWidth = casing.paint?.["line-gap-width"]

	if (gapWidth == null) return []

	const shadowBase: LayerSpecification = {
		...casing,
		id: `${casing.id}--shadow`,
		minzoom: Math.max(casing.minzoom ?? 0, 15),
		layout: { ...casing.layout, "line-cap": "butt", "line-join": "round" },
		paint: {
			"line-color": "rgba(28, 36, 46, 0.44)",
			"line-width": gapWidth,
			"line-blur": ["interpolate", ["linear"], ["zoom"], 15, 2.5, 16, 4.5, 19, 8.5],
			"line-translate": [4, 5],
			"line-translate-anchor": "map",
			"line-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0, 15.75, 0.82, 17, 0.9],
		},
	}

	return expandGroundWidthLayers(shadowBase)
}

/**
 * Rewrites the Protomaps layers whose Japanese treatment needs more than one flavor color.
 */
/**
 * Distinct natural mineral and alluvial surfaces (alluvial gravel bars, scree, bare rock,
 * mudflats, and alpine glaciers) drawn above `NatureLandcoverLayer` and beneath hillshade.
 */
const NaturalSurfaceLayer: LayerSpecification = {
	id: "landuse_natural_surface",
	type: "fill",
	source: MailwomanStreetsTileSetID,
	"source-layer": "landuse",
	minzoom: 9,
	filter: ["in", ["get", "kind"], ["literal", ["shingle", "shoal", "scree", "bare_rock", "mud", "glacier"]]],
	paint: {
		"fill-color": [
			"match",
			["get", "kind"],
			["shingle", "shoal"],
			"#d7d2c8",
			"scree",
			"#dedbd3",
			"bare_rock",
			"#d6d5d0",
			"mud",
			"#cfc8ba",
			"glacier",
			"#f1f6fb",
			"#e2dfd7",
		],
		"fill-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.55, 12, 0.82],
	},
}

/**
 * Land-use kinds the Protomaps styles leave undrawn: sports grounds, gardens and rice paddies.
 *
 * Drawn directly above the park fill, so a pitch or track inside a park sits on top of it.
 */
const GuideMapLanduseLayer: LayerSpecification = {
	id: "landuse_guide_map",
	type: "fill",
	source: MailwomanBaseTileSetID,
	"source-layer": "landuse",
	filter: ["in", ["get", "kind"], ["literal", ["sports_centre", "stadium", "garden", "paddy", "pitch", "track"]]],
	paint: {
		"fill-color": [
			"match",
			["get", "kind"],
			["sports_centre", "stadium"],
			GuideMapPalette.sportsGround,
			"garden",
			GuideMapPalette.lawn,
			"paddy",
			GuideMapPalette.paddy,
			"pitch",
			GuideMapPalette.pitch,
			GuideMapPalette.track,
		],
		"fill-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 12, 1],
	},
	// Grounds draw first, then tracks, then the pitches inside them.
	layout: {
		"fill-sort-key": ["match", ["get", "kind"], ["sports_centre", "stadium", "paddy", "garden"], 0, "track", 1, 2],
	},
}

/**
 * Soft warm cream ground shading underlying clustered commercial corridors and retail areas.
 *
 * Drawn immediately before `landuse_park` so parks, lawns, roads and water stay crisp above it.
 */
const CommercialAreaLayer: LayerSpecification = {
	id: "landuse_commercial_area",
	type: "fill",
	source: MailwomanCommercialTileSetID,
	"source-layer": "landuse",
	minzoom: 11,
	filter: ["==", ["get", "kind"], "commercial_area"],
	paint: {
		"fill-color": GuideMapPalette.commercialGround,
		"fill-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0, 12, 0.72, 15, 0.85],
	},
}

function toGuideMapLayers(source: LayerSpecification): LayerSpecification[] {
	if (source.id === "landcover" && source.type === "fill") {
		return [
			{
				...source,
				paint: {
					...source.paint,
					"fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 1, 7.5, 0.85, 8.5, 0],
				},
			},
		]
	}

	if (source.id === "landuse_park" && source.type === "fill") {
		const urbanParkLayer: LayerSpecification = {
			...source,
			filter: ["in", ["get", "kind"], ["literal", URBAN_PARK_LANDUSE_KINDS]],
		}

		return [CommercialAreaLayer, urbanParkLayer, NatureLandcoverLayer, NaturalSurfaceLayer, GuideMapLanduseLayer]
	}

	// The Protomaps footprint fill reads footprints from the buildings source and uses the
	// warm commercial building palette when a footprint includes `commercial_tint`.
	// Elevated skybridges (`min_height > 0`) are excluded so streets remain visible beneath them.
	if (source.id === "buildings" && source.type === "fill") {
		const fallbackFill = source.paint?.["fill-color"]

		const defaultColor: string | ExpressionSpecification =
			typeof fallbackFill === "string" || Array.isArray(fallbackFill) ? fallbackFill : GuideMapPalette.building

		const existingFilter = source.filter ? [legacyFilterToExpression(source.filter)] : []

		return [
			{
				...source,
				source: MailwomanBuildingsTileSetID,
				filter: [
					"all",
					...existingFilter,
					NON_UNDERGROUND_BUILDING_FILTER,
					["==", ["coalesce", ["get", "min_height"], 0], 0],
				],
				paint: {
					...source.paint,
					"fill-color": ["case", ["has", "commercial_tint"], buildingColor, defaultColor],
				},
			},
		]
	}

	if (source.type !== "line") return [source]

	// Protomaps defaults to miter joins.
	// They draw road corners and bends as sharp points.
	// A road's body width follows its ground width at street zoom.
	if (source.id.startsWith("roads_")) {
		const rounded = {
			...source,
			layout: { ...source.layout, "line-join": "round" as const, "line-cap": "round" as const },
		}

		if (MAJOR_ROAD_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": majorRoadColor } })
		}

		if (HIGHWAY_ROAD_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": highwayRoadColor } })
		}

		if (LINK_ROAD_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": majorRoadColor } })
		}

		if (MINOR_ROAD_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": minorRoadColor } })
		}

		if (source.id === "roads_minor_service") {
			return expandGroundWidthLayers({ ...rounded, paint: { ...rounded.paint, "line-color": serviceRoadColor } })
		}

		if (MAJOR_CASING_LAYER_IDS.has(source.id)) {
			const isBridge = source.id.startsWith("roads_bridges_")

			const casings = expandGroundWidthLayers({
				...rounded,
				layout: { ...rounded.layout, "line-cap": isBridge ? ("square" as const) : ("butt" as const) },
				paint: {
					...rounded.paint,
					"line-color": majorRoadEdge(rounded.paint?.["line-color"]),
					"line-width": sidewalkApronWidth,
				},
			})

			return isBridge ? [...bridgeShadowLayers(rounded), ...casings] : casings
		}

		if (MINOR_SIDEWALK_CASING_IDS.has(source.id)) {
			const isBridge = source.id.startsWith("roads_bridges_")

			const casings = expandGroundWidthLayers({
				...rounded,
				layout: { ...rounded.layout, "line-cap": isBridge ? ("square" as const) : ("butt" as const) },
				paint: {
					...rounded.paint,
					"line-color": GuideMapPalette.asphaltSidewalk,
					"line-width": sidewalkApronWidth,
					"line-opacity": ["interpolate", ["linear"], ["zoom"], ASPHALT_START_ZOOM, 0, ASPHALT_END_ZOOM, 1],
				},
			})

			return isBridge ? [...bridgeShadowLayers(rounded), ...casings] : casings
		}

		if (BRIDGE_PARAPET_CASING_IDS.has(source.id)) {
			const isPedestrianBridge = source.id === "roads_bridges_other_casing"

			const parapet = expandGroundWidthLayers({
				...rounded,
				layout: { ...rounded.layout, "line-cap": "square" as const },
				paint: {
					...rounded.paint,
					"line-color": BRIDGE_PARAPET_COLOR,
					"line-width": metersToPixelsCurve(isPedestrianBridge ? 0.7 : 0.85, {
						rampFromZoom: isPedestrianBridge ? 14 : 13,
						rampFromPixels: 1.1,
					}),
					...(isPedestrianBridge ? { "line-opacity": pathOpacity } : {}),
				},
			})

			return [...bridgeShadowLayers(rounded), ...parapet]
		}

		if (source.id === "roads_bridges_other") {
			const { "line-dasharray": _omittedDash, ...restPaint } = rounded.paint ?? {}

			return [
				{
					...rounded,
					layout: { ...rounded.layout, "line-cap": "butt" as const },
					paint: {
						...restPaint,
						"line-color": BRIDGE_PEDESTRIAN_DECK_COLOR,
						"line-width": metersToPixelsCurve(4.5, { rampFromZoom: 14, rampFromPixels: 2.2 }),
						"line-opacity": pathOpacity,
					},
				},
			]
		}

		if (PATH_LAYER_IDS.has(source.id)) {
			return expandGroundWidthLayers({
				...rounded,
				paint: {
					...rounded.paint,
					"line-color": [
						"case",
						["==", ["get", "kind_detail"], "sidewalk"],
						GuideMapPalette.asphaltSidewalk,
						typeof rounded.paint?.["line-color"] === "string" ? rounded.paint["line-color"] : "#ffffff",
					],
					"line-opacity": pathOpacity,
				},
			})
		}

		if (HIDDEN_CASING_LAYER_IDS.has(source.id)) {
			return [{ ...rounded, layout: { ...rounded.layout, visibility: "none" } }]
		}

		if (source.id === "roads_rail") {
			// A Japanese railway is a dark line hatched with white dashes.
			// Track in a tunnel is a thin red dashed line at reduced opacity, drawn over the streets above it.
			const surface: ExpressionSpecification = ["all", ["==", ["get", "kind"], "rail"], ["!", ["has", "is_tunnel"]]]
			const tunnel: ExpressionSpecification = ["all", ["==", ["get", "kind"], "rail"], ["has", "is_tunnel"]]

			return [
				{
					...rounded,
					filter: surface,
					paint: { "line-color": GuideMapPalette.railway, "line-width": railWidth },
				},
				{
					...rounded,
					id: "roads_rail_hatch",
					minzoom: 11,
					maxzoom: RAIL_HATCH_MAXZOOM,
					filter: surface,
					paint: {
						"line-color": "#ffffff",
						"line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 14, 1.6],
						"line-dasharray": [3, 3],
					},
				},
				{
					...rounded,
					id: "roads_rail_tunnel",
					minzoom: 12,
					filter: tunnel,
					paint: {
						"line-color": GuideMapPalette.subway,
						"line-opacity": 0.6,
						"line-width": ["interpolate", ["linear"], ["zoom"], 12, 1, 18, 2],
						"line-dasharray": [4, 3],
					},
				},
			]
		}

		return expandGroundWidthLayers(rounded)
	}

	const layer = source

	if (layer.id === "water_river" || layer.id === "water_stream") {
		return [
			{
				...layer,
				paint: {
					...layer.paint,
					"line-opacity": ["case", ["==", ["get", "intermittent"], true], 0.52, 1],
				},
			},
		]
	}

	if (layer.id === "boundaries") {
		// Regional, park, reserve, and indigenous territory perimeters get restrained bands
		// while county boundaries stay quiet hairlines so wilderness mountains remain clear.
		const boundaryBandColor: ExpressionSpecification = [
			"match",
			["get", "kind"],
			["indigenous_land", "aboriginal_lands"],
			"#7d6370",
			["national_park", "protected_area"],
			"#4d7c49",
			"county",
			"rgba(0, 0, 0, 0)",
			GuideMapPalette.boundaryBand,
		]

		const boundaryLineColor: ExpressionSpecification = [
			"match",
			["get", "kind"],
			["indigenous_land", "aboriginal_lands"],
			"#7a5f6d",
			["national_park", "protected_area"],
			"#4c7a48",
			"county",
			"#8a857e",
			GuideMapPalette.boundaryLine,
		]

		const boundaryFilter: ExpressionSpecification = [
			"any",
			[">", ["coalesce", ["get", "kind_detail"], 0], 2],
			["in", ["get", "kind"], ["literal", ["indigenous_land", "aboriginal_lands", "national_park", "protected_area"]]],
		]

		return [
			{
				...layer,
				id: "boundaries_band",
				filter: boundaryFilter,
				paint: {
					"line-color": boundaryBandColor,
					"line-opacity": 0.18,
					"line-blur": 2,
					"line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 11, 4, 15, 6],
				},
			},
			{
				...layer,
				filter: boundaryFilter,
				paint: {
					"line-color": boundaryLineColor,
					"line-opacity": ["match", ["get", "kind"], "county", 0.45, 0.85],
					"line-width": [
						"interpolate",
						["linear"],
						["zoom"],
						5,
						["match", ["get", "kind"], "county", 0.4, 0.6],
						12,
						["match", ["get", "kind"], "county", 0.75, 1.2],
						16,
						1.5,
					],
					"line-dasharray": [6, 2, 1.5, 2],
				},
			},
		]
	}

	return [layer]
}

const nonLabelLayers = allBaseLayers.filter((layer) => !labelLayerIDs.has(layer.id)).flatMap(toGuideMapLayers)

/**
 * The Protomaps land fill.
 * The land underlay precedes it.
 */
const EARTH_FILL_LAYER_ID = "earth"

/**
 * The Protomaps water fill.
 * The ocean layers precede it and the coast glow follows it.
 */
const WATER_FILL_LAYER_ID = "water"

/**
 * The municipal and regional boundary layers, drawn under the ocean fill.
 */
const SUB_NATIONAL_BOUNDARY_LAYER_IDS = new Set(["boundaries_band", "boundaries"])

/**
 * The land fill's color by zoom.
 *
 * Up to z7 the generalized land cover draws over the land fill, and its polygons stop short of the coast.
 * The land fill shows in that gap, so it takes the lawn color there and fades to the
 * ground color as the land cover fades out between z5 and z7.
 */
const earthFillColor: ExpressionSpecification = [
	"interpolate",
	["linear"],
	["zoom"],
	5,
	GuideMapPalette.lawn,
	8.5,
	GuideMapPalette.ground,
]

const subNationalBoundaryLayers = nonLabelLayers.filter((layer) => SUB_NATIONAL_BOUNDARY_LAYER_IDS.has(layer.id))

/**
 * Swiss-style multidirectional terrain hillshade drawn over land fills and beneath the ocean fill.
 *
 * Every illumination source sits at `altitude = 30°` (`sin(30°) = 0.5`) so flat plains receive
 * zero washout while mountain slopes receive warm NW sunlit highlights and cool alpine-slate shadows.
 *
 * Terrarium tiles encode 1-arc-minute ETOPO1 bathymetry through z10.
 * From z11 onward, Tilezen Joerd zeroes every ocean pixel.
 *
 * This layer draws before the opaque ocean fill so ocean slopes stay hidden.
 * ETOPO1 grid steps then stay off the sea floor without a z11 snap.
 */
const HillsLayer: LayerSpecification = {
	id: HillsLayerID,
	type: "hillshade",
	source: HillshadeTileSetID,
	minzoom: 3,
	maxzoom: 16.5,
	paint: {
		"hillshade-method": "multidirectional",
		"hillshade-illumination-anchor": "map",
		"hillshade-illumination-direction": [315, 270, 20],
		"hillshade-illumination-altitude": [30, 30, 30],
		"hillshade-highlight-color": [
			"rgba(255, 252, 238, 0.62)",
			"rgba(252, 248, 236, 0.45)",
			"rgba(244, 248, 252, 0.35)",
		],
		"hillshade-shadow-color": ["rgba(48, 68, 86, 0.46)", "rgba(62, 78, 92, 0.34)", "rgba(72, 86, 98, 0.28)"],
		"hillshade-exaggeration": [
			"interpolate",
			["linear"],
			["zoom"],
			3,
			0.28,
			6,
			0.38,
			9,
			0.44,
			12.5,
			0.46,
			14.5,
			0.28,
			16,
			0,
		],
	},
}

/**
 * Slope-weighted secondary relief pass using MapLibre's `combined` shader.
 *
 * `combined` scales shading by `atan(length(deriv))` so flat plains stay untouched.
 * Steep craters, cirques, and canyons gain crisp isotropic definition.
 */
const HillsSlopeLayer: LayerSpecification = {
	id: HillsSlopeLayerID,
	type: "hillshade",
	source: HillshadeTileSetID,
	minzoom: 6,
	maxzoom: 16,
	paint: {
		"hillshade-method": "combined",
		"hillshade-illumination-anchor": "map",
		"hillshade-illumination-direction": 315,
		"hillshade-illumination-altitude": 35,
		"hillshade-highlight-color": "rgba(255, 252, 242, 0.26)",
		"hillshade-shadow-color": "rgba(52, 68, 84, 0.28)",
		"hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 6, 0.18, 10, 0.26, 13, 0.3, 15, 0.14, 16, 0],
	},
}

/**
 * Places the ocean layers and land hillshade around the Protomaps fills.
 *
 * The opaque ocean fill covers land layers, hillshade and sub-national boundaries.
 * Depth shading draws over the ocean fill.
 *
 * Sub-national boundaries sit under the ocean fill to hide limits drawn at sea.
 * Lakes and rivers keep the Protomaps water fill.
 */
function withOceanLayers(layer: LayerSpecification): LayerSpecification[] {
	if (SUB_NATIONAL_BOUNDARY_LAYER_IDS.has(layer.id)) return []

	if (layer.id === EARTH_FILL_LAYER_ID && layer.type === "fill") {
		return [...LandUnderlayLayers, { ...layer, paint: { ...layer.paint, "fill-color": earthFillColor } }]
	}

	if (layer.id !== WATER_FILL_LAYER_ID || layer.type !== "fill") return [layer]

	const inlandWater: LayerSpecification = {
		...layer,
		filter: ["all", ["==", ["geometry-type"], "Polygon"], ["!=", ["get", "kind"], "ocean"]],
		paint: { ...layer.paint, "fill-color": GuideMapPalette.water },
	}

	// The coast glow draws before inland water, so where a river polygon meets the ocean
	// polygon the river covers the glow along their shared edge.
	return [
		HillsLayer,
		HillsSlopeLayer,
		DistrictBoundaryLayer,
		...subNationalBoundaryLayers,
		...OceanLayers,
		...OceanCoastLayers,
		inlandWater,
		FerryLayer,
	]
}

/**
 * Ferry routes: a subtle solid guide line over water paired with {@link FerryDashesLayer}
 * symbol dashes so fractional zooms never trigger `line-dasharray` crossfade jumps.
 */
const FerryLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "ferry"),
	type: "line",
	source: MailwomanBaseTileSetID,
	"source-layer": "roads",
	minzoom: 11,
	filter: ["==", ["get", "kind"], "ferry"],
	paint: {
		"line-color": GuideMapPalette.ferry,
		"line-width": ["interpolate", ["linear"], ["zoom"], 11, 1, 16, 1.75],
		"line-opacity": 0.28,
	},
}

/**
 * Evenly spaced line-placed ferry dashes drawn above water without zoom-crossfaded dash flicker.
 */
const FerryDashesLayer: LayerSpecification = {
	id: LayerID(MailwomanBaseTileSetID, "ferry-dashes"),
	type: "symbol",
	source: MailwomanBaseTileSetID,
	"source-layer": "roads",
	minzoom: 11,
	filter: ["==", ["get", "kind"], "ferry"],
	layout: {
		"symbol-placement": "line",
		"symbol-spacing": 18,
		"text-field": "—",
		"text-font": [MAP_FONT_MEDIUM],
		"text-size": ["interpolate", ["linear"], ["zoom"], 11, 8, 16, 11],
		"text-keep-upright": false,
		"text-rotation-alignment": "map",
		"text-allow-overlap": true,
		"text-ignore-placement": true,
	},
	paint: {
		"text-color": GuideMapPalette.ferry,
		"text-opacity": 0.82,
	},
}

function withBridgePartition(layer: LayerSpecification, isBridge: boolean): LayerSpecification {
	if (!("filter" in layer)) return layer

	const bridgeClause: ExpressionSpecification = isBridge ? ["has", "is_bridge"] : ["!", ["has", "is_bridge"]]
	const existing = layer.filter ? [legacyFilterToExpression(layer.filter)] : []

	return {
		...layer,
		id: isBridge ? `${layer.id}--bridge` : layer.id,
		filter: ["all", ...existing, bridgeClause] as ExpressionSpecification,
	}
}

// Drop Protomaps' built-in `roads_oneway` sprite layer so it never duplicates Mailwoman's `OneWayArrowLayer`.
const pavementLabelLayers = labelLayers
	.filter((layer) => PAVEMENT_LABEL_LAYER_IDS.has(layer.id) && layer.id !== "roads_oneway")
	.flatMap(toGuideMapLabels)

const overlayLabelLayers = labelLayers.filter((layer) => !PAVEMENT_LABEL_LAYER_IDS.has(layer.id))

const surfaceRoadPavementLayers: LayerSpecification[] = [
	...RoadMarkingLayers.map((layer) => withBridgePartition(layer, false)),
	withBridgePartition(OneWayArrowLayer, false),
	...pavementLabelLayers.map((layer) => withBridgePartition(layer, false)),
]

const bridgeRoadPavementLayers: LayerSpecification[] = [
	...RoadMarkingLayers.map((layer) => withBridgePartition(layer, true)),
	withBridgePartition(OneWayArrowLayer, true),
	...pavementLabelLayers.map((layer) => withBridgePartition(layer, true)),
]

const baseGeometryWithOcean = nonLabelLayers.flatMap(withOceanLayers)
const firstBridgeIndex = baseGeometryWithOcean.findIndex((layer) => layer.id.startsWith("roads_bridges_"))

const orderedBaseGeometry: LayerSpecification[] =
	firstBridgeIndex !== -1
		? [
				...baseGeometryWithOcean.slice(0, firstBridgeIndex),
				...surfaceRoadPavementLayers,
				...baseGeometryWithOcean.slice(firstBridgeIndex),
			]
		: [...baseGeometryWithOcean, ...surfaceRoadPavementLayers]

/**
 * Source layers that move to the separate streets tileset when the basemap splits into
 * geography (`earth`, `water`, `landcover`, `boundaries`) and streets archives.
 *
 * `address_label` also moves to the streets tileset because OSM address points build
 * into the streets archive's `buildings` layer with footprints disabled.
 */
const STREETS_SOURCE_LAYERS = new Set(["roads", "transit", "places", "pois", "landuse", "infrastructure"])

function assignStreetsSource(layer: LayerSpecification): LayerSpecification {
	if (!("source" in layer) || !("source-layer" in layer) || layer.source !== MailwomanBaseTileSetID) {
		return layer
	}

	const sourceLayer = String(layer["source-layer"])

	if (STREETS_SOURCE_LAYERS.has(sourceLayer) || layer.id === "address_label") {
		return { ...layer, source: MailwomanStreetsTileSetID }
	}

	return layer
}

const rawBaseLayers: LayerSpecification[] = [
	...orderedBaseGeometry,
	{
		id: LayerID(MailwomanBaseTileSetID, "water-outline"),
		type: "line",
		source: MailwomanBaseTileSetID,
		"source-layer": "water",
		filter: ["any", ["in", "water", "river", "lake", "other"]],
		paint: {
			"line-color": GuideMapPalette.waterEdge,
			"line-width": 1,
		},
	},
	...NonRoadInfrastructureLayers,
	...bridgeRoadPavementLayers,
	...BuildingLayers,
	...TreeLayers,
	FerryDashesLayer,
	...OceanIsobathLabelLayers,
	DistrictLabelLayer,
	...overlayLabelLayers.flatMap(toGuideMapLabels),
]

/**
 * The base map's layer stack, in draw order: land, hillshade, sub-national boundaries, ocean
 * and inland water over them, then roads, pavement markings, buildings, trees, and overlay labels.
 */
export const BaseLayers: LayerSpecification[] = rawBaseLayers.map(assignStreetsSource)
