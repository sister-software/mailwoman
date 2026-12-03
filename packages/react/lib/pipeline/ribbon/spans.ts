// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Resolves non-overlapping span segments and staggered caption placements for the editable address ribbon.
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
 * A placed caption and optional vertical leader tick positioned relative to the editor's padding box.
 */
export interface CaptionPlacement {
	key: string
	tag: string
	left: number
	top: number
	width: number
	/**
	 * Zero-based staggered row beneath the text line (`0` upper, `1` lower).
	 */
	row: number
	/**
	 * Horizontal center of the owning span fragment relative to the frame padding box.
	 */
	anchorX: number
	/**
	 * Top Y coordinate of the vertical leader tick beneath the span underline.
	 */
	tickTop: number
	/**
	 * Height of the vertical leader tick in CSS pixels, or `0` when no tick is needed.
	 */
	tickHeight: number
}

type IndexedSpan = ParsedComponent & { start: number; end: number }

/**
 * Minimum horizontal separation in CSS pixels between neighboring captions on the same row.
 */
const MIN_CAPTION_GAP_PX = 10

/**
 * Minimum horizontal clearance in CSS pixels between a lower-row leader tick and an upper-row caption.
 */
const TICK_CLEARANCE_PX = 4

/**
 * Minimum inset in CSS pixels between a caption and the frame's inner left or right edge.
 */
const CAPTION_MARGIN_INLINE_PX = 4

/**
 * Vertical gap in CSS pixels between a span's text rectangle and an upper-row caption.
 */
const CAPTION_OFFSET_TOP_PX = 8

/**
 * Vertical gap in CSS pixels between the upper and lower staggered caption rows.
 */
const CAPTION_ROW_GAP_PX = 4

/**
 * Equivalent horizontal drift in CSS pixels traded off against moving one
 * caption to the lower staggered row.
 */
const STAGGER_ROW_PENALTY_PX = 14

/**
 * Cost tie-breaking epsilon in CSS pixels when comparing two staggered line solutions.
 */
const SOLUTION_COST_EPSILON_PX = 0.5

/**
 * Vertical offset in CSS pixels from a span's text rectangle bottom to the top of its leader tick.
 */
const TICK_OFFSET_TOP_PX = 2

/**
 * Vertical gap in CSS pixels between the bottom of a leader tick and the top of its caption.
 */
const TICK_OFFSET_BOTTOM_PX = 2

/**
 * Horizontal center offset in CSS pixels above which an upper-row caption draws a short connector tick.
 */
const CENTER_DRIFT_TICK_THRESHOLD_PX = 2

/**
 * Maximum horizontal gap in CSS pixels treated as contiguous fragments on the same visual line.
 */
const CONTIGUOUS_RECT_TOLERANCE_PX = 2

/**
 * Maximum spans on one visual line evaluated with exact two-row backtracking
 * before falling back to greedy placement.
 */
const MAX_EXACT_LINE_SPANS = 12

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

interface LineCaptionItem {
	key: string
	tag: string
	labelWidth: number
	fragmentWidth: number
	fragmentBottom: number
	fragmentHeight: number
	anchorX: number
	idealLeft: number
	minLeft: number
	maxLeft: number
	row0Top: number
	row1Top: number
	canFitRow0: boolean
	canFitRow1: boolean
}

interface PlacedLineItem {
	item: LineCaptionItem
	row: 0 | 1
	left: number
}

interface LineSolution {
	placements: PlacedLineItem[]
	placedCount: number
	row1Count: number
	totalDrift: number
}

function isBetterSolution(candidate: LineSolution, best: LineSolution): boolean {
	if (candidate.placedCount !== best.placedCount) {
		return candidate.placedCount > best.placedCount
	}

	const candidateCost = candidate.row1Count * STAGGER_ROW_PENALTY_PX + candidate.totalDrift
	const bestCost = best.row1Count * STAGGER_ROW_PENALTY_PX + best.totalDrift

	if (Math.abs(candidateCost - bestCost) > SOLUTION_COST_EPSILON_PX) {
		return candidateCost < bestCost
	}

	return candidate.row1Count < best.row1Count
}

function tryRow0Left(item: LineCaptionItem, lastRow0Right: number, lastRow1AnchorX: number): number | null {
	if (!item.canFitRow0) return null

	const lowerBound = Math.max(
		item.minLeft,
		lastRow0Right === -Infinity ? -Infinity : lastRow0Right + MIN_CAPTION_GAP_PX,
		lastRow1AnchorX === -Infinity ? -Infinity : lastRow1AnchorX + TICK_CLEARANCE_PX
	)

	if (lowerBound > item.maxLeft) return null

	return Math.max(lowerBound, item.idealLeft)
}

