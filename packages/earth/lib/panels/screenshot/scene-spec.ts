// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Serializable camera and LookConfig handoff file emitted by Screenshot Mode
 * for `packages/earth/tools/scene-export/export-blender.run.ts`.
 */

import type { LookConfig } from "@mailwoman/cartographer/look"
import { prettyJSON } from "@mailwoman/core/values/json"

import type { AspectPreset, CameraReadout } from "./presets.ts"

/**
 * Version 1 `.scene-request.json` payload handed from Earth Screenshot Mode to the Blender exporter CLI.
 */
export interface EarthSceneRequestSpec {
	readonly schemaVersion: 1
	readonly lat: number
	readonly lon: number
	readonly zoom: number
	readonly pitch: number
	readonly bearing: number
	readonly verticalFOVDeg: number
	readonly aspectRatio: number
	readonly elevationM?: number
	readonly viewportHeightPx?: number
	readonly cropHeightPx?: number
	readonly preset: AspectPreset
	readonly look: LookConfig
}

/**
 * Builds a deterministic `.scene-request.json` filename from the active camera center and zoom.
 */
export function buildSceneRequestFilename(camera: CameraReadout, preset: AspectPreset): string {
	const lat = camera.lat.toFixed(4)
	const lon = camera.lon.toFixed(4)
	const zoom = camera.zoom.toFixed(1)

	return `earth-${lat}-${lon}-z${zoom}-${preset}.scene-request.json`
}

/**
 * Serializes an {@link EarthSceneRequestSpec} into a JSON `Blob` for download.
 */
export function serializeSceneRequestBlob(spec: EarthSceneRequestSpec): Blob {
	return new Blob([`${prettyJSON(spec)}\n`], { type: "application/json" })
}
