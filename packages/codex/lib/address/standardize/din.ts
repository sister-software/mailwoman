// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * DIN 5008 / Deutsche Post postal standardization rules.
 *
 * Preserves German mixed case and characters (`ß`, `ä`, `ö`, `ü`).
 * Strips legacy `D-` / `DE-` postcode prefixes.
 *
 * Formats `Postfach` numbers in right-aligned digit pairs (`10 64 38`).
 */

import type { AddressLayout } from "#address/layout"
import { ADDRESS_LAYOUTS } from "#address/layouts"
import type { ComponentDict } from "#address/render"
import type { ComponentTag } from "#component"
import { formatPostfachNumber } from "#de/postfach"
import { normalizePLZ } from "#de/postleitzahl"

/**
 * Recognizes German Postfach phrases (`Postfach`, `Postf.`, `PF`, `Pf.`) followed by digits.
 */
const DE_POSTFACH_PATTERN = /^(?:postfach|postf\.?|p\.?\s*f\.?)\s*([\d\s]+)$/iu

/**
 * Digit count of Deutsche Post's standard six-digit Postfach example (`10 64 38`).
 */
const STANDARD_POSTFACH_DIGIT_LENGTH = 6

/**
 * Formats a German Postfach digit string into right-aligned pairs per DIN 5008 §16.2:
 * six digits use {@linkcode formatPostfachNumber} (`10 64 38`), five digits become `1 23 45`,
 * four digits become `12 34`, and three digits become `1 23`.
 */
function spacePostfachDigits(rawDigits: string): string {
	const digits = rawDigits.replaceAll(/\s+/gu, "")

	if (digits.length === STANDARD_POSTFACH_DIGIT_LENGTH) return formatPostfachNumber(digits)

	if (digits.length <= 2) return digits

	const groups: string[] = []
	let end = digits.length

	while (end > 0) {
		const start = Math.max(0, end - 2)

		groups.unshift(digits.slice(start, end))
		end = start
	}

	return groups.join(" ")
}

/**
 * Normalizes a German Postfach field to `"Postfach <paired digits>"`.
 */
function standardizeDEPostfach(raw: string): string {
	const trimmed = raw.trim().replaceAll(/\s+/gu, " ")
	const match = DE_POSTFACH_PATTERN.exec(trimmed)

	if (!match) return trimmed

	const digits = match[1]!.replaceAll(/\s+/gu, "")

	if (!/^\d+$/u.test(digits)) return trimmed

	return `Postfach ${spacePostfachDigits(digits)}`
}

/**
 * Internal result of {@linkcode standardizeDIN5008}.
 */
export interface DIN5008StandardizationResult {
	readonly components: ComponentDict
	readonly layout: AddressLayout
	readonly changes: ReadonlyArray<{
		readonly field: ComponentTag
		readonly before: string
		readonly after: string
		readonly reason: string
	}>
	readonly issues: ReadonlyArray<{
		readonly code: "unrecognized_postcode"
		readonly field: ComponentTag
		readonly message: string
	}>
}

/**
 * Applies DIN 5008 / Deutsche Post standardization rules to `components`.
 */
export function standardizeDIN5008(components: ComponentDict): DIN5008StandardizationResult {
	const out: ComponentDict = {}

	const changes: Array<{
		readonly field: ComponentTag
		readonly before: string
		readonly after: string
		readonly reason: string
	}> = []

	const issues: Array<{
		readonly code: "unrecognized_postcode"
		readonly field: ComponentTag
		readonly message: string
	}> = []

	const record = (field: ComponentTag, before: string, after: string, reason: string): void => {
		if (after) {
			out[field] = after
		}

		if (before.trim() !== after) {
			changes.push({ field, before: before.trim(), after, reason })
		}
	}

	for (const [key, rawValue] of Object.entries(components)) {
		if (!rawValue?.trim()) continue

		const tag = key as ComponentTag

		if (tag === "postcode") {
			const normalized = normalizePLZ(rawValue)

			if (normalized) {
				record(tag, rawValue, normalized, "din-5008-plz")
			} else {
				const stripped = rawValue.trim().replace(/^DE?-/iu, "").replaceAll(/\s+/gu, " ").trim()

				record(tag, rawValue, stripped, "din-5008-plz-prefix")

				issues.push({
					code: "unrecognized_postcode",
					field: "postcode",
					message: `Unrecognized German five-digit Postleitzahl: "${rawValue.trim()}"`,
				})
			}

			continue
		}

		if (tag === "po_box") {
			const formatted = standardizeDEPostfach(rawValue)

			record(tag, rawValue, formatted, "din-5008-postfach")

			continue
		}

		// Preserve mixed case and German characters (`ß`, `ä`, `ö`, `ü`); only normalize whitespace.
		const cleaned = rawValue.trim().replaceAll(/\s+/gu, " ")

		record(tag, rawValue, cleaned, "din-5008-whitespace")
	}

	return { components: out, layout: ADDRESS_LAYOUTS["DE"]!, changes, issues }
}
