// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reassemble the full parsed street name from a street node's subtree.
 *
 *   `street.value` by itself is the bare base ("Sheldon" for "East Sheldon Rd"), so the
 *   result surface rebuilds the name from every name-containing tag, ordered by span offset.
 */

import { collectNodes } from "@mailwoman/core/decoder"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"

/**
 * Street-name component tags.
 *
 * The name-containing subtree of a `street` node, where `street.value` by itself
 * is the bare base ("Sheldon" for "East Sheldon Rd").
 *
 * Mirrors the resolver's `assembleStreetValue` and surfaces the full parsed street on the result,
 * so a house-grade forward consumer renders "Boulevard du Palais" rather than just "Palais".
 */
const STREET_NAME_TAGS = new Set(["street", "street_prefix", "street_prefix_particle", "street_suffix"])

/**
 * Reassemble the full parsed street name from a street node's name-containing
 * subtree, ordered by span offset.
 */
export function assembleStreetName(streetNode: AddressNode): string {
	const parts = collectNodes([streetNode], (n) => STREET_NAME_TAGS.has(n.tag) && n.value.trim())

	parts.sort((a, b) => a.start - b.start)

	return parts.map((n) => n.value.trim()).join(" ")
}
