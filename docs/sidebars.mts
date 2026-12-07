// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { SidebarsConfig } from "@docusaurus/plugin-content-docs"

const sidebars: SidebarsConfig = {
	features: [
		{
			type: "category",
			label: "Address tools",
			items: [
				{ type: "link", label: "Feature overview", href: "/product" },
				{ type: "link", label: "Parsing and geocoding", href: "/product/capabilities" },
				{ type: "link", label: "Parse form entries", href: "/solutions/form-address-parsing" },
				{ type: "link", label: "Check addresses", href: "/solutions/address-validation" },
				{ type: "link", label: "Find duplicate records", href: "/solutions/record-deduplication" },
				{ type: "link", label: "Geocode a file", href: "/solutions/batch-geocoding" },
			],
		},
		{
			type: "category",
			label: "Where Mailwoman runs",
			items: [
				{ type: "link", label: "In the browser", href: "/solutions/browser-address-parsing" },
				{ type: "link", label: "On your server", href: "/solutions/private-self-hosted-geocoding" },
				{ type: "link", label: "With an existing API client", href: "/solutions/drop-in-api-migration" },
			],
		},
	],
	developers: [
		{
			type: "category",
			label: "Getting started",
			items: ["start", "tutorials/inspect-a-parse", "tutorials/geocode-a-file", "tutorials/run-a-server"],
		},
		{
			type: "category",
			label: "How-to guides",
			link: { type: "doc", id: "guides/index" },
			items: [
				{
					type: "category",
					label: "Plan and test an integration",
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
				"reference/support",
				{ type: "link", label: "Deployment options", href: "/product/deployment" },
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
				{ type: "link", label: "Google Geocoding API", href: "/compare/google-geocoding-api" },
				{ type: "link", label: "Nominatim", href: "/compare/nominatim" },
				{ type: "link", label: "Pelias and libpostal", href: "/compare/pelias-and-libpostal" },
				{ type: "link", label: "Photon", href: "/compare/photon" },
			],
		},
		{
			type: "category",
			label: "Address guides by country",
			items: [
				{ type: "link", label: "All country guides", href: "/addresses" },
				{ type: "link", label: "Australia", href: "/addresses/au" },
				{ type: "link", label: "Brazil", href: "/addresses/br" },
				{ type: "link", label: "Canada", href: "/addresses/ca" },
				{ type: "link", label: "France", href: "/addresses/fr" },
				{ type: "link", label: "Germany", href: "/addresses/de" },
				{ type: "link", label: "Japan", href: "/addresses/jp" },
				{ type: "link", label: "United Kingdom", href: "/addresses/gb" },
				{ type: "link", label: "United States", href: "/addresses/us" },
			],
		},
		{
			type: "category",
			label: "Data and benchmarks",
			items: [
				"reference/coverage",
				"reference/address-shapes",
				{ type: "link", label: "Data sources and licensing", href: "/product/data-and-licensing" },
				{ type: "link", label: "Release status", href: "/product/limits-and-status" },
				{ type: "link", label: "Benchmarks", href: "/evidence/benchmarks" },
				{ type: "link", label: "Benchmark results by geocoder", href: "/evidence/comparisons" },
			],
		},
		{
			type: "category",
			label: "Project notes",
			items: [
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
