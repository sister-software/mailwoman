// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * UPU S42 layout resolution and element projection across all 72 approved SAFD jurisdictions.
 */

import { toS42Elements, type S42ElementMap } from "#address/crosswalk"
import type { AddressLayout } from "#address/layout"
import { layoutForCountry, type AddressScript } from "#address/layouts"
import { S42_ADDRESS_LAYOUTS, S42_READ_LAYOUTS, S42_SUPERSEDING_LAYOUTS } from "#address/layouts/s42"
import type { ComponentDict } from "#address/render"
import { S42_TEMPLATE_JURISDICTIONS } from "#address/s42-templates"
import type { ComponentTag } from "#component"

const S42_JURISDICTION_SET: ReadonlySet<string> = new Set(S42_TEMPLATE_JURISDICTIONS)

/**
 * Returns the UPU S42 layout for `country`, covering all 72 jurisdictions in
 * {@linkcode S42_TEMPLATE_JURISDICTIONS}, or `null` when the jurisdiction has no S42 template.
 */
export function s42LayoutForCountry(country: string): AddressLayout | null {
	const code = country.trim().toUpperCase()

	if (!S42_JURISDICTION_SET.has(code)) return null

	return S42_SUPERSEDING_LAYOUTS[code] ?? S42_ADDRESS_LAYOUTS[code] ?? S42_READ_LAYOUTS[code] ?? null
}

/**
 * Internal result of {@linkcode standardizeUPUS42}.
 */
export interface UPUS42StandardizationResult {
	readonly components: ComponentDict
	readonly layout: AddressLayout | null
	readonly s42Elements: S42ElementMap
	readonly issues: ReadonlyArray<{
		readonly code: "unsupported_s42_jurisdiction"
		readonly message: string
	}>
}

/**
 * Prepares components, layout, and `U40.*` element projection for UPU S42 rendering.
 */
export function standardizeUPUS42(
	components: ComponentDict,
	countryCode: string,
	script?: AddressScript | null
): UPUS42StandardizationResult {
	const code = countryCode.trim().toUpperCase()
	const cleaned: ComponentDict = {}

	for (const [key, value] of Object.entries(components)) {
		if (!value?.trim()) continue

		cleaned[key as ComponentTag] = value.trim().replaceAll(/\s+/gu, " ")
	}

	const s42Layout = s42LayoutForCountry(code)
	const issues: Array<{ readonly code: "unsupported_s42_jurisdiction"; readonly message: string }> = []

	if (!s42Layout) {
		issues.push({
			code: "unsupported_s42_jurisdiction",
			message: `Jurisdiction "${code}" has no registered UPU S42 template in S42_TEMPLATE_JURISDICTIONS`,
		})
	}

	const layout = s42Layout ?? layoutForCountry(code, script ?? undefined)
	const s42Elements = toS42Elements(cleaned, { country: code })

	return { components: cleaned, layout, s42Elements, issues }
}
