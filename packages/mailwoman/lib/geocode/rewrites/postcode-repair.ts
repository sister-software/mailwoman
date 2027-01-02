// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The postcode-contradiction repair rung, firing only on a high-confidence
 *   letter-digit postcode shape whose span has no postcode node and whose every node
 *   is a wholly-contained street/house-number-family misread.
 */

import { collectNodes, firstNodeWhere, walkNodes } from "@mailwoman/core/decoder"
import type { QueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"

const MIN_FORMAT_CONFIDENCE = 0.9

/**
 * Minimum length for a bare letter-leading alphanumeric hit to qualify for contradiction repair.
 *
 * Shorter alphanumeric tokens such as 4-character highway routes (`US56`) and unit codes
 * (`LOT6`, `PH03`) or 5-character house numbers (`J6555`) match small national postcode grammars
 * (BM, AR, MT) at 0.95 confidence and must not overwrite street, unit, or house-number readings.
 */
const MIN_ALNUM_REPAIR_LENGTH = 6

/**
 * The tags the misread produces.
 *
 * Any other tag overlapping the format span vetoes the repair, because the rung
 * replaces a wrong reading and never a plausible one.
 */
const MISREAD_TAGS: ReadonlySet<string> = new Set([
	"street",
	"house_number",
	"street_suffix",
	"street_prefix",
	"unit",
	// A real PO Box surface can never match a letter-digit postcode format span,
	// so replacing a `po_box` reading such as `PO33 4DE` is safe.
	"po_box",
])

/**
 * Whether a hit is a postcode form distinguishable from anything else an address writes.
 *
 * Accepts a designated printed-prefix form (`CH-6454`, `〒100-0001`) or a letter-leading alphanumeric
 * form of at least {@link MIN_ALNUM_REPAIR_LENGTH} characters (`KT2 6AB`, `K1A 0B1`, `PO33 4DE`).
 * A form that starts with a digit, such as `1012 AB`, can be a house number and a direction.
 */
function isRepairable(hit: QueryShape["knownFormats"][number]): boolean {
	if (hit.format !== "postcode") return false

	if (hit.form === "designated") return true

	return hit.form === "alnum" && /^\p{L}/u.test(hit.span.body) && hit.span.body.length >= MIN_ALNUM_REPAIR_LENGTH
}

function overlaps(node: AddressNode, start: number, end: number): boolean {
	return node.start < end && node.end > start
}

function within(node: AddressNode, start: number, end: number): boolean {
	return node.start >= start && node.end <= end
}

/**
 * Repairs the tree in place when it has no postcode node, a high-confidence letter-digit
 * postcode span is present, and every node inside that span is a street/house-number misread.
 *
 * A tree that already has a postcode node never repairs, so the alternate-register retry
 * cannot double-fire and a second postcode cannot overwrite a unit or route token.
 *
 * @returns `true` when a repair was applied.
 */
export function repairPostcodeContradiction(tree: AddressTree, shape: QueryShape): boolean {
	if (anyNode(tree, (n) => n.tag === "postcode")) return false

	let repaired = false

	for (const hit of shape.knownFormats) {
		if (!isRepairable(hit) || hit.confidence < MIN_FORMAT_CONFIDENCE) continue

		const { start, end, body } = hit.span

		const touching = collectNodes(tree.roots, (n) => overlaps(n, start, end))

		if (!touching.length) continue

		if (!touching.every((n) => MISREAD_TAGS.has(n.tag) && within(n, start, end))) continue

		removeNodes(tree, new Set(touching))

		tree.roots.push({
			tag: "postcode",
			value: body,
			start,
			end,
			confidence: hit.confidence,
			children: [],
			metadata: { repaired: "postcode_shape_contradiction" },
		})

		repaired = true
	}

	return repaired
}

function anyNode(tree: AddressTree, predicate: (node: AddressNode) => boolean): boolean {
	return firstNodeWhere(tree.roots, predicate) !== null
}

function removeNodes(tree: AddressTree, doomed: ReadonlySet<AddressNode>): void {
	tree.roots = tree.roots.filter((n) => !doomed.has(n))

	for (const node of walkNodes(tree.roots)) {
		node.children = node.children.filter((n) => !doomed.has(n))
	}
}
