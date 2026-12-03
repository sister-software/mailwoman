// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Resolves non-overlapping span segments and caption placements for the editable address ribbon.
 */

import type { ParsedComponent } from "@mailwoman/core/pipeline/client-result"

import { type ConfidenceTier, confidenceTier } from "#common/confidence-tiers"
import { shortestSpanOwners } from "#common/text-tokens"

/**
 * Confidence tier for a ribbon span, adding `neutral` when the parser recorded no confidence score.
 */
export type RibbonConfidenceTier = ConfidenceTier | "neutral"

/**
 * One contiguous non-overlapping character span owned by its most specific parsed component.
 */
interface RibbonSpanSegment {
	start: number
	end: number
	text: string
	node: ParsedComponent
	tier: RibbonConfidenceTier
}

/**
 * A rectangular text box measured relative to the viewport.
 */
interface TextRect {
	left: number
	right: number
	top: number
	bottom: number
	width: number
	height: number
}

/**
 * A candidate caption to place beneath one span's measured line fragments.
 */
export interface CaptionCandidate {
	key: string
	tag: string
	labelWidth: number
	fragments: ReadonlyArray<TextRect>
}

/**
 * The coordinate frame of the ribbon editor's inner padding box.
 */
interface CaptionFrameBounds {
	frameLeft: number
	frameTop: number
	frameWidth: number
	frameHeight: number
}

/**
 * A placed caption positioned relative to the ribbon editor's padding box.
 */
export interface CaptionPlacement {
	key: string
	tag: string
	left: number
	top: number
	width: number
}

type IndexedSpan = ParsedComponent & { start: number; end: number }

/**
 * Minimum horizontal separation in CSS pixels between neighboring captions on the same line.
 */
const MIN_CAPTION_GAP_PX = 4

/**
 * Vertical gap in CSS pixels between a span's text rectangle and its caption.
 */
const CAPTION_OFFSET_TOP_PX = 4

/**
 * Maximum horizontal gap in CSS pixels treated as contiguous fragments on the same visual line.
 */
const CONTIGUOUS_RECT_TOLERANCE_PX = 2

/**
 * Resolves parsed components into contiguous, non-overlapping spans using the shortest-span rule.
 */
export function resolveRibbonSpans(input: string, nodes: ReadonlyArray<ParsedComponent>): RibbonSpanSegment[] {
	if (!input) return []

	const spans = nodes.filter(
		(node): node is IndexedSpan =>
			typeof node.start === "number" &&
			typeof node.end === "number" &&
			node.start >= 0 &&
			node.end > node.start &&
			node.end <= input.length
	)

	if (!spans.length) return []

	const characters = Array.from({ length: input.length }, (_, index) => ({ start: index, end: index + 1 }))
	const owner = shortestSpanOwners(characters, spans)
	const segments: RibbonSpanSegment[] = []

	let from = 0

	for (let index = 1; index <= input.length; index++) {
		if (index === input.length || owner[index] !== owner[from]) {
			const ownerIndex = owner[from] ?? -1

			if (ownerIndex !== -1) {
				const node = spans[ownerIndex]

				if (node) {
					segments.push({
						start: from,
						end: index,
						text: input.slice(from, index),
						node,
						tier: typeof node.confidence === "number" ? confidenceTier(node.confidence) : "neutral",
					})
				}
			}

			from = index
		}
	}

	return segments
}

/**
 * Merges adjacent client rectangles on the same visual line into per-line contiguous fragments.
 */
export function mergeLineRects(rects: ReadonlyArray<TextRect>): TextRect[] {
	const visible = rects
		.filter((rect) => rect.width > 0 && rect.height > 0)
		.map((rect) => ({
			left: rect.left,
			right: rect.right,
			top: rect.top,
			bottom: rect.bottom,
			width: rect.width,
			height: rect.height,
		}))

	if (visible.length <= 1) return visible

	const lines: TextRect[][] = []

	for (const rect of visible) {
		const targetLine = lines.find((line) => {
			const anchor = line[0]

			if (!anchor) return false

			return Math.abs(rect.top - anchor.top) <= Math.min(rect.height, anchor.height) * 0.5
		})

		if (targetLine) {
			targetLine.push(rect)
		} else {
			lines.push([rect])
		}
	}

	const merged: TextRect[] = []

	for (const line of lines) {
		const sorted = line.toSorted((a, b) => a.left - b.left)

		for (const rect of sorted) {
			const previous = merged.at(-1)

			if (
				previous &&
				Math.abs(rect.top - previous.top) <= Math.min(rect.height, previous.height) * 0.5 &&
				rect.left - previous.right <= CONTIGUOUS_RECT_TOLERANCE_PX
			) {
				const left = Math.min(previous.left, rect.left)
				const right = Math.max(previous.right, rect.right)
				const top = Math.min(previous.top, rect.top)
				const bottom = Math.max(previous.bottom, rect.bottom)

				previous.left = left
				previous.right = right
				previous.top = top
				previous.bottom = bottom
				previous.width = right - left
				previous.height = bottom - top
			} else {
				merged.push({ ...rect })
			}
		}
	}

	return merged
}

/**
 * Places each caption beneath its widest fitting line fragment.
 *
 * Captions that would overlap another label or extend outside the frame are omitted.
 */
export function placeRibbonCaptions(
	candidates: ReadonlyArray<CaptionCandidate>,
	bounds: CaptionFrameBounds,
	captionHeight: number
): CaptionPlacement[] {
	const placed: CaptionPlacement[] = []

	for (const candidate of candidates) {
		if (candidate.labelWidth <= 0) continue

		let bestFragment: TextRect | null = null

		for (const fragment of candidate.fragments) {
			if (fragment.width < candidate.labelWidth) continue

			if (!bestFragment || fragment.width > bestFragment.width) {
				bestFragment = fragment
			}
		}

		if (!bestFragment) continue

		const centerX = (bestFragment.left + bestFragment.right) / 2 - bounds.frameLeft
		const left = centerX - candidate.labelWidth / 2
		const right = left + candidate.labelWidth
		const top = bestFragment.bottom - bounds.frameTop + CAPTION_OFFSET_TOP_PX

		if (left < 0 || right > bounds.frameWidth) continue

		if (top < 0 || top + captionHeight > bounds.frameHeight) continue

		const overlaps = placed.some((existing) => {
			const verticalOverlap = !(top + captionHeight <= existing.top || top >= existing.top + captionHeight)

			if (!verticalOverlap) return false

			const existingRight = existing.left + existing.width

			return !(right + MIN_CAPTION_GAP_PX <= existing.left || left >= existingRight + MIN_CAPTION_GAP_PX)
		})

		if (overlaps) continue

		placed.push({
			key: candidate.key,
			tag: candidate.tag,
			left,
			top,
			width: candidate.labelWidth,
		})
	}

	return placed
}
