// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-React MapLibre GL JS scene controls, headless panel factories, and sync binders.
 */

export {
	AtmosphereControl,
	type AtmosphereControlOptions,
	type AtmospherePanelOptions,
	mountAtmospherePanel,
} from "#atmosphere-control"

export {
	BuildingsControl,
	type BuildingsControlOptions,
	type BuildingsPanelOptions,
	mountBuildingsPanel,
} from "#buildings-control"

export {
	type FoliageArchetypeDescriptor,
	type FoliageCameraBookmark,
	FoliageControl,
	type FoliageControlOptions,
	type FoliageDropResult,
	type FoliagePanelOptions,
	mountFoliagePanel,
} from "#foliage-control"

export {
	type LandmarkDropResult,
	type LandmarkPreviewDescriptor,
	LandmarksControl,
	type LandmarksControlOptions,
	type LandmarksPanelOptions,
	mountLandmarksPanel,
} from "#landmarks-control"

export {
	BaseSceneControl,
	type ControlShell,
	createColorRow,
	createControlShell,
	createPanelRoot,
	createSliderRow,
	nextControlID,
	resolveDefaultPosition,
	type SceneControlBaseOptions,
	type SceneControlEvent,
	type SceneControlIcon,
	type ScenePanelHandle,
	setSceneControlDragging,
} from "#shell"

export {
	applyAtmosphereToMapLibre,
	applyCameraElevation,
	applySolarToMapLibre,
	attachAtmosphereSync,
	attachTemporalSync,
	createTemporalPlayback,
	createTransitionsSweep,
	readCameraElevation,
	type SceneControlMap,
	type SceneControlMapEvent,
	type SceneSyncHandle,
	type TemporalPlaybackController,
	type TransitionsSweepController,
	type TransitionsSweepMode,
} from "#sync"

export {
	mountTemporalPanel,
	TemporalControl,
	type TemporalControlOptions,
	type TemporalPanelOptions,
} from "#temporal-control"

export {
	mountTransitionsPanel,
	TransitionsControl,
	type TransitionsControlOptions,
	type TransitionsPanelOptions,
} from "#transitions-control"
