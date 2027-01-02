// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This module projects an address tree into XML.
 *
 *   Each component is one element.
 *   The element's direct text node holds the component's value.
 *
 *   Children nest as sub-elements for geographic or structural containment.
 *
 *   Attributes:
 *
 *   - `conf` holds the aggregated confidence in [0, 1] with two decimal places.
 *   - `start` / `end` hold character offsets in the raw input.
 *     Those offsets preserve source order beside the containment-derived element order.
 *   - `src` holds provenance for the assertion.
 *     The format is `<source>:<sourceID>` when both fields are present.
 *     It is `<source>` when only the broad category is set and omitted when neither is set.
 *   - `lat` / `lon` hold the resolver-supplied centroid.
 *     Emitted only when both are set.
 *   - `place` holds the resolver-supplied normalized place URI, such as `wof:101751119`.
 *     The serializer emits it when `node.placeID` is set.
 *     Callers that want the bare place ID without the vendor prefix can read this attribute.
 *   - Root `<address>` includes `raw`, the full input string for round-trip.
 *
 *   DOM failure mode: `element.textContent` on a mixed-content node returns the concatenation of
 *   all descendant text. Use `Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n =>
 *   n.nodeValue).join('').trim()` or XPath `text()` to get only the parent's own value.
 */

import type { AddressNode, AddressTree } from "@mailwoman/sdk/wire/geocode"

import { unknownSpans } from "#decoder/unknown-spans"
import { formatPlaceID } from "#resolver/synthetic-id-ranges"

export interface SerializeXMLOpts {
	/**
	 * Pretty-print with line breaks and indentation.
	 *
	 * @defaultValue `true`
	 */
	pretty?: boolean
	/**
	 * Include `conf` attribute on every component.
	 *
	 * @defaultValue `true`
	 */
	includeConf?: boolean
	/**
	 * Include `start` + `end` char-offset attributes.
	 *
	 * @defaultValue `true`
	 */
	includeOffsets?: boolean
	/**
	 * Include `src` provenance attribute when the node has source info.
	 *
	 * @defaultValue `true`
	 */
	includeSrc?: boolean
	/**
	 * Include `lat` + `lon` resolver-supplied centroid attrs when set on the node.
	 *
	 * @defaultValue `true`
	 */
	includeGeo?: boolean
	/**
	 * Include `place` resolver-supplied normalized place URI when set.
	 *
	 * @defaultValue `true`
	 */
	includePlace?: boolean
	/**
	 * Include `<alternative>` child elements for each runner-up resolver candidate on the node.
	 *
	 * When set and `node.alternatives` is populated, each runner-up is emitted as a
	 * self-closing element with `place`, `name`, `lat`, `lon`, `score` attributes.
	 *
	 * @defaultValue `false`, which keeps the output libpostal-compatible unless the caller asks.
	 */
	includeAlternatives?: boolean
	/**
	 * Emit `<unknown start end>…</unknown>` elements for all-O runs that no node covers.
	 * Those runs contain input the model left unclassified.
	 *
	 * Interleaved with the root components in source order, so the `<address>` children
	 * tile the raw input exactly. {@link includeAlternatives} uses the same default.
	 *
	 * @defaultValue `false`, which keeps the output libpostal-compatible unless the caller asks.
	 */
	includeUnknown?: boolean
}

/**
 * Escape XML metacharacters for double-quoted attribute values.
 *
 * Every attribute this serializer emits is double-quoted, so `'` needs no escape.
 * `escapeHTML` (`#strings/escape`) would escape the apostrophe.
 * That would change the serialized bytes shipped to callers.
 */
function escapeXml(s: string): string {
	return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}

function srcAttrValue(node: AddressNode): string | null {
	if (node.source && node.sourceID) return `${node.source}:${node.sourceID}`

	if (node.source) return node.source

	if (node.sourceID) return node.sourceID

	return null
}

/**
 * Centroid precision for resolver-supplied lat/lon.
 *
 * Six decimal places is about 11 cm at the equator, more than enough for a
 * postal-address resolver and short enough to stay readable.
 */
const GEO_PRECISION = 6

