// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds the `/addresses` directory and `/addresses/<cc>` country guides.
 *
 * It selects cited jurisdictions from `@mailwoman/codex/support` and `packages/codex/lib/`.
 * Each entry merges layouts, convention claims, postcode syntax, and editorial notes.
 */

import { ConventionClaimID, ConventionSource, type LayoutCitation } from "@mailwoman/codex/address/convention-claims"
import {
	type AddressAtom,
	type AddressLayout,
	isAlternation,
	isConnector,
	isLayout,
	isSlot,
} from "@mailwoman/codex/address/layout"
import {
	conventionClaimForCountry,
	layoutCitationForCountry,
	layoutForCountry,
	layoutPrintsLargestFirst,
	layoutPrintsNumberBeforeStreet,
	layoutPrintsPostcodeBeforeLocality,
	lineJoinForCountry,
} from "@mailwoman/codex/address/layouts"
import { s42CohortForJurisdiction } from "@mailwoman/codex/address/s42-templates"
import type { ComponentTag } from "@mailwoman/codex/component"
import { COUNTRY_REFERENCE, OFFICIAL_LANGUAGES, countryFlag } from "@mailwoman/codex/country"
import { SUPPORT_DEPTHS, SUPPORT_PROMISES, type SupportDepth } from "@mailwoman/codex/support"
import { readLocalTextFile, sortedGlob } from "@mailwoman/core/fs/readers"
import { isFileSync } from "@mailwoman/core/fs/readers/stat"
import { ServingRole } from "@mailwoman/core/layers"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { supportedOSMCountries } from "@mailwoman/osm/street-locale"
import { COUNTRY_POSTCODE_FORMAT_SOURCES } from "@mailwoman/postcode/country-formats/data"
import { load as parseYAML } from "js-yaml"
import { BUNDLES, bundleArtifactRole } from "mailwoman/data/published/bundles"
import { basename, resolvePath } from "path-ts"

import type {
	CountryCitationSummary,
	CountryConventionSummary,
	CountryEditorialSection,
	CountryGuide,
	CountryGuideSummary,
	CountryGuidesBuildOutput,
	CountryRelatedPost,
	CountrySupportSummary,
	PostcodePatternEntry,
	SerializedAddressAtom,
	SerializedAddressLayout,
} from "./types.ts"

const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" })
const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language" })
const SCRIPT_NAMES = new Intl.DisplayNames(["en"], { type: "script" })

const DEPTH_LABELS: Readonly<Record<SupportDepth, string>> = {
	"address-point": "Address point",
	street: "Street",
	postcode: "Postcode",
	locality: "City or town",
	region: "Region",
	country: "Country",
}

const SOURCE_LABELS: Readonly<Record<string, string>> = {
	[ConventionSource.NationalPostalAuthority]: "National postal authority",
	[ConventionSource.PostalAddressingSystems]: "UPU Postal Addressing Systems",
	[ConventionSource.PostalStandardS42]: "UPU S42 template",
	[ConventionSource.LibAddressInput]: "libaddressinput",
	[ConventionSource.OpenCageAddressFormatting]: "OpenCage address formatting",
	[ConventionSource.MailwomanBoard]: "Mailwoman locale board",
}

const CLAIM_LABELS: Readonly<Record<ConventionClaimID, string>> = {
	[ConventionClaimID.PostcodePrecedesLocality]: "Postcode prints before locality",
	[ConventionClaimID.HouseNumberPrecedesStreet]: "House number prints before street",
	[ConventionClaimID.LargestUnitFirst]: "Largest administrative unit prints first",
	[ConventionClaimID.OrderingReversesWithScript]: "Component order reverses by script",
	[ConventionClaimID.StreetlessPremiseIdentity]: "Premise numbered without a street",
	[ConventionClaimID.PremiseSubdivisionPresent]: "Premise subdivision component present",
	[ConventionClaimID.FixedWidthNumericPostcode]: "Fixed-width numeric postcode",
	[ConventionClaimID.PlanningWordNamesLocality]: "Planning word forms locality name",
}

const TAG_PLACEHOLDERS: Readonly<Partial<Record<ComponentTag, string>>> = {
	attention: "Recipient",
	venue: "Building or venue",
	house_number: "House number",
	street: "Street",
	unit: "Unit",
	po_box: "PO Box",
	dependent_locality: "District or suburb",
	locality: "City or locality",
	subregion: "Subregion",
	region: "State or region",
	postcode: "Postcode",
	country: "Country",
}

/**
 * Countries with downloadable rooftop bundles derived from the published Mailwoman registry.
 */
