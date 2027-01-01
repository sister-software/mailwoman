// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compile-time pass rewriting road and street-label asphalt crossfades into
 * MapLibre v6 `global-state` GPU-transitioned layers.
 *
 * Guide and asphalt switches toggle `map.setGlobalStateProperty("asphaltActive", active)`
 * on data-constant paint expressions only, so MapLibre animates `*-transition` smoothly
 * on the GPU without pausing vector sources or reloading tiles.
 */

import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec"

import { ASPHALT_END_ZOOM, ASPHALT_START_ZOOM } from "#base/road-width"

/**
 * Root style `state` key toggling paved street asphalt mode (camelCase matching Mapbox Standard).
 */
export const ASPHALT_ACTIVE_STATE_KEY = "asphaltActive"

/**
 * Default root style `state` block emitted by {@linkcode composeEarthStyle}.
 */
export const EARTH_INITIAL_STYLE_STATE = {
	[ASPHALT_ACTIVE_STATE_KEY]: { default: false },
} as const

/**
 * Default eased transition duration in milliseconds for discrete asphalt paint switches.
 */
export const DEFAULT_ASPHALT_TRANSITION_MS = 260

/**
 * Zoom hysteresis band below `asphaltStart` required to switch back from street asphalt to guide style.
 */
export const ASPHALT_ZOOM_HYSTERESIS = 0.25

/**
 * Layer ID suffix appended to static asphalt overlay layers paired above data-driven road layers.
 */
export const ASPHALT_OVERLAY_SUFFIX = "--asphalt"

/**
 * Layer ID suffix appended to static path-only symbol layers split from minor road labels.
 */
export const STATIC_PATH_LABEL_SUFFIX = "--path"

const STOP_EPSILON = 1e-4
const TWO_STOP_INTERPOLATION_LENGTH = 7
const SINGLE_BRANCH_CASE_LENGTH = 4

interface MatchedPaintPair {
	readonly key: string
	readonly guide: unknown
	readonly asphalt: unknown
}

interface MatchedStaticBranch {
	readonly key: string
	readonly condition: unknown
	readonly guide: string | number
	readonly asphalt: string | number
}

function numbersClose(a: unknown, b: number): boolean {
	return typeof a === "number" && Math.abs(a - b) <= STOP_EPSILON
}

function isZoomToken(value: unknown): boolean {
	return Array.isArray(value) && value.length === 1 && value[0] === "zoom"
}

function isLinearToken(value: unknown): boolean {
	return Array.isArray(value) && value.length === 1 && value[0] === "linear"
}

function isConstantPaintValue(value: unknown): value is string | number {
	return typeof value === "string" || typeof value === "number"
}

function asphaltStateSwitch(guide: string | number, asphalt: string | number): ExpressionSpecification {
	return ["case", ["global-state", ASPHALT_ACTIVE_STATE_KEY], asphalt, guide]
}

function matchTwoStopAsphaltInterpolation(
	value: unknown,
	asphaltStart: number,
	asphaltEnd: number
): { readonly guide: unknown; readonly asphalt: unknown } | null {
	if (!Array.isArray(value) || value.length !== TWO_STOP_INTERPOLATION_LENGTH) return null

	if (value[0] !== "interpolate" && value[0] !== "interpolate-lab") return null

	if (!isLinearToken(value[1]) || !isZoomToken(value[2])) return null

	if (!numbersClose(value[3], asphaltStart) || !numbersClose(value[5], asphaltEnd)) return null

	return { guide: value[4], asphalt: value[6] }
}

/**
 * Matches a symbol paint transition where one predicate branch keeps the guide value
 * and all other features transition to a constant asphalt value.
 */
