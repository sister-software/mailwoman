// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type Feature, featureFilter, type FilterSpecification } from "@maplibre/maplibre-gl-style-spec"
import { describe, expect, test } from "vitest"

import { composeEarthStyle } from "#base/composition"
import { BaseLayers } from "#base/layers"
import { MailwomanBaseTileSetID, MailwomanLandTextureTileSetID } from "#base/theme"
import { UnderseaLabelLayers } from "#base/undersea"
import { CoverageLayers } from "#coverage"
import { gazetteerOverlayLayers, gazetteerPostcodeLayers } from "#gazetteer-overlay"
import { JurisdictionLayers } from "#jurisdictions"
import {
	composeToggleLayerFilter,
	hasToggleFilterBinding,
	LAYER_TOGGLE_GROUPS,
	LAYER_TOGGLE_METADATA_KEY,
	type LayerToggle,
	resolveLayerToggle,
} from "#layer-toggles"

/**
 * The custom and runtime layers Earth adds outside the composed style.
 */
const RUNTIME_LAYER_IDS = [
	"mw-graticule-line",
	"compact-buildings",
	"compact-bridges",
	"earth-landmarks",
	"vector-buildings",
	"city-models",
	"building-textures",
	"instanced-trees",
	"vector-crosswalks",
	"vector-crosswalks--bridge",
	"vector-lane-dividers",
	"vector-lane-dividers--bridge",
	"vector-bike-lanes",
	"vector-bike-lanes--bridge",
	"vector-stair-treads",
	"street-furniture",
	"overhead-power-lines",
	"intersection-sidewalk-fillets",
	"intersection-curb-fillets",
	"horizon-haze",
	"globe-atmosphere",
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

const composedEarth = composeEarthStyle({
	sources: {
		[MailwomanBaseTileSetID]: { type: "vector", tiles: ["https://example.com/{z}/{x}/{y}.mvt"] },
		[MailwomanLandTextureTileSetID]: { type: "raster", tiles: ["https://example.com/{z}/{x}/{y}.png"], tileSize: 256 },
	},
	slots: { "undersea-labels": UnderseaLabelLayers },
})

const overlay = gazetteerOverlayLayers("page-overlay", OVERLAY_SOURCE_LAYERS, composedEarth.layers)
const postcodes = gazetteerPostcodeLayers("page-overlay-postcodes", OVERLAY_SOURCE_LAYERS)

const staticStyleLayers = [...composedEarth.layers, ...CoverageLayers, ...JurisdictionLayers, ...overlay, ...postcodes]
const runtimeLayers = RUNTIME_LAYER_IDS.map((id) => ({ id }))

describe("layer toggles", () => {
	test("every static style layer declares metadata[mailwoman:toggle] directly", () => {
		const missingMetadata = staticStyleLayers
			.filter((layer) => {
				const metadata = "metadata" in layer ? (layer.metadata as Record<string, unknown> | undefined) : undefined

				return metadata?.[LAYER_TOGGLE_METADATA_KEY] == null
			})
			.map((layer) => layer.id)

		expect(missingMetadata).toEqual([])
	})

	test("every layer Earth draws (including post-asphalt overlays and path clones) has a switch or is a canvas fill", () => {
		const unplaced = [...staticStyleLayers, ...runtimeLayers]
			.filter((layer) => resolveLayerToggle(layer) === null)
			.map((layer) => layer.id)

		expect(unplaced).toEqual([])
	})

	test("each runtime-only fallback layer matches at most one fallback switch pattern", () => {
		const ambiguous = runtimeLayers.flatMap((layer) => {
			const leaf = layer.id.slice(layer.id.lastIndexOf("/") + 1)

			if (resolveLayerToggle(layer) === "canvas") return []

			const matches = LAYER_TOGGLE_GROUPS.flatMap((group): readonly LayerToggle[] => group.toggles).filter((toggle) =>
				toggle.match?.test(leaf)
			)

			return matches.length === 1 ? [] : [`${layer.id}: ${matches.map((toggle) => toggle.key).join(", ") || "none"}`]
		})

		expect(ambiguous).toEqual([])
	})

	test("overlay labels stack in the basemap's order, so larger places are placed first", () => {
		const stackOf = (layers: readonly { id: string }[], ids: readonly string[]) =>
			ids.map((id) => layers.findIndex((layer) => layer.id === id))

		const basemap = stackOf(
			composedEarth.layers,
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

		const unwrap = (value: unknown): unknown =>
			Array.isArray(value)
				? value[0] === "coalesce" && Array.isArray(value[1]) && value[1][0] === "get"
					? value[1]
					: value.map(unwrap)
				: value

		expect(unwrap(localities.layout?.["text-size"])).toEqual(basemap.layout?.["text-size"])
		expect(unwrap(localities.layout?.["text-font"])).toEqual(basemap.layout?.["text-font"])
	})

	test("resolves metadata-owned basemap switches, asphalt/path clones, runtime fallbacks, and filter bindings", () => {
		const layerByID = (id: string) => {
			const found = composedEarth.layers.find((entry) => entry.id === id)
			expect(found, `expected composed Earth layer ${id}`).toBeDefined()

			return found!
		}

		expect(resolveLayerToggle(layerByID("buildings"))).toMatchObject({ key: "building-footprints" })
		expect(resolveLayerToggle(layerByID("basemap-buildings-outline"))).toMatchObject({ key: "building-footprints" })
		expect(resolveLayerToggle(layerByID("buildings/buildings-extruded"))).toMatchObject({ key: "buildings-3d" })
		expect(resolveLayerToggle(layerByID("roads_rail"))).toMatchObject({ key: "railways", group: "transport" })
		expect(resolveLayerToggle(layerByID("roads_bridges_rail"))).toMatchObject({ key: "railways", group: "transport" })

		expect(resolveLayerToggle(layerByID("roads_rail_tunnel"))).toMatchObject({
			key: "underground-rail",
			group: "transport",
			groupDefault: false,
		})

		expect(resolveLayerToggle(layerByID("roads_labels_trails"))).toMatchObject({ key: "paths-trails" })
		expect(resolveLayerToggle(layerByID("roads_labels_minor--path"))).toMatchObject({ key: "road-names" })
		expect(resolveLayerToggle(layerByID("roads_labels_minor--bridge--path"))).toMatchObject({ key: "road-names" })
		expect(resolveLayerToggle(layerByID("roads_minor--asphalt"))).toMatchObject({ key: "roads" })
		expect(resolveLayerToggle(layerByID("water_label_lakes"))).toMatchObject({ key: "inland-water" })
		expect(resolveLayerToggle(layerByID("water_waterway_label"))).toMatchObject({ key: "inland-water" })

		expect(resolveLayerToggle(layerByID("districts_boundary"))).toMatchObject({
			key: "district-borders",
			group: "borders",
		})

		expect(resolveLayerToggle(layerByID("districts_label"))).toMatchObject({ key: "districts", group: "places" })
		expect(resolveLayerToggle(layerByID("pois_street_furniture"))).toMatchObject({ key: "street-furniture" })
		expect(resolveLayerToggle(layerByID("pois_dots"))).toMatchObject({ key: "pois", group: "places" })
		expect(hasToggleFilterBinding(layerByID("pois_dots"))).toBe(true)

		// Runtime-only fallback matching for custom WebGL2 and pitched symbol layers.
		expect(resolveLayerToggle({ id: "compact-buildings" })).toMatchObject({ key: "buildings-3d" })
		expect(resolveLayerToggle({ id: "street-furniture" })).toMatchObject({ key: "street-furniture" })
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

		// A disabled `paths-trails` switch suppresses path labels in both `roads_labels_minor`
		// and `roads_labels_minor--path` while keeping local street labels visible.
		const minorLabels = layerByID("roads_labels_minor")
		const minorBaseFilter = "filter" in minorLabels ? minorLabels.filter : undefined
		expect(hasToggleFilterBinding(minorLabels)).toBe(true)

		const withoutPaths = composeToggleLayerFilter(minorBaseFilter, minorLabels, new Set(["paths-trails"]))
		expect(evaluate(withoutPaths, { kind: "path", kind_detail: "cycleway" })).toBe(false)
		expect(evaluate(withoutPaths, { kind: "minor_road" })).toBe(true)

		const minorPathLabels = layerByID("roads_labels_minor--path")
		const minorPathBaseFilter = "filter" in minorPathLabels ? minorPathLabels.filter : undefined
		expect(hasToggleFilterBinding(minorPathLabels)).toBe(true)

		const withoutPathClones = composeToggleLayerFilter(minorPathBaseFilter, minorPathLabels, new Set(["paths-trails"]))
		expect(evaluate(withoutPathClones, { kind: "path", kind_detail: "cycleway" })).toBe(false)

		// A disabled `highways` switch suppresses highway shields and labels while keeping major road shields visible.
		const shields = layerByID("roads_shields")
		const shieldsBaseFilter = "filter" in shields ? shields.filter : undefined
		const withoutHighways = composeToggleLayerFilter(shieldsBaseFilter, shields, new Set(["highways"]))
		expect(evaluate(withoutHighways, { kind: "highway", shield_text: "I-90" })).toBe(false)
		expect(evaluate(withoutHighways, { kind: "major_road", shield_text: "504" })).toBe(true)

		// A disabled `airports` switch suppresses aerodrome POIs while keeping museum POIs visible.
		const landmarks = layerByID("pois_landmarks")
		const landmarksBaseFilter = "filter" in landmarks ? landmarks.filter : undefined
		const withoutAirports = composeToggleLayerFilter(landmarksBaseFilter, landmarks, new Set(["airports"]))
		expect(evaluate(withoutAirports, { kind: "aerodrome", name: "JFK", min_zoom: 10 })).toBe(false)
		expect(evaluate(withoutAirports, { kind: "museum", name: "Louvre", min_zoom: 12 })).toBe(true)
	})
})
