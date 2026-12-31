// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Comparison-only UPU S42 SAFD layouts for `MA` through `ZM` (excluding `S42_ADDRESS_LAYOUTS`).
 *
 * `layoutForCountry` never reads these layouts.
 * `S42_READ_LAYOUTS` in `#address/layouts/s42` combines this half with `#address/layouts/s42/read/a-l`.
 */

import {
	addr,
	numberFirstCommaStreet,
	numberFirstStreet,
	numberLastCommaStreet,
	numberLastStreet,
	SLOTS,
	withPoBoxBelow,
	type AddressLayout,
} from "#address/layout"

const { attention, country, dependent_locality, locality, po_box, postcode, region, street, venue } = SLOTS

/**
 * Comparison-only SAFD layouts for ISO 3166-1 alpha-2 codes `MA` through `ZM`.
 */
export const S42_READ_LAYOUTS_M_Z: Readonly<Record<string, AddressLayout>> = {
	// SAFD: building details, building, street address (`street no & thoro`), post office box,
	// district, postcode fr (`postcode & town`), external country.
	MA: addr`${attention}
${venue}
${withPoBoxBelow(numberFirstStreet)}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD: thoroughfare (`thoro, prem id, ...`), post office box, postcode with
	// town (`postcode & town, district`), country.
	MD: addr`${attention}
${venue}
${withPoBoxBelow(numberLastCommaStreet)}
${postcode} ${locality}, ${dependent_locality}
${country}`,

	// SAFD: post office box, thoroughfare (`thoro & prem id`), town, post code
	// (`postcode & delivery service qualifier`), external country.
	// North Macedonia maps the postal delivery town to `delivery service qualifier` (`locality` here).
	MK: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD: thoro (`premise id, thoro`), building-door, building, delservid, postoffice,
	// township, town, region (`region, postcode`).
	MM: addr`${attention}
${venue}
${numberFirstCommaStreet}
${dependent_locality}
${locality}
${region}, ${postcode}
${country}`,

	// SAFD: PO-BOX, BLG, FLOOR, STREET (`thoro & prem id`), S DISTRICT, DISTRICT,
	// SUBREGIONS, POSTCODE (`region lev 1 & postcode`), COUNTRY.
	// Mongolia maps Ulaanbaatar or aimag to `region lev 1 pos 1` (`locality` here).
	MN: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${locality} ${postcode}
${country}`,

	// SAFD: PO-BOX-LINE, DOOR-BUILDING-LINE, STREET-ADDRESS-LINE (`prem id & thoro`),
	// DISTRICT-1-LINE, POSTCODE-TOWN-LINE, COUNTRY-LINE.
	MW: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD: building standard, thoroughfare (`prem id, thoro`), post office box,
	// district lev 2, district lev 1, postcode and town, state (`region`), country.
	MY: addr`${attention}
${venue}
${withPoBoxBelow(numberFirstCommaStreet)}
${dependent_locality}
${postcode} ${locality}
${region}
${country}`,

	// SAFD: PO-BOX-LINE, BUILDING-DOOR-LINE, STREET-ADDRESS (`prem id & thoro`),
	// DISTRICT-2-LINE, DISTRICT-1-LINE, POSTOFFICE-NAME, TOWN, REGION, POSTCODE, COUNTRY.
	NA: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality}
${region}
${postcode}
${country}`,

	// SAFD: building information, thoroughfare (`thoro & prem id`), post office box,
	// postcode and locality (`postcode & town & region & district`), country.
	NL: addr`${attention}
${venue}
${withPoBoxBelow(numberLastStreet)}
${postcode} ${locality} ${region} ${dependent_locality}
${country}`,

	// SAFD: floor/door/building, POST-OFFICE-BOX-LINE, STREET-LINE (`prem id & thoro`),
	// DEL-SERV-QUAL-LINE, DISTRICT-LINE, POSTCODE-LINE (`town & postcode`), COUNTRY-LINE.
	NZ: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality} ${postcode}
${country}`,

	// SAFD: addressee name, mailee org, post office box, post code, town, tel no, external country.
	// Oman's SAFD defines P.O. box delivery only and includes no thoroughfare line.
	OM: addr`${attention}
${venue}
${po_box}
${postcode}
${locality}
${country}`,

	// SAFD: post office box, thoroughfare (`thoro & prem id & door`), postcode and town, country.
	PL: addr`${attention}
${venue}
${numberLastStreet}
${postcode} ${locality}
${country}`,

	// SAFD: post office box, station, thoroughfare (`thoro & ... & prem id`), district,
	// postcode (`postcode & town`), external country.
	PT: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD: thoroughfare (`thoro & prem id`), building with details, post office box,
	// post office, locality (`postcode & town & district & district-județ`), country.
	RO: addr`${attention}
${venue}
${withPoBoxBelow(numberLastStreet)}
${postcode} ${locality} ${dependent_locality} ${region}
${country}`,

	// SAFD: post office box, thoroughfare (`thoro & prem id`), locality (`town`),
	// post office (`del serv qualifier`), postcode (`PAK & postcode`), external country.
	RS: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${locality}
${postcode}
${country}`,

	// SAFD: thoroughfare (`prem id & thoro - district`), unit, post office box,
	// postcode and town (`town & postcode`), country.
	SA: addr`${attention}
