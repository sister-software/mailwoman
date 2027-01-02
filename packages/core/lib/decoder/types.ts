// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Types for decoded address trees and the labeled tokens they're built from.
 */

import { type BIOLabel, COMPONENT_TAGS, type ComponentTag } from "@mailwoman/codex/component"
import { isPlainObject } from "@mailwoman/sdk/values/objects"
import type { AddressNode, AddressNodeInterpretation, AddressTree } from "@mailwoman/sdk/wire/geocode"
import { z } from "zod"

/**
 * One token with its predicted label, confidence and offsets into the original input.
 */
export interface DecoderToken {
	/**
	 * The token piece as emitted, including any leading-space marker.
	 */
	piece: string
	/**
	 * The inclusive start offset in the original input.
	 */
	start: number
	/**
	 * The exclusive end offset in the original input.
	 */
	end: number
	/**
	 * The predicted BIO label.
	 */
	label: BIOLabel
	/**
	 * The softmax confidence of the label, in `[0, 1]`.
	 */
	confidence: number
	/**
	 * The highest-scoring label of another component tag in this piece's emission row,
	 * and the decoded label's lead over it in the row's log space.
	 *
	 * Absent when the decoder doesn't report it, or when every other tag in the row is unreachable.
	 */
	runnerUp?: { label: BIOLabel; margin: number }
}

/**
 * The largest emission lead at which a span's runner-up tag becomes an `interpretations` entry.
 *
 * Emissions are in log space, so a lead of `ln 2` means the runner-up's probability
 * is at least half the decoded label's.
 */
export const INTERPRETATION_MARGIN = Math.LN2

/**
 * A secondary tag assigned to an address span.
 */
export type Interpretation = Omit<AddressNodeInterpretation, "tag"> & {
	tag: ComponentTag
}

/**
 * Every recognized address component tag, as a schema.
 */
export const ComponentTagSchema = z
	.enum(COMPONENT_TAGS)
	.meta({ id: "ComponentTag", description: "A recognized address component tag." })

/**
 * The wire schema of an {@link AddressNode}.
 *
 * The node is recursive, so the schema checks only that the value is an object and documents the rest.
 */
export const AddressNodeSchema = z.custom<AddressNode>(isPlainObject).meta({
	id: "AddressNode",
	type: "object",
	additionalProperties: true,
	description: "A decoded address-tree node: a tag, its span, and its children.",
})

/**
 * The wire schema of an {@link AddressTree}.
 */
export const AddressTreeSchema = z.custom<AddressTree>(isPlainObject).meta({
	id: "AddressTree",
	type: "object",
	properties: { raw: { type: "string" }, roots: { type: "array", items: { type: "object" } } },
	required: ["raw", "roots"],
	additionalProperties: true,
	description: "A decoded address: the raw input and its top-level component nodes.",
})

/**
 * One parsed component in reading order: a `ComponentTag` and the text it covers.
 *
 * HTTP surfaces put a list of these beside the full {@link AddressTree}.
 */
export const ParseComponentSchema = z
	.object({ tag: z.string(), value: z.string() })
	.meta({ id: "ParseComponent", description: "One parsed component in reading order." })

export type ParseComponent = z.infer<typeof ParseComponentSchema>
