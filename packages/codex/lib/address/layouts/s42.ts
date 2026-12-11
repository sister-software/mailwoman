// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Layouts and metadata read from UPU Standardized Address Format Descriptions (SAFDs).
 *
 * `S42_ADDRESS_LAYOUTS` holds the eight countries where libaddressinput has `fmt: null`
 * (`BW`, `DJ`, `KM`, `LC`, `QA`, `TT`, `UG`, `ZW`).
 * `layoutForCountry` reads only that table.
 *
 * `S42_READ_LAYOUTS` holds the remaining 64 jurisdictions in `S42_TEMPLATE_JURISDICTIONS`
 * for source comparison in `conventionClaimForCountry` without changing active rendering.
 *
 * `S42_LAYOUT_RECORDS` records registration metadata, postcode placement, retrieval date,
 * SHA-256 digest, and unexpressed details for all 72 SAFD jurisdictions.
 */

import {
	addr,
	numberFirstCommaStreet,
	numberFirstStreet,
	numberLastStreet,
	SLOTS,
	type AddressLayout,
} from "#address/layout"
import { S42_READ_LAYOUTS_A_L } from "#address/layouts/s42/read/a-l"
import { S42_READ_LAYOUTS_M_Z } from "#address/layouts/s42/read/m-z"
import { S42_LAYOUT_RECORDS_A_L } from "#address/layouts/s42/records/a-l"
import { S42_LAYOUT_RECORDS_M_Z } from "#address/layouts/s42/records/m-z"

const { attention, country, dependent_locality, locality, postcode, region, venue } = SLOTS

/**
 * Metadata read from one country's SAFD.
 */
export interface S42LayoutRecord {
	/**
	 * SAFD `APPROVAL DATE`, as `YYYY-M`, or `null` when the SAFD prints `-`.
	 */
	approvedAt: string | null
	/**
	 * SAFD `LAST REVIEWED DATE`, as `YYYY-M`, or `null` when the SAFD prints `-`.
	 */
	reviewedAt: string | null
	/**
	 * SAFD `SAMPLE SIZE`.
	 *
	 * Note: Zimbabwe records 0 even though 39 examples are printed, and Mongolia records 48 while printing 46.
	 */
	sampleSize: number
	/**
	 * Where postcode appears, or `absent` if none is defined.
	 */
	postcode: "before-locality" | "after-locality" | "absent"
	/**
	 * Date the archived SAFD PDF was retrieved, as `YYYY-MM-DD`.
	 */
	retrievedAt: string
	/**
	 * SHA-256 digest of the archived `<iso3>En.pdf` file.
	 */
	sha256: string
	/**
	 * Details in the SAFD this layout cannot represent.
	 */
	unexpressed: readonly string[]
}

/**
 * Per-country SAFD metadata and unexpressed details for all 72 S42 jurisdictions.
 */
export const S42_LAYOUT_RECORDS: Readonly<Record<string, S42LayoutRecord>> = {
	...S42_LAYOUT_RECORDS_A_L,
	...S42_LAYOUT_RECORDS_M_Z,
}

/**
 * SAFD layouts kept for comparison rather than for rendering.
 *
 * `layoutForCountry` reads only {@linkcode S42_ADDRESS_LAYOUTS}.
 * This table sets the approved crosswalk against libaddressinput, UPU descriptions, and the board.
 *
 * Together with {@linkcode S42_ADDRESS_LAYOUTS}, these 64 comparison layouts cover
 * all 72 jurisdictions in `S42_TEMPLATE_JURISDICTIONS`.
 */
export const S42_READ_LAYOUTS: Readonly<Record<string, AddressLayout>> = {
	...S42_READ_LAYOUTS_A_L,
	...S42_READ_LAYOUTS_M_Z,
}

/**
 * Active layouts read from approved UPU S42 SAFDs that supersede an older UPU Postal Addressing
 * Systems description where libaddressinput's `fmt` skeleton also disagrees with the operator.
 *
 * Each entry's primary citation (`ConventionSource.PostalStandardS42`) sits in `LAYOUT_CITATIONS`.
 * `layoutForCountry` checks this table ahead of `UPU_PAS_ADDRESS_LAYOUTS` and `GENERATED_ADDRESS_LAYOUTS`.
 */
export const S42_SUPERSEDING_LAYOUTS: Readonly<Record<string, AddressLayout>> = {
	// SAFD (2019-3, citing NTE INEN 2989) prints `postcode town` without a hyphen
	// in 40 of 40 examples (`170303 Quito`).
	// It also prints the province (`region`) on its own line below in 10 of 40 examples.
	// This supersedes the 2018-9 UPU PAS (`170303 - QUITO` without region),
	// while libaddressinput's `%Z%n%C` puts postcode on its own line.
	EC: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${region}
${country}`,

	// SAFD (2021-11, citing posta-romana.ro) prints county (`județ`) in 32 of 38 non-Bucharest examples.
	// It omits county for Bucharest sectors (`013037 Bucuresti Sector 1`).
	// Poșta Română prints county below postcode and locality, so Bucharest renders
	// unchanged when `region` is absent.
	// This supersedes the 2007-10 UPU PAS (Bucharest-only examples), while libaddressinput's
	// `%Z %S %C` put county between postcode and locality.
	RO: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${region}
${country}`,
}

/**
 * Layouts by ISO 3166-1 alpha-2, read from each country's SAFD.
 *
 * Comments list SAFD line order for quick checking.
 */
export const S42_ADDRESS_LAYOUTS: Readonly<Record<string, AddressLayout>> = {
	// SAFD lines: PLOT, STREET-ADDRESS, PO-BOX, DISTRICT-1, POSTOFFICE-NAME, TOWN, COUNTRY.
	// Botswana registers no postcode element.
	BW: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality}
${country}`,

	// SAFD lines: PO-BOX, thoroughfare 1, thoroughfare 2, sub-district, district,
	// postcode and town, external country.
	// `postcode and town` prints `postcode & town`.
	DJ: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD lines: post office box, building details, building, thoroughfare,
	// postcode and town, external country.
	// `thoroughfare` prints `prem id & ', ' & thoro` (number with comma).
	// `external country` prints `region & ', ' & country name`.
	KM: addr`${attention}
${venue}
${numberFirstCommaStreet}
${postcode} ${locality} ${dependent_locality}
${region}, ${country}`,

	// SAFD lines: PO-BOX, BLDG, STREET-ADDRESS, TOWN, POST OFFICE, POSTCODE, COUNTRY.
	// `POSTCODE-LINE` prints `town & postcode`, with the comma the UPU description's
	// examples print between them (`CASTRIES, LC04  101`).
	LC: addr`${attention}
${venue}
${numberFirstStreet}
${locality}, ${postcode}
${country}`,

	// SAFD lines: post office box, building, street, district, TEL NO, TOWN, country.
	// Qatar registers no postcode element.
	// Its `thoro` includes street name and number together.
	QA: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality}
${country}`,

	// `postcode and town` prints `town & postcode`.
	// District levels 1 and 2 both map to one tag here.
	TT: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality} ${postcode}
${country}`,

	// `POSTCODE-REGION-LINE` prints `postcode & region`, using `locality` here.
	// Uganda maps `region → Locality` and `town → Village name`.
	UG: addr`${attention}
${venue}
${numberFirstStreet}
${postcode} ${locality}
${country}`,

	// Zimbabwe registers no postcode element.
	// `STREET-ADDRESS` holds district level 2, `DISTRICT-1-LINE` level 1.
	ZW: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality}
${country}`,
}