function tryRow1Left(item: LineCaptionItem, lastRow0Right: number, lastRow1Right: number): number | null {
	if (!item.canFitRow1) return null

	if (lastRow0Right !== -Infinity && item.anchorX <= lastRow0Right + TICK_CLEARANCE_PX) {
		return null
	}

	const lowerBound = Math.max(
		item.minLeft,
		lastRow1Right === -Infinity ? -Infinity : lastRow1Right + MIN_CAPTION_GAP_PX
	)

	if (lowerBound > item.maxLeft) return null

	return Math.max(lowerBound, item.idealLeft)
}

function solveLineExact(items: ReadonlyArray<LineCaptionItem>): PlacedLineItem[] {
	let best: LineSolution = {
		placements: [],
		placedCount: 0,
		row1Count: 0,
		totalDrift: 0,
	}

	const current: PlacedLineItem[] = []

	const visit = (
		index: number,
		lastRow0Right: number,
		lastRow1Right: number,
		lastRow1AnchorX: number,
		placedCount: number,
		row1Count: number,
		totalDrift: number
	) => {
		const remaining = items.length - index

		if (placedCount + remaining < best.placedCount) return

		if (index === items.length) {
			const candidate: LineSolution = {
				placements: [...current],
				placedCount,
				row1Count,
				totalDrift,
			}

			if (isBetterSolution(candidate, best)) {
				best = candidate
			}

			return
		}

		const item = items[index]

		if (!item) return

		const row0Left = tryRow0Left(item, lastRow0Right, lastRow1AnchorX)
		const row1Left = tryRow1Left(item, lastRow0Right, lastRow1Right)

		if (row0Left != null) {
			// Also test nudging left when the caption's right edge would block the next span's lower-row tick.
			const nextItem = items[index + 1]
			const row0Options: number[] = [row0Left]

			if (nextItem && row0Left + item.labelWidth >= nextItem.anchorX - TICK_CLEARANCE_PX) {
				const lowerBound = Math.max(
					item.minLeft,
					lastRow0Right === -Infinity ? -Infinity : lastRow0Right + MIN_CAPTION_GAP_PX,
					lastRow1AnchorX === -Infinity ? -Infinity : lastRow1AnchorX + TICK_CLEARANCE_PX
				)

				const clearedLeft = nextItem.anchorX - TICK_CLEARANCE_PX - item.labelWidth

				if (clearedLeft >= lowerBound && clearedLeft < row0Left) {
					row0Options.push(clearedLeft)
				}
			}

			for (const left of row0Options) {
				current.push({ item, row: 0, left })

				visit(
					index + 1,
					left + item.labelWidth,
					lastRow1Right,
					lastRow1AnchorX,
					placedCount + 1,
					row1Count,
					totalDrift + Math.abs(left - item.idealLeft)
				)

				current.pop()
			}
		}

		if (row1Left != null) {
			current.push({ item, row: 1, left: row1Left })

			visit(
				index + 1,
				lastRow0Right,
				row1Left + item.labelWidth,
				item.anchorX,
				placedCount + 1,
				row1Count + 1,
				totalDrift + Math.abs(row1Left - item.idealLeft)
			)

			current.pop()
		}

		if (row0Left == null && row1Left == null) {
			visit(index + 1, lastRow0Right, lastRow1Right, lastRow1AnchorX, placedCount, row1Count, totalDrift)
		}
	}

	visit(0, -Infinity, -Infinity, -Infinity, 0, 0, 0)

	return best.placements
}

function solveLineGreedy(items: ReadonlyArray<LineCaptionItem>): PlacedLineItem[] {
	const placements: PlacedLineItem[] = []
	let lastRow0Right = -Infinity
	let lastRow1Right = -Infinity
	let lastRow1AnchorX = -Infinity

	for (const item of items) {
		const row0Left = tryRow0Left(item, lastRow0Right, lastRow1AnchorX)

		if (row0Left != null) {
			placements.push({ item, row: 0, left: row0Left })
			lastRow0Right = row0Left + item.labelWidth

			continue
		}

		const row1Left = tryRow1Left(item, lastRow0Right, lastRow1Right)

		if (row1Left != null) {
			placements.push({ item, row: 1, left: row1Left })
			lastRow1Right = row1Left + item.labelWidth
			lastRow1AnchorX = item.anchorX
		}
	}

	return placements
}

