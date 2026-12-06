// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Declarative locality-form rules for every address-record adapter.
 *
 *   Also provides the shared postcode-gazetteer postal-city derivation helper.
 */

import { AddressNameForm, type AddressNameLevel } from "@mailwoman/resolver-wof-sqlite/address/record"

/**
 * Resolves the postal delivery city implied by `(country, postcode)` from a postcode gazetteer.
 * Returns `null` or `undefined` when the postcode is unknown.
 */
export type PostalCityLookup = (country: string, postcode: string) => string | null | undefined

/**
 * One publisher column mapped onto an {@link AddressNameLevel} and {@link AddressNameForm}.
 */
export interface AdapterFieldMapping {
	field: string
	level: AddressNameLevel
	form: AddressNameForm
}

/**
 * Derived locality-form transformations an adapter applies beyond copying publisher fields.
 */
export const DerivedLocalityRule = {
	BareMunicipality: "bare-municipality",
	ArrondissementCity: "arrondissement-city",
	PostcodeGazetteerPostalCity: "postcode-gazetteer-postal-city",
} as const

export type DerivedLocalityRule = (typeof DerivedLocalityRule)[keyof typeof DerivedLocalityRule]

/**
 * Data description of how one address-source adapter derives its `AddressRecord.names`
 * and optional street stand-in.
 */
export interface AddressAdapterLocalitySpec {
	adapter: "nad" | "openaddresses" | "ban" | "overture" | "osm-staging"
	fields: readonly AdapterFieldMapping[]
	derived: readonly DerivedLocalityRule[]
	streetStandInField: string | null
}

/**
 * Per-adapter locality-form and derived-form rules, recorded as data so build summaries
 * and documentation read one table rather than inspecting each adapter's implementation.
 *
 * @public
 */
export const ADDRESS_ADAPTER_LOCALITY_FORMS: Readonly<
	Record<AddressAdapterLocalitySpec["adapter"], AddressAdapterLocalitySpec>
> = {
	nad: {
		adapter: "nad",
		fields: [
			{ field: "State", level: "region", form: AddressNameForm.Written },
			{ field: "County", level: "subregion", form: AddressNameForm.Written },
			{ field: "Inc_Muni", level: "locality", form: AddressNameForm.Written },
			{ field: "Census_Plc", level: "locality", form: AddressNameForm.Written },
			{ field: "Uninc_Comm", level: "locality", form: AddressNameForm.Written },
			{ field: "Post_City", level: "locality", form: AddressNameForm.Postal },
			{ field: "Nbrhd_Comm", level: "dependent_locality", form: AddressNameForm.Written },
		],
		derived: [DerivedLocalityRule.BareMunicipality, DerivedLocalityRule.PostcodeGazetteerPostalCity],
		streetStandInField: null,
	},
	openaddresses: {
		adapter: "openaddresses",
		fields: [
			{ field: "region", level: "region", form: AddressNameForm.Written },
			{ field: "district", level: "subregion", form: AddressNameForm.Written },
			{ field: "city", level: "locality", form: AddressNameForm.Written },
		],
		derived: [DerivedLocalityRule.BareMunicipality, DerivedLocalityRule.PostcodeGazetteerPostalCity],
		streetStandInField: null,
	},
	ban: {
		adapter: "ban",
		fields: [
			{ field: "nom_commune", level: "locality", form: AddressNameForm.Written },
			{ field: "libelle_acheminement", level: "locality", form: AddressNameForm.Postal },
			{ field: "nom_ancienne_commune", level: "locality", form: AddressNameForm.Written },
			{ field: "nom_ld", level: "dependent_locality", form: AddressNameForm.Written },
		],
		derived: [DerivedLocalityRule.ArrondissementCity],
		streetStandInField: null,
	},
	overture: {
		adapter: "overture",
		fields: [
			{ field: "address_levels[0]", level: "region", form: AddressNameForm.Written },
			{ field: "address_levels[1]", level: "locality", form: AddressNameForm.Written },
			{ field: "postal_city", level: "locality", form: AddressNameForm.Postal },
		],
		derived: [DerivedLocalityRule.BareMunicipality, DerivedLocalityRule.PostcodeGazetteerPostalCity],
		streetStandInField: null,
	},
	"osm-staging": {
		adapter: "osm-staging",
		fields: [
			{ field: "addr:suburb", level: "dependent_locality", form: AddressNameForm.Written },
			{ field: "addr:subdistrict", level: "dependent_locality", form: AddressNameForm.Written },
			{ field: "addr:city", level: "locality", form: AddressNameForm.Written },
			{ field: "addr:place", level: "locality", form: AddressNameForm.Written },
			{ field: "addr:district", level: "subregion", form: AddressNameForm.Written },
			{ field: "addr:province", level: "region", form: AddressNameForm.Written },
			{ field: "addr:state", level: "region", form: AddressNameForm.Written },
		],
		derived: [],
		streetStandInField: "addr:place",
	},
}

/**
 * Derives a record's postal city from a postcode gazetteer when a postcode and lookup are both present.
 */
export function derivePostalCityFromPostcode(
	country: string,
	postcode: string | null | undefined,
	lookup: PostalCityLookup | undefined
): string | null {
	const trimmed = postcode?.trim()

	if (!trimmed || !lookup) return null

	const city = lookup(country, trimmed)?.trim()

	return city || null
}
