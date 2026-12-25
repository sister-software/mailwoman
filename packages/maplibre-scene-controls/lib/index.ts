// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-React MapLibre GL JS scene controls for solar time, atmosphere presets, and Look Dev tuning.
 */

export { applyAtmosphereToMapLibre, AtmosphereControl, type AtmosphereControlOptions } from "#atmosphere-control"
export { BuildingsControl, type BuildingsControlOptions } from "#buildings-control"

export {
	type FoliageArchetypeDescriptor,
	type FoliageCameraBookmark,
	FoliageControl,
	type FoliageControlOptions,
	type FoliageDropResult,
} from "#foliage-control"

export { type ControlShell, createColorRow, createControlShell, createSliderRow, type SceneControlMap } from "#shell"
export { applySolarToMapLibre, TemporalControl, type TemporalControlOptions } from "#temporal-control"
export { TransitionsControl, type TransitionsControlOptions } from "#transitions-control"
