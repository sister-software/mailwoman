// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { parseJSONStrict } from "@mailwoman/core/values/json"
import { describe, expect, test } from "vitest"

import {
	buildBreadcrumbListSchema,
	buildSiteStructuredData,
	buildSoftwareOffersGraph,
	buildTechArticleSchema,
	entityID,
	localizedSiteURL,
	normalizeOrigin,
	SCHEMA_CONTEXT,
	SCHEMA_IDS,
	SCHEMA_REFS,
	serializeJSONLD,
	SITE_ORIGIN,
	siteURL,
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
})
