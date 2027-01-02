// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Libpostal-compatible JSON projection.
 *
 *   Flattens the tree to `{ tag: value }`, one value per tag as libpostal does.
 *   When a tag occurs twice the span that `slotNodes` ranks first takes the slot:
 *   a grounded span before an ungrounded one, then document order for an administrative
 *   or postal rung and label confidence for every other tag.
 *   Use `decodeAsTuples` if order or repetition matters.
 *
 *   A multi-role node, such as a city-state span tagged `region` that also
 *   plays `locality`, emits one entry per role from its `interpretations`,
 *   so `out.locality` still surfaces for a completed city-state.
 *   Every role shares the span's `value`.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { z } from "zod"

import { slotNodes } from "#decoder/tree/walk"
import { ComponentTagSchema } from "#decoder/types"
import { type UnknownSpan, unknownSpans } from "#decoder/unknown-spans"

/**
 * A span the flat projection couldn't represent.
 * This type records why.
 *
 * The flat map holds one value per tag.
 * A tree carrying two `locality` spans emits one and drops the other.
 *
 * `region: null` can mean the input had no region.
 * It can also mean the projection dropped an input region.
 */
export const DroppedSpanSchema = z.object({
	/**
	 * The tag the span holds.
	 *
	 * It is always one already present in the output, because a drop happens only when the slot was taken.
	 */
	tag: ComponentTagSchema,
	/**
	 * The value that was discarded.
	 */
	value: z.string(),
	/**
	 * The value that held the slot, so a reader can see which of the two survived without re-walking the tree.
	 */
	kept: z.string(),
})

export type DroppedSpan = z.infer<typeof DroppedSpanSchema>

/**
 * Options for {@link decodeAsJSON}.
 */
export interface SerializeJSONOpts {
	/**
	 * Add an `unknown` array of the all-O spans the model left unclassified.
	 *
	 * The default false keeps the output libpostal-compatible (a flat tag→value map)
	 * unless the caller asks for the gaps.
	 */
	includeUnknown?: boolean
	/**
	 * Add a `dropped` array naming every span first-occurrence-wins discarded.
	 *
	 * The default false keeps the output libpostal-compatible.
	 * The geocode path opts in because a silently deleted component is the one
	 * thing a caller cannot recover for itself.
	 */
	includeDropped?: boolean
}

/**
 * Place one node's tag and alternative interpretations into the flat map.
 *
 * The caller walks nodes in `slotNodes` order, so the first node to reach a tag holds it.
 * The function records every span a taken slot deleted.
 */
function place(node: AddressNode, out: Partial<Record<ComponentTag, string>>, dropped: DroppedSpan[]): void {
	if (node.tag in out) {
		if (out[node.tag] !== node.value) {
			dropped.push({ tag: node.tag, value: node.value, kept: out[node.tag]! })
		}
	} else {
		out[node.tag] = node.value
	}

	if (node.interpretations) {
		for (const interp of node.interpretations) {
			if (!(interp.tag in out)) {
				out[interp.tag] = node.value
			} else if (out[interp.tag] !== node.value) {
				dropped.push({ tag: interp.tag, value: node.value, kept: out[interp.tag]! })
			}
		}
	}
}

/**
 * Project an `AddressTree` to a flat libpostal-style component map.
 */
export function decodeAsJSON(tree: AddressTree): Partial<Record<ComponentTag, string>>

export function decodeAsJSON(
	tree: AddressTree,
	opts: SerializeJSONOpts
): Partial<Record<ComponentTag, string>> & { unknown?: UnknownSpan[]; dropped?: DroppedSpan[] }

export function decodeAsJSON(
	tree: AddressTree,
	opts: SerializeJSONOpts = {}
): Partial<Record<ComponentTag, string>> & { unknown?: UnknownSpan[]; dropped?: DroppedSpan[] } {
	const out: Partial<Record<ComponentTag, string>> & { unknown?: UnknownSpan[]; dropped?: DroppedSpan[] } = {}
	const dropped: DroppedSpan[] = []

	// Grounded spans first, then text order — the same order the result slots read (tree-shape.ts).
	for (const node of slotNodes(tree.roots)) {
		place(node, out, dropped)
	}

	// Always emit `unknown`, even `[]`, when asked, so a consumer that opted in can iterate it without a presence check.
	if (opts.includeUnknown) {
		out.unknown = unknownSpans(tree)
	}

	// Always emitted when asked, `[]` included, so a caller that has to presence-check
	// cannot tell "no field was dropped" from "this build doesn't report drops".
	if (opts.includeDropped) {
		out.dropped = dropped
	}

	return out
}
