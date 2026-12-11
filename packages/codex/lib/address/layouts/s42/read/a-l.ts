// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Comparison-only UPU S42 SAFD layouts for `AU` through `LT` (excluding `S42_ADDRESS_LAYOUTS`).
 *
 * `layoutForCountry` never reads these layouts.
 * `S42_READ_LAYOUTS` in `#address/layouts/s42` combines this half with `#address/layouts/s42/read/m-z`.
 */

import {
	addr,
	either,
	hanStreet,
	numberFirstStreet,
	numberLastCommaStreet,
	numberLastStreet,
	SLOTS,
	withPoBoxBelow,
	type AddressLayout,
} from "#address/layout"

const {
	attention,
	country,
	dependent_locality,
	house_number,
	locality,
	po_box,
	postcode,
	region,
	street,
	unit,
	venue,
} = SLOTS

/**
 * Bahrain prints `building: door & prem id` on its own line above `street: thoro`.
 */
const numberAboveStreet: AddressLayout = addr`${po_box}
${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${unit} ${house_number}
${SLOTS.street_prefix} ${SLOTS.street_prefix_particle} ${street} ${SLOTS.street_suffix}`
)}`

/**
 * Iran prints `STREET` (`prim thoro`) on its own line above `BUILDING` (`prem id, ...`).
 */
const streetAboveNumber: AddressLayout = addr`${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${SLOTS.street_prefix} ${SLOTS.street_prefix_particle} ${street} ${SLOTS.street_suffix}
${house_number}, ${unit}`
)}`

/**
 * Comparison-only SAFD layouts for ISO 3166-1 alpha-2 codes `AU` through `LT`.
 */
export const S42_READ_LAYOUTS_A_L: Readonly<Record<string, AddressLayout>> = {
	// SAFD: BUILDING-LINE, DOOR-FLOOR-LINE, THORO-LINE, POST-OFFICE-BOX-LINE, POSTCODE-LINE, COUNTRY-LINE.
	AU: addr`${attention}
${venue}
${withPoBoxBelow(numberFirstStreet)}
${locality} ${region} ${postcode}
${country}`,

	// SAFD: thoroughfare, PO Box, postcode village town (`postcode, district, town`),
	// region lev 1, region lev 2, country.
	AZ: addr`${attention}
${venue}
${withPoBoxBelow(numberLastCommaStreet)}
${postcode}, ${dependent_locality}, ${locality}
${region}
${country}`,

	// SAFD: post office box, thoroughfare (`thoro & prem id / door ind`), district,
	// locality (`postcode & town`), country.
	BA: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD: recipient dispatch info, building complex, post office box, thoroughfare
	// (`thoro & prem id`), postcode and town, country.
	BE: addr`${attention}
${venue}
${numberLastStreet}
${postcode} ${locality}
${country}`,

	// SAFD: thoroughfare (`thoro, prem id, ...`), building, complex, district,
	// post office box, postcode and town, region, country.
	BG: addr`${attention}
${venue}
${withPoBoxBelow(numberLastCommaStreet)}
${dependent_locality}
${postcode} ${locality}
${region}
${country}`,

	// SAFD: post office box, building (`door & prem id`), street (`thoro`), area
	// and block (`town & postcode`), country.
	BH: addr`${attention}
${venue}
${numberAboveStreet}
${locality} ${postcode}
${country}`,

	// SAFD: post office box, thoroughfare (`thoro, prem id`), district,
	// locality (`town - region`), postcode, external country.
	BR: addr`${attention}
${venue}
${numberLastCommaStreet}
${dependent_locality}
${locality} - ${region}
${postcode}
${country}`,

	// SAFD: thoroughfare (`thoro, prem id, ..., district`), post office box, postcode
	// and town (`postcode, town`), region lev 2, region lev 1, country.
	BY: addr`${attention}
${venue}
${withPoBoxBelow(numberLastCommaStreet)}
${dependent_locality}
${postcode}, ${locality}
${region}
${country}`,

	// SAFD: BUILDING-LINE, STREET-ADDRESS-LINE, SECONDARY-ADDRESS-LINE, PO-BOX-RR-LINE,
	// TOWN-PROV-POSTCODE-LINE, COUNTRY-LINE.
	CA: addr`${attention}
${venue}
${withPoBoxBelow(numberFirstStreet)}
${locality} ${region} ${postcode}
${country}`,

	// SAFD: post office box, thoroughfare (`thoro prem id`), town, postcode
	// (`postcode & region lev 2 pos 1`), region (`region lev 1 pos 1`), country.
	// Chile maps the comuna beside the postcode to `region lev 2 pos 1` (`locality` here).
	CL: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${region}
${country}`,

	// Primary `zh, Hanz` SAFD: POSTCODE, URBAN/RURAL AREA (`region, locality, district,
	// street, prem id`), addressee/mailee, COUNTRY.
	CN: addr`${postcode}
${region}${locality}${dependent_locality}
${hanStreet}
${venue}
${attention}
${country}`,

	// SAFD: post office box, thoroughfare (`prim thoro ... prem id ... district`),
	// locality (`town`), region, postcode, external country.
	CO: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${locality}
${region}
${postcode}
${country}`,

	// SAFD: thoroughfare (`prim thoro ... prem id`), post office box, postcode-line
	// (`postcode & town/district & region`), country-line.
	CR: addr`${attention}
${venue}
${withPoBoxBelow(numberLastStreet)}
${postcode} ${locality} ${region}
${country}`,

	// SAFD: post office box, address line (`thoro & prem id`), building, supplementary,
	// postal zone, region lev 2, town, region lev 1, postcode, country.
	CU: addr`${attention}
${venue}
${numberLastStreet}
${locality}
${region}
${postcode}
${country}`,

	// SAFD: post office box, thoroughfare (`thoro & prem id`), locality (`town`), postcode
	// and post office (`postcode & del serv qualifier`), country.
	// Czechia maps the postal delivery town to `del serv qualifier` (`locality` here).
	CZ: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD: supplementary data, district, thoroughfare (`prim thoro & prem id`),
	// post office box, post station, postcode with town, country.
	DE: addr`${attention}
${venue}
${dependent_locality}
${withPoBoxBelow(numberLastStreet)}
${postcode} ${locality}
${country}`,

	// SAFD: building, wing, thoroughfare (`prem id & thoro`), post office box, district,
	// locality (`postcode & town, region`), external country.
	DZ: addr`${attention}
${venue}
${withPoBoxBelow(numberFirstStreet)}
${dependent_locality}
${postcode} ${locality}, ${region}
${country}`,

	// SAFD: thoroughfare (`prim thoro & prem id`), supplementary info, building,
	// post office box, district, postcode (`postcode & town`), region, country.
	EC: addr`${attention}
${venue}
${withPoBoxBelow(numberLastStreet)}
${dependent_locality}
${postcode} ${locality}
${region}
${country}`,

	// SAFD: building, district, thoroughfare (`thoro & prem id`), post office box,
	// postcode and town, region, external country.
	ES: addr`${attention}
${venue}
${dependent_locality}
${withPoBoxBelow(numberLastStreet)}
${postcode} ${locality}
${region}
${country}`,

	// SAFD: street address (`prim thoro & prem id`), district, post office box,
	// postcode (`postcode & town`), external country.
	FI: addr`${attention}
${venue}
${withPoBoxBelow(numberLastStreet)}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD: building details, wing and building, thoroughfare (`prem id & thoro`), box
	// and town, district, postcode with town, external country.
	FR: addr`${attention}
${venue}
${withPoBoxBelow(numberFirstStreet)}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD lines: PO-BOX, SUB-BLDG-NAME, BLDG-NAME, BLDG-NO-THORO, DEP-LOC,
	// POST-TOWN, COUNTY, POSTCODE, COUNTRY.
	// `BLDG-NO-THORO-LINE` prints `prem id & prim thoro name & succ prim thoro type`.
	// Postcode is on its own line under county.
	GB: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality}
${region}
${postcode}
${country}`,

	// SAFD: district (`dis lev 1, dis lev 2, building`), thoroughfare
	// (`thoro & prem id`), postcode town, country.
	GE: addr`${attention}
${venue}
${dependent_locality}
${numberLastStreet}
${postcode} ${locality}
${country}`,

	// SAFD: GR thoroughfare (`thoro & prem id`), post office box, district, postcode and town, country.
	GR: addr`${attention}
${venue}
${withPoBoxBelow(numberLastStreet)}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD: POST-OFFICE-BOX-LINE, THORO-LINE (`prim thoro & prem id`), DISTRICT-LINE,
	// BUILDING-LINE, POSTCODE-LINE (`postcode & town, region`), COUNTRY-LINE.
	GT: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}, ${region}
${country}`,

	// SAFD: building, thoroughfare (`thoro, ..., prem id`), post office box, district lines,
	// town and postcode (`town & region & postcode`), country.
	ID: addr`${attention}
${venue}
${withPoBoxBelow(numberLastCommaStreet)}
${dependent_locality}
${locality} ${region} ${postcode}
${country}`,

	// SAFD (`fa, Arab` and `en, Latn`): Urban Locality (`town, district`), STREET,
	// BUILDING (`prem id, ...`), REGION, PO-BOX, POSTCODE, COUNTRY.
	IR: addr`${attention}
${venue}
${locality}, ${dependent_locality}
${streetAboveNumber}
${region}
${po_box}
${postcode}
${country}`,

	// SAFD: building, building details, DS Qualifier, post office box, thoroughfare
	// (`thoro & prem id`), postcode and town (`postcode & town & region`), country.
	IT: addr`${attention}
${venue}
${numberLastStreet}
${postcode} ${locality} ${region}
${country}`,

	// SAFD: post office box, building, floor, thoroughfare (`prem id & thoro`), district lev 1,
	// locality (`town`), post office, district lev 2, region, country.
	// Jamaica's SAFD defines no postcode element.
	JM: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality}
${region}
${country}`,

	// SAFD: PO-BOX-LINE, BLDG-LINE, STREET-ADDRESS (`prem id & thoro`), DISTRICT-2-LINE,
	// DISTRICT-1-LINE, POST OFFICE, POSTCODE, TOWN, COUNTRY-LINE.
	KE: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${postcode}
${locality}
${country}`,

	// Primary Korean branch (`first line - KR` through `fifth line - KR`):
	// `region lev 1 & region lev 2 & region lev 3 & thoro & prem id`, floor/building, org, name, postcode.
	KR: addr`${region} ${locality}
${numberLastStreet}
${venue}
${attention}
${postcode}
${country}`,

	// SAFD: post office box, thoroughfare (`prem id & thoro & door`), door-building,
	// locality (`town & post code`), country-line.
	KY: addr`${attention}
${venue}
${numberFirstStreet}
${locality} ${postcode}
${country}`,

	// SAFD: post office box, thoroughfare (`building, thoro, prem id, ...`), postcode
	// and town (`postcode, town`), region lev 1, region lev 2, country.
	KZ: addr`${attention}
${venue}
${numberLastCommaStreet}
${postcode}, ${locality}
${region}
${country}`,

	// SAFD: thoroughfare (`thoro & prem id - door`), post office box, post office,
	// postcode and town, region, country.
	LT: addr`${attention}
${venue}
${withPoBoxBelow(numberLastStreet)}
${postcode} ${locality}
${region}
${country}`,
}
