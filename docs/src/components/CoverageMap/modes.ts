// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

export type CoverageMode = "osm" | "permissive" | "parsing"

export interface CoverageModeDefinition {
	id: CoverageMode
	label: string
	description: string
}

/**
 * Interactive modes shown on the homepage coverage map.
 *
 * Kept in a dependency-free module so `CoverageSection` stays outside the lazy MapLibre chunk.
 */
export const COVERAGE_MODES: readonly CoverageModeDefinition[] = [
	{
		id: "osm",
		label: "With OpenStreetMap",
		description: "Expected address lookup precision with OpenStreetMap enabled alongside national registers.",
	},
	{
		id: "permissive",
		label: "Open data only",
		description: "Strict non-ODbL lookup precision from public national address registers and postal datasets.",
	},
	{
		id: "parsing",
		label: "Address parsing",
		description: "Neural parser familiarity worldwide. Parsing works anywhere with no geographic database.",
	},
] as const

export interface RegionPreset {
	id: string
	label: string
	longitude: number
	latitude: number
	zoom: number
}

/**
 * Quick-focus presets so visitors can inspect world coverage or jump straight to state and regional detail.
 */
export const REGION_PRESETS: readonly RegionPreset[] = [
	{ id: "world", label: "World", longitude: 10, latitude: 24, zoom: 1.75 },
	{ id: "na", label: "North America", longitude: -96, latitude: 40, zoom: 4.05 },
	{ id: "eu", label: "Europe", longitude: 11, latitude: 50, zoom: 4.15 },
	{ id: "apac", label: "Asia-Pacific", longitude: 122, latitude: 20, zoom: 3.6 },
] as const