const ROOFTOP_BUNDLE_COUNTRIES = new Set(
	Object.values(BUNDLES).flatMap((bundle) =>
		bundle.artifacts.some((artifact) => bundleArtifactRole(bundle, artifact) === ServingRole.AddressPoints)
			? (bundle.countries ?? [])
			: []
	)
)

/**
 * Countries declared eligible for the published `osm-address-points` CLI build recipe.
 */
const OSM_RECIPE_COUNTRIES = new Set(supportedOSMCountries().map((code) => code.toUpperCase()))

const OMITTED_SKELETON_TAGS = new Set<ComponentTag>(["attention", "venue", "po_box"])

interface EditorialFrontmatter {
	summary?: string
	sample?: Partial<Record<ComponentTag, string>>
	relatedResearch?: { title?: string; to?: string }[]
}

interface ParsedEditorial {
	summary?: string
	sample: Readonly<Partial<Record<ComponentTag, string>>>
	relatedResearch: readonly CountryRelatedPost[]
	sections: readonly CountryEditorialSection[]
}

function countryName(code: string): string {
	return REGION_NAMES.of(code) ?? code
}

function describeInputTag(tag: string): string {
	const [language, script] = tag.split("-")

	if (!language || !script) return tag

	return `${LANGUAGE_NAMES.of(language) ?? language} (${SCRIPT_NAMES.of(script) ?? script} script)`
}

function uniqueLanguageNames(codes: readonly string[] | undefined): string[] {
	if (!codes?.length) return []

	const seen = new Set<string>()
	const result: string[] = []

	for (const code of codes) {
		// Prefer ISO 639-1 two-letter tags when both two- and three-letter aliases appear.
		const label = LANGUAGE_NAMES.of(code)

		if (!label || seen.has(label)) continue

		seen.add(label)
		result.push(label)
	}

	return result
}

function formatAtom(atom: AddressAtom): string {
	if (isConnector(atom)) return atom.connector

	if (isSlot(atom)) {
		if (OMITTED_SKELETON_TAGS.has(atom.tag)) return ""

		const label = TAG_PLACEHOLDERS[atom.tag] ?? atom.tag
		const prefix = atom.prefix ?? ""

		return `${prefix}[${label}]`
	}

	if (isAlternation(atom)) {
		// Prefer the street-address alternative over an intersection form for the summary skeleton.
		const preferred = atom.alternatives.find((alt) =>
			alt.lines.some((line) => line.some((child) => isSlot(child) && child.tag === "street"))
		)

		const chosen = preferred ?? atom.alternatives[0]

		return chosen ? formatLayoutLines(chosen).join(" ") : ""
	}

	if (isLayout(atom)) {
		return formatLayoutLines(atom).join(" ")
	}

	return ""
}

/**
 * Renders an `AddressLayout` into readable line templates showing slot order and connectors.
 */
export function formatLayoutLines(layout: AddressLayout): string[] {
	const rendered: string[] = []

	for (const line of layout.lines) {
		const pieces: string[] = []

		for (const atom of line) {
			if (isConnector(atom)) {
				if (pieces.length) {
					pieces.push(atom.connector)
				}

				continue
			}

			const value = formatAtom(atom)

			if (value) {
				pieces.push(value)
			}
		}

		// Drop dangling trailing connectors when an omitted slot sat at the end of the line.
		while (pieces.length && !pieces.at(-1)?.includes("[")) {
			pieces.pop()
		}

		const joined = pieces
			.join("")
			.replaceAll(/\s{2,}/g, " ")
			.trim()

		if (joined) {
			rendered.push(joined)
		}
	}

	return rendered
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
	return {
		source: citation.source,
		sourceLabel: SOURCE_LABELS[citation.source] ?? citation.source,
		url: citation.url,
		documentDate: citation.documentDate,
		retrieved: citation.retrievedAt,
		sha256: citation.sha256,
		examples: citation.examples,
		notModeled: citation.unexpressed,
	}
}

function collectConventions(code: string): CountryConventionSummary[] {
	const claims: CountryConventionSummary[] = []

	for (const claimID of Object.values(ConventionClaimID)) {
		const claim = conventionClaimForCountry(claimID, code)

		if (!claim || !claim.observations.length) continue

		claims.push({
			id: claimID,
			label: CLAIM_LABELS[claimID],
			observations: claim.observations.map((observation) => ({
				source: observation.source,
				sourceLabel: SOURCE_LABELS[observation.source] ?? observation.source,
				kind: observation.kind,
				stance: observation.stance,
				readFrom: observation.readFrom,
			})),
		})
	}

	return claims
}

