// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The switches a map's layer panel offers, grouped by what a reader looks for on the map.
 *
 *   A style layer reaches its switch in one of two ways.
 *   A layer this package composes for an overlay states its switch in its `metadata`
 *   under {@linkcode LAYER_TOGGLE_METADATA_KEY}.
 *
 *   Every other layer is matched by the last `/` segment of its ID against the patterns
 *   in {@linkcode LAYER_TOGGLE_GROUPS}, which match each known layer exactly once.
 *   The land, sea and background fills match {@linkcode BASE_CANVAS_LAYER}
 *   and get no switch, because hiding them leaves a blank map.
 */

import type { ExpressionSpecification, FilterSpecification } from "@maplibre/maplibre-gl-style-spec"

/**
 * One switch of the layer panel.
 */
export interface LayerToggle {
	/**
	 * The switch's key, unique across every group.
	 */
	key: string
	label: string
	/**
	 * The layer-ID leaves the switch owns.
	 * A switch declared in layer metadata has none.
	 */
	match?: RegExp
	/**
	 * The set of switches of which at most one shows at a time, such as the four jurisdiction readings.
	 */
	exclusive?: string
	/**
	 * Whether the group's own switch shows this switch.
	 *
	 * A reading that stays hidden until a reader asks for it sets `false`.
	 *
	 * @defaultValue true
	 */
	groupDefault?: boolean
	/**
	 * The basemap layer IDs this switch draws in place of.
	 *
	 * The panel hides them while the switch shows and shows them again when the switch is hidden.
	 */
	replaces?: readonly string[]
}

/**
 * A group of the layer panel, in the panel's top-to-bottom order.
 */
export interface LayerToggleGroup {
	key: string
	label: string
	toggles: readonly LayerToggle[]
}

/**
 * The key of the group that holds the data overlays, where a switch declared
 * in layer metadata goes by default.
 */
export const DATA_OVERLAY_GROUP = "overlays"

/**
 * The layer metadata key under which a composed overlay layer states its switch,
 * as a {@linkcode LayerToggleDeclaration}.
 */
export const LAYER_TOGGLE_METADATA_KEY = "mailwoman:toggle"

/**
 * A switch stated in a layer's metadata, with the group it belongs to.
 */
export interface LayerToggleDeclaration extends LayerToggle {
	group: string
}

/**
 * The layer-ID leaves of the land, sea and background fills.
 * These layers get no switch.
 */
const BASE_CANVAS_LAYER = /^(?:background|earth|land-underlay|ocean-fill|horizon-haze)$/

/**
 * The panel's groups and the basemap switches in each, in the order the panel lists them:
 * names over the map first, then borders, transport, built form, the ground, and the data overlays.
 */
