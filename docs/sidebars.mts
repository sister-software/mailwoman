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
					href: "/product/capabilities#place-name-autocomplete",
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
					label: "Form address parsing",
					href: "/features/form-address-parsing",
					customProps: { description: "Split single-box checkout and CRM inputs into structured address fields." },
				},
				{
					type: "link",
					label: "Text normalization",
					href: "/product/capabilities#text-normalization",
					customProps: { description: "Clean spacing and punctuation while keeping the original text." },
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
					customProps: { description: "Zero PII egress, offline Ed25519 keys, and obligation controls." },
				},
				{
					type: "link",
					label: "Public-agency register QA",
					href: "/features/public-agency-register-qa",
					customProps: { description: "Offline ISO 19160-3 CSV auditing, CI quality checks, and partner diff feeds." },
				},
				{
					type: "link",
					label: "Telecom & fiber MDU",
					href: "/features/telecom-fiber-mdu",
					customProps: { description: "Entrance vs rooftop placement, premise dossiers, and BDC/Ofcom layers." },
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
					label: "Amazon Location",
					href: "/compare/amazon-location",
					customProps: {
						description: "Drop AWS lock-in and $4/1K stored-result fees with local npm and SQLite layers.",
					},
				},
				{
					type: "link",
					label: "Mapbox",
					href: "/compare/mapbox",
					customProps: { description: "Permanent storage and messy-address parsing without $5/1K Geocoding v6 fees." },
				},
				{
					type: "link",
					label: "Precisely",
					href: "/compare/precisely",
					customProps: {
						description:
							"21.8 MiB browser/Worker parser, ODbL separation, and flat licensing vs Spectrum enterprise quotes.",
					},
				},
				{
					type: "link",
					label: "Smarty",
					href: "/compare/smarty",
					customProps: {
						description: "Keep rooftop coordinates forever without 30-day deletion clauses or split SKUs.",
					},
				},
				{
					type: "link",
					label: "Loqate",
					href: "/compare/loqate",
					customProps: {
						description: "Replace or pre-filter $41/1K list capture credits with flat local parsing and VPC privacy.",
					},
				},
				{
					type: "link",
					label: "Lob",
					href: "/compare/lob",
					customProps: {
						description:
							"Pre-filter or replace $10/1K US DPV calls with global parsing, rooftop geocoding, and flat pricing.",
					},
				},
				{
					type: "link",
					label: "Melissa",
					href: "/compare/melissa",
					customProps: {
						description:
							"Browser WASM and sub-1 GB SQLite with published flat licensing vs quote-only global verification.",
					},
				},
				{
					type: "link",
					label: "Postcoder",
					href: "/compare/postcoder",
					customProps: {
						description: "Skip £25–£57/1K UK credit burn and SAME reporting with local BYOD OS AddressBase.",
					},
				},
				{
					type: "link",
					label: "Address validation APIs",
					href: "/compare/address-validation-apis",
					customProps: {
						description: "Smarty, Loqate, Melissa, and Lob compared on cost, parsing, and CASS boundaries.",
					},
				},
				{
					type: "link",
					label: "Radar",
					href: "/compare/radar",
					customProps: {
						description: "Self-host with zero PII egress instead of metered cloud geocoding and validation.",
					},
				},
				{
					type: "link",
					label: "OpenGeocoding",
					href: "/compare/opengeocoding",
					customProps: {
						description: "Sub-1 GB RAM, 22 MB browser/Node parser, and OSI AGPL vs PolyForm Shield and C libpostal.",
					},
				},
				{
					type: "link",
					label: "HERE",
					href: "/compare/here",
					customProps: {
						description: "Store coordinates permanently without 30-day cache caps or enterprise storage uplifts.",
					},
				},
				{
					type: "link",
					label: "Geoapify",
					href: "/compare/geoapify",
					customProps: {
						description: "Remove daily credit caps and OSM-only gaps with national registers and local parsing.",
					},
				},
				{
					type: "link",
					label: "Geocodio",
					href: "/compare/geocodio",
					customProps: {
						description: "Go global beyond six countries with flat local volume economics and offline parsing.",
					},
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
				{
					type: "link",
					label: "Mappls (MapmyIndia)",
					href: "/compare/mappls",
					customProps: {
						description:
							"Offline DIGIPIN decoding, permanent open-data storage, and flat local parsing vs custom quotes.",
					},
				},
				{
					type: "link",
					label: "Ola Maps",
					href: "/compare/ola-maps",
					customProps: {
						description: "Global parsing and unrestricted analytics vs metered INR rates, FUP caps, and ML/AI bans.",
					},
				},
				{
					type: "link",
					label: "GrabMaps",
					href: "/compare/grabmaps",
					customProps: {
						description: "Eliminate $4/1K AWS stored-result fees across Southeast Asia and expand to 215+ regions.",
					},
				},
				{
					type: "link",
					label: "NextBillion.ai",
					href: "/compare/nextbillion",
					customProps: {
						description:
							"Published flat self-hosted licensing and permanent storage vs Bespoke quotes and 30-day cache caps.",
					},
				},
				{
					type: "link",
					label: "OneMap (Singapore)",
					href: "/compare/onemap",
					customProps: {
						description: "Global offline parsing and unlimited batch throughput alongside Singapore's 250/min SLA API.",
					},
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
					label: "libpostal",
					href: "/compare/libpostal",
					customProps: { description: "22 MB npm and browser WASM parser instead of compiling 2 GB C libpostal." },
				},
				{
					type: "link",
					label: "Photon",
					href: "/compare/photon",
					customProps: { description: "Faster local lookups, less memory, and stronger messy-address accuracy." },
				},
				{
					type: "link",
					label: "MapTiler",
					href: "/compare/maptiler",
					customProps: {
						description: "Open-source self-hosted parser and geocoder alongside MapTiler Cloud and Server.",
					},
				},
				{
					type: "link",
					label: "open-geocode",
					href: "/compare/open-geocode",
					customProps: {
						description: "21.8 MiB browser/Worker WASM parser and ODbL-free default layers vs Rust Pack server engine.",
					},
				},
				{
					type: "link",
					label: "Airmail",
					href: "/compare/airmail",
					customProps: {
						description: "Portable 64 KiB range reads and neural parsing vs Linux-only userfaultfd S3 paging.",
					},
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
			label: "Deployments",
			link: { type: "doc", id: "deployments/index" },
			items: [
				"deployments/embed-in-hono",
				"deployments/embed-in-fastify",
				"deployments/embed-in-express",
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
						"guides/audit-address-registers",
						"guides/automate-register-qa-ci",
					],
				},
				{
					type: "category",
					label: "Integrations",
					items: [
						"guides/add-autocomplete",
						"guides/maplibre-geocoder",
						"guides/use-qgis-plugin",
						"guides/use-python-and-rust-clients",
						"guides/use-a-compatible-http-client",
						"guides/use-mcp",
						"guides/install-coding-skill",
						"guides/duckdb-spatial",
						"guides/postgis-enrichment",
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
				"reference/browser-runtime",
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
					href: "pathname:///research",
					customProps: { description: "Iteration notes, ship retrospectives, and engineering logs." },
				},
			],
		},
	],
}

export default sidebars
