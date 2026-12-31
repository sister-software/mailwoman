// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Rewrites road and street-label asphalt layers into static GPU-crossfaded layers.
 *
 * Guide and asphalt switches mutate only constant paint values so MapLibre animates
 * without pausing vector sources or reloading tiles.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import type { FilterSpecification, LayerSpecification } from "maplibre-gl"

import { DEFAULT_THRESHOLD_TRANSITION_MS } from "../threshold-transition.ts"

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
 * Expands road and street-label asphalt crossfades into discrete GPU-transitioned layers.
 */
export function applyAsphaltModeToLayers(
	layers: readonly LayerSpecification[],
	options: {
		readonly asphaltStart: number
		readonly asphaltEnd: number
		readonly asphaltActive: boolean
		readonly transitionMs?: number
	}
): LayerSpecification[] {
	const { asphaltStart, asphaltEnd, asphaltActive, transitionMs = DEFAULT_THRESHOLD_TRANSITION_MS } = options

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
					nextPaint[key] = asphaltActive ? matched.asphalt : matched.guide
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
					basePaint["text-opacity"] = asphaltActive ? 1 : 0
					basePaint["text-opacity-transition"] = transitionSpec
					nextPaint = basePaint
				}
			}
		}

		// Pair data-driven line-color layers with a static asphalt overlay driven by constant `line-opacity`.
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

			const overlayPaint: Record<string, unknown> = {
				...basePaint,
				"line-color": dataDrivenLineColor.asphalt,
				"line-opacity": asphaltActive ? 1 : 0,
				"line-opacity-transition": transitionSpec,
			}

			const effectiveOverlayMinzoom = Math.max(nextMinzoom ?? 0, overlayMinzoom)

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
					activePaint[branch.key] = asphaltActive ? branch.asphalt : branch.guide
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
