// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds the `/addresses` directory and the cited `/addresses/<cc>` guides.
 * The codex retains each document's full provenance.
 */

import { ConventionSource, type LayoutCitation } from "@mailwoman/codex/address/convention-claims"
import { type AddressAtom, type AddressLayout, isAlternation, isLayout } from "@mailwoman/codex/address/layout"
import {
	layoutCitationForCountry,
	layoutForCountry,
	layoutPrintsLargestFirst,
	layoutPrintsNumberBeforeStreet,
	layoutPrintsPostcodeBeforeLocality,
	lineJoinForCountry,
} from "@mailwoman/codex/address/layouts"
import {
	Alpha3ToCountryRecord,
	COUNTRY_ABBREVIATIONS,
	COUNTRY_REFERENCE,
	COUNTRY_SURFACE_FORMS,
	CountryISO2,
	OFFICIAL_LANGUAGES,
	countryFlag,
} from "@mailwoman/codex/country"
import { SUPPORT_TARGETS, type SupportDepth } from "@mailwoman/codex/support"
import { readLocalTextFile, sortedGlob } from "@mailwoman/core/fs/readers"
import { isFileSync } from "@mailwoman/core/fs/readers/stat"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { COUNTRY_POSTCODE_FORMAT_SOURCES } from "@mailwoman/postcode/country-formats/data"
import { load as parseYAML } from "js-yaml"
import { basename, resolvePath } from "path-ts"

import { POSTAL_NOTES, sampleForCountryGuide } from "./postal-guide-samples.mts"
import type {
	CountryCitationSummary,
	CountryEditorialSection,
	CountryGuide,
	CountryGuideSummary,
	CountryGuidesBuildOutput,
	CountryRelatedPost,
	SerializedAddressAtom,
	SerializedAddressLayout,
} from "./types.ts"

function displayNamesForLocale(locale: string) {
	const fallbacks = locale === "en" ? ["en"] : [locale, "en"]

	return {
		regions: new Intl.DisplayNames(fallbacks, { type: "region" }),
		languages: new Intl.DisplayNames(fallbacks, { type: "language" }),
		scripts: new Intl.DisplayNames(fallbacks, { type: "script" }),
	}
}

const DEPTH_LABELS: Readonly<Record<SupportDepth, string>> = {
	"address-point": "Address point",
	street: "Street",
	postcode: "Postcode",
	locality: "City or town",
	region: "Region",
	country: "Country",
}

const SOURCE_LABELS: Record<LayoutCitation["source"], string> = {
	[ConventionSource.NationalPostalAuthority]: "National postal authority",
	[ConventionSource.PostalAddressingSystems]: "UPU Postal Addressing Systems",
	[ConventionSource.PostalStandardS42]: "UPU S42 template",
}

interface EditorialFrontmatter {
	summary?: string
	relatedResearch?: { title?: string; to?: string }[]
}

interface ParsedEditorial {
	summary?: string
	relatedResearch: readonly CountryRelatedPost[]
	sections: readonly CountryEditorialSection[]
}

const ALPHA2_TO_ALPHA3 = new Map<string, string[]>()

for (const [alpha3, name] of Object.entries(Alpha3ToCountryRecord)) {
	const alpha2 = CountryISO2[name]

	if (alpha2) {
		ALPHA2_TO_ALPHA3.set(alpha2, [...(ALPHA2_TO_ALPHA3.get(alpha2) ?? []), alpha3])
	}
}

function searchTermsForCountry(code: string, name: string): readonly string[] {
	const surface = (COUNTRY_SURFACE_FORMS as Partial<Record<string, readonly string[]>>)[code] ?? []
	const abbreviations = (COUNTRY_ABBREVIATIONS as Partial<Record<string, readonly string[]>>)[code] ?? []
	const alpha3 = ALPHA2_TO_ALPHA3.get(code) ?? []

	return [...new Set([code, name, ...alpha3, ...surface, ...abbreviations])]
}

function describeInputTag(tag: string, languages: Intl.DisplayNames, scripts: Intl.DisplayNames): string {
	const [language, script] = tag.split("-")

	if (!language || !script) return tag

	return `${languages.of(language) ?? language} (${scripts.of(script) ?? script})`
}

function serializeAtom(atom: AddressAtom): SerializedAddressAtom {
	if (isAlternation(atom)) {
		return { alternatives: atom.alternatives.map(serializeLayout) }
	}

	if (isLayout(atom)) {
		return serializeLayout(atom)
	}

	return atom
}

function serializeLayout(layout: AddressLayout): SerializedAddressLayout {
	return {
		lines: layout.lines.map((line) => line.map(serializeAtom)),
		softBreakBefore: layout.softBreakBefore ? [...layout.softBreakBefore] : [],
	}
}

function serializeCitation(citation: LayoutCitation): CountryCitationSummary {
	return { sourceLabel: SOURCE_LABELS[citation.source], url: citation.url, documentDate: citation.documentDate }
}

