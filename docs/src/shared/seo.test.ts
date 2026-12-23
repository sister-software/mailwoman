// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import {
	buildBreadcrumbListSchema,
	buildComparePageStructuredData,
	buildSiteStructuredData,
	buildSoftwareOffersGraph,
	buildTechArticleSchema,
	entityID,
	formatCompareSEOTitle,
	localizedSiteURL,
	normalizeOrigin,
	SCHEMA_CONTEXT,
	SCHEMA_IDS,
	SCHEMA_REFS,
	serializeJSONLD,
	SITE_ORIGIN,
	siteURL,
	truncateMetaDescription,
} from "./seo.ts"

describe("SEO URL helpers", () => {
	test("normalizeOrigin trims trailing slashes", () => {
		expect(normalizeOrigin("https://mailwoman.post///")).toBe("https://mailwoman.post")
		expect(normalizeOrigin("https://mailwoman.post")).toBe("https://mailwoman.post")
	})

	test("siteURL resolves bare origin, root, and nested paths", () => {
		expect(siteURL()).toBe(SITE_ORIGIN)
		expect(siteURL("/")).toBe("https://mailwoman.post/")
		expect(siteURL("/pricing")).toBe("https://mailwoman.post/pricing")
		expect(siteURL("addresses/gb", "https://mailwoman.post/")).toBe("https://mailwoman.post/addresses/gb")
	})

	test("localizedSiteURL emits canonical default and localized paths", () => {
		expect(localizedSiteURL("https://mailwoman.post/", "en", "en", "/")).toBe("https://mailwoman.post/")
		expect(localizedSiteURL("https://mailwoman.post/", "en", "en", "/start")).toBe("https://mailwoman.post/start")
		expect(localizedSiteURL("https://mailwoman.post/", "de", "en", "/")).toBe("https://mailwoman.post/de/")
		expect(localizedSiteURL("https://mailwoman.post/", "de", "en", "/start")).toBe("https://mailwoman.post/de/start")
	})

	test("entityID builds canonical fragment identifiers", () => {
		expect(entityID("software")).toBe("https://mailwoman.post/#software")
		expect(entityID("#organization", "https://sister.software/")).toBe("https://sister.software/#organization")
	})
})