function buildPlacement(entry: PlacedLineItem): CaptionPlacement {
	const { item, row, left } = entry
	const top = row === 0 ? item.row0Top : item.row1Top
	const tickTop = item.fragmentBottom + TICK_OFFSET_TOP_PX
	const centerX = left + item.labelWidth / 2

	const needsTick =
		row === 1 ||
		item.labelWidth > item.fragmentWidth ||
		Math.abs(centerX - item.anchorX) > CENTER_DRIFT_TICK_THRESHOLD_PX

	const tickHeight = needsTick ? Math.max(0, top - TICK_OFFSET_BOTTOM_PX - tickTop) : 0

	return {
		key: item.key,
		tag: item.tag,
		left,
		top,
		width: item.labelWidth,
		row,
		anchorX: item.anchorX,
		tickTop,
		tickHeight,
	}
}

/**
 * Places each caption beneath its widest line fragment across up to two staggered rows.
 *
 * Captions stay inside the frame, avoid overlapping neighbors, and keep lower-row
 * leader ticks clear of upper-row text.
 */
export function placeRibbonCaptions(
	candidates: ReadonlyArray<CaptionCandidate>,
	bounds: CaptionFrameBounds,
	captionHeight: number
): CaptionPlacement[] {
	const lineGroups: LineCaptionItem[][] = []

	for (const candidate of candidates) {
		if (candidate.labelWidth <= 0 || !candidate.fragments.length) continue

		let bestFragment: TextRect | null = null

		for (const fragment of candidate.fragments) {
			if (!bestFragment || fragment.width > bestFragment.width) {
				bestFragment = fragment
			}
		}

		if (!bestFragment) continue

		const frameMinLeft = CAPTION_MARGIN_INLINE_PX
		const frameMaxLeft = bounds.frameWidth - CAPTION_MARGIN_INLINE_PX - candidate.labelWidth

		if (frameMaxLeft < frameMinLeft) continue

		const anchorX = (bestFragment.left + bestFragment.right) / 2 - bounds.frameLeft
		const idealLeft = Math.min(frameMaxLeft, Math.max(frameMinLeft, anchorX - candidate.labelWidth / 2))
		const rawMinLeft = Math.max(frameMinLeft, anchorX - candidate.labelWidth)
		const rawMaxLeft = Math.min(frameMaxLeft, anchorX)
		const minLeft = rawMinLeft <= rawMaxLeft ? rawMinLeft : idealLeft
		const maxLeft = rawMinLeft <= rawMaxLeft ? rawMaxLeft : idealLeft
		const fragmentBottom = bestFragment.bottom - bounds.frameTop
		const row0Top = fragmentBottom + CAPTION_OFFSET_TOP_PX
		const row1Top = row0Top + captionHeight + CAPTION_ROW_GAP_PX
		const canFitRow0 = row0Top >= 0 && row0Top + captionHeight <= bounds.frameHeight
		const canFitRow1 = row1Top >= 0 && row1Top + captionHeight <= bounds.frameHeight

		if (!canFitRow0 && !canFitRow1) continue

		const item: LineCaptionItem = {
			key: candidate.key,
			tag: candidate.tag,
			labelWidth: candidate.labelWidth,
			fragmentWidth: bestFragment.width,
			fragmentBottom,
			fragmentHeight: bestFragment.height,
			anchorX,
			idealLeft,
			minLeft,
			maxLeft,
			row0Top,
			row1Top,
			canFitRow0,
			canFitRow1,
		}

		const group = lineGroups.find((existing) => {
			const first = existing[0]

			if (!first) return false

			return (
				Math.abs(item.fragmentBottom - first.fragmentBottom) <=
				Math.min(item.fragmentHeight, first.fragmentHeight) * 0.5
			)
		})

		if (group) {
			group.push(item)
		} else {
			lineGroups.push([item])
		}
	}

	const placed: CaptionPlacement[] = []

	for (const group of lineGroups) {
		const sorted = group.toSorted((a, b) => a.anchorX - b.anchorX)
		const chosen = sorted.length <= MAX_EXACT_LINE_SPANS ? solveLineExact(sorted) : solveLineGreedy(sorted)

		for (const entry of chosen) {
			placed.push(buildPlacement(entry))
		}
	}

	return placed
}
