// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Stamp each parsed span with the ISO 15924 script it is written in.
 *
 * This lives in `mailwoman` rather than in either package it draws on.
 * `@mailwoman/recognizer` owns `rangeScript` and cannot depend on `@mailwoman/core`.
 *
 * `@mailwoman/core` owns `AddressTree` and may not depend on `recognizer`.
 *
 * The entry package depends on both, so the join happens once here.
 */

import { walkNodes } from "@mailwoman/core/decoder"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import { rangeScript } from "@mailwoman/recognizer/query-shape/script-run"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

/**
 * Write `script` onto every node of `tree`, in place.
 *
 * `text` must be the string the node offsets index into.
 * The normalized input rather than the raw one, since that's what the classifier labeled.
 *
 * The raw string would silently mis-range every span on any input normalization touched.
 *
 * The tokens are classified here rather than read off the pipeline's `QueryShapeLite`,
 * whose per-token `script` is optional and typed as a plain string: narrowing that back
 * to the registry's script code would be a cast asserting what this call can compute.
 * It is one engine call over an address-length string, next to a model inference.
 */
export function stampSpanScripts(tree: AddressTree, text: string): void {
	const { tokenClasses } = computeQueryShape(text)

	for (const node of walkNodes(tree.roots)) {
		node.script = rangeScript(tokenClasses, node.start, node.end)
	}
}