function matchStaticBranchSymbolPaint(key: string, guide: unknown, asphalt: unknown): MatchedStaticBranch | null {
	if (!isConstantPaintValue(guide)) return null

	if (!Array.isArray(asphalt) || asphalt.length !== SINGLE_BRANCH_CASE_LENGTH || asphalt[0] !== "case") {
		return null
	}

	const [, condition, keptValue, switchedValue] = asphalt

	if (!isConstantPaintValue(switchedValue) || stringifyJSON(keptValue) !== stringifyJSON(guide)) {
		return null
	}

	return {
		key,
		condition,
		guide,
		asphalt: switchedValue,
	}
}

function combineFilter(existing: FilterSpecification | undefined, clause: FilterSpecification): FilterSpecification {
	if (!existing) return clause

	return ["all", existing, clause] as FilterSpecification
}

/**
 * Options for {@linkcode applyAsphaltModeToLayers}.
 */
export interface AsphaltModeOptions {
	readonly asphaltStart?: number
	readonly asphaltEnd?: number
	readonly transitionMs?: number
}

/**
 * Compile-time pass expanding road and street-label asphalt crossfades into
 * static `global-state` GPU-transitioned layers.
 *
 * - Constant two-stop `[asphaltStart, asphaltEnd]` paint properties become
 *   `["case", ["global-state", "asphaltActive"], asphalt, guide]` plus `*-transition`.
 * - Data-driven `line-color` road layers split into a static guide layer plus a `--asphalt`
 *   overlay driven by `line-opacity` (omitted when `layer.maxzoom <= overlayMinzoom`).
 * - Symbol layers with one static branch split into a street layer and a `--path` clone.
 * - Other data-driven paint expressions (such as `bikeLaneOpacity`) are left untouched.
 * - Every clone preserves `layer.metadata` (`mailwoman:slot`, `mailwoman:toggle`, `mailwoman:filter-group`).
 */
