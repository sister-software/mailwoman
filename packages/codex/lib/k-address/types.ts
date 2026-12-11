// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared types for dual-regime addressing conventions in K-Address partner countries.
 *
 * Each country operates legacy plot, block, microdistrict, woreda, khoroo, ward,
 * or mahalla addressing alongside ISO 19160-1 road-name and building-number registers.
 */

import type { LayoutCitation } from "#address/convention-claims"
import type { AddressLayout } from "#address/layout"
import type { S42LayoutRecord } from "#address/layouts/s42"
import type { CountryISO2 } from "#country/codes"
import type { ScriptCode } from "#country/writing-systems"

/**
 * Regime identifier for dual-regime K-Address partner countries.
 *
 * @public
 */
export const AddressingRegime = {
	/**
	 * Legacy plot-number, microdistrict, kebele/woreda, ward, or mahalla addressing.
	 */
	Legacy: "legacy",
	/**
	 * Modern ISO 19160-1 / K-Address road-name and building-number addressing.
	 */
	KAddress: "k-address",
	/**
	 * Hybrid Open Location Code (Plus Code) combined with local administrative units.
	 */
	HybridPlusCode: "hybrid-plus-code",
} as const

/**
 * One of the {@link AddressingRegime} values.
 *
 * @public
 */
export type AddressingRegime = (typeof AddressingRegime)[keyof typeof AddressingRegime]

/**
 * ISO 3166-1 alpha-2 codes of the six MOIS K-Address international rollout partner countries.
 *
 * @public
 */
export type KAddressPartnerCountry = "BW" | "ET" | "KG" | "MN" | "TZ" | "UZ"

/**
 * Specification of one addressing regime (legacy or ISO 19160-1 K-Address) for a country.
 *
 * @public
 */
export interface RegimeSpecification {
	/**
	 * Concise factual summary of the addressing regime.
	 */
	readonly summary: string
	/**
	 * Whether the road name precedes the building number in this regime (`true` for road-first).
	 */
	readonly roadFirst: boolean
	/**
	 * Local administrative or sub-locality unit terms used in this regime.
	 */
	readonly localAdminUnits: readonly string[]
	/**
	 * Thoroughfare prefixes or suffixes attested in this regime.
	 */
	readonly streetTypes: readonly string[]
	/**
	 * Layout used to render this regime.
	 */
	readonly layout: AddressLayout
	/**
	 * Representative formatted examples illustrating this regime.
	 */
	readonly examples: readonly string[]
}

/**
 * Dual-regime addressing convention record for one K-Address partner country.
 *
 * @public
 */
export interface DualRegimeCountryConvention {
	readonly country: KAddressPartnerCountry & CountryISO2
	readonly name: string
	/**
	 * Official scripts from CLDR `COUNTRY_SCRIPTS`, plus Latin when dual-script postal forms are attested.
	 */
	readonly scripts: readonly ScriptCode[]
	/**
	 * Postcode validation regex, or `null` when the country operates no postcode system.
	 */
	readonly postcodePattern: RegExp | null
	readonly postcodePlacement: "before-locality" | "after-locality" | "absent"
	/**
	 * Whether K-Address road-name records support hyphenated main-sub building numbers (`12-3`).
	 */
	readonly supportsSubNumber: boolean
	readonly legacyRegime: RegimeSpecification
	readonly kAddressRegime: RegimeSpecification
	/**
	 * Verified primary citation for the country's active postal layout
	 * (`LAYOUT_CITATIONS` or `UPU_PAS_LAYOUT_RECORDS`).
	 */
	readonly primaryCitation: LayoutCitation
	/**
	 * Archived UPU S42 SAFD record when the country has an S42 template (`BW`, `MN`, `TZ`, `UZ`), else `null`.
	 */
	readonly s42Record: S42LayoutRecord | null
	/**
	 * Factual note recording the country's MOIS K-Address cooperation status.
	 */
	readonly cooperationNote: string
}