function parseEditorialMarkdown(raw: string): ParsedEditorial {
	const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw)
	const frontmatter = (match?.[1] ? (parseYAML(match[1]) as EditorialFrontmatter | null) : null) ?? {}
	const body = (match?.[2] ?? raw).trim()

	const sections: CountryEditorialSection[] = []
	let currentHeading: string | null = null
	let currentParagraphs: string[] = []

	const flush = () => {
		if (currentHeading && currentParagraphs.length) {
			sections.push({ heading: currentHeading, paragraphs: currentParagraphs })
		}

		currentParagraphs = []
	}

	for (const block of body.split(/\n{2,}/)) {
		const trimmed = block.trim()

		if (!trimmed) continue

		if (trimmed.startsWith("## ")) {
			flush()
			currentHeading = trimmed.slice(3).trim()

			continue
		}

		currentParagraphs.push(trimmed.replaceAll(/\n+/g, " "))
	}

	flush()

	const relatedResearch: CountryRelatedPost[] = (frontmatter.relatedResearch ?? [])
		.filter(
			(entry): entry is { title: string; to: string } => typeof entry.title === "string" && typeof entry.to === "string"
		)
		.map((entry) => ({ title: entry.title, to: entry.to }))

	return {
		summary: typeof frontmatter.summary === "string" ? frontmatter.summary.trim() : undefined,
		relatedResearch,
		sections,
	}
}

/**
 * Builds the complete set of country address guides for the Docusaurus site.
 */
export async function buildCountryGuides(siteDir: string, locale = "en"): Promise<CountryGuidesBuildOutput> {
	const displayNames = displayNamesForLocale(locale)
	const countryName = (code: string): string => displayNames.regions.of(code) ?? code
	const codexRoot = resolvePackagePath("@mailwoman/codex")
	const codexEntries = await sortedGlob(resolvePath(codexRoot, "lib"), "*", { onlyFiles: false })

	const codexCountryCodes = codexEntries
		.map((entry) => basename(entry))
		.filter((name) => /^[a-z]{2}$/.test(name))
		.map((name) => name.toUpperCase())

	const selectedCodes = [...new Set([...codexCountryCodes, ...SUPPORT_TARGETS.map((row) => row.country)])].toSorted(
		(left, right) => countryName(left).localeCompare(countryName(right), locale)
	)

	const countries: CountryGuide[] = []
	const summaries: CountryGuideSummary[] = []

	for (const code of selectedCodes) {
		const localLayout = layoutForCountry(code, "local")
		const citation = layoutCitationForCountry(code, "local")

		if (!localLayout || !citation) continue

		const latinLayout = layoutForCountry(code, "latin")
		const hasDistinctLatin = latinLayout != null && latinLayout !== localLayout
		const latinCitation = hasDistinctLatin ? layoutCitationForCountry(code, "latin") : null
		const postcodeSource = COUNTRY_POSTCODE_FORMAT_SOURCES[code]
		const editorialPath = resolvePath(siteDir, "addresses", `${code.toLowerCase()}.md`)
		const editorial = isFileSync(editorialPath) ? parseEditorialMarkdown(await readLocalTextFile(editorialPath)) : null
		const summary = editorial?.summary ?? POSTAL_NOTES[code]
		const source = serializeCitation(citation)
		const sample = sampleForCountryGuide(code, source)

		if (!summary) throw new Error(`Missing address guide summary for ${code}`)

		const shared = {
			code,
			slug: code.toLowerCase(),
			name: countryName(code),
			flag: countryFlag(code),
			summary,
			hasDistinctLatin,
		}

		const supportTargets = SUPPORT_TARGETS.filter((row) => row.country === code).map((row) => ({
			input: row.input,
			inputLabel: describeInputTag(row.input, displayNames.languages, displayNames.scripts),
			depthLabel: DEPTH_LABELS[row.depth],
		}))

		summaries.push({
			...shared,
			searchTerms: searchTermsForCountry(code, shared.name),
			hasEditorial: Boolean(editorial?.sections.length),
			hasPostcodeFormat: postcodeSource != null,
			hasSupport: supportTargets.length > 0,
		})

		const reference = COUNTRY_REFERENCE[code]
		const languages = OFFICIAL_LANGUAGES[code]?.official ?? []

		countries.push({
			...shared,
			...sample,
			largestFirst: layoutPrintsLargestFirst(localLayout),
			houseNumberBeforeStreet: layoutPrintsNumberBeforeStreet(localLayout),
			postcodeBeforeLocality: layoutPrintsPostcodeBeforeLocality(localLayout),
			callingCode: reference?.callingCode ?? null,
			currency: reference?.currency?.isoCode ?? null,
			officialLanguages: [...new Set(languages.map((id) => displayNames.languages.of(id) ?? id))],
			lineJoinLocal: lineJoinForCountry(code, "local"),
			lineJoinLatin: hasDistinctLatin ? lineJoinForCountry(code, "latin") : null,
			localLayout: serializeLayout(localLayout),
			latinLayout: hasDistinctLatin ? serializeLayout(latinLayout) : null,
			postcode: postcodeSource ? { pattern: postcodeSource.pattern, prefix: postcodeSource.prefix ?? null } : null,
			citation: source,
			latinCitation: latinCitation && latinCitation.url !== citation.url ? serializeCitation(latinCitation) : null,
			supportTargets,
			editorialSections: editorial?.sections ?? [],
			relatedResearch: editorial?.relatedResearch ?? [],
		})
	}

	const postcodePatterns = Object.entries(COUNTRY_POSTCODE_FORMAT_SOURCES)
		.map(([code, source]) => ({ name: countryName(code), pattern: source.pattern, prefix: source.prefix ?? null }))
		.toSorted((left, right) => left.name.localeCompare(right.name, locale))

	return { countries, summaries, postcodePatterns }
}
