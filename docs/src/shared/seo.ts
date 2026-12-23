// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared site origins, URL helpers, and Schema.org JSON-LD builders for the docs site.
 *
 * Centralizes domain constants, canonical `@id` references, and safe JSON-LD serialization.
 * Config, metadata wrappers, plugins, and marketing pages share one definition.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"

import { buildLocalePathname } from "./locale-path.ts"

/**
 * Canonical origin of the Mailwoman documentation and marketing site.
 */
export const SITE_ORIGIN = "https://mailwoman.post"

/**
 * Canonical origin of Sister Software, the publisher of Mailwoman.
 */
export const ORGANIZATION_ORIGIN = "https://sister.software"

/**
 * Schema.org JSON-LD context URL.
 */
export const SCHEMA_CONTEXT = "https://schema.org"

/**
 * Default social sharing card path relative to `SITE_ORIGIN`.
 */
export const SOCIAL_CARD_PATH = "/img/social-card.jpg"

/**
 * Verified project profile URLs emitted as `<link rel="me">` tags and `SoftwareApplication.sameAs`.
 */
export const MAILWOMAN_ME_LINKS = [
	"https://github.com/sister-software/mailwoman",
	"https://gitlab.opencode.de/sister-software/mailwoman",
	"https://huggingface.co/sister-software",
	"https://www.npmjs.com/package/mailwoman",
] as const

const MAILWOMAN_DIRECTORY_LINKS = [
	"https://wiki.openstreetmap.org/wiki/Mailwoman",
	"https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman",
] as const

const ORGANIZATION_SAME_AS_LINKS = [
	"https://github.com/sister-software",
	"https://gitlab.opencode.de/sister-software",
	"https://huggingface.co/sister-software",
] as const

/**
 * A JSON-LD entity reference pointing to another node by `@id`.
 */
export interface SchemaRef {
	readonly "@id": string
}

/**
 * Strips trailing slashes from an origin URL so callers can join paths without double slashes.
 */
export function normalizeOrigin(url: string): string {
	return url.replace(/\/+$/, "")
}

/**
 * Resolves a site path against an origin URL.
 *
 * An empty string returns the bare origin without a trailing slash.
 * A leading slash or relative path resolves against the origin with `new URL`.
 */
export function siteURL(path = "", origin: string = SITE_ORIGIN): string {
	const base = normalizeOrigin(origin)

	if (!path) return base

	return new URL(path, `${base}/`).href
}

/**
 * Builds an absolute URL for a canonical route in the given locale.
 */
export function localizedSiteURL(origin: string, locale: string, defaultLocale: string, canonicalPath: string): string {
	return `${normalizeOrigin(origin)}${buildLocalePathname(locale, defaultLocale, canonicalPath)}`
}

/**
 * Builds a canonical fragment `@id` rooted at an origin URL.
 */