${venue}
${withPoBoxBelow(numberFirstStreet)}
${dependent_locality}
${locality} ${postcode}
${country}`,

	// SAFD: post office box, thoroughfare (`thoro & prem id`), town, postcode
	// (`postcode & del serv qualifier`), external country.
	// Slovakia maps the postal delivery town to `del serv qualifier` (`locality` here).
	SK: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} ${locality}
${country}`,

	// SAFD: SUB-BUILDING, BUILDING, PO-BOX, POST-OFFICE, LANE, STREET
	// (`prem id & prim thoro & region lev 3`), REGIONS, POSTCODE, COUNTRY.
	TH: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${locality} ${region}
${postcode}
${country}`,

	// SAFD: building, building details, street address (`prem id & thoro`), post office box,
	// postcode (`postcode & town`), external country.
	TN: addr`${attention}
${venue}
${withPoBoxBelow(numberFirstStreet)}
${postcode} ${locality}
${country}`,

	// SAFD: DIST-LINE, STREET (`prim thoro & ... & prem id`), PO-BOX-LINE, POSTCD-TOWN-LINE
	// (`postcode & town & region lev 2 / region lev 1`), COUNTRY-LINE.
	TR: addr`${attention}
${venue}
${dependent_locality}
${withPoBoxBelow(numberLastStreet)}
${postcode} ${locality} ${region}
${country}`,

	// SAFD: PO-BOX-LINE, BUILDING-DOOR-LINE, STREET-ADDRESS-DIST-2-LINE, DISTRICT-1-LINE,
	// POSTCODE-REGION-3-LINE (`postcode & region lev 3`), REGION-2-LINE, REGION-1-LINE, COUNTRY-LINE.
	// Tanzania maps the ward/locality to `region lev 3 pos 1` (`locality` here).
	TZ: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${postcode} ${locality}
${region}
${country}`,

	// SAFD: thoroughfare (`thoro, prem id, ...`), post office box, postcode
	// and town (`town, postcode`), Region level2, Region level1, country.
	UA: addr`${attention}
${venue}
${withPoBoxBelow(numberLastCommaStreet)}
${dependent_locality}
${locality}, ${postcode}
${region}
${country}`,

	// SAFD: MAILSTOP-LINE, URBANIZATION-LINE (`district`), STREET-ADDRESS-LINE, PO-BOX-LINE,
	// CITY-STATE-ZIP-LINE (`town & region & ' ' & postcode`), COUNTRY-LINE.
	US: addr`${attention}
${venue}
${dependent_locality}
${withPoBoxBelow(numberFirstStreet)}
${locality} ${region} ${postcode}
${country}`,

	// SAFD: building address, thoroughfare (`thoro & prem id`), supplementary data,
	// district, postcode (`postcode - town, region`), country.
	UY: addr`${attention}
${venue}
${numberLastStreet}
${dependent_locality}
${postcode} - ${locality}, ${region}
${country}`,

	// SAFD: thoroughfare (`thoro, prem id, ...`), PO Box, postcode-town (`postcode, town`),
	// region lev 2, region lev 1, country.
	UZ: addr`${attention}
${venue}
${withPoBoxBelow(numberLastCommaStreet)}
${postcode}, ${locality}
${region}
${country}`,

	// SAFD: thoroughfare (`thoro`), district, delivery service qualifier,
	// post office box, town, postcode, country.
	// Saint Vincent and the Grenadines' SAFD defines `thoro` without a separate `prem id`.
	VC: addr`${attention}
${venue}
${street}
${dependent_locality}
${po_box}
${locality}
${postcode}
${country}`,

	// SAFD: PO-BOX-LINE, DISTRICT-1-LINE, STREET-ADDRESS-LINE (`thoro, prem id`),
	// DISTRICT-2/3-LINE, POSTCODE-LINE (`town & postcode & region`), COUNTRY-LINE.
	VE: addr`${attention}
${venue}
${dependent_locality}
${numberLastCommaStreet}
${locality} ${postcode} ${region}
${country}`,

	// SAFD: PO-BOX, POST-OFFICE, BUILDING, COMPLEX, STREET (`prem id, thoro`), RURAL,
	// SUBREGIONS (`region lev 3, region lev 2`), REGION (`region lev 1`), COUNTRY.
	// Viet Nam's 2015-4 SAFD defines no postcode element.
	VN: addr`${attention}
${venue}
${numberFirstCommaStreet}
${dependent_locality}
${locality}
${region}
${country}`,

	// SAFD: building/construction, thoroughfare (`prem id & thoro`), post office box,
	// district, town, post office, postcode, external country.
	ZA: addr`${attention}
${venue}
${withPoBoxBelow(numberFirstStreet)}
${dependent_locality}
${locality}
${postcode}
${country}`,

	// SAFD: PO-BOX-LINE, DOOR-BUILDING-LINE, STREET-ADDRESS-LINE (`prem id & prim thoro`),
	// DISTRICT-1-LINE, POSTCODE-TOWN-LINE (`postcode & town`), COUNTRY-LINE.
	ZM: addr`${attention}
${venue}
${numberFirstStreet}
${dependent_locality}
${postcode} ${locality}
${country}`,
}