function buildDefaultSummary(
	name: string,
	largestFirst: boolean | null,
	houseNumberBeforeStreet: boolean | null,
	postcodeBeforeLocality: boolean | null,
	hasPostcode: boolean
): string {
	const parts: string[] = []

	if (largestFirst === true) {
		parts.push("orders components from largest administrative unit to smallest")
	} else if (houseNumberBeforeStreet === true) {
		parts.push("places the house number before the street name")
	} else if (houseNumberBeforeStreet === false) {
		parts.push("places the street name before the house number")
	} else {
		parts.push("uses a cited national postal layout")
	}

	if (!hasPostcode) {
		parts.push("operates without a national postcode system")
	} else if (postcodeBeforeLocality === true) {
		parts.push("prints the postcode ahead of the locality")
	} else if (postcodeBeforeLocality === false) {
		parts.push("prints the postcode after the locality")
	}

	return `${name} postal addressing ${parts.join(" and ")}.`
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
		sample: frontmatter.sample ?? {},
		relatedResearch,
		sections,
	}
}

function deepestPromiseDepth(promises: readonly CountrySupportSummary[]): SupportDepth | null {
	if (!promises.length) return null

	let bestIndex = Number.POSITIVE_INFINITY
	let bestDepth: SupportDepth | null = null

	for (const promise of promises) {
		const index = SUPPORT_DEPTHS.indexOf(promise.depth)

		if (index !== -1 && index < bestIndex) {
			bestIndex = index
			bestDepth = promise.depth
		}
	}

	return bestDepth
}

function defaultSampleComponents(
	name: string,
	postcodePattern: string | null,
	hasPostcode: boolean
): Readonly<Partial<Record<ComponentTag, string>>> {
	return {
		house_number: "12",
		street: "Main Street",
		locality: name,
		postcode: hasPostcode && postcodePattern ? "10001" : undefined,
	}
}

function pickRelatedCountries(
	current: CountryGuideSummary,
	all: readonly CountryGuideSummary[]
): CountryGuideSummary[] {
	return all
		.filter((other) => other.code !== current.code)
		.map((other) => {
			let score = 0

			if (other.largestFirst === current.largestFirst && current.largestFirst != null) {
				score += 3
			}

			if (
				other.houseNumberBeforeStreet === current.houseNumberBeforeStreet &&
				current.houseNumberBeforeStreet != null
			) {
				score += 2
			}

			if (other.postcodeBeforeLocality === current.postcodeBeforeLocality && current.postcodeBeforeLocality != null) {
				score += 2
			}

			if (other.hasEditorial) {
				score += 2
			}

			if (other.deepestSupport != null) {
				score += 1
			}

			return { other, score }
		})
		.toSorted((left, right) => right.score - left.score || left.other.name.localeCompare(right.other.name))
		.slice(0, 6)
		.map(({ other }) => other)
}

/**
 * Builds the complete set of country address guides for the Docusaurus site.
 */