export const LAYER_TOGGLE_GROUPS: readonly LayerToggleGroup[] = [
	{
		key: "places",
		label: "Places & labels",
		toggles: [
			{ key: "countries", label: "Countries", match: /^places_country$/ },
			{ key: "regions", label: "Regions", match: /^places_region$/ },
			{ key: "cities", label: "Cities & towns", match: /^places_locality$/ },
			{ key: "neighborhoods", label: "Neighborhoods", match: /^places_subplace$/ },
			{ key: "districts", label: "Districts & wards", match: /^districts_label$/ },
			{ key: "pois", label: "Points of interest", match: /^pois(?:_dots|_landmarks)?(?:_pitched)?$/ },
			{ key: "house-numbers", label: "House numbers", match: /^address_label(?:_pitched)?$/ },
			{
				key: "road-names",
				label: "Road names & shields",
				match: /^roads_(?:labels_(?:minor|major)|shields)(?:--bridge)?$/,
			},
			{
				key: "water-names",
				label: "Ocean, bay & island names",
				match: /^(?:water_label_(?:ocean|coastal)|earth_label_islands|undersea-(?:line|point)-labels)$/,
			},
		],
	},
	{
		key: "borders",
		label: "Borders",
		toggles: [
			{ key: "national-borders", label: "Countries & disputed", match: /^boundaries_country$/ },
			{ key: "region-borders", label: "States & regions", match: /^boundaries_region(?:_band)?$/ },
			{ key: "county-borders", label: "Counties & districts", match: /^boundaries_county$/ },
			{ key: "district-borders", label: "Districts & wards", match: /^districts_boundary$/ },
			{
				key: "municipal-borders",
				label: "Municipal & local",
				match: /^boundaries_locality$/,
				groupDefault: false,
			},
			{
				key: "protected-borders",
				label: "Parks, reserves & indigenous",
				match: /^boundaries_(?:protected(?:_band)?|military)$/,
			},
		],
	},
	{
		key: "transport",
		label: "Roads & transit",
		toggles: [
			{
				key: "highways",
				label: "Motorways & highways",
				match: /^roads_(?:(?:tunnels|bridges)_)?(?:highway|link)/,
			},
			{
				key: "roads",
				label: "Major & local roads",
				match: /^(?:roads_(?:(?:tunnels|bridges)_)?(?:major|minor)|intersection-(?:sidewalk|curb)-fillets)/,
			},
			{
				key: "paths-trails",
				label: "Paths & trails",
				match:
					/^(?:roads_(?:(?:tunnels|bridges)_)?(?:other|trails|steps|piste|aerialway|labels_trails)|vector-stair-treads)/,
			},
			{
				key: "railways",
				label: "Railways",
				match: /^roads_(?:rail(?:_hatch)?|bridges_rail(?:_hatch)?)$/,
			},
			{
				key: "underground-rail",
				label: "Underground rail & subways",
				match: /^roads_rail_tunnel$/,
				groupDefault: false,
			},
			{ key: "ferries", label: "Ferries", match: /^(?:ferry(?:-dashes)?|roads_labels_ferry)$/ },
			{ key: "airports", label: "Airports", match: /^(?:roads_(?:runway|taxiway)|landuse_(?:runway|aerodrome))$/ },
			{ key: "one-way", label: "One-way arrows", match: /^(?:roads_oneway|oneway-arrows(?:--bridge)?)$/ },
			{
				key: "street-detail",
				label: "Street detail",
				match:
					/^(?:(?:crosswalks|vector-crosswalks|vector-lane-dividers|vector-bike-lanes|bike-(?:greenways|lanes(?:-buffer|-painted)?(?:-left)?(?:--[a-z]+)?)|lane-dividers-(?:center|left|right))(?:--bridge)?|infrastructure-(?:areas|embankments|hedges|walls|kerbs|street-marks))$/,
			},
			{
				key: "street-furniture",
				label: "Street furniture",
				match: /^(?:street-furniture|pois_street_furniture)$/,
			},
			{
				key: "utilities",
				label: "Power lines & pipelines",
				match: /^infrastructure-(?:pipelines|power-lines|towers)$/,
			},
		],
	},
	{
		key: "built",
		label: "Buildings & trees",
		toggles: [
			{
				key: "building-footprints",
				label: "2D building footprints",
				match: /^(?:buildings|basemap-buildings-outline)$/,
			},
			{
				key: "buildings-3d",
				label: "3D buildings & landmarks",
				match: /^(?:buildings-extruded|compact-buildings|vector-buildings|city-models)$/,
			},
			{ key: "building-textures", label: "Building textures", match: /^building-textures$/ },
			{ key: "trees", label: "Trees", match: /^(?:tree-(?:trunks|crowns|points)|instanced-trees)$/ },
		],
	},
	{
		key: "ground",
		label: "Land, water & terrain",
		toggles: [
			{
				key: "biome-texture",
				label: "Biome texture",
				match: /^land_texture$/,
			},
			{
				key: "land-use",
				label: "Land use & parks",
				match:
					/^(?:landcover(?:_nature_detail(?:_z11|_z12)?)?|landuse_(?:commercial_area|park|natural_surface|tidal_flat|guide_map|urban_green|hospital|industrial|school|beach|zoo|parking|pedestrian|pier)|roads_pier)$/,
			},
			{
				key: "inland-water",
				label: "Rivers & lakes",
				match:
					/^(?:water(?:_(?:globe|coarse))?|water_(?:stream|river)(?:_intermittent)?|water_(?:canal|weir_rapids)|water-outline(?:-(?:globe|coarse))?|water_label_lakes|water_waterway_label)$/,
			},
			{ key: "ocean-depth", label: "Ocean depth", match: /^ocean-(?:depth|coast-glow|isobaths|isobath-labels)$/ },
			{
				key: "relief",
				label: "Relief shading",
				match: /^(?:hills(?:-(?:z4|z5|slope))?|earth_(?:cliffs|labels_cliff))$/,
			},
			{ key: "grid", label: "Latitude & longitude grid", match: /^mw-graticule-line$/ },
		],
	},
	{
		key: DATA_OVERLAY_GROUP,
		label: "Data overlays",
		toggles: [
			{
				key: "coverage-diagnostic",
				label: "Coverage · diagnostic",
				match: /^(?:coverage-diag-|jurisdictions-parser-(?:hatch|hit)$)/,
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "coverage-retrieval",
				label: "Coverage · retrieval only",
				match: /^coverage-ret-/,
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-parser-familiarity",
				label: "Jurisdictions · parser familiarity",
				match: /^jurisdictions-parser-familiarity$/,
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-support-target",
				label: "Jurisdictions · tested to",
				match: /^jurisdictions-support-target$/,
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-draws",
				label: "Jurisdictions · training draws",
				match: /^jurisdictions-draws$/,
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-sources",
				label: "Jurisdictions · eligible sources",
				match: /^jurisdictions-sources$/,
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-address-system",
				label: "Jurisdictions · address system",
				match: /^jurisdictions-address-system$/,
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-shapes",
				label: "Jurisdictions · address shapes",
				match: /^jurisdictions-shapes$/,
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-borders",
				label: "Jurisdictions · borders",
				match: /^jurisdictions-outline$/,
				groupDefault: false,
			},
		],
	},
]

