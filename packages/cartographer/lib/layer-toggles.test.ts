// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type Feature, featureFilter, type FilterSpecification } from "@maplibre/maplibre-gl-style-spec"
import { describe, expect, test } from "vitest"

import { BaseLayers } from "#base/layers"
import { UnderseaLabelLayers } from "#base/undersea"
import { CoverageLayers } from "#coverage"
import { gazetteerOverlayLayers, gazetteerPostcodeLayers } from "#gazetteer-overlay"
import { JurisdictionLayers } from "#jurisdictions"
import {
	composeToggleLayerFilter,
	hasToggleFilterBinding,
	LAYER_TOGGLE_GROUPS,
	resolveLayerToggle,
} from "#layer-toggles"

/**
 * The custom and runtime layers Earth adds outside the composed style.
 */
const RUNTIME_LAYER_IDS = [
	"mw-graticule-line",
	"compact-buildings",
	"vector-buildings",
	"city-models",
	"building-textures",
	"instanced-trees",
	"vector-crosswalks",
	"vector-crosswalks--bridge",
	"vector-lane-dividers",
	"vector-lane-dividers--bridge",
	"street-furniture",
	"intersection-sidewalk-fillets",
	"intersection-curb-fillets",
	"horizon-haze",
	"pois_dots_pitched",
	"pois_pitched",
	"pois_landmarks_pitched",
	"address_label_pitched",
]

/**
 * Every source layer `hrt overlay` writes, across the place and postcode tile sets.
 */
const OVERLAY_SOURCE_LAYERS = new Set(["boundaries", "points", "extents", "postcode_boundaries", "postcode_points"])

/**
 * The overlay switches paired with a basemap place layer, with that layer.
 */
const PAIRED_LABELS = [
	["countries", "places_country"],
	["regions", "places_region"],
	["localities", "places_locality"],
	["neighborhoods", "places_subplace"],
] as const

const overlay = gazetteerOverlayLayers("page-overlay", OVERLAY_SOURCE_LAYERS, BaseLayers)
const postcodes = gazetteerPostcodeLayers("page-overlay-postcodes", OVERLAY_SOURCE_LAYERS)

const styleLayers = [
	...BaseLayers,
	...UnderseaLabelLayers,
	...CoverageLayers,
	...JurisdictionLayers,
	...RUNTIME_LAYER_IDS.map((id) => ({ id })),
]

