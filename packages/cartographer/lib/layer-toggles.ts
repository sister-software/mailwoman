// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The switches a map's layer panel offers, grouped by what a reader looks for on the map.
 *
 *   A style layer reaches its switch in one of two ways:
 *   1. Static style layers declare their switch in `metadata` under {@linkcode LAYER_TOGGLE_METADATA_KEY}
 *      (and optional filter-binding groups under {@linkcode LAYER_FILTER_GROUP_METADATA_KEY}).
 *      Derived clones (`--bridge`, `--asphalt`, `--path`) preserve this metadata automatically.
 *   2. Custom WebGL2 and runtime-cloned layers added outside the composed style fall back to the
 *      runtime-only patterns in {@linkcode LAYER_TOGGLE_GROUPS} and {@linkcode BASE_CANVAS_LAYER}.
 */

import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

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
	 * Fallback pattern matching custom or runtime-added layer IDs that declare no style metadata.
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
 * The layer metadata key under which a composed layer states its switch
 * (as a {@linkcode LayerToggleDeclaration} or `"canvas"`).
 */
export const LAYER_TOGGLE_METADATA_KEY = "mailwoman:toggle"

/**
 * The layer metadata key under which a shared symbol layer declares its toggle filter-binding groups.
 */
export const LAYER_FILTER_GROUP_METADATA_KEY = "mailwoman:filter-group"

/**
 * Canonical filter-binding group names shared between basemap symbol layers and toggle exclusions.
 */
export type LayerFilterGroup =
	| "major-road-labels"
	| "minor-road-labels"
	| "oneway-arrows"
	| "poi-labels"
	| "poi-landmarks"

/**
 * A switch stated in a layer's metadata, with the group it belongs to.
 */
export interface LayerToggleDeclaration extends LayerToggle {
	group: string
}

/**
 * Minimal layer shape inspected by {@linkcode resolveLayerToggle},
 * {@linkcode hasToggleFilterBinding}, and {@linkcode composeToggleLayerFilter}.
 */
export interface ToggleableLayerLike {
	readonly id: string
	readonly metadata?: unknown
}

/**
 * Fallback pattern for custom runtime canvas layers (which store no serialized style metadata).
 */
const BASE_CANVAS_LAYER = /^(?:horizon-haze|globe-atmosphere)$/

/**
 * The panel's groups and built-in switches, in the order the panel lists them: names over
 * the map first, then borders, transport, built form, the ground, and the data overlays.
 *
 * `match` patterns cover only custom WebGL2 and runtime-cloned layers added outside the composed style.
 * All static style layers declare their switch via {@linkcode LAYER_TOGGLE_METADATA_KEY}.
 */
export const LAYER_TOGGLE_GROUPS = [
	{
		key: "places",
		label: "Places & labels",
		toggles: [
			{ key: "countries", label: "Countries" },
			{ key: "regions", label: "Regions" },
			{ key: "cities", label: "Cities & towns" },
			{ key: "neighborhoods", label: "Neighborhoods" },
			{ key: "districts", label: "Districts & wards" },
			{ key: "pois", label: "Points of interest", match: /^pois(?:_dots|_landmarks)?_pitched$/ },
			{ key: "house-numbers", label: "House numbers", match: /^address_label_pitched$/ },
			{ key: "road-names", label: "Road names & shields" },
			{ key: "water-names", label: "Ocean, bay & island names" },
		],
	},
	{
		key: "borders",
		label: "Borders",
		toggles: [
			{ key: "national-borders", label: "Countries & disputed" },
			{ key: "region-borders", label: "States & regions" },
			{ key: "county-borders", label: "Counties & districts" },
			{ key: "district-borders", label: "Districts & wards" },
			{ key: "municipal-borders", label: "Municipal & local", groupDefault: false },
			{ key: "protected-borders", label: "Parks, reserves & indigenous" },
		],
	},
	{
		key: "transport",
		label: "Roads & transit",
		toggles: [
			{ key: "highways", label: "Motorways & highways" },
			{ key: "roads", label: "Major & local roads", match: /^intersection-(?:sidewalk|curb)-fillets$/ },
			{ key: "paths-trails", label: "Paths & trails", match: /^vector-stair-treads$/ },
			{ key: "railways", label: "Railways" },
			{ key: "underground-rail", label: "Underground rail & subways", groupDefault: false },
			{ key: "ferries", label: "Ferries" },
			{ key: "airports", label: "Airports" },
			{ key: "one-way", label: "One-way arrows" },
			{
				key: "street-detail",
				label: "Street detail",
				match: /^vector-(?:crosswalks|lane-dividers|bike-lanes)(?:--bridge)?$/,
			},
			{ key: "street-furniture", label: "Street furniture", match: /^street-furniture$/ },
			{ key: "utilities", label: "Power lines & pipelines", match: /^overhead-power-lines$/ },
		],
	},
	{
		key: "built",
		label: "Buildings & trees",
		toggles: [
			{ key: "building-footprints", label: "2D building footprints" },
			{
				key: "buildings-3d",
				label: "3D buildings & landmarks",
				match: /^(?:compact-buildings|compact-bridges|earth-landmarks|vector-buildings|city-models)$/,
			},
			{ key: "building-textures", label: "Building textures", match: /^building-textures$/ },
			{ key: "trees", label: "Trees", match: /^instanced-trees$/ },
		],
	},
	{
		key: "ground",
		label: "Land, water & terrain",
		toggles: [
			{ key: "biome-texture", label: "Biome texture" },
			{ key: "land-use", label: "Land use & parks" },
			{ key: "inland-water", label: "Rivers & lakes" },
			{ key: "ocean-depth", label: "Ocean depth" },
			{ key: "relief", label: "Relief shading" },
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
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "coverage-retrieval",
				label: "Coverage · retrieval only",
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-parser-familiarity",
				label: "Jurisdictions · parser familiarity",
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-support-target",
				label: "Jurisdictions · tested to",
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-draws",
				label: "Jurisdictions · training draws",
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-sources",
				label: "Jurisdictions · eligible sources",
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-address-system",
				label: "Jurisdictions · address system",
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-shapes",
				label: "Jurisdictions · address shapes",
				exclusive: "coverage-analysis",
				groupDefault: false,
			},
			{
				key: "jurisdiction-borders",
				label: "Jurisdictions · borders",
				groupDefault: false,
			},
		],
	},
] as const satisfies readonly LayerToggleGroup[]

