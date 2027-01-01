// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Input coercions shared by every operation schema.
 *
 *   An adapter hands an operation `--key value` pairs with the value still a string,
 *   or `true` for a bare flag. the schema is the one place a type is decided,
 *   so these helpers are how a flag becomes a boolean and a comma list becomes an array.
 */

import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { z } from "zod"

/**
 * A boolean flag: absent → false; `--flag` → true; `--flag true|false|1|0` → as written.
 */
export const flag = z
	.union([z.boolean(), z.string()])
	.optional()
	.transform((value) => value === true || value === "true" || value === "1")

/**
 * A boolean flag that defaults to true and is turned off with `--no-flag`.
 */
export const flagDefaultOn = z
	.union([z.boolean(), z.string()])
	.optional()
	.transform((value) => value == null || value === true || value === "true" || value === "1")

/**
 * An optional string.
 *
 * A bare `--key` with no value is refused rather than read as the string "true".
 */
export const text = z.string().optional()

/**
 * A comma-separated list, or absent → `[]`.
 */
export const list = z
	.string()
	.optional()
	.transform((value) => (value ? extractDelimited(value) : []))