describe("JSON-LD builders", () => {
	test("buildSiteStructuredData declares the core four-entity graph", () => {
		const graph = buildSiteStructuredData() as { "@context": string; "@graph": { "@type": string; "@id": string }[] }

		expect(graph["@context"]).toBe(SCHEMA_CONTEXT)

		expect(graph["@graph"].map((node) => [node["@type"], node["@id"]])).toEqual([
			["Organization", SCHEMA_IDS.organization],
			["WebSite", SCHEMA_IDS.website],
			["SoftwareApplication", SCHEMA_IDS.software],
			["SoftwareSourceCode", SCHEMA_IDS.sourceCode],
		])
	})

	test("buildTechArticleSchema links publisher and defaults about to software", () => {
		const article = buildTechArticleSchema({
			id: "https://mailwoman.post/start#article",
			url: "https://mailwoman.post/start",
			mainEntityOfPage: "https://mailwoman.post/start",
			headline: "Parse your first address",
			description: "Get started quickly.",
			inLanguage: "en",
			isPartOf: SCHEMA_REFS.website,
		})

		expect(article).toEqual({
			"@type": "TechArticle",
			"@id": "https://mailwoman.post/start#article",
			url: "https://mailwoman.post/start",
			mainEntityOfPage: "https://mailwoman.post/start",
			headline: "Parse your first address",
			description: "Get started quickly.",
			inLanguage: "en",
			publisher: SCHEMA_REFS.organization,
			isPartOf: SCHEMA_REFS.website,
			about: SCHEMA_REFS.software,
		})
	})

	test("buildBreadcrumbListSchema assigns 1-based positions and resolved URLs", () => {
		const breadcrumbs = buildBreadcrumbListSchema([
			{ name: "Home", path: "" },
			{ name: "Addresses by country", path: "/addresses" },
			{ name: "United Kingdom", path: "/addresses/gb" },
		])

		expect(breadcrumbs).toEqual({
			"@type": "BreadcrumbList",
			itemListElement: [
				{ "@type": "ListItem", position: 1, name: "Home", item: "https://mailwoman.post" },
				{ "@type": "ListItem", position: 2, name: "Addresses by country", item: "https://mailwoman.post/addresses" },
				{ "@type": "ListItem", position: 3, name: "United Kingdom", item: "https://mailwoman.post/addresses/gb" },
			],
		})
	})

	test("buildSoftwareOffersGraph links offers with optional unit specifications", () => {
		const graph = buildSoftwareOffersGraph("/pricing", [
			{ fragment: "agpl", name: "AGPL-licensed software", price: 0, currency: "usd" },
			{ fragment: "monthly", name: "Commercial license per month", price: 250, currency: "usd", unitText: "month" },
		]) as { "@graph": Record<string, unknown>[] }

		expect(graph["@graph"]).toEqual([
			{
				"@id": SCHEMA_IDS.software,
				"@type": "SoftwareApplication",
				offers: [{ "@id": "https://mailwoman.post/pricing#agpl" }, { "@id": "https://mailwoman.post/pricing#monthly" }],
			},
			{
				"@type": "Offer",
				"@id": "https://mailwoman.post/pricing#agpl",
				name: "AGPL-licensed software",
				url: "https://mailwoman.post/pricing",
				price: 0,
				priceCurrency: "USD",
				itemOffered: SCHEMA_REFS.software,
				seller: SCHEMA_REFS.organization,
			},
			{
				"@type": "Offer",
				"@id": "https://mailwoman.post/pricing#monthly",
				name: "Commercial license per month",
				url: "https://mailwoman.post/pricing",
				price: 250,
				priceCurrency: "USD",
				priceSpecification: {
					"@type": "UnitPriceSpecification",
					price: 250,
					priceCurrency: "USD",
					unitText: "month",
				},
				itemOffered: SCHEMA_REFS.software,
				seller: SCHEMA_REFS.organization,
			},
		])
	})

	test("serializeJSONLD adds @context when absent and escapes closing script tags", () => {
		const raw = serializeJSONLD({ "@type": "TechArticle", headline: "</script><script>alert(1)</script>" })

		expect(raw).not.toContain("<")

		expect(parseJSONStrict<{ "@context": string; headline: string }>(raw)).toEqual({
			"@context": SCHEMA_CONTEXT,
			"@type": "TechArticle",
			headline: "</script><script>alert(1)</script>",
		})
	})

	test("formatCompareSEOTitle appends Mailwoman once without duplicating it", () => {
		expect(formatCompareSEOTitle("Mapbox Geocoding alternative")).toBe("Mapbox Geocoding alternative — Mailwoman")

		expect(formatCompareSEOTitle("Compare Mailwoman with other geocoders")).toBe(
			"Compare Mailwoman with other geocoders"
		)

		expect(formatCompareSEOTitle("Mapbox Geocoding alternative — Mailwoman")).toBe(
			"Mapbox Geocoding alternative — Mailwoman"
		)
	})

	test("truncateMetaDescription keeps concise first sentences and trims long leads cleanly", () => {
		const short = "Compare Mailwoman with Mapbox on permanent coordinate storage and local parsing."

		expect(truncateMetaDescription(short)).toBe(short)

		const twoSentences =
			"Mapbox pairs clean vector maps with Search Box and Geocoding v6 APIs for consumer apps. Teams switch to Mailwoman when Mapbox permanent storage outgrows their monthly budget or they move to MapLibre."

		expect(truncateMetaDescription(twoSentences)).toBe(
			"Mapbox pairs clean vector maps with Search Box and Geocoding v6 APIs for consumer apps."
		)

		const longSingle =
			"Compare Mailwoman with enterprise address validation platforms across local WebAssembly parsing, permanent open-data coordinate storage, private VPC residency, and flat predictable licensing"

		expect(truncateMetaDescription(longSingle, 120).endsWith("…")).toBe(true)
		expect(truncateMetaDescription(longSingle, 120).length).toBeLessThanOrEqual(120)
	})

	test("buildComparePageStructuredData emits localized WebPage or TechArticle plus BreadcrumbList", () => {
		const articleGraph = buildComparePageStructuredData({
			locale: "de",
			defaultLocale: "en",
			inLanguage: "de",
			canonicalPath: "/compare/precisely",
			headline: "Alternative zu Precisely Geo Addressing — Mailwoman",
			description: "Vergleichen Sie Mailwoman mit Precisely Geo Addressing.",
			homeLabel: "Startseite",
			compareLabel: "Vergleich",
			competitorLabel: "Precisely",
		}) as { "@context": string; "@graph": Record<string, unknown>[] }

		expect(articleGraph["@context"]).toBe(SCHEMA_CONTEXT)
		expect(articleGraph["@graph"]).toHaveLength(2)

		expect(articleGraph["@graph"][0]).toMatchObject({
			"@type": "TechArticle",
			"@id": "https://mailwoman.post/de/compare/precisely#article",
			url: "https://mailwoman.post/de/compare/precisely",
			inLanguage: "de",
			headline: "Alternative zu Precisely Geo Addressing — Mailwoman",
		})

		expect(articleGraph["@graph"][1]).toEqual({
			"@type": "BreadcrumbList",
			itemListElement: [
				{ "@type": "ListItem", position: 1, name: "Startseite", item: "https://mailwoman.post/de/" },
				{ "@type": "ListItem", position: 2, name: "Vergleich", item: "https://mailwoman.post/de/compare" },
				{ "@type": "ListItem", position: 3, name: "Precisely", item: "https://mailwoman.post/de/compare/precisely" },
			],
		})

		const hubGraph = buildComparePageStructuredData({
			locale: "en",
			defaultLocale: "en",
			inLanguage: "en",
			canonicalPath: "/compare",
			headline: "Compare Mailwoman with other geocoders",
			description: "Compare Mailwoman with hosted and self-hosted geocoders.",
			homeLabel: "Home",
			compareLabel: "Compare",
			isHub: true,
		}) as { "@graph": Record<string, unknown>[] }

		expect(hubGraph["@graph"][0]).toMatchObject({
			"@type": "WebPage",
			"@id": "https://mailwoman.post/compare#webpage",
			url: "https://mailwoman.post/compare",
		})

		expect((hubGraph["@graph"][1] as { itemListElement: unknown[] }).itemListElement).toHaveLength(2)
	})
})
