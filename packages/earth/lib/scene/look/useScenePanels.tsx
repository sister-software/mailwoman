// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Hook returning stable `MapPanelEntry` descriptors for Earth's scene and Look Dev panels.
 */

import type { MapPanelEntry } from "@mailwoman/react/map"
import { useMemo } from "react"

import { isLookDevMode } from "#routes"
import { lazyWithChunkRecovery } from "#runtime/lazy-chunk"
import { type EarthPanelID, resolveEarthPanelIDs } from "#scene/look/panel-selection"

const SUN_ICON = (
	<svg
		viewBox="0 0 20 20"
		width="16"
		height="16"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.6"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
		focusable="false"
	>
		<circle cx="10" cy="10" r="3.4" />
		<path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4" />
	</svg>
)

const SKY_ICON = (
	<svg
		viewBox="0 0 20 20"
		width="16"
		height="16"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.6"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
		focusable="false"
	>
		<path d="M5.5 14.5h9a3 3 0 0 0 .4-5.97 4.5 4.5 0 0 0-8.65-1.18A3.25 3.25 0 0 0 5.5 14.5Z" />
	</svg>
)

const BUILDINGS_ICON = (
	<svg
		viewBox="0 0 20 20"
		width="16"
		height="16"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.6"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
		focusable="false"
	>
		<path d="M3.5 17V6.5l5-2.5V17M8.5 9.5h5.5V17M2.5 17h15M6 8.5v.5M6 11.5v.5M11 12v.5M11 14.5v.5" />
	</svg>
)

const TREES_ICON = (
	<svg
		viewBox="0 0 20 20"
		width="16"
		height="16"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.6"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
		focusable="false"
	>
		<path d="M10 2.5 5.5 9h2.2L4.5 14h11l-3.2-5h2.2L10 2.5ZM10 14v3.5" />
	</svg>
)

const LANDMARKS_ICON = (
	<svg
		viewBox="0 0 20 20"
		width="16"
		height="16"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.6"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
		focusable="false"
	>
		<path d="M10 2.5 12.5 7v10h-5V7L10 2.5ZM4 17h12M6 17v-3h8v3" />
	</svg>
)

const ROADS_ICON = (
	<svg
		viewBox="0 0 20 20"
		width="16"
		height="16"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.6"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
		focusable="false"
	>
		<path d="M6.5 3 4 17M13.5 3 16 17M10 4.5v2.5M10 9.5v2.5M10 14.5v2" />
	</svg>
)

const LazyTemporalPanel = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/look/standard-panels")) as
		| { TemporalPanelBody?: typeof import("#scene/look/standard-panels").TemporalPanelBody }
		| undefined

	return mod?.TemporalPanelBody ? { default: mod.TemporalPanelBody } : null
})

const LazyTemporalLookDevPanel = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/look/standard-panels")) as
		| { TemporalLookDevPanelBody?: typeof import("#scene/look/standard-panels").TemporalLookDevPanelBody }
		| undefined

	return mod?.TemporalLookDevPanelBody ? { default: mod.TemporalLookDevPanelBody } : null
})

const LazyAtmospherePanel = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/look/standard-panels")) as
		| { AtmospherePanelBody?: typeof import("#scene/look/standard-panels").AtmospherePanelBody }
		| undefined

	return mod?.AtmospherePanelBody ? { default: mod.AtmospherePanelBody } : null
})

const LazyAtmosphereLookDevPanel = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/look/standard-panels")) as
		| { AtmosphereLookDevPanelBody?: typeof import("#scene/look/standard-panels").AtmosphereLookDevPanelBody }
		| undefined

	return mod?.AtmosphereLookDevPanelBody ? { default: mod.AtmosphereLookDevPanelBody } : null
})

