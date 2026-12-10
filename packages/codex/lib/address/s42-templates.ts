// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Which jurisdictions have a UPU S42 addressing template, and when the template group grew.
 *
 *   S42 isn't a country's domestic addressing system.
 *   USPS Publication 28, Royal Mail's addressing rules, La Poste's NF Z 10-011
 *   and the South African Post Office's system each exist independently of it.
 *
 *   What S42 does is map an existing national structure into a common set of international
 *   elements, and UPU builds each template with that country's own representative, tests it
 *   against representative address forms, and has the country approve it before publication.
 *
 *   Because of that procedure, this repository prefers a template over an
 *   international formatting recommendation.
 *   For a jurisdiction in {@linkcode S42_TEMPLATE_JURISDICTIONS} there exists a
 *   crosswalk of that country's own address semantics which the country approved,
 *   whether or not anybody in that country posts mail by it.
 *
 *   A jurisdiction absent from the list has no such crosswalk.
 *   That differs from a crosswalk this repository hasn't yet read.
 */

import { S42_ADDRESS_LAYOUTS, S42_READ_LAYOUTS } from "#address/layouts/s42"

/**
 * The jurisdictions UPU's current template inventory covers, as ISO 3166-1 alpha-2 codes.
 *
 * Confirmed on 2026-09-30 against UPU's own template selector on
 * `https://www.upu.int/en/Postal-Solutions/Programmes-Services/Addressing-Solutions`, retained
 * at `internal/strategy/rights-receipts/upu-s42-2026-09-30/upu-addressing-solutions.html`.
 * That page holds a 72-option selector of alpha-3 codes, and each option maps onto
 * one of these 72 alpha-2 codes, each of these 72 onto one option.
 *
 * UPU's list required one repair first.
 * The selector answers `ROU` for Romania, and codex's alpha-3 table had filed Romania under `ROM`,
 * the code ISO replaced in 2002, so Romania was the single entry that wouldn't resolve.
 */
export const S42_TEMPLATE_JURISDICTIONS: readonly string[] = [
	"AU",
	"AZ",
	"BA",
	"BE",
	"BG",
	"BH",
	"BR",
	"BW",
	"BY",
	"CA",
	"CL",
	"CN",
	"CO",
	"CR",
	"CU",
	"CZ",
	"DE",
	"DJ",
	"DZ",
	"EC",
	"ES",
	"FI",
	"FR",
	"GB",
	"GE",
	"GR",
	"GT",
	"ID",
	"IR",
	"IT",
	"JM",
	"KE",
	"KM",
	"KR",
	"KY",
	"KZ",
	"LC",
	"LT",
	"MA",
	"MD",
	"MK",
	"MM",
	"MN",
	"MW",
	"MY",
	"NA",
	"NL",
	"NZ",
	"OM",
	"PL",
	"PT",
	"QA",
	"RO",
	"RS",
	"SA",
	"SK",
	"TH",
	"TN",
	"TR",
	"TT",
	"TZ",
	"UA",
	"UG",
	"US",
	"UY",
	"UZ",
	"VC",
	"VE",
	"VN",
	"ZA",
	"ZM",
	"ZW",
]

/**
 * The eleven jurisdictions UPU described in 2006 as using the S42 standard.
 *
 * These eleven are the 2010 group of seventeen minus {@linkcode S42_COHORT_2010_ADDITIONS},
 * so the retrieved 2010 list is what attests them jointly.
 * UPU's own 2006 statement hasn't been retrieved.
 */
export const S42_COHORT_2006: readonly string[] = ["AU", "BR", "CL", "FI", "FR", "GB", "MA", "NL", "NZ", "US", "VE"]

/**
 * The six jurisdictions the recognized group had added by 2010, taking it to seventeen.
 *
 * The seventeen are quoted verbatim from UPU's own 2010 announcement, retained at
 * `internal/strategy/rights-receipts/upu-s42-2026-09-30/upu-news-2010-s42.html`:
 * "The 17 countries that have joined the S42 certification programme are: Australia, Brazil,
 * Canada, Chile, Finland, France, Germany, Great Britain, Italy, Morocco, Netherlands,
 * New Zealand, Portugal, Saudi Arabia, South Africa, the United States and Venezuela."
 *
 * That wording records the countries joining a certification programme.
 * That claim is weaker than the one the earlier note recorded.
 */