/**
 * One rule binding a feature switch to a feature subset inside shared symbol layers.
 *
 * When `toggleKey` is off, `map.setFilter` excludes matching features while keeping
 * `symbol-sort-key` priority intact without splitting symbol layers.
 */
interface LayerFilterBinding {
	readonly toggleKey: string
	readonly layerLeaves: readonly string[]
	readonly exclude: ExpressionSpecification
}

const MAJOR_ROAD_LABEL_LEAVES = [
	"roads_labels_major",
	"roads_labels_major--bridge",
	"roads_shields",
	"roads_shields--bridge",
] as const

const MINOR_ROAD_LABEL_LEAVES = ["roads_labels_minor", "roads_labels_minor--bridge"] as const
const ONEWAY_ARROW_LEAVES = ["oneway-arrows", "oneway-arrows--bridge"] as const

const POI_LABEL_LEAVES = [
	"pois_dots",
	"pois",
	"pois_landmarks",
	"pois_dots_pitched",
	"pois_pitched",
	"pois_landmarks_pitched",
] as const

/**
 * Filter bindings that hide feature-specific labels when their parent feature switch turns off.
 */
const LAYER_FILTER_BINDINGS: readonly LayerFilterBinding[] = [
	{
		toggleKey: "highways",
		layerLeaves: [...MAJOR_ROAD_LABEL_LEAVES, ...ONEWAY_ARROW_LEAVES],
		exclude: ["==", ["get", "kind"], "highway"],
	},
	{
		toggleKey: "roads",
		layerLeaves: MAJOR_ROAD_LABEL_LEAVES,
		exclude: ["==", ["get", "kind"], "major_road"],
	},
	{
		toggleKey: "roads",
		layerLeaves: MINOR_ROAD_LABEL_LEAVES,
		exclude: ["==", ["get", "kind"], "minor_road"],
	},
	{
		toggleKey: "roads",
		layerLeaves: ONEWAY_ARROW_LEAVES,
		exclude: ["in", ["get", "kind"], ["literal", ["major_road", "minor_road"]]],
	},
	{
		toggleKey: "paths-trails",
		layerLeaves: MINOR_ROAD_LABEL_LEAVES,
		exclude: ["in", ["get", "kind"], ["literal", ["other", "path"]]],
	},
	{
		toggleKey: "paths-trails",
		layerLeaves: POI_LABEL_LEAVES,
		exclude: [
			"in",
			["get", "kind"],
			["literal", ["trailhead", "alpine_hut", "wilderness_hut", "shelter", "aerialway_station", "winter_sports"]],
		],
	},
	{
		toggleKey: "railways",
		layerLeaves: POI_LABEL_LEAVES,
		exclude: ["in", ["get", "kind"], ["literal", ["station", "tram_stop", "halt", "subway_entrance"]]],
	},
	{
		toggleKey: "ferries",
		layerLeaves: POI_LABEL_LEAVES,
		exclude: ["==", ["get", "kind"], "ferry_terminal"],
	},
	{
		toggleKey: "airports",
		layerLeaves: POI_LABEL_LEAVES,
		exclude: ["in", ["get", "kind"], ["literal", ["aerodrome", "heliport", "terminal", "airfield"]]],
	},
	{
		toggleKey: "land-use",
		layerLeaves: POI_LABEL_LEAVES,
		exclude: [
			"in",
			["get", "kind"],
			[
				"literal",
				[
					"park",
					"national_park",
					"nature_reserve",
					"protected_area",
					"forest",
					"garden",
					"beach",
					"golf_course",
					"zoo",
					"cemetery",
				],
			],
		],
	},
	{
		toggleKey: "inland-water",
		layerLeaves: POI_LABEL_LEAVES,
		exclude: [
			"in",
			["get", "kind"],
			["literal", ["waterfall", "dam", "spring", "hot_spring", "geyser", "marina", "slipway"]],
		],
	},
	{
		toggleKey: "relief",
		layerLeaves: POI_LABEL_LEAVES,
		exclude: [
			"in",
			["get", "kind"],
			[
				"literal",
				[
					"peak",
					"volcano",
					"glacier",
					"saddle",
					"mountain_range",
					"ridge",
					"valley",
					"canyon",
					"gorge",
					"crater",
					"cave_entrance",
					"arch",
				],
			],
		],
	},
	{
		toggleKey: "protected-borders",
		layerLeaves: ["pois_landmarks", "pois_landmarks_pitched"],
		exclude: ["in", ["get", "kind"], ["literal", ["aboriginal_lands", "indigenous_land", "military", "naval_base"]]],
	},
]