describe("layer toggles", () => {
	test("every layer Earth draws has a switch or is a canvas fill", () => {
		const unplaced = [...styleLayers, ...overlay, ...postcodes]
			.filter((layer) => resolveLayerToggle(layer) === null)
			.map((layer) => layer.id)

		expect(unplaced).toEqual([])
	})

	test("each basemap layer matches exactly one switch pattern", () => {
		const ambiguous = styleLayers.flatMap((layer) => {
			const leaf = layer.id.slice(layer.id.lastIndexOf("/") + 1)

			if (resolveLayerToggle(layer) === "canvas") return []

			const matches = LAYER_TOGGLE_GROUPS.flatMap((group) => group.toggles).filter((toggle) => toggle.match?.test(leaf))

			return matches.length === 1 ? [] : [`${layer.id}: ${matches.map((toggle) => toggle.key).join(", ") || "none"}`]
		})

		expect(ambiguous).toEqual([])
	})

	test("overlay labels stack in the basemap's order, so larger places are placed first", () => {
		const stackOf = (layers: readonly { id: string }[], ids: readonly string[]) =>
			ids.map((id) => layers.findIndex((layer) => layer.id === id))

		const basemap = stackOf(
			BaseLayers,
			PAIRED_LABELS.map(([, basemapLayer]) => basemapLayer)
		)

		const copies = stackOf(
			overlay,
			PAIRED_LABELS.map(([key]) => `page-overlay-${key}-labels`)
		)

		const rankOf = (positions: number[]) =>
			positions.map((position) => positions.toSorted((a, b) => a - b).indexOf(position))

		expect(copies).not.toContain(-1)
		expect(rankOf(copies)).toEqual(rankOf(basemap))
	})

	test("each Who's On First record draws under one switch: by placetype when candidate.db takes it, by status when not", () => {
		const evaluate = (filter: FilterSpecification, properties: Feature["properties"]) => {
			const { filter: matches } = featureFilter(filter, "filter")
			const feature: Feature = { type: "Point", properties }

			return matches({ zoom: 10 }, feature)
		}

		const records = [
			{ placetype: "locality", is_current: true, is_deprecated: false, is_superseded: false },
			{ placetype: "locality", is_deprecated: false, is_superseded: false },
			{ placetype: "locality", is_current: false, is_deprecated: false, is_superseded: false },
			{ placetype: "locality", is_current: true, is_deprecated: false, is_superseded: true },
			{ placetype: "locality", is_current: false, is_deprecated: true, is_superseded: false },
			{ placetype: "county", is_current: true, is_deprecated: false, is_superseded: false, is_ceased: true },
		]

		const labels = overlay.filter((layer) => layer.type === "symbol")

		const matches = records.map((properties) =>
			labels
				.filter((layer) => "filter" in layer && layer.filter != null && evaluate(layer.filter, properties))
				.map((layer) => layer.id)
				.join(",")
		)

		expect(matches).toEqual([
			"page-overlay-localities-labels",
			"page-overlay-localities-labels",
			"page-overlay-former-labels",
			"page-overlay-localities-labels",
			"page-overlay-deprecated-labels",
			"page-overlay-counties-labels",
		])
	})

	test("each overlay label copies the basemap layer it replaces", () => {
		const localities = overlay.find((layer) => layer.id === "page-overlay-localities-labels")
		const basemap = BaseLayers.find((layer) => layer.id === "places_locality")

		expect(localities?.type).toBe("symbol")
		expect(basemap?.type).toBe("symbol")

		if (localities?.type !== "symbol" || basemap?.type !== "symbol") return

		// The copy reads a missing field through `["coalesce", read, fallback]`;
		// without those wrappers it is the basemap's.
		const unwrap = (value: unknown): unknown =>
			Array.isArray(value)
				? value[0] === "coalesce" && Array.isArray(value[1]) && value[1][0] === "get"
					? value[1]
					: value.map(unwrap)
				: value

		expect(unwrap(localities.layout?.["text-size"])).toEqual(basemap.layout?.["text-size"])
		expect(unwrap(localities.layout?.["text-font"])).toEqual(basemap.layout?.["text-font"])
	})

	test("splits 2D building footprints from 3D buildings and binds feature labels to parent toggles", () => {
		expect(resolveLayerToggle({ id: "buildings" })).toMatchObject({ key: "building-footprints" })
		expect(resolveLayerToggle({ id: "basemap-buildings-outline" })).toMatchObject({ key: "building-footprints" })
		expect(resolveLayerToggle({ id: "buildings-extruded" })).toMatchObject({ key: "buildings-3d" })
		expect(resolveLayerToggle({ id: "compact-buildings" })).toMatchObject({ key: "buildings-3d" })
		expect(resolveLayerToggle({ id: "roads_rail" })).toMatchObject({ key: "railways", group: "transport" })
		expect(resolveLayerToggle({ id: "roads_bridges_rail" })).toMatchObject({ key: "railways", group: "transport" })

		expect(resolveLayerToggle({ id: "roads_rail_tunnel" })).toMatchObject({
			key: "underground-rail",
			group: "transport",
			groupDefault: false,
		})

		expect(resolveLayerToggle({ id: "roads_labels_trails" })).toMatchObject({ key: "paths-trails" })
		expect(resolveLayerToggle({ id: "water_label_lakes" })).toMatchObject({ key: "inland-water" })
		expect(resolveLayerToggle({ id: "water_waterway_label" })).toMatchObject({ key: "inland-water" })

		expect(resolveLayerToggle({ id: "districts_boundary" })).toMatchObject({
			key: "district-borders",
			group: "borders",
		})

		expect(resolveLayerToggle({ id: "districts_label" })).toMatchObject({ key: "districts", group: "places" })
		expect(resolveLayerToggle({ id: "street-furniture" })).toMatchObject({ key: "street-furniture" })
		expect(resolveLayerToggle({ id: "pois_street_furniture" })).toMatchObject({ key: "street-furniture" })
		expect(resolveLayerToggle({ id: "pois_dots" })).toMatchObject({ key: "pois", group: "places" })
		expect(hasToggleFilterBinding("pois_dots")).toBe(true)
		expect(resolveLayerToggle({ id: "pois_pitched" })).toMatchObject({ key: "pois", group: "places" })
		expect(resolveLayerToggle({ id: "pois_dots_pitched" })).toMatchObject({ key: "pois", group: "places" })
		expect(resolveLayerToggle({ id: "pois_landmarks_pitched" })).toMatchObject({ key: "pois", group: "places" })

		expect(resolveLayerToggle({ id: "address_label_pitched" })).toMatchObject({
			key: "house-numbers",
			group: "places",
		})

		expect(hasToggleFilterBinding("pois_pitched")).toBe(true)

		const evaluate = (filter: FilterSpecification | undefined, properties: Feature["properties"]) => {
			if (!filter) return true

			const { filter: matches } = featureFilter(filter, "filter")

			return matches({ zoom: 16 }, { type: "Point", properties })
		}

		// A disabled `paths-trails` switch suppresses path labels in `roads_labels_minor`
		// while keeping local street labels visible.
		const minorLabels = BaseLayers.find((layer) => layer.id === "roads_labels_minor")
		const minorBaseFilter = minorLabels && "filter" in minorLabels ? minorLabels.filter : undefined
		expect(hasToggleFilterBinding("roads_labels_minor")).toBe(true)

		const withoutPaths = composeToggleLayerFilter(minorBaseFilter, "roads_labels_minor", new Set(["paths-trails"]))
		expect(evaluate(withoutPaths, { kind: "path", kind_detail: "cycleway" })).toBe(false)
		expect(evaluate(withoutPaths, { kind: "minor_road" })).toBe(true)

		// A disabled `highways` switch suppresses highway shields and labels while keeping major road shields visible.
		const shields = BaseLayers.find((layer) => layer.id === "roads_shields")
		const shieldsBaseFilter = shields && "filter" in shields ? shields.filter : undefined
		const withoutHighways = composeToggleLayerFilter(shieldsBaseFilter, "roads_shields", new Set(["highways"]))
		expect(evaluate(withoutHighways, { kind: "highway", shield_text: "I-90" })).toBe(false)
		expect(evaluate(withoutHighways, { kind: "major_road", shield_text: "504" })).toBe(true)

		// A disabled `airports` switch suppresses aerodrome POIs while keeping museum POIs visible.
		const landmarks = BaseLayers.find((layer) => layer.id === "pois_landmarks")
		const landmarksBaseFilter = landmarks && "filter" in landmarks ? landmarks.filter : undefined
		const withoutAirports = composeToggleLayerFilter(landmarksBaseFilter, "pois_landmarks", new Set(["airports"]))
		expect(evaluate(withoutAirports, { kind: "aerodrome", name: "JFK", min_zoom: 10 })).toBe(false)
		expect(evaluate(withoutAirports, { kind: "museum", name: "Louvre", min_zoom: 12 })).toBe(true)
	})
})
