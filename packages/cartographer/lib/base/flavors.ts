// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Protomaps `Flavor` definitions for standalone basemaps (`createBasemapStyle` / `tile-worker`).
 *
 * Kept separate from `#base/theme` so `@mailwoman/earth` and `@mailwoman/cartographer/base`
 * bundle zero bytes of `@protomaps/basemaps`.
 */

import { type Flavor, namedFlavor } from "@protomaps/basemaps"

import { GuideMapPalette } from "#base/theme"
import { MAP_FONT_ITALIC, MAP_FONT_MEDIUM, MAP_FONT_REGULAR } from "#styles/fonts"

const lightFlavor = namedFlavor("light")
const darkFlavor = namedFlavor("dark")

/**
 * The Mailwoman theme for Protomaps via MapLibre, following the Japanese white guide map.
 *
 * Keys follow `@protomaps/basemaps@5.x` which targets the v4 tile schema
 * (`["==","kind","..."]` filters), matching the planet.v4 PMTiles on R2.
 */
export const MailwomanBaseFlavor: Flavor = {
	...lightFlavor,

	regular: MAP_FONT_REGULAR,
	bold: MAP_FONT_MEDIUM,
	italic: MAP_FONT_ITALIC,

	// #region Base
	background: "#2396de",
	earth: GuideMapPalette.ground,

	park_a: GuideMapPalette.lawn,
	park_b: GuideMapPalette.lawn,

	hospital: GuideMapPalette.paved,
	industrial: GuideMapPalette.railwayLand,
	school: GuideMapPalette.school,
	wood_a: GuideMapPalette.planted,
	wood_b: GuideMapPalette.planted,
	pedestrian: GuideMapPalette.paved,
	scrub_a: GuideMapPalette.lawn,
	scrub_b: GuideMapPalette.lawn,
	glacier: "#f4f7fb",
	sand: GuideMapPalette.sand,
	beach: GuideMapPalette.sand,
	aerodrome: GuideMapPalette.railwayLand,
	runway: GuideMapPalette.railwayLand,

	water: GuideMapPalette.water,

	pier: GuideMapPalette.railwayLand,
	zoo: GuideMapPalette.lawn,
	military: GuideMapPalette.railwayLand,

	// #endregion
	// #region Tunnel
	tunnel_other_casing: GuideMapPalette.roadEdge,
	tunnel_minor_casing: GuideMapPalette.roadEdge,
	tunnel_link_casing: GuideMapPalette.roadEdge,
	tunnel_major_casing: GuideMapPalette.roadEdge,
	tunnel_highway_casing: GuideMapPalette.roadEdge,
	tunnel_other: GuideMapPalette.road,
	tunnel_minor: GuideMapPalette.road,
	tunnel_link: GuideMapPalette.road,
	tunnel_major: GuideMapPalette.road,
	tunnel_highway: GuideMapPalette.road,

	// #endregion
	buildings: GuideMapPalette.building,

	// #region Casing
	minor_service_casing: GuideMapPalette.roadEdge,
	minor_casing: GuideMapPalette.roadEdge,
	link_casing: GuideMapPalette.roadEdge,
	major_casing_late: GuideMapPalette.classedRoadEdge,
	highway_casing_late: GuideMapPalette.roadEdge,
	other: GuideMapPalette.path,
	minor_service: GuideMapPalette.road,
	minor_a: GuideMapPalette.road,
	minor_b: GuideMapPalette.road,
	link: GuideMapPalette.nationalRoad,
	major_casing_early: "#d9c983",
	major: GuideMapPalette.prefecturalRoad,
	highway_casing_early: "#bf6c4e",
	highway: GuideMapPalette.expressway,

	// #endregion
	railway: GuideMapPalette.railway,
	boundaries: GuideMapPalette.boundaryLine,

	// #region Bridges
	bridges_other_casing: GuideMapPalette.roadEdge,
	bridges_minor_casing: GuideMapPalette.roadEdge,
	bridges_link_casing: GuideMapPalette.roadEdge,
	bridges_major_casing: GuideMapPalette.roadEdge,
	bridges_highway_casing: GuideMapPalette.roadEdge,
	bridges_other: GuideMapPalette.path,
	bridges_minor: GuideMapPalette.road,
	bridges_link: GuideMapPalette.nationalRoad,
	bridges_major: GuideMapPalette.prefecturalRoad,
	bridges_highway: GuideMapPalette.expressway,

	// #endregion

	roads_label_minor: "#444444",
	roads_label_minor_halo: "#ffffff",
	roads_label_major: "#333333",
	roads_label_major_halo: "#ffffff",

	ocean_label: "#124273",
	subplace_label: GuideMapPalette.district,
	subplace_label_halo: "#ffffff",

	city_label: GuideMapPalette.ink,
	city_label_halo: "#ffffff",

	state_label: GuideMapPalette.ink,
	state_label_halo: "#ffffff",
	country_label: "#333333",
	address_label: GuideMapPalette.houseNumber,
	address_label_halo: "#ffffff",

	pois: {
		blue: "#2f4f7a",
		green: "#3f6b2e",
		lapis: GuideMapPalette.stationName,
		pink: "#8a3f3a",
		red: "#8a3f3a",
		slategray: "#3a3a3a",
		tangerine: "#5e4128",
		turquoise: "#2f6a70",
	},

	landcover: {
		grassland: GuideMapPalette.lawn,
		barren: GuideMapPalette.ground,
		farmland: "#e6efc4",
		forest: GuideMapPalette.planted,
		glacier: "#f4f7fb",
		scrub: GuideMapPalette.lawn,
		urban_area: GuideMapPalette.ground,
	},
}