export async function buildCountryGuides(siteDir: string): Promise<CountryGuidesBuildOutput> {
	const codexRoot = resolvePackagePath("@mailwoman/codex")
	const codexEntries = await sortedGlob(resolvePath(codexRoot, "lib"), "*", { onlyFiles: false })

	const codexCountryCodes = codexEntries
		.map((entry) => basename(entry))
		.filter((name) => /^[a-z]{2}$/.test(name))
		.map((name) => name.toUpperCase())

	const promiseCountryCodes = SUPPORT_PROMISES.map((promise) => promise.country.toUpperCase())

	const selectedCodes = [...new Set([...codexCountryCodes, ...promiseCountryCodes])]
		.filter((code) => layoutCitationForCountry(code) != null && layoutForCountry(code) != null)
		.toSorted((left, right) => countryName(left).localeCompare(countryName(right)))

	const editorialDir = resolvePath(siteDir, "addresses")
	const guidesDraft: Omit<CountryGuide, "relatedCountries">[] = []

	for (const code of selectedCodes) {
		const name = countryName(code)
		const flag = countryFlag(code)
		const localLayout = layoutForCountry(code, "local")
		const latinLayout = layoutForCountry(code, "latin")
		const citation = layoutCitationForCountry(code, "local")

		if (!localLayout || !citation) continue

		const hasDistinctLatin = latinLayout != null && latinLayout !== localLayout
		const latinCitationRaw = hasDistinctLatin ? layoutCitationForCountry(code, "latin") : null
		const postcodeSource = COUNTRY_POSTCODE_FORMAT_SOURCES[code]
		const largestFirst = layoutPrintsLargestFirst(localLayout)
		const houseNumberBeforeStreet = layoutPrintsNumberBeforeStreet(localLayout)
		const postcodeBeforeLocality = layoutPrintsPostcodeBeforeLocality(localLayout)

		const supportPromises: CountrySupportSummary[] = SUPPORT_PROMISES.filter((promise) => promise.country === code).map(
			(promise) => ({
				input: promise.input,
				inputLabel: describeInputTag(promise.input),
				depth: promise.depth,
				depthLabel: DEPTH_LABELS[promise.depth],
			})
		)

		const deepestSupport = deepestPromiseDepth(supportPromises)
		const editorialPath = resolvePath(editorialDir, `${code.toLowerCase()}.md`)
		let editorial: ParsedEditorial | null = null

		if (isFileSync(editorialPath)) {
			editorial = parseEditorialMarkdown(await readLocalTextFile(editorialPath))
		}

		const reference = COUNTRY_REFERENCE[code]
		const languageEntry = OFFICIAL_LANGUAGES[code]

		const summary =
			editorial?.summary ??
			buildDefaultSummary(name, largestFirst, houseNumberBeforeStreet, postcodeBeforeLocality, postcodeSource != null)

		guidesDraft.push({
			code,
			slug: code.toLowerCase(),
			name,
			flag,
			summary,
			hasEditorial: editorial != null && editorial.sections.length > 0,
			hasDistinctLatin,
			largestFirst,
			houseNumberBeforeStreet,
			postcodeBeforeLocality,
			postcodePattern: postcodeSource?.pattern ?? null,
			postcodePrefix: postcodeSource?.prefix ?? null,
			s42Cohort: s42CohortForJurisdiction(code),
			deepestSupport,
			deepestSupportLabel: deepestSupport ? DEPTH_LABELS[deepestSupport] : null,
			rooftopBundle: ROOFTOP_BUNDLE_COUNTRIES.has(code),
			osmRecipeEligible: OSM_RECIPE_COUNTRIES.has(code),
			callingCode: reference?.callingCode ?? null,
			currency: reference?.currency
				? {
						isoCode: reference.currency.isoCode,
						name: reference.currency.name ?? null,
						symbol: reference.currency.symbol ?? null,
					}
				: null,
			officialLanguages: uniqueLanguageNames(languageEntry?.official),
			regionalLanguages: uniqueLanguageNames(languageEntry?.regional),
			lineJoinLocal: lineJoinForCountry(code, "local"),
			lineJoinLatin: hasDistinctLatin ? lineJoinForCountry(code, "latin") : null,
			localSkeleton: formatLayoutLines(localLayout),
			latinSkeleton: hasDistinctLatin && latinLayout ? formatLayoutLines(latinLayout) : null,
			localLayout: serializeLayout(localLayout),
			latinLayout: hasDistinctLatin && latinLayout ? serializeLayout(latinLayout) : null,
			postcode: postcodeSource
				? {
						pattern: postcodeSource.pattern,
						prefix: postcodeSource.prefix ?? null,
						placement: postcodeSource.postcodePlacement ?? null,
					}
				: null,
			citation: serializeCitation(citation),
			latinCitation: latinCitationRaw && latinCitationRaw !== citation ? serializeCitation(latinCitationRaw) : null,
			conventions: collectConventions(code),
			supportPromises,
			sampleComponents:
				editorial && Object.keys(editorial.sample).length
					? editorial.sample
					: defaultSampleComponents(name, postcodeSource?.pattern ?? null, postcodeSource != null),
			editorialSections: editorial?.sections ?? [],
			relatedResearch: editorial?.relatedResearch ?? [],
		})
	}

	const summaries: CountryGuideSummary[] = guidesDraft.map((guide) => ({
		code: guide.code,
		slug: guide.slug,
		name: guide.name,
		flag: guide.flag,
		summary: guide.summary,
		hasEditorial: guide.hasEditorial,
		hasDistinctLatin: guide.hasDistinctLatin,
		largestFirst: guide.largestFirst,
		houseNumberBeforeStreet: guide.houseNumberBeforeStreet,
		postcodeBeforeLocality: guide.postcodeBeforeLocality,
		postcodePattern: guide.postcodePattern,
		postcodePrefix: guide.postcodePrefix,
		s42Cohort: guide.s42Cohort,
		deepestSupport: guide.deepestSupport,
		deepestSupportLabel: guide.deepestSupportLabel,
		rooftopBundle: guide.rooftopBundle,
		osmRecipeEligible: guide.osmRecipeEligible,
	}))

	const countries: CountryGuide[] = guidesDraft.map((guide) => ({
		...guide,
		relatedCountries: pickRelatedCountries(guide, summaries),
	}))

	const postcodePatterns: PostcodePatternEntry[] = Object.entries(COUNTRY_POSTCODE_FORMAT_SOURCES)
		.map(([code, source]) => ({
			code,
			name: countryName(code),
			flag: countryFlag(code),
			pattern: source.pattern,
			prefix: source.prefix ?? null,
		}))
		.toSorted((left, right) => left.name.localeCompare(right.name))

	return { countries, summaries, postcodePatterns }
}
