// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AddressConnector, AddressSlot } from "@mailwoman/codex/address/layout"
import type { ComponentTag } from "@mailwoman/codex/component"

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
	readonly sourceLabel: string
	readonly url: string
	readonly documentDate: string
}

/**
 * Postcode syntax metadata for one jurisdiction.
 */
export interface CountryPostcodeSummary {
	readonly pattern: string
	readonly prefix: string | null
}

/**
 * One support target row from `@mailwoman/codex/support` for a country.
 */
export interface CountrySupportSummary {
	readonly input: string
	readonly inputLabel: string
	readonly depthLabel: string
}

/**
 * Compact postcode pattern entry used by the client-side collision checker.
 */
export interface PostcodePatternEntry extends CountryPostcodeSummary {
	readonly name: string
}

/**
 * Compact summary row shown on the `/addresses` directory page.
 */
export interface CountryGuideSummary {
	readonly code: string
	readonly slug: string
	readonly name: string
	readonly flag: string
	readonly summary: string
	readonly searchTerms: readonly string[]
	readonly hasEditorial: boolean
	readonly hasDistinctLatin: boolean
	readonly hasSupport: boolean
	readonly hasPostcodeFormat: boolean
}

/**
 * Full build-time payload for one `/addresses/<cc>` country page.
 */
export interface CountryGuide extends Omit<
	CountryGuideSummary,
	"hasEditorial" | "hasSupport" | "hasPostcodeFormat" | "searchTerms"
> {
	readonly largestFirst: boolean | null
	readonly houseNumberBeforeStreet: boolean | null
	readonly postcodeBeforeLocality: boolean | null
	readonly callingCode: number | null
	readonly currency: string | null
	readonly officialLanguages: readonly string[]
	readonly lineJoinLocal: string
	readonly lineJoinLatin: string | null
	readonly localLayout: SerializedAddressLayout
	readonly latinLayout: SerializedAddressLayout | null
	readonly postcode: CountryPostcodeSummary | null
	readonly citation: CountryCitationSummary
	readonly latinCitation: CountryCitationSummary | null
	readonly supportTargets: readonly CountrySupportSummary[]
	readonly sampleComponents: Readonly<Partial<Record<ComponentTag, string>>>
	readonly sampleSource: { readonly label: string; readonly url: string }
	readonly editorialSections: readonly CountryEditorialSection[]
	readonly relatedResearch: readonly CountryRelatedPost[]
}

/**
 * Build output of the country-guides plugin.
 */
export interface CountryGuidesBuildOutput {
	readonly countries: readonly CountryGuide[]
	readonly summaries: readonly CountryGuideSummary[]
	readonly postcodePatterns: readonly PostcodePatternEntry[]
}
