// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared component-eviction helpers for embedded spatial grid codes (Plus Codes and DIGIPINs).
 *
 * A spatial code is a coordinate claim rather than a postal component,
 * whatever tag the neural parser assigned to it.
 * These helpers strip the code span from parsed components and promote the next
 * clean span of the affected tag in `slotNodes` order.
 */

import { collectNodes, slotNodes } from "@mailwoman/core/decoder"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { escapeRegExp } from "@mailwoman/core/strings/regexp"
import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"

/**
 * A located spatial grid code span within a text string.
 */
export interface SpatialCodeSpan {
	readonly code: string
	readonly start: number
	readonly end: number
}

/**
 * Options controlling text-fallback boundary stripping for a spatial code format.
 */
export interface SpatialCodeEvictionOptions {
	/**
	 * Additional punctuation characters that belong inside the code token
	 * (for example `"+"` for Plus Codes or `"-"` for display-form DIGIPINs).
	 *
	 * Characters in this class are treated as token-internal in text-fallback boundary matching
	 * so a partial overlap inside a longer token isn't stripped.
	 */
	readonly tokenChars: string
}

/**
 * Removes a standalone occurrence of `code` from a merged span value and trims leftover separators.
 */
export function stripSpatialCodeFromSpan(value: string, code: string, tokenChars: string): string {
	const excluded = escapeRegExp(tokenChars)
	const boundary = String.raw`[^\p{L}\p{N}${excluded}]`

	const pattern = new RegExp(
		String.raw`(?:^|(?<=${boundary}))` + escapeRegExp(code) + String.raw`(?=$|${boundary})`,
		"giu"
	)

	const stripped = value.replaceAll(pattern, " ").replaceAll(/\s+/gu, " ").trim()

	return stripped.replaceAll(/^[\s,;:\-()]+|[\s,;:\-()]+$/gu, "").trim()
}

function cleanBeforeFragment(raw: string): string {
	return raw
		.replaceAll(/\s+/gu, " ")
		.replaceAll(/^[\s,;:-]+|[\s,;:\-(]+$/gu, "")
		.trim()
}

function cleanAfterFragment(raw: string): string {
	return raw
		.replaceAll(/\s+/gu, " ")
		.replaceAll(/^[\s,;:\-)]+|[\s,;:-]+$/gu, "")
		.trim()
}

/**
 * Removes the portion of a parsed node that overlaps a spatial code token, handling both
 * merged spans (`"QHFJ+X6 San Francisco"`, `"4P3-JK8-52C9 Bengaluru"`) and tokens the
 * neural parser split across multiple adjacent spans (`"7JVW"` + `"52GR+2V Block A"`).
 */
export function stripSpatialCodeFromNode(
	node: AddressNode,
	treeRaw: string,
	treeToken: SpatialCodeSpan | null,
	upperCode: string,
	tokenChars: string
): { overlaps: boolean; cleaned: string } {
	if (
		treeToken != null &&
		node.start >= 0 &&
		node.end <= treeRaw.length &&
		node.start < node.end &&
		node.start < treeToken.end &&
		node.end > treeToken.start
	) {
		const before = node.start < treeToken.start ? cleanBeforeFragment(treeRaw.slice(node.start, treeToken.start)) : ""
		const after = node.end > treeToken.end ? cleanAfterFragment(treeRaw.slice(treeToken.end, node.end)) : ""
		const cleaned = before && after ? `${before} ${after}` : before || after

		return { overlaps: true, cleaned }
	}

	const trimmed = node.value.trim()

	if (trimmed.toUpperCase() === upperCode) {
		return { overlaps: true, cleaned: "" }
	}

	if (trimmed.toUpperCase().includes(upperCode)) {
		const cleaned = stripSpatialCodeFromSpan(trimmed, upperCode, tokenChars)

		if (cleaned !== trimmed) {
			return { overlaps: true, cleaned }
		}
	}

	return { overlaps: false, cleaned: trimmed }
}

/**
 * The component slots the parse can use for a spatial-code token.
 */
const COMPONENT_SLOTS = new Set([
	"locality",
	"region",
	"postcode",
	"house_number",
	"street",
	"venue",
	"dependent_locality",
	"unit",
] as const)

type ComponentSlot = typeof COMPONENT_SLOTS extends Set<infer T> ? T : never

/**
 * Street-name tags that `assembleStreetName` combines into `GeocodeResult.street`.
 */
const STREET_NAME_TAGS: ReadonlySet<string> = new Set([
	"street",
	"street_prefix",
	"street_prefix_particle",
	"street_suffix",
])

