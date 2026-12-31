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
					href: "/features#forms-and-browser",
					customProps: { description: "Turn free-form text into streets, units, postcodes, and other address fields." },
				},
				{
					type: "link",
					label: "Address geocoding",
					href: "/features#infrastructure-and-migration",
					customProps: { description: "Match an address to a place or coordinate using local geographic data." },
				},
				{
					type: "link",
					label: "Reverse lookup",
					href: "/guides/reverse-geocode",
					customProps: { description: "Find the city, region, and country associated with a coordinate." },
				},
				{
					type: "link",
					label: "Place-name autocomplete",
					href: "/guides/maplibre-geocoder",
					customProps: { description: "Suggest places as someone types, with names and place types." },
				},
				{
					type: "link",
					label: "Postal address formatting",
					href: "/addresses",
					customProps: { description: "Arrange address fields in the destination country's postal layout." },
				},
				{
					type: "link",
					label: "Coordinate enrichment",
					href: "/guides/annotate-results",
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
					label: "Form address parsing",
					href: "/features/form-address-parsing",
					customProps: { description: "Split single-box checkout and CRM inputs into structured address fields." },
				},
				{
					type: "link",
					label: "Address validation",
					href: "/features/address-validation",
					customProps: { description: "Check required fields and postcode shapes against your intake rules." },
				},
				{
					type: "link",
					label: "Duplicate matching",
					href: "/features/record-deduplication",
					customProps: { description: "Group candidate duplicates and score address pairs for review." },
				},
				{
					type: "link",
					label: "E-commerce checkout",
					href: "/features/ecommerce-checkout",
					customProps: { description: "Single-line browser checkout parsing with zero per-keystroke API fees." },
				},
				{
					type: "link",
					label: "CRM, MDM & enrichment",
					href: "/features/crm-mdm-enrichment",
					customProps: { description: "Deduplicate and geocode warehouse tables locally with permanent storage." },
				},
				{
					type: "link",
					label: "Batch geocoding",
					href: "/features/batch-geocoding",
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
					href: "/features/browser-address-parsing",
					customProps: { description: "Parse addresses in the browser without sending entries to a server." },
				},
				{
					type: "link",
					label: "Self-hosted geocoding",
					href: "/features/self-hosted-geocoding",
					customProps: { description: "Keep address queries and geographic data on your own infrastructure." },
				},
				{
					type: "link",
					label: "Compatible HTTP APIs",
					href: "/features/compatible-http-apis",
					customProps: { description: "Connect existing Nominatim, Photon, and libpostal clients." },
				},
				{
					type: "link",
					label: "Security & data sovereignty",
					href: "/features/security-and-sovereignty",
					customProps: { description: "Air-gapped execution, zero outbound customer data, and license controls." },
				},
				{
					type: "link",
					label: "Public-agency register QA",
					href: "/features/public-agency-register-qa",
					customProps: { description: "Offline address register audits, CI checks, and partner change feeds." },
				},
				{
					type: "link",
					label: "Telecom & fiber MDU",
					href: "/features/telecom-fiber-mdu",
					customProps: { description: "Entrance vs rooftop placement, premise dossiers, and regulatory layers." },
				},
				{
					type: "link",
					label: "Custom regional models",
					href: "/features/custom-models",
					customProps: { description: "Commission private models tuned to your regional or industry formats." },
				},
				{
					type: "link",
					label: "Application & command line",
					href: "/deployments",
					customProps: { description: "Use JavaScript and TypeScript packages, or run address jobs from the CLI." },
				},
			],
		},
	],
	integrations: [
		{
			type: "category",
			label: "Run anywhere",
			items: [
				{
					type: "link",
					label: "Node.js & TypeScript",
					href: "/start",
					customProps: { description: "Install one npm package to parse, geocode, and match addresses locally." },
				},
				{
					type: "link",
					label: "Browser & WebAssembly",
					href: "/guides/parse-in-browser",
					customProps: { description: "Run offline parsing inside a browser Web Worker from your own CDN." },
				},
				{
					type: "link",
					label: "Docker & containers",
					href: "/guides/deploy",
					customProps: { description: "Serve full-planet geocoding in a lightweight container under 1 GB RAM." },
				},
				{
					type: "link",
					label: "Hono, Fastify & Express",
					href: "/deployments",
					customProps: { description: "Embed Mailwoman routes directly inside an existing Node.js web server." },
				},
				{
					type: "link",
					label: "Cloudflare Workers & Lambda",
					href: "/deployments/deploy-cloudflare-workers",
					customProps: { description: "Deploy serverless parsing and geocoding across edge and cloud runtimes." },
				},
				{
					type: "link",
					label: "Air-gapped & sovereign",
					href: "/guides/sovereign-in-country",
					customProps: { description: "Deploy inside isolated networks with zero external dependencies." },
				},
			],
		},
		{
			type: "category",
			label: "Data & GIS stacks",
			items: [
				{
					type: "link",
					label: "Postgres & PostGIS",
					href: "/guides/postgis-enrichment",
					customProps: { description: "Enrich relational tables locally and store coordinates permanently." },
				},
				{
					type: "link",
					label: "DuckDB spatial",
					href: "/guides/duckdb-spatial",
					customProps: { description: "Run fast local address cleaning and geocoding in analytical pipelines." },
				},
				{
					type: "link",
					label: "QGIS plugin",
					href: "/guides/use-qgis-plugin",
					customProps: { description: "Geocode and inspect address layers directly inside QGIS projects." },
				},
				{
					type: "link",
					label: "MapLibre GL JS",
					href: "/guides/maplibre-geocoder",
					customProps: { description: "Add local autocomplete and map search controls with zero API keys." },
				},
				{
					type: "link",
					label: "Private BYOD registers",
					href: "/guides/bring-your-own-address-data",
					customProps: { description: "Mount proprietary site tables or licensed national registers privately." },
				},
			],
		},
		{
			type: "category",
			label: "Drop-in APIs & AI agents",
			items: [
				{
					type: "link",
					label: "Nominatim, Photon & libpostal",
					href: "/guides/use-a-compatible-http-client",
					customProps: { description: "Point existing clients at local drop-in servers by changing one base URL." },
				},
				{
					type: "link",
					label: "Python client",
					href: "/guides/use-python-client",
					customProps: { description: "Call Mailwoman parsing, geocoding, and batch endpoints from Python." },
				},
				{
					type: "link",
					label: "Rust client",
					href: "/guides/use-rust-client",
					customProps: { description: "Integrate typed address parsing and geocoding into Rust services." },
				},
				{
					type: "link",
					label: "MCP server for AI agents",
					href: "/guides/use-mcp",
					customProps: { description: "Expose local parsing, geocoding, and spatial queries over MCP stdio." },
				},
				{
					type: "link",
					label: "Coding agent skill",
					href: "/guides/install-coding-skill",
					customProps: { description: "Install Mailwoman instructions and llms.txt references for coding agents." },
				},
			],
		},
	],
	developers: [
		{
			type: "category",
			label: "Getting started",
			items: [
				{ type: "link", label: "Developer hub", href: "/developers" },
				"start",
				"tutorials/inspect-a-parse",
				"tutorials/geocode-a-file",
				"tutorials/run-a-server",
			],
		},
		{
			type: "category",
			label: "Deployments",
			link: { type: "doc", id: "deployments/index" },
			items: [
				"deployments/embed-in-hono",
				"deployments/embed-in-fastify",
				"deployments/embed-in-express",
				"deployments/deploy-cloudflare-workers",
				"deployments/deploy-aws-lambda",
				"deployments/deploy-firebase-functions",
				"guides/deploy",
				"guides/parse-in-browser",
				"guides/sovereign-in-country",
				"guides/security-and-hipaa-procurement",
				"guides/scaffold-a-project",
			],
		},
		{
			type: "category",
			label: "How-to guides",
			link: { type: "doc", id: "guides/index" },
			items: [
				{
					type: "category",
					label: "Integrations",
					items: [
						"guides/maplibre-geocoder",
						"guides/add-autocomplete",
						"guides/use-python-client",
						"guides/use-rust-client",
						"guides/use-a-compatible-http-client",
						"guides/use-qgis-plugin",
						"guides/duckdb-spatial",
						"guides/postgis-enrichment",
						"guides/use-mcp",
						"guides/install-coding-skill",
					],
				},
				{
					type: "category",
					label: "Validate, match, and enrich",
					items: ["guides/validate-records", "guides/match-records", "guides/annotate-results"],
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
						"guides/audit-address-registers",
						"guides/automate-register-qa-ci",
					],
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
				"reference/browser-runtime",
				"reference/data-and-locales",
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
		{
			type: "category",
			label: "Data & resources",
			items: [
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
						"reference/osaid-data-information",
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
							href: "pathname:///research",
							customProps: { description: "Iteration notes, ship retrospectives, and engineering logs." },
						},
						{
							type: "link",
							label: "Compare geocoders",
							href: "/compare",
							customProps: { description: "Side-by-side comparisons against hosted APIs and self-hosted engines." },
						},
					],
				},
			],
		},
	],
	license: [
		{
			type: "doc",
			id: "license/index",
			label: "Overview",
		},
		{
			type: "doc",
			id: "license/commercial",
			label: "Commercial licensing",
		},
		{
			type: "doc",
			id: "license/open-source",
			label: "Open source & evaluation",
		},
		{
			type: "doc",
			id: "license/keys",
			label: "License keys",
		},
		{
			type: "doc",
			id: "license/data-and-provenance",
			label: "Data & model provenance",
		},
		{
			type: "category",
			label: "Legal agreements",
			items: [
				{
					type: "link",
					label: "Commercial (2027-02, current)",
					href: "/license/terms/commercial-2027-02",
				},
				{
					type: "link",
					label: "Commercial training (2026-12, current)",
					href: "/license/terms/commercial-training-2026-12",
				},
				{
					type: "link",
					label: "Commercial (2027-01)",
					href: "/license/terms/commercial-2027-01",
				},
				{
					type: "link",
					label: "Commercial (2026-12)",
					href: "/license/terms/commercial-2026-12",
				},
				{
					type: "link",
					label: "Commercial (2026-11)",
					href: "/license/terms/commercial-2026-11",
				},
				{
					type: "link",
					label: "Commercial (2026-10)",
					href: "/license/terms/commercial-2026-10",
				},
				{
					type: "link",
					label: "Commercial training (2026-11)",
					href: "/license/terms/commercial-training-2026-11",
				},
			],
		},
		{
			type: "category",
			label: "Related references",
			items: [
				{ type: "link", label: "Pricing", href: "/pricing" },
				{ type: "link", label: "Data and licensing", href: "/product/data-and-licensing" },
				{ type: "link", label: "OSAID 1.0 Data Information", href: "/reference/osaid-data-information" },
			],
		},
	],
}

export default sidebars
