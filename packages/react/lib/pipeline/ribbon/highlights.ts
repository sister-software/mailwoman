// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Manages shared CSS Custom Highlight API registrations and DOM text-offset ranges for ribbon editors.
 */

import type { RibbonConfidenceTier } from "#pipeline/ribbon/spans"

/**
 * CSS highlight pseudo-element names registered on `CSS.highlights`.
 */
const RIBBON_HIGHLIGHT_NAMES: Readonly<Record<RibbonConfidenceTier, string>> = {
	high: "mw-ribbon-high",
	mid: "mw-ribbon-mid",
	low: "mw-ribbon-low",
	neutral: "mw-ribbon-neutral",
}

const TIERS: ReadonlyArray<RibbonConfidenceTier> = ["high", "mid", "low", "neutral"]

interface HighlightLike {
	add(range: AbstractRange): unknown
}

interface HighlightConstructorLike {
	new (...ranges: AbstractRange[]): HighlightLike
}

interface HighlightRegistryLike {
	set(name: string, highlight: HighlightLike): unknown
	delete(name: string): boolean
}

const rangesByTier: Record<RibbonConfidenceTier, Map<symbol, Range[]>> = {
	high: new Map(),
	mid: new Map(),
	low: new Map(),
	neutral: new Map(),
}

function getHighlightAPI(): { registry: HighlightRegistryLike; HighlightCtor: HighlightConstructorLike } | null {
	const css = (globalThis as { CSS?: { highlights?: HighlightRegistryLike } }).CSS
	const ctor = (globalThis as { Highlight?: HighlightConstructorLike }).Highlight

	if (!css?.highlights || typeof ctor !== "function") return null

	return { registry: css.highlights, HighlightCtor: ctor }
}

function syncTier(tier: RibbonConfidenceTier): void {
	const api = getHighlightAPI()

	if (!api) return

	const allRanges: Range[] = []

	for (const ranges of rangesByTier[tier].values()) {
		for (const range of ranges) {
			allRanges.push(range)
		}
	}

	const name = RIBBON_HIGHLIGHT_NAMES[tier]

	if (allRanges.length) {
		api.registry.set(name, new api.HighlightCtor(...allRanges))
	} else {
		api.registry.delete(name)
	}
}

/**
 * Replaces the registered highlight ranges owned by one editor instance and syncs `CSS.highlights`.
 */
export function setEditorHighlightRanges(owner: symbol, byTier: Record<RibbonConfidenceTier, Range[]>): void {
	for (const tier of TIERS) {
		const ranges = byTier[tier]

		if (ranges.length) {
			rangesByTier[tier].set(owner, ranges)
		} else {
			rangesByTier[tier].delete(owner)
		}

		syncTier(tier)
	}
}

/**
 * Removes all highlight ranges owned by one editor instance and syncs `CSS.highlights`.
 */
export function clearEditorHighlightRanges(owner: symbol): void {
	for (const tier of TIERS) {
		if (rangesByTier[tier].delete(owner)) {
			syncTier(tier)
		}
	}
}

/**
 * Collects all `Text` nodes inside `root` in document order without mutating the DOM.
 */
function collectTextNodes(root: Node): Text[] {
	const nodes: Text[] = []
	const ownerDocument = root.ownerDocument ?? document
	const walker = ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)

	for (let current = walker.nextNode(); current; current = walker.nextNode()) {
		nodes.push(current as Text)
	}

	return nodes
}

/**
 * Reads the plain text inside a `contenteditable="plaintext-only"` element across all of its text nodes.
 */
export function readEditablePlainText(root: HTMLElement): string {
	const textNodes = collectTextNodes(root)

	if (!textNodes.length) return ""

	let combined = ""

	for (const node of textNodes) {
		combined += node.data
	}

	return combined
}

/**
 * Builds a DOM `Range` covering UTF-16 character offsets `[start, end)` across the text nodes of `root`.
 */
export function createTextRange(root: HTMLElement, start: number, end: number): Range | null {
	if (start < 0 || end <= start) return null

	const textNodes = collectTextNodes(root)
	let offset = 0
	let startNode: Text | null = null
	let startLocal = 0
	let endNode: Text | null = null
	let endLocal = 0

	for (const node of textNodes) {
		const length = node.data.length
		const nodeEnd = offset + length

		if (!startNode && start >= offset && start < nodeEnd) {
			startNode = node
			startLocal = start - offset
		}

		if (startNode && end >= offset && end <= nodeEnd) {
			endNode = node
			endLocal = end - offset

			break
		}

		offset = nodeEnd
	}

	if (!startNode || !endNode) return null

	const range = (root.ownerDocument ?? document).createRange()
	range.setStart(startNode, startLocal)
	range.setEnd(endNode, endLocal)

	return range
}