/**
 * The dark Mailwoman Protomaps theme for standalone dark basemaps.
 */
export const MailwomanDarkFlavor: Flavor = {
	...darkFlavor,

	regular: MAP_FONT_REGULAR,
	bold: MAP_FONT_MEDIUM,
	italic: MAP_FONT_ITALIC,

	// #region Base
	background: "hsl(0deg 10% 5%)",
	earth: "hsl(0deg 10% 5%)",

	park_a: "hsl(120deg 45.75% 1%)",
	park_b: "hsl(120deg 65.75% 10%)",

	hospital: "#252424",
	industrial: "#222222",
	school: "#262323",
	wood_a: "#202121",
	wood_b: "#202121",
	pedestrian: "#1e1e1e",
	scrub_a: "#222323",
	scrub_b: "#222323",
	glacier: "#1c1c1c",
	sand: "#212123",
	beach: "hsl(44.24deg 100% 20% / 0.1)",
	aerodrome: "#1e1e1e",
	runway: "#333333",

	water: "hsl(194deg 100% 10%)",

	pier: "#222222",
	zoo: "#222323",
	military: "#242323",

	// #endregion
	// #region Tunnel
	tunnel_other_casing: "#141414",
	tunnel_minor_casing: "#141414",
	tunnel_link_casing: "#141414",
	tunnel_major_casing: "#141414",
	tunnel_highway_casing: "#141414",
	tunnel_other: "#292929",
	tunnel_minor: "#292929",
	tunnel_link: "#292929",
	tunnel_major: "#292929",
	tunnel_highway: "#292929",

	// #endregion
	buildings: "#111111",

	// #region Casing
	minor_service_casing: "#1f1f1f",
	minor_casing: "#1f1f1f",
	link_casing: "#1f1f1f",
	major_casing_late: "#1f1f1f",
	highway_casing_late: "#1f1f1f",
	other: "#333333",
	minor_service: "#333333",
	minor_a: "#3d3d3d",
	minor_b: "#333333",
	link: "#3d3d3d",
	major_casing_early: "#1f1f1f",
	major: "#3d3d3d",
	highway_casing_early: "#1f1f1f",
	highway: "hsl(36deg 10% 50%)",

	// #endregion
	railway: "#000000",
	boundaries: "hsl(240deg 100% 90%)",

	// #region Bridges
	bridges_other_casing: "#2b2b2b",
	bridges_minor_casing: "#1f1f1f",
	bridges_link_casing: "#1f1f1f",
	bridges_major_casing: "#1f1f1f",
	bridges_highway_casing: "#1f1f1f",
	bridges_other: "#333333",
	bridges_minor: "#333333",
	bridges_link: "#3d3d3d",
	bridges_major: "#3d3d3d",
	bridges_highway: "#474747",

	// #endregion

	ocean_label: "#9fb8d4",
	subplace_label: "hsl(50deg 50% 70%)",
	subplace_label_halo: "hsl(40deg 100% 10%)",

	city_label: "hsl(50deg 100% 90%)",
	city_label_halo: "hsl(240deg 100% 10%)",

	state_label: "hsl(240deg 100% 90%)",
	state_label_halo: "#1f1f1f",
	country_label: "hsl(240deg 50% 80% / 0.5)",
	address_label: "hsl(240deg 100% 90%)",
	address_label_halo: "hsl(240deg 100% 10%)",

	landcover: {
		grassland: "hsl(120deg 45.75% 1%)",
		barren: "hsl(0deg 100% 2.84%)",
		farmland: "hsl(120deg 45.75% 1%)",
		forest: "hsl(120deg 45.75% 1%)",
		glacier: "hsl(240deg 100% 10%)",
		scrub: "hsl(0deg 10% 5%)",
		urban_area: "hsl(0deg 10% 5%)",
	},
}