const LazyBuildingsPanel = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/look/lookdev-panels")) as
		| { BuildingsPanelBody?: typeof import("#scene/look/lookdev-panels").BuildingsPanelBody }
		| undefined

	return mod?.BuildingsPanelBody ? { default: mod.BuildingsPanelBody } : null
})

const LazyFoliagePanel = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/look/lookdev-panels")) as
		| { FoliagePanelBody?: typeof import("#scene/look/lookdev-panels").FoliagePanelBody }
		| undefined

	return mod?.FoliagePanelBody ? { default: mod.FoliagePanelBody } : null
})

const LazyLandmarksPanel = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/look/lookdev-panels")) as
		| { LandmarksPanelBody?: typeof import("#scene/look/lookdev-panels").LandmarksPanelBody }
		| undefined

	return mod?.LandmarksPanelBody ? { default: mod.LandmarksPanelBody } : null
})

const LazyTransitionsPanel = lazyWithChunkRecovery(async () => {
	const mod = (await import("#scene/look/lookdev-panels")) as
		| { TransitionsPanelBody?: typeof import("#scene/look/lookdev-panels").TransitionsPanelBody }
		| undefined

	return mod?.TransitionsPanelBody ? { default: mod.TransitionsPanelBody } : null
})

function buildPanelEntry(id: EarthPanelID, lookDev: boolean): MapPanelEntry {
	if (id === "temporal") {
		return {
			id,
			label: "Solar time",
			title: "Solar Time",
			icon: SUN_ICON,
			group: "scene",
			shortcut: "t",
			shortcutDescription: "Solar time",
			Component: lookDev ? LazyTemporalLookDevPanel : LazyTemporalPanel,
		}
	}

	if (id === "atmosphere") {
		return {
			id,
			label: "Atmosphere",
			title: "Atmosphere",
			icon: SKY_ICON,
			group: "scene",
			shortcut: "a",
			shortcutDescription: "Atmosphere",
			Component: lookDev ? LazyAtmosphereLookDevPanel : LazyAtmospherePanel,
		}
	}

	if (id === "buildings") {
		return {
			id,
			label: "Buildings Look Dev",
			title: "Buildings Look Dev",
			icon: BUILDINGS_ICON,
			group: "lookdev",
			shortcut: "b",
			shortcutDescription: "Buildings Look Dev",
			Component: LazyBuildingsPanel,
		}
	}

	if (id === "foliage") {
		return {
			id,
			label: "Foliage Look Dev",
			title: "Foliage Look Dev",
			icon: TREES_ICON,
			group: "lookdev",
			shortcut: "f",
			shortcutDescription: "Foliage Look Dev",
			Component: LazyFoliagePanel,
		}
	}

	if (id === "landmarks") {
		return {
			id,
			label: "Landmarks Look Dev",
			title: "Landmarks Look Dev",
			icon: LANDMARKS_ICON,
			group: "lookdev",
			shortcut: "l",
			shortcutDescription: "Landmarks Look Dev",
			Component: LazyLandmarksPanel,
		}
	}

	return {
		id,
		label: "Roads & Transitions",
		title: "Roads & Transitions",
		icon: ROADS_ICON,
		group: "lookdev",
		shortcut: "z",
		shortcutDescription: "Roads & Transitions",
		Component: LazyTransitionsPanel,
	}
}

/**
 * Returns the memoized list of composable Earth scene and Look Dev panel entries for the current URL.
 */
export function useScenePanels(search?: string): readonly MapPanelEntry[] {
	const rawSearch = search ?? (typeof location !== "undefined" ? location.search : "")
	const lookDev = isLookDevMode(rawSearch)
	const selectedIDs = resolveEarthPanelIDs(rawSearch)
	const selectedIDsKey = selectedIDs.join(",")

	return useMemo(
		() =>
			selectedIDsKey ? (selectedIDsKey.split(",") as EarthPanelID[]).map((id) => buildPanelEntry(id, lookDev)) : [],
		[selectedIDsKey, lookDev]
	)
}