export const S42_COHORT_2010_ADDITIONS: readonly string[] = ["CA", "DE", "IT", "PT", "SA", "ZA"]

/**
 * When a jurisdiction entered the S42 template group.
 *
 * The cohort records how long the crosswalk has been in place.
 * An early cohort member is one whose template has had longer to be revised against real mail.
 */
export const S42Cohort = {
	/**
	 * Appears in UPU's 2006 description of countries using the standard.
	 */
	Original2006: "2006",
	/**
	 * Added to the recognized group by 2010.
	 */
	Added2010: "2010",
	/**
	 * Present in the current inventory, with no earlier cohort recorded here.
	 */
	Current: "current",
} as const

/**
 * One of the {@link S42Cohort} values.
 */
export type S42Cohort = (typeof S42Cohort)[keyof typeof S42Cohort]

const TEMPLATES = new Set(S42_TEMPLATE_JURISDICTIONS)
const COHORT_2006 = new Set(S42_COHORT_2006)
const COHORT_2010 = new Set(S42_COHORT_2010_ADDITIONS)

/**
 * Returns the cohort a jurisdiction's S42 template belongs to, or `null`
 * when the inventory covers no template for it.
 *
 * `null` states that no approved crosswalk exists for that country.
 * It doesn't state that the country lacks an addressing system.
 */
export function s42CohortForJurisdiction(iso2: string | null): S42Cohort | null {
	if (!iso2) return null

	const code = iso2.trim().toUpperCase()

	if (!TEMPLATES.has(code)) return null

	if (COHORT_2006.has(code)) return S42Cohort.Original2006

	if (COHORT_2010.has(code)) return S42Cohort.Added2010

	return S42Cohort.Current
}

/**
 * Whether this repository holds a read UPU S42 template layout for a jurisdiction.
 *
 * `read` marks a jurisdiction whose S42 template was read into {@linkcode S42_ADDRESS_LAYOUTS}
 * or {@linkcode S42_READ_LAYOUTS}.
 * `unread` marks a jurisdiction in {@linkcode S42_TEMPLATE_JURISDICTIONS} whose
 * template still awaits retrieval and a primary-document receipt.
 *
 * `none` marks a jurisdiction absent from UPU's S42 template inventory.
 *
 * @public
 */
export const S42TemplateStatus = {
	Read: "read",
	Unread: "unread",
	None: "none",
} as const

/**
 * One of the {@link S42TemplateStatus} values.
 *
 * @public
 */
export type S42TemplateStatus = (typeof S42TemplateStatus)[keyof typeof S42TemplateStatus]

/**
 * Returns the UPU S42 template read status for `country`, matching case-insensitively.
 *
 * A jurisdiction outside {@linkcode S42_TEMPLATE_JURISDICTIONS} returns `"none"`.
 * A jurisdiction with a read layout in {@linkcode S42_ADDRESS_LAYOUTS}
 * or {@linkcode S42_READ_LAYOUTS} returns `"read"`.
 * Every other inventory member returns `"unread"`.
 *
 * @public
 */
export function s42TemplateStatusOf(country: string | null | undefined): S42TemplateStatus {
	if (!country) return S42TemplateStatus.None

	const code = country.trim().toUpperCase()

	if (!TEMPLATES.has(code)) return S42TemplateStatus.None

	if (S42_READ_LAYOUTS[code] || S42_ADDRESS_LAYOUTS[code]) return S42TemplateStatus.Read

	return S42TemplateStatus.Unread
}

/**
 * Returns the sorted ISO 3166-1 alpha-2 codes in {@linkcode S42_TEMPLATE_JURISDICTIONS} whose UPU S42
 * templates haven't been read into {@linkcode S42_ADDRESS_LAYOUTS} or {@linkcode S42_READ_LAYOUTS}.
 *
 * Computed dynamically from the registered tables so adding a read template removes its code automatically.
 *
 * @public
 */
export function unreadS42LayoutsMissingFromCodex(): string[] {
	return S42_TEMPLATE_JURISDICTIONS.filter((code) => s42TemplateStatusOf(code) === S42TemplateStatus.Unread)
}