function attrs(node: AddressNode, opts: Required<SerializeXMLOpts>): string {
	const parts: string[] = []

	if (opts.includeOffsets) {
		parts.push(`start="${node.start}"`, `end="${node.end}"`)
	}

	if (opts.includeConf) {
		parts.push(`conf="${node.confidence.toFixed(2)}"`)
	}

	if (opts.includeSrc) {
		const src = srcAttrValue(node)

		if (src) {
			parts.push(`src="${escapeXml(src)}"`)
		}
	}

	// Emit lat + lon together.
	// A centroid is meaningless with only one coordinate, so a resolver that produces
	// one coordinate leaves both off the node.
	if (opts.includeGeo && node.lat && node.lon) {
		parts.push(`lat="${node.lat.toFixed(GEO_PRECISION)}"`, `lon="${node.lon.toFixed(GEO_PRECISION)}"`)
	}

	if (opts.includePlace && node.placeID) {
		parts.push(`place="${escapeXml(node.placeID)}"`)
	}

	// A span that holds several roles lists every role it holds, primary first,
	// for example `roles="region locality"`.
	// Emitted only when extra roles exist.
	if (node.interpretations && node.interpretations.length) {
		const roles = [node.tag, ...node.interpretations.map((i) => i.tag)]
		parts.push(`roles="${escapeXml(roles.join(" "))}"`)
	}

	return parts.length ? " " + parts.join(" ") : ""
}

interface AlternativeLike {
	id: number | string
	name: string
	placetype: string
	lat: number
	lon: number
	score: number
}

function serializeAlternatives(node: AddressNode, indent: string): string {
	if (!node.alternatives || !node.alternatives.length) return ""

	const lines = node.alternatives.map((raw) => {
		const alt = raw as AlternativeLike
		const place = typeof alt.id === "number" ? formatPlaceID(alt.id) : `wof:${alt.id}`

		const parts = [
			`place="${escapeXml(place)}"`,
			`name="${escapeXml(alt.name)}"`,
			`placetype="${escapeXml(alt.placetype)}"`,
			`lat="${alt.lat.toFixed(GEO_PRECISION)}"`,
			`lon="${alt.lon.toFixed(GEO_PRECISION)}"`,
			`score="${alt.score.toFixed(3)}"`,
		]

		return `${indent}<alternative ${parts.join(" ")} />`
	})

	return lines.join("\n")
}

function serializeNode(node: AddressNode, indent: string, opts: Required<SerializeXMLOpts>): string {
	const a = attrs(node, opts)
	const text = escapeXml(node.value)
	const nl = opts.pretty ? "\n" : ""
	const childIndent = opts.pretty ? indent + "\t" : ""

	const altsBlock = opts.includeAlternatives ? serializeAlternatives(node, childIndent) : ""
	const hasChildren = node.children.length > 0
	const hasAlts = altsBlock.length > 0

	if (!hasChildren && !hasAlts) {
		return `${indent}<${node.tag}${a}>${text}</${node.tag}>`
	}

	const childrenStr = node.children.map((c) => serializeNode(c, childIndent, opts)).join(nl)
	const inner = [childrenStr, altsBlock].filter((part) => part.length).join(nl)

	return `${indent}<${node.tag}${a}>${text}${nl}${inner}${nl}${indent}</${node.tag}>`
}

/**
 * Project an `AddressTree` to nested XML with optional confidence/offset attributes.
 */
export function decodeAsXML(tree: AddressTree, opts: SerializeXMLOpts = {}): string {
	const full: Required<SerializeXMLOpts> = {
		pretty: opts.pretty ?? true,
		includeConf: opts.includeConf ?? true,
		includeOffsets: opts.includeOffsets ?? true,
		includeSrc: opts.includeSrc ?? true,
		includeGeo: opts.includeGeo ?? true,
		includePlace: opts.includePlace ?? true,
		includeAlternatives: opts.includeAlternatives ?? false,
		includeUnknown: opts.includeUnknown ?? false,
	}

	const rawAttr = escapeXml(tree.raw)
	const nl = full.pretty ? "\n" : ""
	const indent = full.pretty ? "\t" : ""

	// Source-ordered XML for the root components.
	// When includeUnknown is set, interleave the all-O gaps as `<unknown>` elements by
	// start offset so the children tile the raw input losslessly.
	const entries: Array<{ start: number; xml: string }> = tree.roots.map((r) => ({
		start: r.start,
		xml: serializeNode(r, indent, full),
	}))

	if (full.includeUnknown) {
		for (const u of unknownSpans(tree)) {
			entries.push({
				start: u.start,
				xml: `${indent}<unknown start="${u.start}" end="${u.end}">${escapeXml(u.value)}</unknown>`,
			})
		}

		entries.sort((a, b) => a.start - b.start)
	}

	const children = entries.map((e) => e.xml).join(nl)

	return `<address raw="${rawAttr}">${nl}${children}${nl}</address>`
}
