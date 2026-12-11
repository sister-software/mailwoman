// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Botswana (`BW`) dual-regime addressing conventions.
 *
 * Covers legacy plot-number-first and ward addressing alongside ISO 19160-1 /
 * K-Address road-name and building-number conventions.
 *
 * Botswana's active postal layout lives in `S42_ADDRESS_LAYOUTS.BW`.
 * It is verified against UPU S42 SAFD `bwaEn.pdf` (approved 2014-11, sha256
 * `a70cb45bee8574bbe50dee7ae03f24ac4da4140dc49e802579678b0b6a26479c`) and UPU PAS `bwaEn.pdf`
 * (2004-9, sha256 `6409e4792a773e2bfabe6ccd9927e2816420e380873632788a6b9b4868f3e666`).
 */

import { addr, numberFirstStreet, numberLastStreet, prefixedSlot, SLOTS, type AddressLayout } from "#address/layout"
import { layoutCitationForCountry } from "#address/layouts"
import { S42_LAYOUT_RECORDS } from "#address/layouts/s42"
import { joinRendering, renderAddress, type ComponentDict } from "#address/render"
import { COUNTRY_SCRIPTS } from "#country/writing-systems"
import { AddressingRegime, type DualRegimeCountryConvention } from "#k-address/types"

const { attention, country, dependent_locality, locality, po_box, street, unit, venue } = SLOTS

/**
 * Thoroughfare suffixes attested in Botswana's UPU S42 SAFD (`bwaEn.pdf`, 57 examples).
 *
 * @public
 */
export const BW_STREET_TYPES: readonly string[] = [
	"Street",
	"Road",
	"Drive",
	"Avenue",
	"Crescent",
	"Close",
	"Way",
	"Place",
	"Highway",
	"Lane",
]

/**
 * Botswana legacy plot-number-first layout (`PLOT-LINE` above street, ward/block, town, country).
 *
 * Reflects UPU S42 SAFD `bwaEn.pdf` examples 22–40 and 46–50
 * (such as `PLOT 74770` / `WESTERN COMMERCIAL ROAD` / `CBD` / `GABORONE`) as well
 * as plot-only forms (`Plot 1234, Gaborone`).
 *
 * @public
 */
export const BW_PLOT_LAYOUT: AddressLayout = addr`${attention}
${venue}
${po_box}
${prefixedSlot("house_number", "Plot ")}
${unit}
${street}
${dependent_locality}
${locality}
${country}`

/**
 * Botswana K-Address / ISO 19160-1 road-name layout.
 *
 * Prints the road name followed by the building number under road-first K-Address rules.
 * `S42_ADDRESS_LAYOUTS.BW` preserves Botswana's number-first S42 street line.
 *
 * @public
 */
export const BW_K_ADDRESS_LAYOUT: AddressLayout = addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${locality}
${country}`

/**
 * Botswana S42 number-first street layout (`7 ZANZIBAR STREET`, `BLOCK 9`, `GABORONE`).
 *
 * @public
 */
export const BW_S42_STREET_LAYOUT: AddressLayout = addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality}
${country}`

/**
 * Complete dual-regime convention specification for Botswana (`BW`).
 *
 * @public
 */
export const BW_ADDRESSING_CONVENTION: DualRegimeCountryConvention = {
	country: "BW",
	name: "Botswana",
	scripts: COUNTRY_SCRIPTS["BW"]!,
	postcodePattern: null,
	postcodePlacement: "absent",
	supportsSubNumber: true,
	legacyRegime: {
		summary:
			"Plot-number-first and portion addressing (`Plot 1234`, `Plot No. 6025`, `Portion 1`) with section, extension, block, or ward above the town and no postcode.",
		roadFirst: false,
		localAdminUnits: ["Ward", "Block", "Extension", "Section", "Area"],
		streetTypes: BW_STREET_TYPES,
		layout: BW_PLOT_LAYOUT,
		examples: [
			"Plot 1234, Gaborone",
			"PLOT 74770, UNIT 7 MOROJWA MEWS, WESTERN COMMERCIAL ROAD, CBD, GABORONE",
			"PLOT NO. 50875, FRED RABOROKGWE STREET, BOSWELAKOKO WARD, MOLEPOLOLE",
		],
	},
	kAddressRegime: {
		summary:
			"ISO 19160-1 and K-Address road-name plus building-number addressing following Botswana's 2026-12-07 MOU with MOIS, supporting hyphenated main-sub building numbers.",
		roadFirst: true,
		localAdminUnits: ["Block", "Ward", "District"],
		streetTypes: BW_STREET_TYPES,
		layout: BW_K_ADDRESS_LAYOUT,
		examples: [
			"Zanzibar Street 7, Block 9, Gaborone, Botswana",
			"Western Commercial Road 12-1, CBD, Gaborone, Botswana",
		],
	},
	primaryCitation: layoutCitationForCountry("BW")!,
	s42Record: S42_LAYOUT_RECORDS["BW"] ?? null,
	cooperationNote:
		"Botswana signed a K-Address cooperation MOU with South Korea's MOIS on 2026-12-07 while maintaining legacy plot-number addressing in field use.",
}

/**
 * Options for {@link formatBotswanaAddress}.
 *
 * @public
 */
export interface FormatBotswanaOptions {
	/**
	 * The regime to render: `"legacy"` for plot-number-first (`Plot 1234, Gaborone`)
	 * or `"k-address"` for ISO 19160-1 road-name plus building-number form.
	 * Defaults to `"legacy"`.
	 */
	regime?: typeof AddressingRegime.Legacy | typeof AddressingRegime.KAddress
	singleLine?: boolean
	separator?: string
}

const PLOT_PREFIX_RE = /^(?:plot(?:\s+no\.?)?|portion)\s+/iu

/**
 * Formats a Botswana address under the legacy plot-number-first regime
 * or the ISO 19160-1 K-Address road-name regime.
 *
 * Preserves an explicit `"Plot"`, `"Plot No."`, or `"Portion"` prefix already
 * present in `house_number` without duplicating `"Plot "`.
 *
 * @public
 */
export function formatBotswanaAddress(components: ComponentDict, options: FormatBotswanaOptions = {}): string {
	const regime = options.regime ?? AddressingRegime.Legacy
	const separator = options.separator ?? (options.singleLine ? ", " : "\n")

	if (regime === AddressingRegime.KAddress) {
		return joinRendering(renderAddress(BW_K_ADDRESS_LAYOUT, components), separator)
	}

	const rawHouse = components.house_number?.trim()

	if (rawHouse && PLOT_PREFIX_RE.test(rawHouse)) {
		const layoutWithoutDuplicatePrefix = addr`${attention}
${venue}
${po_box}
${SLOTS.house_number}
${unit}
${street}
${dependent_locality}
${locality}
${country}`

		return joinRendering(renderAddress(layoutWithoutDuplicatePrefix, components), separator)
	}

	return joinRendering(renderAddress(BW_PLOT_LAYOUT, components), separator)
}
