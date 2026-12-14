// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { SidebarsConfig } from "@docusaurus/plugin-content-docs"

const sidebars: SidebarsConfig = {
	features: [
		{
			type: "category",
			label: "Parsing & geocoding",
			items: [
				{
					type: "link",
					label: "Address parsing",
					href: "/product#parse-an-address",
					customProps: { description: "Turn free-form text into streets, units, postcodes, and other address fields." },
				},
				{
					type: "link",
					label: "Address geocoding",
					href: "/product#find-coordinates",
					customProps: { description: "Match an address to a place or coordinate using local geographic data." },
				},
				{
					type: "link",
					label: "Reverse lookup",
					href: "/product/capabilities#reverse-lookup",
					customProps: { description: "Find the city, region, and country associated with a coordinate." },
				},
				{
					type: "link",
					label: "Place-name autocomplete",
					href: "/product/capabilities#what-the-autocomplete-check-established",
					customProps: { description: "Suggest places as someone types, with names and place types." },
				},
				{
					type: "link",
					label: "Postal address formatting",
					href: "/product/capabilities#postal-address-formatting",
					customProps: { description: "Arrange address fields in the destination country's postal layout." },
				},
				{
					type: "link",
					label: "Coordinate enrichment",
					href: "/product/capabilities#coordinate-enrichment",
					customProps: { description: "Add coordinate formats and country reference fields to your records." },
				},
			],
		},
		{
			type: "category",
			label: "Record processing",
			items: [
				{
					type: "link",
					label: "Text normalization",
					href: "/product/capabilities#text-normalization",
					customProps: { description: "Clean spacing and punctuation while keeping the original text." },
				},
				{
					type: "link",
					label: "Address validation",
					href: "/solutions/address-validation",
					customProps: { description: "Check required fields and postcode shapes against your intake rules." },
				},
				{
					type: "link",
					label: "Duplicate matching",
					href: "/solutions/record-deduplication",
					customProps: { description: "Group candidate duplicates and score address pairs for review." },
				},
				{
					type: "link",
					label: "Batch geocoding",
					href: "/solutions/batch-geocoding",
					customProps: { description: "Process address files with local data, without a per-address license fee." },
				},
			],
		},
		{
			type: "category",
			label: "Deployment & integration",
			items: [
				{
					type: "link",
					label: "Browser parsing",
					href: "/solutions/browser-address-parsing",
					customProps: { description: "Parse addresses in the browser without sending entries to a server." },
				},
				{
					type: "link",
					label: "Self-hosted geocoding",
					href: "/solutions/private-self-hosted-geocoding",
					customProps: { description: "Keep address queries and geographic data on your own infrastructure." },
				},
				{
					type: "link",
					label: "Compatible HTTP APIs",
					href: "/solutions/drop-in-api-migration",
					customProps: { description: "Connect existing Nominatim, Photon, and libpostal clients." },
				},
				{
					type: "link",
					label: "Application & command line",
					href: "/product/deployment",
					customProps: { description: "Use JavaScript and TypeScript packages, or run address jobs from the CLI." },
				},
			],
		},
	],
	compare: [
		{
			type: "category",
			label: "SaaS APIs",
			items: [
				{
					type: "link",
					label: "Google Maps",
					href: "/compare/google-geocoding-api",
					customProps: { description: "Permanent coordinate storage and flat pricing instead of per-request bills." },
				},
				{
					type: "link",
					label: "Geocode Earth",
					href: "/compare/geocode-earth",
					customProps: { description: "Run locally with no monthly quota tiers, no rate caps, and higher accuracy." },
				},
				{
					type: "link",
					label: "OpenCage",
					href: "/compare/opencage",
					customProps: { description: "Keep customer addresses in your own stack with optional zero-ODbL data." },
				},
				{
					type: "link",
					label: "TomTom",
					href: "/compare/tomtom",
					customProps: { description: "Store coordinates permanently and remove self-serve rate limits." },
				},
				{
					type: "link",
					label: "Azure Maps",
					href: "/compare/azure-maps",
					customProps: { description: "Persist coordinates, use any basemap, and skip sales quotes." },
				},
				{
					type: "link",
					label: "LocationIQ",
					href: "/compare/locationiq",
					customProps: { description: "Keep your Nominatim client while dropping daily limits and caching rules." },
				},
			],
		},
		{
			type: "category",
			label: "Self-hosted",
			items: [
				{
					type: "link",
					label: "All self-hosted engines",
					href: "/compare/self-hosted",
					customProps: { description: "Compare memory, cloud fit, setup time, and accuracy side by side." },
				},
				{
					type: "link",
					label: "Nominatim",
					href: "/compare/nominatim",
					customProps: { description: "Sub-gigabyte SQLite instead of a 128 GB PostgreSQL server." },
				},
				{
					type: "link",
					label: "Pelias and libpostal",
					href: "/compare/pelias-and-libpostal",
					customProps: { description: "One process instead of six containers and a 75 GB Elasticsearch cluster." },
				},
				{
					type: "link",
					label: "Photon",
					href: "/compare/photon",
					customProps: { description: "Faster local lookups, less memory, and stronger messy-address accuracy." },
				},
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
						"guides/find-places-in-bbox",
						"guides/aggregate-pois",
						"guides/review-geocode-evidence",
						"guides/operate-data",
						"guides/bring-your-own-address-data",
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
						"guides/sovereign-in-country",
					],
				},
				{
					type: "category",
					label: "Match and enrich",
					items: ["guides/match-records", "guides/annotate-results"],
				},
				{
					type: "category",
					label: "Enterprise workflows",
					items: ["guides/fiber-mdu-planning-pack", "guides/custom-regional-training-runbook"],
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
