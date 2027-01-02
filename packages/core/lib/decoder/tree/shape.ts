// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tree-shape predicates over an `AddressTree`, the shared stack walk behind the
 *   pipeline's bare-tree guards and the lone bare toponym conditions.
 *
 *   - {@link isBareTreeOf} holds every value-containing node to the given tag.
 *     Several tags are allowed.
 *   - {@link loneValueNode} answers with the tree's single value-containing node.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"

import { flatten } from "#decoder/serialize/tuples"
import { walkNodes } from "#decoder/tree/walk"
/**
 * The separator between consecutive component tags in a canonical ordered shape string.
 *
 * Corpus retention tables, realized training records (`trainer-loop/src/realized.rs`), shape
 * queries, and runtime shape-exposure diagnostics all join ordered tags with this separator.
 */
export const SHAPE_SEPARATOR = " -> "

/**
 * Formats an ordered sequence of component tags into its canonical ordered shape string,
 * or returns `null` when the sequence is empty.
 *
 * Repeated tags stay in source order rather than collapsing into an unordered set.
 */
export function orderedShapeOf(spanTags: readonly string[]): string | null {
	return spanTags.length ? spanTags.join(SHAPE_SEPARATOR) : null
}

/**
 * Builds the country–shape key (`<country>|<ordered_shape>`) used by retention tables
 * and training shape-count records.
 */
export function shapeKeyOf(country: string, spanTags: readonly string[]): string {
	return `${country}|${spanTags.join(SHAPE_SEPARATOR)}`
}

/**
 * Splits a `<country>|<ordered_shape>` key produced by {@linkcode shapeKeyOf} into
 * its normalized uppercase country code and ordered shape string.
 *
 * Returns `null` when either side is missing.
 */
export function parseCountryShapeKey(key: string): { country: string; shape: string } | null {
	const separator = key.indexOf("|")

	if (separator <= 0 || separator === key.length - 1) return null

	const country = key.slice(0, separator).trim().toUpperCase()
	const shape = key.slice(separator + 1).trim()

	if (!country || !shape) return null

	return { country, shape }
}

/**
 * True when every node in the tree either has `tag` or bears no value.
 *
 * A tag-matching node counts even when its value is empty.
 * The guard asks whether the parser emitted this shape.
 *
 * Any other tag with a non-empty value disqualifies.
 * False for a tree with no `tag` node at all.
 */
export function isBareTreeOf(tree: AddressTree, tag: ComponentTag): boolean {
	let sawTag = false

	for (const node of walkNodes(tree.roots)) {
		if (node.tag === tag) {
			sawTag = true
		} else if (node.value.trim() !== "") return false
	}

	return sawTag
}

/**
 * The tree's single value-containing node, or null when the tree holds none or more than one.
 *
 * Callers check on the returned node's `tag`.
 * The quantifier ("this is the whole query") is what this walk answers.
 */
export function loneValueNode(tree: AddressTree): AddressNode | null {
	let lone: AddressNode | null = null

	for (const node of walkNodes(tree.roots)) {
		if (node.value.trim()) {
			if (lone) return null
			lone = node
		}
	}

	return lone
}

/**
 * One flattened node, projected for display.
 *
 * A structural copy rather than the `AddressNode` itself: a consumer rendering
 * a span list must not be handed the live node.
 * Its `children` and `metadata` invite a walk it has already been given the result of.
 */
export interface FlatTreeNode {
	tag: ComponentTag
	value: string
	confidence: number
	start: number
	end: number
	/**
	 * Where the assertion came from, one of `rule`, `neural`, `resolver`.
	 *
	 * Included because a span that keeps its tag, its text and its confidence while its
	 * source moves from `resolver` to `neural` has lost its gazetteer backing.
	 * A projection that drops this reports that span as unchanged.
	 */
	source: string | null
	sourceID: string | null
	/**
	 * The resolver's answer for this span, when one won.
	 *
	 * Included for the same reason `source` is.
	 * A projection that keeps only the text and the tag cannot tell a span that resolved
	 * to a different place from one that didn't move at all.
	 *
	 * `alternatives` is reduced to its length.
	 * Consumers read the retrieval breadth.
	 *
	 * Candidate objects would invite a walk that this projection already performed.
	 */
	placeID: string | null
	lat: number | null
	lon: number | null
	alternatives: number | null
}

/**
 * Flatten a tree to its nodes in source order, sorted by `start`, the order `decodeAsTuples` means.
 *
 * A traversal-order walk is the obvious implementation and is wrong here.
 * It coincides with source order only while every parent's span precedes its children's.
 * The decoder doesn't promise that ordering.
 *
 * The tuple projection already sorts the results, so the same order makes a rendered
 * span list and `decodeAsTuples` agree by construction.
 */
export function flattenTreeNodes(tree?: AddressTree | null): FlatTreeNode[] {
	if (!tree) return []

	const all: AddressNode[] = []

	for (const root of tree.roots) {
		flatten(root, all)
	}

	return all
		.map((node) => ({
			tag: node.tag,
			value: node.value,
			confidence: node.confidence,
			start: node.start,
			end: node.end,
			source: node.source ?? null,
			sourceID: node.sourceID ?? null,
			placeID: node.placeID ?? null,
			lat: node.lat ?? null,
			lon: node.lon ?? null,
			alternatives: node.alternatives?.length ?? null,
		}))
		.toSorted((a, b) => a.start - b.start || a.end - b.end)
}

/**
 * Extracts the ordered component-tag sequence from an {@linkcode AddressTree} in source text order.
 *
 * The `[start, end)` sort recovers the exact BIO span sequence emitted before parent-child
 * attachment, matching the `span_tags` ordering recorded on training rows.
 *
 * @public
 */
export function orderedShapeTagsOfTree(tree?: AddressTree | null): ComponentTag[] {
	return flattenTreeNodes(tree).map((node) => node.tag)
}

/**
 * Extracts the canonical ordered shape string from an {@linkcode AddressTree}.
 *
 * Returns `null` when the tree contains zero spans.
 */
export function orderedShapeOfTree(tree?: AddressTree | null): string | null {
	return orderedShapeOf(orderedShapeTagsOfTree(tree))
}