export function applyAsphaltModeToLayers(
	layers: readonly LayerSpecification[],
	options?: AsphaltModeOptions
): LayerSpecification[] {
	const asphaltStart = options?.asphaltStart ?? ASPHALT_START_ZOOM
	const asphaltEnd = options?.asphaltEnd ?? ASPHALT_END_ZOOM
	const transitionMs = options?.transitionMs ?? DEFAULT_ASPHALT_TRANSITION_MS

	const transitionSpec = { duration: transitionMs, delay: 0 }
	const overlayMinzoom = Math.max(0, asphaltStart - 1)
	const output: LayerSpecification[] = []

	for (const layer of layers) {
		let nextPaint: Record<string, unknown> | undefined
		let nextMinzoom = "minzoom" in layer ? layer.minzoom : undefined
		let changed = false

		const dataDrivenMatches: MatchedPaintPair[] = []

		if ("paint" in layer && layer.paint) {
			const paint = layer.paint as Record<string, unknown>

			for (const [key, value] of Object.entries(paint)) {
				const matched = matchTwoStopAsphaltInterpolation(value, asphaltStart, asphaltEnd)

				if (!matched) continue

				if (isConstantPaintValue(matched.guide) && isConstantPaintValue(matched.asphalt)) {
					nextPaint ??= { ...paint }
					nextPaint[key] = asphaltStateSwitch(matched.guide, matched.asphalt)
					nextPaint[`${key}-transition`] = transitionSpec
					changed = true
				} else {
					dataDrivenMatches.push({ key, guide: matched.guide, asphalt: matched.asphalt })
				}
			}
		}

		if (numbersClose(nextMinzoom, asphaltStart)) {
			// Keep asphalt-only layers mounted one zoom below the threshold so timed fade-outs finish.
			nextMinzoom = overlayMinzoom
			changed = true

			if (layer.type === "symbol") {
				const basePaint =
					nextPaint ?? (("paint" in layer && layer.paint ? { ...layer.paint } : {}) as Record<string, unknown>)

				if (!("text-opacity" in basePaint)) {
					basePaint["text-opacity"] = asphaltStateSwitch(0, 1)
					basePaint["text-opacity-transition"] = transitionSpec
					nextPaint = basePaint
				}
			}
		}

		// Pair data-driven line-color layers with a static asphalt overlay driven by `global-state` `line-opacity`.
		const dataDrivenLineColor =
			layer.type === "line" ? dataDrivenMatches.find((match) => match.key === "line-color") : undefined

		if (dataDrivenLineColor && layer.type === "line") {
			const basePaint = nextPaint ?? { ...(layer.paint as Record<string, unknown>) }
			basePaint["line-color"] = dataDrivenLineColor.guide

			const baseLayer: LayerSpecification = {
				...layer,
				...(nextMinzoom != null ? { minzoom: nextMinzoom } : {}),
				paint: basePaint,
			} as LayerSpecification

			const effectiveOverlayMinzoom = Math.max(nextMinzoom ?? 0, overlayMinzoom)
			const layerMaxzoom = "maxzoom" in layer ? layer.maxzoom : undefined

			// Skip dead overlays whose parent layer already retires at or below the overlay minzoom.
			if (layerMaxzoom != null && layerMaxzoom <= effectiveOverlayMinzoom) {
				output.push(baseLayer)

				continue
			}

			const overlayPaint: Record<string, unknown> = {
				...basePaint,
				"line-color": dataDrivenLineColor.asphalt,
				"line-opacity": asphaltStateSwitch(0, 1),
				"line-opacity-transition": transitionSpec,
			}

			const overlayLayer: LayerSpecification = {
				...layer,
				id: `${layer.id}${ASPHALT_OVERLAY_SUFFIX}`,
				minzoom: effectiveOverlayMinzoom,
				paint: overlayPaint,
			} as LayerSpecification

			output.push(baseLayer, overlayLayer)

			continue
		}

		// Split symbol layers whose asphalt branch only exempts a single predicate (such as `kind == "path"`).
		if (layer.type === "symbol" && dataDrivenMatches.length) {
			const branches = dataDrivenMatches.map((match) =>
				matchStaticBranchSymbolPaint(match.key, match.guide, match.asphalt)
			)

			const firstBranch = branches[0]

			const allShareCondition =
				firstBranch != null &&
				branches.every(
					(branch): branch is MatchedStaticBranch =>
						branch != null && stringifyJSON(branch.condition) === stringifyJSON(firstBranch.condition)
				)

			if (allShareCondition) {
				const condition = firstBranch.condition as FilterSpecification
				const originalFilter = "filter" in layer ? (layer.filter as FilterSpecification | undefined) : undefined
				const basePaint = nextPaint ?? { ...(layer.paint as Record<string, unknown>) }
				const staticPaint: Record<string, unknown> = { ...basePaint }
				const activePaint: Record<string, unknown> = { ...basePaint }

				for (const branch of branches) {
					if (!branch) continue

					staticPaint[branch.key] = branch.guide
					activePaint[branch.key] = asphaltStateSwitch(branch.guide, branch.asphalt)
					activePaint[`${branch.key}-transition`] = transitionSpec
				}

				const streetLayer: LayerSpecification = {
					...layer,
					...(nextMinzoom != null ? { minzoom: nextMinzoom } : {}),
					filter: combineFilter(originalFilter, ["!", condition] as FilterSpecification),
					paint: activePaint,
				} as LayerSpecification

				const pathLayer: LayerSpecification = {
					...layer,
					id: `${layer.id}${STATIC_PATH_LABEL_SUFFIX}`,
					...(nextMinzoom != null ? { minzoom: nextMinzoom } : {}),
					filter: combineFilter(originalFilter, condition),
					paint: staticPaint,
				} as LayerSpecification

				output.push(streetLayer, pathLayer)

				continue
			}
		}

		if (!changed) {
			output.push(layer)

			continue
		}

		output.push({
			...layer,
			...(nextMinzoom != null ? { minzoom: nextMinzoom } : {}),
			...(nextPaint ? { paint: nextPaint } : {}),
		} as LayerSpecification)
	}

	return output
}