/**
 * Union of every built-in switch key declared in {@linkcode LAYER_TOGGLE_GROUPS}.
 */
export type BuiltinLayerToggleKey = (typeof LAYER_TOGGLE_GROUPS)[number]["toggles"][number]["key"]

const BUILTIN_TOGGLE_BY_KEY = new Map<BuiltinLayerToggleKey, LayerToggleDeclaration>(
	LAYER_TOGGLE_GROUPS.flatMap((group) =>
		group.toggles.map((toggle): [BuiltinLayerToggleKey, LayerToggleDeclaration] => [
			toggle.key,
			{
				key: toggle.key,
				label: toggle.label,
				group: group.key,
				...("exclusive" in toggle && toggle.exclusive ? { exclusive: toggle.exclusive } : {}),
				...("groupDefault" in toggle && toggle.groupDefault === false ? { groupDefault: false } : {}),
			},
		])
	)
)

/**
 * Stamps `metadata["mailwoman:toggle"]` (and optional `metadata["mailwoman:filter-group"]`) on
 * a style layer at definition time so derived clones inherit toggle ownership automatically.
 */
export function withLayerToggle<T extends LayerSpecification>(
	layer: T,
	toggle: BuiltinLayerToggleKey | "canvas",
	filterGroups?: readonly LayerFilterGroup[]
): T {
	const existing =
		layer.metadata && typeof layer.metadata === "object" && !Array.isArray(layer.metadata)
			? (layer.metadata as Record<string, unknown>)
			: {}

	const toggleValue: LayerToggleDeclaration | "canvas" =
		toggle === "canvas" ? "canvas" : BUILTIN_TOGGLE_BY_KEY.get(toggle)!

	return {
		...layer,
		metadata: {
			...existing,
			[LAYER_TOGGLE_METADATA_KEY]: toggleValue,
			...(filterGroups?.length ? { [LAYER_FILTER_GROUP_METADATA_KEY]: [...filterGroups] } : {}),
		},
	}
}

/**
 * Stamps `metadata["mailwoman:toggle"]` (and optional `metadata["mailwoman:filter-group"]`)
 * on every layer in `layers`.
 */
export function withLayersToggle<T extends LayerSpecification>(
	layers: readonly T[],
	toggle: BuiltinLayerToggleKey | "canvas",
	filterGroups?: readonly LayerFilterGroup[]
): T[] {
	return layers.map((layer) => withLayerToggle(layer, toggle, filterGroups))
}

/**
 * One rule binding a feature switch to a feature subset inside shared symbol layers.
 *
 * When `toggleKey` is off, `map.setFilter` excludes matching features while keeping
 * `symbol-sort-key` priority intact without splitting symbol layers.
 */
interface LayerFilterBinding {
	readonly toggleKey: BuiltinLayerToggleKey
	readonly groups: readonly LayerFilterGroup[]
	readonly exclude: ExpressionSpecification
}

/**
 * Fallback filter-group assignments for runtime-cloned pitched POI layers that may be passed by ID only.
 */
const RUNTIME_FILTER_GROUPS_BY_LEAF: ReadonlyMap<string, readonly LayerFilterGroup[]> = new Map([
	["pois_dots_pitched", ["poi-labels"]],
	["pois_pitched", ["poi-labels"]],
	["pois_landmarks_pitched", ["poi-labels", "poi-landmarks"]],
])

/**
 * Filter bindings that hide feature-specific labels when their parent feature switch turns off.
 */
