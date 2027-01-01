// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Handler for `POST /format`.
 */

import type { OpenAPIHono } from "@hono/zod-openapi"
import { withEngineStamp } from "@mailwoman/api-kit/engine-stamp"
import { toHonoRoute } from "@mailwoman/api-kit/hono-operation"
import { toS42Elements } from "@mailwoman/codex/address/crosswalk"
import { formatAddress, type FormatAddressOptions } from "@mailwoman/codex/address/format"
import { canonicalKey } from "@mailwoman/codex/address/key"
import type { AddressScript } from "@mailwoman/codex/address/layouts"
import type { ComponentDict } from "@mailwoman/codex/address/render"
import {
	isPostalStandard,
	POSTAL_STANDARDS,
	standardizeComponents,
	type PostalStandard,
} from "@mailwoman/codex/address/standardize"
import type { ComponentTag } from "@mailwoman/codex/component"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"

import { FormatAddressOperation } from "#operations/format-address"

/**
 * Collapse multi-span component values to their first span for formatter templates.
 */
export function toComponentDict(components: Record<string, string | string[]>): ComponentDict {
	const out: ComponentDict = {}

	for (const [key, value] of Object.entries(components)) {
		const first = Array.isArray(value) ? value[0] : value

		if (first) {
			out[key as ComponentTag] = first
		}
	}

	return out
}

/**
 * Register `POST /format` on `app`.
 */
export function registerFormatRoute(app: OpenAPIHono, stamp: EngineStamp | undefined): void {
	app.openapi(toHonoRoute(FormatAddressOperation), (c) => {
		const {
			components,
			country,
			standard: bodyStandard,
			includeS42Elements: bodyIncludeS42,
			options: formatOptions,
		} = c.req.valid("json")

		const optionStandard = formatOptions["standard"]

		if (optionStandard != null && !isPostalStandard(optionStandard)) {
			return c.json(
				{
					error: "invalid postal standard",
					detail: `standard must be one of: ${POSTAL_STANDARDS.join(", ")}`,
				},
				400
			)
		}

		const standard: PostalStandard | undefined = bodyStandard ?? optionStandard ?? undefined
		const optionIncludeS42 = formatOptions["includeS42Elements"]

		const includeS42Elements = bodyIncludeS42 ?? (typeof optionIncludeS42 === "boolean" ? optionIncludeS42 : undefined)

		const dict = toComponentDict(components)
		const key = canonicalKey(dict)

		if (standard) {
			const script =
				formatOptions["script"] === "local" || formatOptions["script"] === "latin"
					? (formatOptions["script"] as AddressScript)
					: undefined

			const standardized = standardizeComponents(dict, country, {
				standard,
				...(script ? { script } : {}),
				...(typeof formatOptions["singleLine"] === "boolean" ? { singleLine: formatOptions["singleLine"] } : {}),
				...(typeof formatOptions["separator"] === "string" ? { separator: formatOptions["separator"] } : {}),
				...(includeS42Elements != null ? { includeS42Elements } : {}),
			})

			return c.json(
				withEngineStamp(
					{
						formatted: standardized.formatted,
						canonicalKey: key,
						lines: [...standardized.lines],
						standard: standardized.resolvedStandard,
						issues: [...standardized.issues],
						...(standardized.s42Elements ? { s42Elements: standardized.s42Elements } : {}),
					},
					stamp
				),
				200
			)
		}

		const opts = formatOptions as FormatAddressOptions
		const formatted = formatAddress(dict, country, opts)

		const envelope =
			opts.singleLine || opts.separator
				? formatAddress(dict, country, { ...opts, singleLine: false, separator: undefined })
				: formatted

		// oxlint-disable-next-line mailwoman/prefer-spliterator -- one rendered postal envelope has at most ~10 lines
		const lines = envelope ? envelope.split("\n").filter((line) => line.length > 0) : []

		return c.json(
			withEngineStamp(
				{
					formatted,
					canonicalKey: key,
					lines,
					...(includeS42Elements ? { s42Elements: toS42Elements(dict, { country }) } : {}),
				},
				stamp
			),
			200
		)
	})
}
