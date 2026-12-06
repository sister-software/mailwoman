// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { SidebarsConfig } from "@docusaurus/plugin-content-docs"

const sidebars: SidebarsConfig = {
	product: [
		{ type: "link", label: "Product overview", href: "/product" },
		{ type: "link", label: "Choose an operation", href: "/product/capabilities" },
		{ type: "link", label: "Choose a deployment", href: "/product/deployment" },
		{ type: "link", label: "Data and licensing", href: "/product/data-and-licensing" },
		{ type: "link", label: "Limits and release status", href: "/product/limits-and-status" },
	],
	solutions: [
		{
			type: "category",
			label: "By workflow",
			items: [
				{ type: "link", label: "Form address parsing", href: "/solutions/form-address-parsing" },
				{ type: "link", label: "Address intake validation", href: "/solutions/address-validation" },
				{ type: "link", label: "Address record deduplication", href: "/solutions/record-deduplication" },
				{ type: "link", label: "Batch geocoding and enrichment", href: "/solutions/batch-geocoding" },
			],
		},
		{
			type: "category",
			label: "By operating requirement",
			items: [
				{ type: "link", label: "Browser address parsing", href: "/solutions/browser-address-parsing" },
				{ type: "link", label: "Private and self-hosted geocoding", href: "/solutions/private-self-hosted-geocoding" },
				{ type: "link", label: "Drop-in API migration", href: "/solutions/drop-in-api-migration" },
			],
		},
	],
	developers: [
		{ type: "category", label: "Get started", items: ["start"] },
		{
			type: "category",
			label: "Tutorials",
			items: ["tutorials/inspect-a-parse", "tutorials/geocode-a-file", "tutorials/run-a-server"],
		},
		{
			type: "category",
			label: "How-to guides",
			link: { type: "doc", id: "guides/index" },
			items: [
				{
					type: "category",
					label: "Choose and roll out",
					items: [
						"guides/plan-an-integration",
						"guides/evaluate-your-addresses",
						"guides/roll-out-an-integration",
						"guides/report-a-problem",
					],
				},
				{
					type: "category",
					label: "Prepare and review input",
					items: [
						"guides/normalize-input",
						"guides/prefer-one-country",
						"guides/handle-po-boxes",
						"guides/handle-intersections",
						"guides/handle-bare-postcodes",
						"guides/handle-landmark-queries",
						"guides/review-parse-results",
						"guides/validate-records",
					],
				},
				{
					type: "category",
					label: "Find places and manage data",
					items: [
						"guides/batch-geocode",
						"guides/reverse-geocode",
						"guides/review-geocode-evidence",
						"guides/operate-data",
					],
				},
				{
					type: "category",
					label: "Connect and deploy",
					items: [
						"guides/parse-in-browser",
						"guides/add-autocomplete",
						"guides/use-a-compatible-http-client",
						"guides/use-mcp",
						"guides/install-coding-skill",
						"guides/deploy",
					],
				},
				{
					type: "category",
					label: "Match and enrich",
					items: ["guides/match-records", "guides/annotate-results"],
				},
			],
		},
		{
			type: "category",
			label: "Reference",
			items: [
				"reference/cli",
				"reference/http",
				"reference/library",
				"reference/schema",
				"reference/packages-and-runtime",
				"reference/data-and-locales",
				"reference/coverage",
				"reference/address-shapes",
				"reference/support",
			],
		},
		{
			type: "category",
			label: "Explanation",
			items: [
				"explanation/address-systems",
				"explanation/parsing",
				"explanation/geocoding",
				"explanation/ranking",
				"explanation/confidence-and-limits",
				"explanation/data-and-model-quality",
				"explanation/trust-and-evidence",
			],
		},
	],
	resources: [
		{
			type: "category",
			label: "Compare geocoders",
			items: [
				{ type: "link", label: "Geocoder comparisons", href: "/compare" },
				{ type: "link", label: "Mailwoman vs Google Geocoding API", href: "/compare/google-geocoding-api" },
				{ type: "link", label: "Mailwoman vs Nominatim", href: "/compare/nominatim" },
				{ type: "link", label: "Mailwoman vs Pelias and libpostal", href: "/compare/pelias-and-libpostal" },
				{ type: "link", label: "Mailwoman vs Photon", href: "/compare/photon" },
			],
		},
		{
			type: "category",
			label: "Address guides by country",
			items: [
				{
					type: "link",
					label: "All 43 country guides",
					href: "/addresses",
					customProps: {
						description: "Searchable directory of cited postal layouts, postcode rules, and support status.",
					},
				},
				{
					type: "link",
					label: "United States (US)",
					href: "/addresses/us",
					customProps: { description: "USPS Publication 28 layouts, ZIP+4 syntax, PO Box street addressing, and NAD." },
				},
				{
					type: "link",
					label: "United Kingdom (GB)",
					href: "/addresses/gb",
					customProps: {
						description: "Royal Mail post towns, variable-length outward/inward postcodes, and building names.",
					},
				},
				{
					type: "link",
					label: "Japan (JP)",
					href: "/addresses/jp",
					customProps: {
						description: "Block-based chome-ban-go hierarchy, 〒 postcodes, and local versus Latin order.",
					},
				},
				{
					type: "link",
					label: "Germany (DE)",
					href: "/addresses/de",
					customProps: {
						description: "Street-before-number ordering, five-digit Postleitzahl, Packstation, and umlauts.",
					},
				},
				{
					type: "link",
					label: "France (FR)",
					href: "/addresses/fr",
					customProps: {
						description: "AFNOR NF Z 10-011 lines, leading street types, CEDEX codes, and BAN rooftop data.",
					},
				},
				{
					type: "link",
					label: "Canada (CA)",
					href: "/addresses/ca",
					customProps: {
						description: "ANA NAN postcodes, hyphenated unit prefixes, and bilingual English/French streets.",
					},
				},
				{
					type: "link",
					label: "Australia (AU)",
					href: "/addresses/au",
					customProps: {
						description: "Suburb-state-postcode lines, slash unit prefixes, four-digit postcodes, and G-NAF.",
					},
				},
				{
					type: "link",
					label: "Brazil (BR)",
					href: "/addresses/br",
					customProps: { description: "Eight-digit CEP syntax, bairro neighborhoods, street-before-number, and s/n." },
				},
			],
		},
		{
			type: "category",
			label: "Evidence and field notes",
			items: [
				{ type: "link", label: "Benchmark evidence", href: "/evidence/benchmarks" },
				{ type: "link", label: "Full comparison table", href: "/evidence/comparisons" },
				{ type: "link", label: "Coverage by jurisdiction", href: "/docs/reference/coverage" },
				{
					type: "link",
					label: "Glossary",
					href: "/glossary",
					customProps: { description: "Definitions of address parsing, geocoding, and evaluation terms." },
				},
				{
					type: "link",
					label: "Field notes",
					href: "/research",
					customProps: { description: "Iteration notes, ship retrospectives, and engineering logs." },
				},
			],
		},
	],
}

export default sidebars
