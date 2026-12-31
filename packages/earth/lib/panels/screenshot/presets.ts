// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure geometry and formatting helpers for Earth's screenshot composition frame.
 */

/**
 * Supported aspect-ratio preset identifiers.
 */
export const AspectPreset = {
	Free: "free",
	Widescreen: "16:9",
	Classic: "3:2",
	Standard: "4:3",
	Square: "1:1",
	Portrait: "9:16",
} as const

export type AspectPreset = (typeof AspectPreset)[keyof typeof AspectPreset]

/**
 * Definition for one aspect-ratio preset button.
 */
export interface AspectPresetSpec {
	readonly id: AspectPreset
	readonly label: string
	/**
	 * Target width-to-height ratio, or `null` to fill the entire viewport.
	 */
	readonly ratio: number | null
}

/**
 * Ordered list of aspect-ratio presets shown in screenshot mode.
 */
export const ASPECT_PRESETS: readonly AspectPresetSpec[] = [
	{ id: AspectPreset.Free, label: "Free", ratio: null },
	{ id: AspectPreset.Widescreen, label: "16:9", ratio: 16 / 9 },
	{ id: AspectPreset.Classic, label: "3:2", ratio: 3 / 2 },
	{ id: AspectPreset.Standard, label: "4:3", ratio: 4 / 3 },
	{ id: AspectPreset.Square, label: "1:1", ratio: 1 },
	{ id: AspectPreset.Portrait, label: "9:16", ratio: 9 / 16 },
]

/**
 * Composition guide overlay modes drawn inside the crop frame.
 */
export const CompositionGuide = {
	None: "none",
	Thirds: "thirds",
	Golden: "golden",
	Crosshair: "crosshair",
} as const

export type CompositionGuide = (typeof CompositionGuide)[keyof typeof CompositionGuide]

/**
 * Ordered list of composition guide buttons shown in screenshot mode.
 */
export const COMPOSITION_GUIDES: ReadonlyArray<{ readonly id: CompositionGuide; readonly label: string }> = [
	{ id: CompositionGuide.None, label: "None" },
	{ id: CompositionGuide.Thirds, label: "Rule of thirds" },
	{ id: CompositionGuide.Golden, label: "Golden ratio" },
	{ id: CompositionGuide.Crosshair, label: "Crosshair" },
]

/**
 * Supported PNG output pixel multipliers relative to CSS pixels.
 */
export const OUTPUT_SCALES = [1, 2] as const

export type OutputScale = (typeof OUTPUT_SCALES)[number]

/**
 * Crop rectangle in CSS pixels relative to the map viewport's top-left corner.
 */
export interface CropRect {
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
}

/**
 * Export dimensions in integer device pixels.
 */
export interface OutputDimensions {
	readonly width: number
	readonly height: number
}

/**
 * Live map camera snapshot displayed in the screenshot card and embedded in filenames.
 */
export interface CameraReadout {
	readonly lat: number
	readonly lon: number
	readonly zoom: number
	readonly pitch: number
	readonly bearing: number
	readonly elevationM?: number
}

const GOLDEN_RATIO = (1 + Math.sqrt(5)) / 2
const GOLDEN_MINOR = 1 / (1 + GOLDEN_RATIO)
const GOLDEN_MAJOR = GOLDEN_RATIO / (1 + GOLDEN_RATIO)

/**
 * Returns the aspect ratio for `preset`, or `null` for `free`.
 */
export function aspectRatioFor(preset: AspectPreset): number | null {
	return ASPECT_PRESETS.find((entry) => entry.id === preset)?.ratio ?? null
}

/**
 * Computes the largest centered crop rectangle inside a viewport of `viewportWidth`
 * by `viewportHeight` CSS pixels.
 *
 * `free` uses the full viewport without margin.
 * Fixed ratios apply `paddingPx` on each side so the crop boundary remains
 * visible inside the letterbox scrim.
 */
export function computeCropRect(
	viewportWidth: number,
	viewportHeight: number,
	preset: AspectPreset,
	paddingPx = 0
): CropRect {
	const safeWidth = Math.max(0, viewportWidth)
	const safeHeight = Math.max(0, viewportHeight)

	if (safeWidth === 0 || safeHeight === 0) {
		return { x: 0, y: 0, width: 0, height: 0 }
	}

	const ratio = aspectRatioFor(preset)

	if (ratio == null) {
		return { x: 0, y: 0, width: safeWidth, height: safeHeight }
	}

	const maxPadding = Math.min(safeWidth, safeHeight) / 4
	const pad = Math.max(0, Math.min(paddingPx, maxPadding))
	const innerWidth = Math.max(1, safeWidth - pad * 2)
	const innerHeight = Math.max(1, safeHeight - pad * 2)

	let width: number
	let height: number

	if (innerWidth / innerHeight > ratio) {
		height = innerHeight
		width = height * ratio
	} else {
		width = innerWidth
		height = width / ratio
	}

	const roundedWidth = Math.max(1, Math.round(width))
	const roundedHeight = Math.max(1, Math.round(height))

	return {
		x: Math.round((safeWidth - roundedWidth) / 2),
		y: Math.round((safeHeight - roundedHeight) / 2),
		width: roundedWidth,
		height: roundedHeight,
	}
}

/**
 * Computes integer pixel export dimensions for `crop` at `scale`.
 */
export function computeOutputDimensions(crop: CropRect, scale: OutputScale): OutputDimensions {
	return {
		width: Math.max(1, Math.round(crop.width * scale)),
		height: Math.max(1, Math.round(crop.height * scale)),
	}
}

/**
 * Returns the normalized axis fractions (in `(0, 1)`) for grid guides.
 *
 * `none` and `crosshair` return an empty array because crosshair draws a center reticle
 * instead of full grid lines.
 */
export function guideLineFractions(guide: CompositionGuide): readonly number[] {
	if (guide === CompositionGuide.Thirds) return [1 / 3, 2 / 3]

	if (guide === CompositionGuide.Golden) return [GOLDEN_MINOR, GOLDEN_MAJOR]

	return []
}

/**
 * Formats a compact, fixed-precision camera readout for the screenshot card.
 */
export function formatCameraReadout(camera: CameraReadout): string {
	const lat = camera.lat.toFixed(4)
	const lon = camera.lon.toFixed(4)
	const zoom = camera.zoom.toFixed(2)
	const pitch = Math.round(camera.pitch)
	const bearing = Math.round(camera.bearing)

	const elevSuffix =
		typeof camera.elevationM === "number" && camera.elevationM > 0.5 ? ` · ${Math.round(camera.elevationM)} m` : ""

	return `${lat}, ${lon} · z${zoom} · ${pitch}° pitch · ${bearing}° bearing${elevSuffix}`
}

/**
 * Builds a deterministic PNG filename carrying the camera position and preset slug.
 */
export function buildScreenshotFilename(camera: CameraReadout, preset: AspectPreset): string {
	const lat = camera.lat.toFixed(4)
	const lon = camera.lon.toFixed(4)
	const zoom = camera.zoom.toFixed(1)
	const slug = preset === AspectPreset.Free ? "free" : preset.replace(":", "x")

	return `mailwoman-earth-${lat}_${lon}-z${zoom}-${slug}.png`
}
