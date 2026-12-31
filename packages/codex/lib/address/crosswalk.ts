// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * ISO 19160-4 / UPU S42 `U40.*` delivery-point crosswalk for Mailwoman address components.
 *
 * Defines the 76 UPU S42 `U40.*` delivery-point element codes observed across the 72
 * published UPU S42 version 8 (PATDL 2.7.3) templates, per-country semantic overrides
 * for 10 audited edge jurisdictions, and pure bidirectional translation functions.
 */

import { COMPONENT_TAGS, type ComponentTag } from "#component"

/**
 * ISO 19160-4 / UPU S42 semantic groups for postal address elements.
 *
 * @public
 */
export const S42ElementGroup = {
	Addressee: "addressee",
	Mailee: "mailee",
	DeliveryPoint: "delivery-point",
	Thoroughfare: "thoroughfare",
	Locality: "locality",
	Postcode: "postcode",
	Country: "country",
	Supplementary: "supplementary",
} as const

/**
 * One of the {@link S42ElementGroup} values.
 *
 * @public
 */
export type S42ElementGroup = (typeof S42ElementGroup)[keyof typeof S42ElementGroup]

/**
 * Metadata and default Mailwoman tag for one UPU S42 `U40.*` element.
 *
 * @public
 */
export interface S42ElementSpec {
	/**
	 * UPU S42 element identifier in dotted `U40.xx.yy.zz` notation.
	 */
	readonly code: S42ElementCode
	/**
	 * Canonical UPU S42 element definer text (for example `"postcode"` or `"prem id"`).
	 */
	readonly name: string
	/**
	 * ISO 19160-4 element group for this code.
	 */
	readonly group: S42ElementGroup
	/**
	 * Default Mailwoman {@link ComponentTag} mapping, or `null` for non-addressable
	 * or postal-routing metadata elements unless overridden for a country.
	 */
	readonly defaultTag: ComponentTag | null
}

/**
 * Complete 76-entry table of UPU S42 `U40.*` delivery-point address elements in ascending code order.
 *
 * @public
 */