const LAYER_FILTER_BINDINGS: readonly LayerFilterBinding[] = [
	{
		toggleKey: "highways",
		groups: ["major-road-labels", "oneway-arrows"],
		exclude: ["==", ["get", "kind"], "highway"],
	},
	{
		toggleKey: "roads",
		groups: ["major-road-labels"],
		exclude: ["==", ["get", "kind"], "major_road"],
	},
	{
		toggleKey: "roads",
		groups: ["minor-road-labels"],
		exclude: ["==", ["get", "kind"], "minor_road"],
	},
	{
		toggleKey: "roads",
		groups: ["oneway-arrows"],
		exclude: ["in", ["get", "kind"], ["literal", ["major_road", "minor_road"]]],
	},
	{
		toggleKey: "paths-trails",
		groups: ["minor-road-labels"],
		exclude: ["in", ["get", "kind"], ["literal", ["other", "path"]]],
	},
	{
		toggleKey: "paths-trails",
		groups: ["poi-labels"],
		exclude: [
			"in",
			["get", "kind"],
			["literal", ["trailhead", "alpine_hut", "wilderness_hut", "shelter", "aerialway_station", "winter_sports"]],
		],
	},
	{
		toggleKey: "railways",
		groups: ["poi-labels"],
		exclude: ["in", ["get", "kind"], ["literal", ["station", "tram_stop", "halt", "subway_entrance"]]],
	},
	{
		toggleKey: "ferries",
		groups: ["poi-labels"],
		exclude: ["==", ["get", "kind"], "ferry_terminal"],
	},
	{
		toggleKey: "airports",
		groups: ["poi-labels"],
		exclude: ["in", ["get", "kind"], ["literal", ["aerodrome", "heliport", "terminal", "airfield"]]],
	},
	{
		toggleKey: "land-use",
		groups: ["poi-labels"],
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
		groups: ["poi-labels"],
		exclude: [
			"in",
			["get", "kind"],
			["literal", ["waterfall", "dam", "spring", "hot_spring", "geyser", "marina", "slipway"]],
		],
	},
	{
		toggleKey: "relief",
		groups: ["poi-labels"],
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
		groups: ["poi-landmarks"],
		exclude: ["in", ["get", "kind"], ["literal", ["aboriginal_lands", "indigenous_land", "military", "naval_base"]]],
	},
]

function readFilterGroups(layer: string | ToggleableLayerLike): readonly LayerFilterGroup[] {
	if (
		typeof layer !== "string" &&
		layer.metadata &&
		typeof layer.metadata === "object" &&
		!Array.isArray(layer.metadata)
	) {
		const declared = (layer.metadata as Record<string, unknown>)[LAYER_FILTER_GROUP_METADATA_KEY]

		if (Array.isArray(declared) && declared.length) {
			return declared.filter((entry): entry is LayerFilterGroup => typeof entry === "string")
		}
	}

	const id = typeof layer === "string" ? layer : layer.id
	const leaf = id.slice(id.lastIndexOf("/") + 1)

	return RUNTIME_FILTER_GROUPS_BY_LEAF.get(leaf) ?? []
}

/**
 * Returns whether a layer participates in dynamic toggle-driven label filtering.
 */
export function hasToggleFilterBinding(layer: string | ToggleableLayerLike): boolean {
	return readFilterGroups(layer).length > 0
}

/**
 * Composes a layer's runtime filter from its style baseline filter and currently disabled switches.
 */
export function composeToggleLayerFilter(
	baseFilter: FilterSpecification | undefined,
	layer: string | ToggleableLayerLike,
	disabledToggleKeys: ReadonlySet<string>
): FilterSpecification | undefined {
	if (!disabledToggleKeys.size) return baseFilter

	const groups = readFilterGroups(layer)

	if (!groups.length) return baseFilter

	const groupSet = new Set<LayerFilterGroup>(groups)
	const negations: ExpressionSpecification[] = []

	for (const binding of LAYER_FILTER_BINDINGS) {
		if (!disabledToggleKeys.has(binding.toggleKey)) continue

		if (!binding.groups.some((group) => groupSet.has(group))) continue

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
 * - `null` for a layer neither its metadata nor a runtime fallback pattern places.
 *   The panel can't list such a layer.
 */
export function resolveLayerToggle(layer: ToggleableLayerLike): LayerToggleDeclaration | "canvas" | null {
	const declared = readToggleDeclaration(layer.metadata)

	if (declared) return declared

	const leaf = layer.id.slice(layer.id.lastIndexOf("/") + 1)

	if (BASE_CANVAS_LAYER.test(leaf)) return "canvas"

	for (const group of LAYER_TOGGLE_GROUPS) {
		const toggle = group.toggles.find((candidate) => "match" in candidate && candidate.match?.test(leaf))

		if (toggle) return { ...toggle, group: group.key }
	}

	return null
}

function readToggleDeclaration(metadata: unknown): LayerToggleDeclaration | "canvas" | null {
	if (typeof metadata !== "object" || metadata === null) return null

	const declared = (metadata as Record<string, unknown>)[LAYER_TOGGLE_METADATA_KEY]

	if (declared === "canvas") return "canvas"

	if (typeof declared !== "object" || declared === null) return null

	const { key, label, group } = declared as Partial<LayerToggleDeclaration>

	return typeof key === "string" && typeof label === "string" && typeof group === "string"
		? (declared as LayerToggleDeclaration)
		: null
}
