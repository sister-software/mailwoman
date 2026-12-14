// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared catalog of the nine geocoder comparison pages, driving both the `/compare` hub
 * and the sibling competitor switcher rendered at the top of each comparison page.
 */

export type CompetitorCategory = "hosted" | "self-hosted"

export type BadgeTone = "positive" | "caution" | "neutral"

export interface CompetitorEntry {
	slug: string
	name: string
	shortName: string
	category: CompetitorCategory
	headlineMetric: string
	headlineLabel: string
	priceOrFootprint: string
	storageBadge: string
	storageTone: BadgeTone
	summary: string
}

/**
 * The nine geocoder comparison pages rendered on `/compare` and in the sibling switcher bar.
 *
 * Each entry summarizes a provider's headline metric, storage posture, and pricing or footprint.
 */
export const COMPETITORS: readonly CompetitorEntry[] = [
	{
		slug: "google-geocoding-api",
		name: "Google Geocoding API & Places",
		shortName: "Google Maps",
		category: "hosted",
		headlineMetric: "$3,300/mo",
		headlineLabel: "saved at 1M lookups/mo",
		priceOrFootprint: "$5/1K after 10K free (banded)",
		storageBadge: "30-day cache limit",
		storageTone: "caution",
		summary: "Keep addresses local, store coordinates permanently under open licenses, and drop per-request billing.",
	},
	{
		slug: "geocode-earth",
		name: "Geocode Earth",
		shortName: "Geocode Earth",
		category: "hosted",
		headlineMetric: "+25.0 pp",
		headlineLabel: "rooftop accuracy vs. Pelias",
		priceOrFootprint: "$100–$500+/mo request tiers",
		storageBadge: "Permanent (ODbL)",
		storageTone: "positive",
		summary: "Runs hosted Pelias. Mailwoman adds a local neural parser, browser WASM, zero-ODbL mode, and no quotas.",
	},
	{
		slug: "opencage",
		name: "OpenCage",
		shortName: "OpenCage",
		category: "hosted",
		headlineMetric: "0 PII",
		headlineLabel: "leaves your infrastructure",
		priceOrFootprint: "$50–$1,000/mo daily plans",
		storageBadge: "Permanent (ODbL)",
		storageTone: "positive",
		summary: "Hosted API backed mainly by OSM. Mailwoman runs locally in Node or browsers with permissive registers.",
	},
	{
		slug: "tomtom",
		name: "TomTom Search & Autocomplete",
		shortName: "TomTom",
		category: "hosted",
		headlineMetric: "No QPS cap",
		headlineLabel: "vs. entry-tier rate limits",
		priceOrFootprint: "2.5K free/day, then $0.75–$2.50/1K",
		storageBadge: "No permanent storage",
		storageTone: "caution",
		summary: "Store coordinates permanently under open data licenses, run offline, and skip two-step search billing.",
	},
	{
		slug: "azure-maps",
		name: "Azure Maps",
		shortName: "Azure Maps",
		category: "hosted",
		headlineMetric: "Any basemap",
		headlineLabel: "no Azure Maps display lock-in",
		priceOrFootprint: "5K free/mo, then volume quote",
		storageBadge: "Latency cache only",
		storageTone: "caution",
		summary: "Run on any cloud or browser, persist geocoded records freely, and pay transparent flat pricing.",
	},
	{
		slug: "locationiq",
		name: "LocationIQ",
		shortName: "LocationIQ",
		category: "hosted",
		headlineMetric: "Drop-in API",
		headlineLabel: "via @mailwoman/nominatim",
		priceOrFootprint: "5K/day free, $100–$950+/mo",
		storageBadge: "48h free / active sub",
		storageTone: "caution",
		summary: "Hosted Nominatim over OSM. Mailwoman keeps your client, removes daily caps, and parses messy venues.",
	},
	{
		slug: "nominatim",
		name: "Nominatim",
		shortName: "Nominatim",
		category: "self-hosted",
		headlineMetric: "< 800 MiB",
		headlineLabel: "RAM vs. 128 GB+ PostgreSQL",
		priceOrFootprint: "128 GB+ RAM, 1 TB+ disk (planet)",
		storageBadge: "ODbL 1.0 only",
		storageTone: "neutral",
		summary:
			"Replaces multi-day PostgreSQL planet imports with SQLite bundles and scores 93.8% vs. 0% on messy venues.",
	},
	{
		slug: "pelias-and-libpostal",
		name: "Pelias and libpostal",
		shortName: "Pelias + libpostal",
		category: "self-hosted",
		headlineMetric: "95× less RAM",
		headlineLabel: "795 MiB vs. 75.3 GiB warm",
		priceOrFootprint: "6 containers, 75.3 GiB RAM, 437 GiB",
		storageBadge: "Per-importer terms",
		storageTone: "neutral",
		summary:
			"Retire the 6-container Elasticsearch cluster and C libpostal build while gaining +25 pp rooftop accuracy.",
	},
	{
		slug: "photon",
		name: "Photon",
		shortName: "Photon",
		category: "self-hosted",
		headlineMetric: "35× faster",
		headlineLabel: "8.3 ms vs. 290 ms p50 latency",
		priceOrFootprint: "Java + OpenSearch, 2.8 GB RAM",
		storageBadge: "ODbL 1.0 only",
		storageTone: "neutral",
		summary: "Beats Photon by +70 pp on addresses with business names and +26 pp on national-register rooftops.",
	},
]
