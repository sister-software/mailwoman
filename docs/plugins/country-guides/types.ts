// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressConnector, AddressSlot } from "@mailwoman/codex/address/layout"
import type { ComponentTag } from "@mailwoman/codex/component"
import type { SupportDepth } from "@mailwoman/codex/support"

/**
 * JSON-serializable alternation node for client-side live formatting.
 */
export interface SerializedAddressAlternation {
	readonly alternatives: readonly SerializedAddressLayout[]
}

/**
 * JSON-serializable element of a layout line.
 */
export type SerializedAddressAtom =
	| AddressSlot
	| AddressConnector
	| SerializedAddressAlternation
	| SerializedAddressLayout

/**
 * JSON-serializable form of `AddressLayout` for client-side live formatting.
 */
export interface SerializedAddressLayout {
	readonly lines: ReadonlyArray<readonly SerializedAddressAtom[]>
	readonly softBreakBefore: readonly number[]
}

/**
 * One hand-written prose section loaded from `docs/addresses/<cc>.md`.
 */
export interface CountryEditorialSection {
	readonly heading: string
	readonly paragraphs: readonly string[]
}

/**
 * A related Field notes post linked from a country guide.
 */
export interface CountryRelatedPost {
	readonly title: string
	readonly to: string
}

/**
 * Primary-document citation behind a country's rendered address layout.
 */
export interface CountryCitationSummary {
	readonly source: string
	readonly sourceLabel: string
	readonly url: string
	readonly documentDate: string
	readonly retrieved: string
	readonly sha256: string
	readonly examples: readonly (readonly string[])[]
	readonly notModeled: readonly string[]
}

/**
 * One source's recorded observation on an addressing convention claim.
 */
export interface CountryConventionObservation {
	readonly source: string
	readonly sourceLabel: string
	readonly kind: string
	readonly stance: string
	readonly readFrom: string
}

/**
 * One addressing-convention claim with all recorded source observations.
 */
export interface CountryConventionSummary {
	readonly id: string
	readonly label: string
	readonly observations: readonly CountryConventionObservation[]
}

/**
 * Postcode syntax metadata for one jurisdiction.
 */
export interface CountryPostcodeSummary {
	readonly pattern: string
	readonly prefix: string | null
	readonly placement: "before_locality" | "after_locality" | null
}

/**
 * One support promise row from `@mailwoman/codex/support` for a country.
 */
export interface CountrySupportSummary {
	readonly input: string
	readonly inputLabel: string
	readonly depth: SupportDepth
	readonly depthLabel: string
}

/**
 * Compact postcode pattern entry used by the client-side collision checker.
 */
export interface PostcodePatternEntry {
	readonly code: string
	readonly name: string
	readonly flag: string
	readonly pattern: string
	readonly prefix: string | null
}

/**
 * Compact summary row shown on the `/addresses` directory page and in related-country links.
 */
export interface CountryGuideSummary {
	readonly code: string
	readonly slug: string
	readonly name: string
	readonly flag: string
	readonly summary: string
	readonly hasEditorial: boolean
	readonly hasDistinctLatin: boolean
	readonly largestFirst: boolean | null
	readonly houseNumberBeforeStreet: boolean | null
	readonly postcodeBeforeLocality: boolean | null
	readonly postcodePattern: string | null
	readonly postcodePrefix: string | null
	readonly s42Cohort: string | null
	readonly deepestSupport: SupportDepth | null
	readonly deepestSupportLabel: string | null
	readonly rooftopBundle: boolean
	readonly osmRecipeEligible: boolean
}

/**
 * Full build-time payload for one `/addresses/<cc>` country page.
 */
export interface CountryGuide extends CountryGuideSummary {
	readonly callingCode: number | null
	readonly currency: {
		readonly isoCode: string
		readonly name: string | null
		readonly symbol: string | null
	} | null
	readonly officialLanguages: readonly string[]
	readonly regionalLanguages: readonly string[]
	readonly lineJoinLocal: string
	readonly lineJoinLatin: string | null
	readonly localSkeleton: readonly string[]
	readonly latinSkeleton: readonly string[] | null
	readonly localLayout: SerializedAddressLayout
	readonly latinLayout: SerializedAddressLayout | null
	readonly postcode: CountryPostcodeSummary | null
	readonly citation: CountryCitationSummary
	readonly latinCitation: CountryCitationSummary | null
	readonly conventions: readonly CountryConventionSummary[]
	readonly supportPromises: readonly CountrySupportSummary[]
	readonly sampleComponents: Readonly<Partial<Record<ComponentTag, string>>>
	readonly editorialSections: readonly CountryEditorialSection[]
	readonly relatedResearch: readonly CountryRelatedPost[]
	readonly relatedCountries: readonly CountryGuideSummary[]
}

/**
 * Build output of the country-guides plugin.
 */
export interface CountryGuidesBuildOutput {
	readonly countries: readonly CountryGuide[]
	readonly summaries: readonly CountryGuideSummary[]
	readonly postcodePatterns: readonly PostcodePatternEntry[]
}
