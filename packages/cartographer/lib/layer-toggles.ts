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
const BASE_CANVAS_LAYER = /^(?:background|earth|land-underlay|ocean-fill)$/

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
			{ key: "districts", label: "Districts & wards", match: /^districts_(?:boundary|label)$/ },
			{ key: "pois", label: "Points of interest", match: /^pois(?:_landmarks|_street_furniture)?$/ },
			{ key: "house-numbers", label: "House numbers", match: /^address_label$/ },
			{
				key: "road-names",
				label: "Road names & shields",
				match: /^roads_(?:labels_(?:minor|major|trails)|shields)(?:--bridge)?$/,
			},
			{
				key: "water-names",
				label: "Water & island names",
				match:
					/^(?:water_label_(?:ocean|coastal|lakes)|water_waterway_label|earth_label_islands|undersea-(?:line|point)-labels)$/,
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
				match: /^roads_(?:(?:tunnels|bridges)_)?(?:major|minor)/,
			},
			{
				key: "paths-trails",
				label: "Paths & trails",
				match: /^roads_(?:(?:tunnels|bridges)_)?(?:other|trails|piste|aerialway)/,
			},
			{ key: "railways", label: "Railways", match: /^roads_(?:rail|bridges_rail)/ },
			{ key: "ferries", label: "Ferries", match: /^(?:ferry(?:-dashes)?|roads_labels_ferry)$/ },
			{ key: "airports", label: "Airports", match: /^(?:roads_(?:runway|taxiway)|landuse_(?:runway|aerodrome))$/ },
			{ key: "one-way", label: "One-way arrows", match: /^(?:roads_oneway|oneway-arrows(?:--bridge)?)$/ },
			{
				key: "street-detail",
				label: "Street detail",
				match:
					/^(?:(?:crosswalks|vector-crosswalks|vector-lane-dividers|bike-(?:greenways|lanes(?:-buffer|-painted)?(?:--[a-z]+)?)|lane-dividers-(?:center|left|right))(?:--bridge)?|infrastructure-(?:areas|embankments|hedges|walls|kerbs|street-marks))$/,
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
				key: "buildings",
				label: "Buildings",
				match:
					/^(?:buildings|buildings-extruded|basemap-buildings-outline|compact-buildings|vector-buildings|city-models)$/,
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
					/^(?:landcover(?:_nature_detail)?|landuse_(?:commercial_area|park|natural_surface|tidal_flat|guide_map|urban_green|hospital|industrial|school|beach|zoo|pedestrian|pier)|roads_pier)$/,
			},
			{
				key: "inland-water",
				label: "Rivers & lakes",
				match: /^(?:water|water_(?:stream|river)(?:_intermittent)?|water_(?:canal|weir_rapids)|water-outline)$/,
			},
			{ key: "ocean-depth", label: "Ocean depth", match: /^ocean-(?:depth|coast-glow|isobaths|isobath-labels)$/ },
			{ key: "relief", label: "Relief shading", match: /^(?:hills(?:-slope)?|earth_(?:cliffs|labels_cliff))$/ },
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