export function entityID(fragment: string, origin: string = SITE_ORIGIN): string {
	const cleanFragment = fragment.replace(/^#/, "")

	return `${normalizeOrigin(origin)}/#${cleanFragment}`
}

/**
 * Wraps an entity `@id` string in a JSON-LD reference object.
 */
export function entityRef(id: string): SchemaRef {
	return { "@id": id }
}

/**
 * Canonical `@id` identifiers for Mailwoman's top-level Schema.org entities.
 */
export const SCHEMA_IDS = {
	organization: entityID("organization", ORGANIZATION_ORIGIN),
	website: entityID("website"),
	software: entityID("software"),
	sourceCode: entityID("source-code"),
} as const

/**
 * Reusable `@id` references for Mailwoman's top-level Schema.org entities.
 */
export const SCHEMA_REFS = {
	organization: entityRef(SCHEMA_IDS.organization),
	website: entityRef(SCHEMA_IDS.website),
	software: entityRef(SCHEMA_IDS.software),
	sourceCode: entityRef(SCHEMA_IDS.sourceCode),
} as const

/**
 * Wraps one or more JSON-LD nodes in a `@graph` document with the Schema.org `@context`.
 */
export function schemaGraph(...nodes: readonly Record<string, unknown>[]): Record<string, unknown> {
	return {
		"@context": SCHEMA_CONTEXT,
		"@graph": nodes,
	}
}

/**
 * Serializes a JSON-LD payload for safe embedding inside an HTML `<script type="application/ld+json">` tag.
 *
 * Adds `@context` when absent and escapes `<` so user or page strings cannot close the script tag.
 */
export function serializeJSONLD(data: Record<string, unknown>): string {
	const payload = "@context" in data ? data : { "@context": SCHEMA_CONTEXT, ...data }

	return stringifyJSON(payload).replaceAll("<", "\\u003c")
}

/**
 * Builds the site-wide JSON-LD graph for Sister Software, the Mailwoman site, software, and repo.
 */
export function buildSiteStructuredData(origin: string = SITE_ORIGIN): Record<string, unknown> {
	const websiteID = entityID("website", origin)
	const softwareID = entityID("software", origin)
	const sourceCodeID = entityID("source-code", origin)
	const softwareRef = entityRef(softwareID)
	const licenseURL = siteURL("/license", origin)

	return schemaGraph(
		{
			"@type": "Organization",
			"@id": SCHEMA_IDS.organization,
			name: "Sister Software",
			legalName: "Nirrius LLC",
			url: ORGANIZATION_ORIGIN,
			email: "mailto:hello@sister.software",
			sameAs: [...ORGANIZATION_SAME_AS_LINKS],
		},
		{
			"@type": "WebSite",
			"@id": websiteID,
			name: "Mailwoman",
			url: siteURL("/", origin),
			publisher: SCHEMA_REFS.organization,
			about: softwareRef,
		},
		{
			"@type": "SoftwareApplication",
			"@id": softwareID,
			name: "Mailwoman",
			url: siteURL("", origin),
			applicationCategory: "DeveloperApplication",
			operatingSystem: "Linux, macOS, Windows, Web",
			description: "Open-source, self-hosted multilingual postal address parsing and geocoding software.",
			image: siteURL(SOCIAL_CARD_PATH, origin),
			license: licenseURL,
			publisher: SCHEMA_REFS.organization,
			sameAs: [...MAILWOMAN_ME_LINKS, ...MAILWOMAN_DIRECTORY_LINKS],
		},
		{
			"@type": "SoftwareSourceCode",
			"@id": sourceCodeID,
			name: "Mailwoman source code",
			codeRepository: MAILWOMAN_ME_LINKS[0],
			programmingLanguage: ["TypeScript", "Rust"],
			license: licenseURL,
			author: SCHEMA_REFS.organization,
			targetProduct: softwareRef,
		}
	)
}

/**
 * Input fields for a Schema.org `TechArticle` node.
 */
export interface TechArticleSchemaOptions {
	readonly id?: string
	readonly url: string
	readonly mainEntityOfPage?: string
	readonly headline: string
	readonly description?: string
	readonly inLanguage?: string
	readonly isPartOf?: SchemaRef
	readonly about?: Record<string, unknown> | SchemaRef
}

/**
 * Builds a Schema.org `TechArticle` node linked to Sister Software as publisher.
 */
export function buildTechArticleSchema(options: TechArticleSchemaOptions): Record<string, unknown> {
	return {
		"@type": "TechArticle",
		...(options.id ? { "@id": options.id } : {}),
		url: options.url,
		...(options.mainEntityOfPage ? { mainEntityOfPage: options.mainEntityOfPage } : {}),
		headline: options.headline,
		...(options.description != null ? { description: options.description } : {}),
		...(options.inLanguage ? { inLanguage: options.inLanguage } : {}),
		publisher: SCHEMA_REFS.organization,
		...(options.isPartOf ? { isPartOf: options.isPartOf } : {}),
		about: options.about ?? SCHEMA_REFS.software,
	}
}

/**
 * One crumb in a Schema.org `BreadcrumbList`.
 */
export interface BreadcrumbItem {
	readonly name: string
	readonly path: string
}

/**
 * Builds a Schema.org `BreadcrumbList` node with 1-based positions and resolved site URLs.
 */
export function buildBreadcrumbListSchema(
	items: readonly BreadcrumbItem[],
	origin: string = SITE_ORIGIN
): Record<string, unknown> {
	return {
		"@type": "BreadcrumbList",
		itemListElement: items.map((item, index) => ({
			"@type": "ListItem",
			position: index + 1,
			name: item.name,
			item: siteURL(item.path, origin),
		})),
	}
}

/**
 * Input fields for a software licensing offer on the pricing page.
 */
export interface SoftwareOfferInput {
	readonly fragment: string
	readonly name: string
	readonly price: number
	readonly currency: string
	readonly unitText?: string
}

/**
 * Builds a Schema.org graph linking `SoftwareApplication` to one or more `Offer` nodes.
 */
export function buildSoftwareOffersGraph(
	pagePath: string,
	offers: readonly SoftwareOfferInput[],
	origin: string = SITE_ORIGIN
): Record<string, unknown> {
	const pageURL = siteURL(pagePath, origin)
	const softwareRef = entityRef(entityID("software", origin))

	const offerNodes = offers.map((offer) => {
		const priceCurrency = offer.currency.toUpperCase()

		return {
			"@type": "Offer",
			"@id": `${pageURL}#${offer.fragment}`,
			name: offer.name,
			url: pageURL,
			price: offer.price,
			priceCurrency,
			...(offer.unitText
				? {
						priceSpecification: {
							"@type": "UnitPriceSpecification",
							price: offer.price,
							priceCurrency,
							unitText: offer.unitText,
						},
					}
				: {}),
			itemOffered: softwareRef,
			seller: SCHEMA_REFS.organization,
		}
	})

	return schemaGraph(
		{
			...softwareRef,
			"@type": "SoftwareApplication",
			offers: offerNodes.map((offer) => entityRef(offer["@id"])),
		},
		...offerNodes
	)
}

/**
 * Formats a comparison page title with the site name once, avoiding double suffixes.
 */
export function formatCompareSEOTitle(heroTitle: string, siteTitle = "Mailwoman"): string {
	const trimmed = heroTitle.trim()

	if (!trimmed) return siteTitle

	if (trimmed.toLowerCase().includes(siteTitle.toLowerCase())) return trimmed

	return `${trimmed} — ${siteTitle}`
}

/**
 * Shortest standalone first sentence accepted before falling back to word-boundary truncation.
 */
const MIN_FIRST_SENTENCE_CHARS = 60

/**
 * Earliest word-boundary split ratio used when truncating a long meta description.
 */
const MIN_TRUNCATION_BOUNDARY_RATIO = 0.6

/**
 * Normalizes and bounds a page lead into a concise meta description for OpenGraph and Twitter cards.
 */
export function truncateMetaDescription(text: string, maxLength = 160): string {
	const clean = text.replaceAll(/\s+/g, " ").trim()

	if (clean.length <= maxLength) return clean

	const firstSentenceMatch = /^[^.!?]+[.!?]/.exec(clean)

	if (
		firstSentenceMatch &&
		firstSentenceMatch[0].length >= MIN_FIRST_SENTENCE_CHARS &&
		firstSentenceMatch[0].length <= maxLength
	) {
		return firstSentenceMatch[0]
	}

	const slice = clean.slice(0, maxLength - 1)
	const lastSpace = slice.lastIndexOf(" ")

	const truncated =
		lastSpace >= Math.floor(maxLength * MIN_TRUNCATION_BOUNDARY_RATIO) ? slice.slice(0, lastSpace) : slice

	return `${truncated.replace(/[,;:\-–—]+$/u, "").trimEnd()}…`
}

/**
 * Input fields for comparison-page Schema.org JSON-LD (`TechArticle` or `WebPage` plus `BreadcrumbList`).
 */
export interface ComparePageSchemaOptions {
	readonly origin?: string
	readonly locale: string
	readonly defaultLocale: string
	readonly inLanguage: string
	readonly canonicalPath: string
	readonly headline: string
	readonly description: string
	readonly homeLabel: string
	readonly compareLabel: string
	readonly competitorLabel?: string
	readonly isHub?: boolean
}

/**
 * Builds the Schema.org JSON-LD graph for `/compare` and `/compare/*` pages in the active locale.
 */
export function buildComparePageStructuredData(options: ComparePageSchemaOptions): Record<string, unknown> {
	const origin = options.origin ?? SITE_ORIGIN
	const homePath = buildLocalePathname(options.locale, options.defaultLocale, "/")
	const comparePath = buildLocalePathname(options.locale, options.defaultLocale, "/compare")
	const pagePath = buildLocalePathname(options.locale, options.defaultLocale, options.canonicalPath)
	const pageURL = siteURL(pagePath, origin)
	const websiteRef = entityRef(entityID("website", origin))
	const softwareRef = entityRef(entityID("software", origin))
	const isHub = options.isHub === true || options.canonicalPath === "/compare"

	const crumbs: BreadcrumbItem[] = [
		{ name: options.homeLabel, path: homePath },
		{ name: options.compareLabel, path: comparePath },
	]

	if (!isHub && options.competitorLabel) {
		crumbs.push({ name: options.competitorLabel, path: pagePath })
	}

	const pageNode = isHub
		? {
				"@type": "WebPage",
				"@id": `${pageURL}#webpage`,
				url: pageURL,
				name: options.headline,
				description: options.description,
				inLanguage: options.inLanguage,
				isPartOf: websiteRef,
				about: softwareRef,
				publisher: SCHEMA_REFS.organization,
			}
		: buildTechArticleSchema({
				id: `${pageURL}#article`,
				url: pageURL,
				mainEntityOfPage: pageURL,
				headline: options.headline,
				description: options.description,
				inLanguage: options.inLanguage,
				isPartOf: websiteRef,
				about: softwareRef,
			})

	return schemaGraph(pageNode, buildBreadcrumbListSchema(crumbs, origin))
}