export const S42_ELEMENTS = [
	// Postcode (U40.13.*)
	{ code: "U40.13.00.00", name: "postcode", group: S42ElementGroup.Postcode, defaultTag: "postcode" },
	{ code: "U40.13.11.11", name: "postcode pos 1 part 1", group: S42ElementGroup.Postcode, defaultTag: "postcode" },
	{ code: "U40.13.11.21", name: "postcode pos 1 part 2", group: S42ElementGroup.Postcode, defaultTag: "postcode" },

	// Country (U40.14.*)
	{ code: "U40.14.00.00", name: "country name", group: S42ElementGroup.Country, defaultTag: "country" },

	// Administrative regions (U40.15.*)
	{ code: "U40.15.00.00", name: "region", group: S42ElementGroup.Locality, defaultTag: "region" },
	{ code: "U40.15.11.00", name: "region lev 1 pos 1", group: S42ElementGroup.Locality, defaultTag: "region" },
	{ code: "U40.15.21.00", name: "region lev 2 pos 1", group: S42ElementGroup.Locality, defaultTag: "subregion" },
	{ code: "U40.15.31.00", name: "region lev 3 pos 1", group: S42ElementGroup.Locality, defaultTag: "locality" },
	{
		code: "U40.15.41.00",
		name: "region lev 4 pos 1",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},

	// Town and sub-locality districts (U40.16.*, U40.17.*)
	{ code: "U40.16.00.00", name: "town", group: S42ElementGroup.Locality, defaultTag: "locality" },
	{ code: "U40.17.00.00", name: "district", group: S42ElementGroup.Locality, defaultTag: "dependent_locality" },
	{
		code: "U40.17.11.00",
		name: "district lev 1 pos 1",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.11.11",
		name: "district lev 1 pos 1 type",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.11.21",
		name: "district lev 1 pos 1 ind",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.12.00",
		name: "district lev 1 pos 2",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.21.00",
		name: "district lev 2 pos 1",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.21.11",
		name: "district lev 2 pos 1 type",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.21.21",
		name: "district lev 2 pos 1 ind",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.22.00",
		name: "district lev 2 pos 2",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.31.00",
		name: "district lev 3 pos 1",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.31.11",
		name: "district lev 3 pos 1 type",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.31.21",
		name: "district lev 3 pos 1 ind",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},
	{
		code: "U40.17.41.00",
		name: "district lev 4 pos 1",
		group: S42ElementGroup.Locality,
		defaultTag: "dependent_locality",
	},

	// Postal delivery service identifiers (U40.19.*)
	{ code: "U40.19.00.00", name: "del serv id", group: S42ElementGroup.DeliveryPoint, defaultTag: "po_box" },
	{ code: "U40.19.11.11", name: "prim del serv type", group: S42ElementGroup.DeliveryPoint, defaultTag: "po_box" },
	{ code: "U40.19.11.21", name: "prim del serv ind", group: S42ElementGroup.DeliveryPoint, defaultTag: "po_box" },
	{ code: "U40.19.12.00", name: "alt del serv id", group: S42ElementGroup.DeliveryPoint, defaultTag: "po_box" },
	{ code: "U40.19.12.11", name: "alt del serv type", group: S42ElementGroup.DeliveryPoint, defaultTag: "po_box" },
	{ code: "U40.19.12.21", name: "alt del serv ind", group: S42ElementGroup.DeliveryPoint, defaultTag: "po_box" },

	// Thoroughfare (U40.21.*)
	{ code: "U40.21.00.00", name: "thoro", group: S42ElementGroup.Thoroughfare, defaultTag: "street" },
	{ code: "U40.21.11.00", name: "prim thoro", group: S42ElementGroup.Thoroughfare, defaultTag: "street" },
	{
		code: "U40.21.11.11",
		name: "prec prim thoro qualifier",
		group: S42ElementGroup.Thoroughfare,
		defaultTag: "street_prefix",
	},
	{
		code: "U40.21.11.12",
		name: "succ prim thoro qualifier",
		group: S42ElementGroup.Thoroughfare,
		defaultTag: "street_suffix",
	},
	{
		code: "U40.21.11.21",
		name: "prec prim thoro type",
		group: S42ElementGroup.Thoroughfare,
		defaultTag: "street_prefix",
	},
	{
		code: "U40.21.11.22",
		name: "succ prim thoro type",
		group: S42ElementGroup.Thoroughfare,
		defaultTag: "street_suffix",
	},
	{
		code: "U40.21.11.31",
		name: "prim thoro name prefix",
		group: S42ElementGroup.Thoroughfare,
		defaultTag: "street_prefix_particle",
	},
	{ code: "U40.21.11.41", name: "prim thoro name", group: S42ElementGroup.Thoroughfare, defaultTag: "street" },
	{ code: "U40.21.21.00", name: "sec thoro", group: S42ElementGroup.Thoroughfare, defaultTag: "street" },
	{
		code: "U40.21.21.11",
		name: "prec sec thoro qualifier",
		group: S42ElementGroup.Thoroughfare,
		defaultTag: "street_prefix",
	},
	{
		code: "U40.21.21.22",
		name: "succ sec thoro type",
		group: S42ElementGroup.Thoroughfare,
		defaultTag: "street_suffix",
	},
	{ code: "U40.21.21.41", name: "sec thoro name", group: S42ElementGroup.Thoroughfare, defaultTag: "street" },
	{ code: "U40.21.31.00", name: "terti thoro", group: S42ElementGroup.Thoroughfare, defaultTag: "street" },

	// Premise identifiers (U40.24.*)
	{ code: "U40.24.00.00", name: "prem id", group: S42ElementGroup.DeliveryPoint, defaultTag: "house_number" },
	{ code: "U40.24.11.00", name: "prem id pos 1", group: S42ElementGroup.DeliveryPoint, defaultTag: "house_number" },
	{
		code: "U40.24.11.11",
		name: "prem id pos 1 type",
		group: S42ElementGroup.DeliveryPoint,
		defaultTag: "house_number",
	},
	{
		code: "U40.24.11.21",
		name: "prem id pos 1 ind",
		group: S42ElementGroup.DeliveryPoint,
		defaultTag: "house_number",
	},
	{
		code: "U40.24.11.31",
		name: "prem id pos 1 ind suffix",
		group: S42ElementGroup.DeliveryPoint,
		defaultTag: "house_number",
	},
	{ code: "U40.24.12.00", name: "prem id pos 2", group: S42ElementGroup.DeliveryPoint, defaultTag: "house_number" },
	{
		code: "U40.24.12.21",
		name: "prem id pos 2 ind",
		group: S42ElementGroup.DeliveryPoint,
		defaultTag: "house_number",
	},

	// Buildings (U40.26.*)
	{ code: "U40.26.00.00", name: "building", group: S42ElementGroup.DeliveryPoint, defaultTag: "building_name" },
	{ code: "U40.26.11.00", name: "building lev 1", group: S42ElementGroup.DeliveryPoint, defaultTag: "building_name" },
	{
		code: "U40.26.11.11",
		name: "prec building lev 1 type",
		group: S42ElementGroup.DeliveryPoint,
		defaultTag: "building_name",
	},
	{
		code: "U40.26.11.12",
		name: "succ building lev 1 type",
		group: S42ElementGroup.DeliveryPoint,
		defaultTag: "building_name",
	},
	{
		code: "U40.26.11.21",
		name: "building lev 1 ind",
		group: S42ElementGroup.DeliveryPoint,
		defaultTag: "building_number",
	},
	{ code: "U40.26.21.00", name: "building lev 2", group: S42ElementGroup.DeliveryPoint, defaultTag: "building_name" },
	{
		code: "U40.26.21.11",
		name: "prec building lev 2 type",
		group: S42ElementGroup.DeliveryPoint,
		defaultTag: "building_name",
	},
	{
		code: "U40.26.21.21",
		name: "building lev 2 ind",
		group: S42ElementGroup.DeliveryPoint,
		defaultTag: "building_number",
	},

	// Extension designation and sub-building units (U40.28.* - U40.32.*)
	{ code: "U40.28.00.00", name: "extension designation", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.29.00.00", name: "wing", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.29.11.11", name: "wing type", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.29.11.21", name: "wing ind", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.30.00.00", name: "stairwell", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.30.11.11", name: "stairwell type", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.30.11.21", name: "stairwell ind", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.31.00.00", name: "floor", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.31.11.11", name: "floor type", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.31.11.21", name: "floor ind", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.32.00.00", name: "door", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.32.11.11", name: "door type", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },
	{ code: "U40.32.11.21", name: "door ind", group: S42ElementGroup.DeliveryPoint, defaultTag: "unit" },

	// Supplementary delivery point data and postal qualifiers (U40.34.*, U40.35.*)
	{ code: "U40.34.00.00", name: "supp del point data", group: S42ElementGroup.Supplementary, defaultTag: null },
	{ code: "U40.34.11.00", name: "supp del point data pos 1", group: S42ElementGroup.Supplementary, defaultTag: null },
	{ code: "U40.34.12.00", name: "supp del point data pos 2", group: S42ElementGroup.Supplementary, defaultTag: null },
	{ code: "U40.35.00.00", name: "del serv qualifier", group: S42ElementGroup.DeliveryPoint, defaultTag: null },

	// Country code and multi-country region (U40.41.*, U40.43.*)
	{ code: "U40.41.00.00", name: "country code", group: S42ElementGroup.Country, defaultTag: "country" },
	{ code: "U40.43.00.00", name: "multi country region", group: S42ElementGroup.Country, defaultTag: null },
] as const

/**
 * Union of all 76 UPU S42 `U40.*` delivery-point element codes.
 *
 * @public
 */
export type S42ElementCode = (typeof S42_ELEMENTS)[number]["code"]

/**
 * Bidirectional per-country crosswalk override between UPU S42 `U40.*` codes
 * and Mailwoman {@link ComponentTag} values.
 *
 * @public
 */
export interface S42CountryOverride {
	/**
	 * Uppercase ISO 3166-1 alpha-2 country code.
	 */
	readonly country: string
	/**
	 * Per-code overrides applied when translating `U40.*` elements into Mailwoman tags.
	 */
	readonly codeToTag: Readonly<Partial<Record<S42ElementCode, ComponentTag | null>>>
	/**
	 * Per-tag overrides applied when translating Mailwoman tags into `U40.*` elements.
	 */
	readonly tagToCode: Readonly<Partial<Record<ComponentTag, S42ElementCode>>>
	/**
	 * Factual summary of the national addressing hierarchy encoded in the country's S42 template.
	 */
	readonly rationale: string
}

/**
 * Per-country UPU S42 semantic overrides for the 10 audited edge jurisdictions.
 *
 * Covers `CZ`, `SK`, `MK`, `RS`, `KY`, `CL`, `KR`, `MN`, `TZ`, and `UG`.
 *
 * @public
 */
export const S42_COUNTRY_OVERRIDES: Readonly<Record<string, S42CountryOverride>> = {
	CZ: {
		country: "CZ",
		codeToTag: { "U40.35.00.00": "locality", "U40.16.00.00": "dependent_locality" },
		tagToCode: { locality: "U40.35.00.00", dependent_locality: "U40.16.00.00" },
		rationale:
			"Czech Post places the delivery post office and numbered city district beside the postcode in U40.35.00.00 (del serv qualifier) and reserves U40.16.00.00 (town) for sub-municipal settlements.",
	},
	SK: {
		country: "SK",
		codeToTag: { "U40.35.00.00": "locality", "U40.16.00.00": "dependent_locality" },
		tagToCode: { locality: "U40.35.00.00", dependent_locality: "U40.16.00.00" },
		rationale:
			"Slovenska posta places the delivery post office and numbered city district beside the postcode in U40.35.00.00 (del serv qualifier) and reserves U40.16.00.00 (town) for sub-municipal villages.",
	},
	MK: {
		country: "MK",
		codeToTag: { "U40.35.00.00": "locality", "U40.16.00.00": "dependent_locality" },
		tagToCode: { locality: "U40.35.00.00", dependent_locality: "U40.16.00.00" },
		rationale:
			"North Macedonia's S42 template places the delivery post office beside the four-digit postcode in U40.35.00.00 (del serv qualifier) and uses U40.16.00.00 (town) for settlements above the post office line.",
	},
	RS: {
		country: "RS",
		codeToTag: { "U40.35.00.00": "locality", "U40.16.00.00": "dependent_locality" },
		tagToCode: { locality: "U40.35.00.00", dependent_locality: "U40.16.00.00" },
		rationale:
			"Posta Srbije encodes the delivery post office in U40.35.00.00 (del serv qualifier) and the settlement (naselje) in U40.16.00.00 (town).",
	},
	KY: {
		country: "KY",
		codeToTag: { "U40.16.00.00": "region" },
		tagToCode: { region: "U40.16.00.00" },
		rationale:
			"Cayman Post encodes the island identifier (Grand Cayman, Cayman Brac, Little Cayman) in U40.16.00.00 (town), which Mailwoman stores in region beside the KY1/KY2/KY3 postcode.",
	},
	CL: {
		country: "CL",
		codeToTag: { "U40.15.11.00": "region", "U40.15.21.00": "locality", "U40.16.00.00": "dependent_locality" },
		tagToCode: { region: "U40.15.11.00", locality: "U40.15.21.00", dependent_locality: "U40.16.00.00" },
		rationale:
			"CorreosChile encodes the region in U40.15.11.00, the comuna (primary postal locality) in U40.15.21.00, and smaller rural settlements in U40.16.00.00.",
	},
	KR: {
		country: "KR",
		codeToTag: {
			"U40.15.11.00": "region",
			"U40.15.21.00": "locality",
			"U40.15.31.00": "dependent_locality",
			"U40.28.00.00": "building_number",
		},
		tagToCode: {
			region: "U40.15.11.00",
			locality: "U40.15.21.00",
			dependent_locality: "U40.15.31.00",
			house_number: "U40.24.11.00",
			building_number: "U40.28.00.00",
		},
		rationale:
			"South Korea's road-name S42 template maps si/do to U40.15.11.00, si/gun/gu to U40.15.21.00, eup/myeon to U40.15.31.00, primary building number (bonbeon) to U40.24.11.00, and secondary building sub-number (bubeon) to U40.28.00.00.",
	},
	MN: {
		country: "MN",
		codeToTag: {
			"U40.15.11.00": "region",
			"U40.15.21.00": "locality",
			"U40.15.31.00": "dependent_locality",
			"U40.17.11.00": "locality",
		},
		tagToCode: { region: "U40.15.11.00", locality: "U40.17.11.00", dependent_locality: "U40.17.21.00" },
		rationale:
			"Mongol Post places the aimag or Ulaanbaatar in U40.15.11.00, rural sums in U40.15.21.00, urban Ulaanbaatar duureg districts in U40.17.11.00, and bagh or khoroo sub-districts in U40.15.31.00 and U40.17.21.00.",
	},
	TZ: {
		country: "TZ",
		codeToTag: { "U40.15.11.00": "region", "U40.15.21.00": "subregion", "U40.15.31.00": "locality" },
		tagToCode: { region: "U40.15.11.00", subregion: "U40.15.21.00", locality: "U40.15.31.00" },
		rationale:
			"Tanzania Posts Corporation maps region (mkoa) to U40.15.11.00, district (wilaya) to U40.15.21.00, and ward (kata) to U40.15.31.00 as the postal locality tier.",
	},
	UG: {
		country: "UG",
		codeToTag: { "U40.15.00.00": "locality", "U40.16.00.00": "dependent_locality" },
		tagToCode: { locality: "U40.15.00.00", dependent_locality: "U40.16.00.00" },
		rationale:
			"Posta Uganda maps the postal city or locality to U40.15.00.00 (region) and the village name to U40.16.00.00 (town).",
	},
}

/**
 * Options accepted by {@linkcode toS42Elements} and {@linkcode fromS42Elements}.
 *
 * @public
 */
export interface S42CrosswalkOptions {
	/**
	 * ISO 3166-1 alpha-2 country code used to select per-country semantic overrides.
	 *
	 * Null, undefined, or unrecognized codes use the default crosswalk without throwing.
	 */
	readonly country?: string | null
}

/**
 * Resolved bidirectional crosswalk table for one country (or the default crosswalk when `country` is null).
 *
 * @public
 */
export interface S42CountryMapping {
	/**
	 * Normalized uppercase ISO 3166-1 alpha-2 country code, or `null` when none was supplied.
	 */
	readonly country: string | null
	/**
	 * Whether `country` matches a registered entry in {@linkcode S42_COUNTRY_OVERRIDES}.
	 */
	readonly hasCountryOverride: boolean
	/**
	 * Effective `U40.*` code -> Mailwoman {@link ComponentTag} (or `null`) lookup for this country.
	 */
	readonly codeToTag: Readonly<Record<S42ElementCode, ComponentTag | null>>
	/**
	 * Effective Mailwoman {@link ComponentTag} -> canonical `U40.*` code lookup for this country.
	 */
	readonly tagToCode: Readonly<Partial<Record<ComponentTag, S42ElementCode>>>
}

/**
 * UPU S42 delivery-point elements keyed by `U40.*` code.
 *
 * @public
 */
export type S42ElementMap = Partial<Record<S42ElementCode, string>>

const DEFAULT_TAG_TO_S42_CODE: Readonly<Partial<Record<ComponentTag, S42ElementCode>>> = {
	country: "U40.14.00.00",
	region: "U40.15.00.00",
	subregion: "U40.15.21.00",
	locality: "U40.16.00.00",
	dependent_locality: "U40.17.00.00",
	postcode: "U40.13.00.00",
	house_number: "U40.24.00.00",
	street: "U40.21.00.00",
	street_prefix: "U40.21.11.11",
	street_prefix_particle: "U40.21.11.31",
	street_suffix: "U40.21.11.22",
	intersection_a: "U40.21.11.00",
	intersection_b: "U40.21.21.00",
	unit: "U40.32.00.00",
	venue: "U40.26.11.00",
	po_box: "U40.19.00.00",
	cedex: "U40.35.00.00",
	prefecture: "U40.15.11.00",
	municipality: "U40.16.00.00",
	district: "U40.17.11.00",
	block: "U40.17.21.00",
	sub_block: "U40.24.11.00",
	building_number: "U40.26.11.21",
	building_name: "U40.26.00.00",
	locality_unit: "U40.17.31.00",
}

const S42_ELEMENT_NAME_ALIASES: Readonly<Record<string, S42ElementCode>> = {
	"postcode pos 1 part 3": "U40.13.11.21",
	"del serv type": "U40.19.11.11",
	"del serv ind": "U40.19.11.21",
	"prec sec thoro type": "U40.21.21.11",
	"terti thoro qualifier": "U40.21.21.11",
}

const KNOWN_COMPONENT_TAGS: ReadonlySet<string> = new Set(COMPONENT_TAGS)

const ELEMENT_BY_CODE: ReadonlyMap<string, S42ElementSpec> = new Map(
	S42_ELEMENTS.map((spec) => [spec.code.toUpperCase(), spec])
)

const ELEMENT_BY_NAME: ReadonlyMap<string, S42ElementSpec> = new Map([
	...S42_ELEMENTS.map((spec): readonly [string, S42ElementSpec] => [normalizeElementKey(spec.name), spec]),
	...Object.entries(S42_ELEMENT_NAME_ALIASES).flatMap(([alias, code]): Array<readonly [string, S42ElementSpec]> => {
		const spec = ELEMENT_BY_CODE.get(code.toUpperCase())

		return spec ? [[normalizeElementKey(alias), spec]] : []
	}),
])

const DEFAULT_CODE_TO_TAG: Readonly<Record<S42ElementCode, ComponentTag | null>> = Object.fromEntries(
	S42_ELEMENTS.map((spec) => [spec.code, spec.defaultTag])
) as Record<S42ElementCode, ComponentTag | null>

function normalizeElementKey(raw: string): string {
	return raw.trim().toLowerCase().replaceAll(/\s+/gu, " ")
}

function normalizeCountryCode(country: string | null | undefined): string | null {
	if (!country) return null

	const trimmed = country.trim().toUpperCase()

	return trimmed.length ? trimmed : null
}

/**
 * Looks up one UPU S42 `U40.*` element specification by its dotted code, matching case-insensitively.
 *
 * Returns `null` when `code` doesn't identify one of the 76 `U40.*` delivery-point elements.
 *
 * @public
 */
export function s42ElementForCode(code: string): S42ElementSpec | null {
	const normalized = code.trim().toUpperCase()

	return ELEMENT_BY_CODE.get(normalized) ?? null
}

/**
 * Looks up one UPU S42 `U40.*` element specification by its canonical S42 element name
 * or recognized SAFD element name variant, matching case-insensitively.
 *
 * Returns `null` for non-`U40.*` elements (such as addressee or mailee fields) and unknown names.
 *
 * @public
 */
export function s42ElementForName(name: string): S42ElementSpec | null {
	return ELEMENT_BY_NAME.get(normalizeElementKey(name)) ?? null
}

/**
 * Resolves the effective bidirectional `U40.*` <-> {@link ComponentTag} crosswalk for `country`.
 *
 * Countries listed in {@linkcode S42_COUNTRY_OVERRIDES} receive their national
 * semantic overrides merged over the default 76-code table.
 * All other countries receive the default mapping.
 *
 * @public
 */
export function s42MappingForCountry(country?: string | null): S42CountryMapping {
	const normalized = normalizeCountryCode(country)
	const override = normalized ? S42_COUNTRY_OVERRIDES[normalized] : undefined

	if (!override) {
		return {
			country: normalized,
			hasCountryOverride: false,
			codeToTag: DEFAULT_CODE_TO_TAG,
			tagToCode: DEFAULT_TAG_TO_S42_CODE,
		}
	}

	return {
		country: normalized,
		hasCountryOverride: true,
		codeToTag: { ...DEFAULT_CODE_TO_TAG, ...override.codeToTag },
		tagToCode: { ...DEFAULT_TAG_TO_S42_CODE, ...override.tagToCode },
	}
}

/**
 * Translates Mailwoman address components into a UPU S42 / ISO 19160-4 `U40.*` element map.
 *
 * Empty, whitespace-only, null, undefined, and unknown keys are omitted rather than fabricated.
 * Per-country overrides in {@linkcode S42_COUNTRY_OVERRIDES} select the national `U40.*` code
 * when `options.country` matches an overridden jurisdiction.
 *
 * @public
 */
export function toS42Elements(
	components: Readonly<Record<string, string | null | undefined>>,
	options?: S42CrosswalkOptions
): S42ElementMap {
	const mapping = s42MappingForCountry(options?.country)
	const out: S42ElementMap = {}

	for (const [key, rawValue] of Object.entries(components)) {
		if (!KNOWN_COMPONENT_TAGS.has(key) || typeof rawValue !== "string") continue

		const value = rawValue.trim()

		if (!value.length) continue

		const code = mapping.tagToCode[key as ComponentTag]

		if (!code) continue

		const existing = out[code]

		if (existing == null) {
			out[code] = value
		} else if (existing !== value) {
			out[code] = `${existing} ${value}`
		}
	}

	return out
}

/**
 * Translates UPU S42 / ISO 19160-4 elements into Mailwoman {@link ComponentTag} values.
 *
 * Accepts keys as `U40.*` codes or canonical S42 element names.
 * Omits elements mapped to `null` (such as supplementary delivery point metadata or un-overridden
 * delivery service qualifiers) and non-`U40.*` elements (addressee, mailee, despatch).
 *
 * Joins multiple populated S42 elements that project onto one Mailwoman tag with a
 * single space in input order unless their trimmed text is identical.
 *
 * @public
 */
export function fromS42Elements(
	elements: Readonly<Record<string, string | null | undefined>>,
	options?: S42CrosswalkOptions
): Partial<Record<ComponentTag, string>> {
	const mapping = s42MappingForCountry(options?.country)
	const out: Partial<Record<ComponentTag, string>> = {}

	for (const [key, rawValue] of Object.entries(elements)) {
		if (typeof rawValue !== "string") continue

		const value = rawValue.trim()

		if (!value.length) continue

		const spec = s42ElementForCode(key) ?? s42ElementForName(key)

		if (!spec) continue

		const tag = mapping.codeToTag[spec.code]

		if (!tag) continue

		const existing = out[tag]

		if (existing == null) {
			out[tag] = value
		} else if (existing !== value) {
			out[tag] = `${existing} ${value}`
		}
	}

	return out
}