/**
 * Reassembles a `street` node's name-containing subtree after stripping any overlap with the code.
 */
function cleanStreetName(
	streetNode: AddressNode,
	treeRaw: string,
	treeToken: SpatialCodeSpan | null,
	upperCode: string,
	tokenChars: string
): string {
	const parts = collectNodes([streetNode], (n) => STREET_NAME_TAGS.has(n.tag) && n.value.trim())

	parts.sort((a, b) => a.start - b.start)

	return parts
		.map((n) => stripSpatialCodeFromNode(n, treeRaw, treeToken, upperCode, tokenChars).cleaned)
		.filter((part) => part.length > 0)
		.join(" ")
}

/**
 * Evicts a recognized spatial code token (and any split fragments overlapping its span) from every
 * slot it landed in, letting the next clean span of that tag take the slot in `slotNodes` order.
 *
 * When the parser merges the code into a local suffix span such as `Block A`, `House 2B`,
 * or `Apt 4B`, this strips only the code overlap and keeps the remaining suffix.
 */
export function evictSpatialCodeFromComponents(
	result: GeocodeResult,
	tree: AddressTree,
	token: string,
	findToken: (text: string) => SpatialCodeSpan | null,
	options: SpatialCodeEvictionOptions
): void {
	const upper = token.toUpperCase()
	const treeRaw = tree.raw
	const treeToken = treeRaw ? findToken(treeRaw) : null
	const { tokenChars } = options
	const components = result.components as Partial<Record<string, string>>
	const orderedNodes = slotNodes(tree.roots)

	const overlappingNodes = collectNodes(
		tree.roots,
		(n) => stripSpatialCodeFromNode(n, treeRaw, treeToken, upper, tokenChars).overlaps
	)

	if (!overlappingNodes.length) return

	const affectedTags = new Set(overlappingNodes.map((n) => n.tag))
	const evictedValuesByTag = new Map<string, Set<string>>()
	const promotedValuesByTag = new Map<string, string>()

	for (const node of overlappingNodes) {
		const { cleaned } = stripSpatialCodeFromNode(node, treeRaw, treeToken, upper, tokenChars)
		const tag = node.tag
		const rawTrimmed = node.value.trim()
		const current = components[tag]

		if (!cleaned) {
			let evicted = evictedValuesByTag.get(tag)

			if (!evicted) {
				evicted = new Set()
				evictedValuesByTag.set(tag, evicted)
			}

			evicted.add(rawTrimmed)

			const replacement =
				orderedNodes
					.filter((n) => n.tag === tag)
					.map((n) => stripSpatialCodeFromNode(n, treeRaw, treeToken, upper, tokenChars).cleaned)
					.find((value) => value.length > 0) ?? null

			if (current && current.trim() === rawTrimmed) {
				if (replacement) {
					components[tag] = replacement
					promotedValuesByTag.set(tag, replacement)
				} else {
					Reflect.deleteProperty(components, tag)
				}
			}

			if (COMPONENT_SLOTS.has(tag as ComponentSlot) && tag !== "street") {
				const slot = tag as ComponentSlot

				if (result[slot] && result[slot]!.trim() === rawTrimmed) {
					result[slot] = replacement
				}
			}

			continue
		}

		if (cleaned === rawTrimmed) continue

		if (current && current.trim() === rawTrimmed) {
			components[tag] = cleaned
		}

		if (COMPONENT_SLOTS.has(tag as ComponentSlot) && tag !== "street") {
			const slot = tag as ComponentSlot

			if (result[slot] && result[slot]!.trim() === rawTrimmed) {
				result[slot] = cleaned
			}
		}
	}

	if (result.street != null && [...affectedTags].some((tag) => STREET_NAME_TAGS.has(tag))) {
		result.street =
			orderedNodes
				.filter((n) => n.tag === "street")
				.map((n) => cleanStreetName(n, treeRaw, treeToken, upper, tokenChars))
				.find((value) => value.length > 0) ?? null
	}

	if (result.dropped_components?.length) {
		const filtered = result.dropped_components.filter((entry) => {
			if (evictedValuesByTag.get(entry.tag)?.has(entry.value.trim())) return false

			if (promotedValuesByTag.get(entry.tag) === entry.value.trim()) return false

			return true
		})

		for (const entry of filtered) {
			const replacement = components[entry.tag]

			if (replacement && evictedValuesByTag.get(entry.tag)?.has(entry.kept.trim())) {
				entry.kept = replacement
			}
		}

		result.dropped_components = filtered.length ? filtered : null
	}
}