const FILTER_BOUND_LEAVES = new Set(LAYER_FILTER_BINDINGS.flatMap((binding) => binding.layerLeaves))

/**
 * Returns whether a layer ID participates in dynamic toggle-driven label filtering.
 */
export function hasToggleFilterBinding(layerID: string): boolean {
	const leaf = layerID.slice(layerID.lastIndexOf("/") + 1)

	return FILTER_BOUND_LEAVES.has(leaf)
}

/**
 * Composes a layer's runtime filter from its style baseline filter and currently disabled switches.
 */
export function composeToggleLayerFilter(
	baseFilter: FilterSpecification | undefined,
	layerID: string,
	disabledToggleKeys: ReadonlySet<string>
): FilterSpecification | undefined {
	if (!disabledToggleKeys.size) return baseFilter

	const leaf = layerID.slice(layerID.lastIndexOf("/") + 1)

	if (!FILTER_BOUND_LEAVES.has(leaf)) return baseFilter

	const negations: ExpressionSpecification[] = []

	for (const binding of LAYER_FILTER_BINDINGS) {
		if (!disabledToggleKeys.has(binding.toggleKey)) continue

		if (!binding.layerLeaves.includes(leaf)) continue

		negations.push(["!", binding.exclude])
	}

	if (!negations.length) return baseFilter

	if (baseFilter) {
		return ["all", baseFilter as ExpressionSpecification, ...negations] as FilterSpecification
	}

	return (negations.length === 1 ? negations[0] : ["all", ...negations]) as FilterSpecification
}

/**
 * The switch a style layer belongs to.
 *
 * - `"canvas"` for a land, sea or background fill.
 *   A fill has no switch.
 * - `null` for a layer neither its metadata nor a pattern places.
 *   The panel can't list such a layer.
 */
export function resolveLayerToggle(layer: {
	id: string
	metadata?: unknown
}): LayerToggleDeclaration | "canvas" | null {
	const declared = readToggleDeclaration(layer.metadata)

	if (declared) return declared

	const leaf = layer.id.slice(layer.id.lastIndexOf("/") + 1)

	if (BASE_CANVAS_LAYER.test(leaf)) return "canvas"

	for (const group of LAYER_TOGGLE_GROUPS) {
		const toggle = group.toggles.find((candidate) => candidate.match?.test(leaf))

		if (toggle) return { ...toggle, group: group.key }
	}

	return null
}

function readToggleDeclaration(metadata: unknown): LayerToggleDeclaration | null {
	if (typeof metadata !== "object" || metadata === null) return null

	const declared = (metadata as Record<string, unknown>)[LAYER_TOGGLE_METADATA_KEY]

	if (typeof declared !== "object" || declared === null) return null

	const { key, label, group } = declared as Partial<LayerToggleDeclaration>

	return typeof key === "string" && typeof label === "string" && typeof group === "string"
		? (declared as LayerToggleDeclaration)
		: null
}
