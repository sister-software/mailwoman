// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared catalog of the nine geocoder comparison pages rendered on `/compare`.
 */

export type CompetitorCategory = "hosted" | "self-hosted"

export type BadgeTone = "positive" | "caution" | "neutral"

export interface CompetitorEntry {
	slug: string
	name: string
	shortName: string
	category: CompetitorCategory
	competitorMetric: string
	mailwomanMetric: string
	metricLabel: string
	priceOrFootprint: string
	storageBadge: string
	storageTone: BadgeTone
	summary: string
}

/**
 * The nine geocoder comparison pages rendered on `/compare`.
 *
 * Each entry pairs a competitor's headline constraint with Mailwoman's corresponding figure.
 */
export const COMPETITORS: readonly CompetitorEntry[] = [
	{
		slug: "google-geocoding-api",
		name: "Google Maps",
		shortName: "Google Maps",
		category: "hosted",
		competitorMetric: "$3,550/mo",
		mailwomanMetric: "$250/mo",
		metricLabel: "At 1M lookups/month",
		priceOrFootprint: "Metered per 1,000 requests",
		storageBadge: "30-day cache limit",
		storageTone: "caution",
		summary: "Keep addresses local, store coordinates permanently, and replace per-request bills with a flat license.",
	},
	{
		slug: "geocode-earth",
		name: "Geocode Earth",
		shortName: "Geocode Earth",
		category: "hosted",
		competitorMetric: "$500/mo",
		mailwomanMetric: "$250/mo",
		metricLabel: "At 1M lookups/month",
		priceOrFootprint: "Monthly request tiers",
		storageBadge: "Permanent (OpenStreetMap)",
		storageTone: "positive",
		summary: "Runs hosted Pelias. Mailwoman runs locally with no request tiers, no rate caps, and higher accuracy.",
	},
	{
		slug: "opencage",
		name: "OpenCage",
		shortName: "OpenCage",
		category: "hosted",
		competitorMetric: "External API",
		mailwomanMetric: "Runs locally",
		metricLabel: "Where customer addresses go",
		priceOrFootprint: "Daily-average plans",
		storageBadge: "Permanent (OpenStreetMap)",
		storageTone: "positive",
		summary: "Keep customer addresses inside your own network with optional zero-ODbL national registers.",
	},
	{
		slug: "tomtom",
		name: "TomTom",
		shortName: "TomTom",
		category: "hosted",
		competitorMetric: "No storage",
		mailwomanMetric: "Store forever",
		metricLabel: "Coordinate retention",
		priceOrFootprint: "Metered + rate limits",
		storageBadge: "No permanent storage",
		storageTone: "caution",
		summary: "Store coordinates permanently under open data licenses, run offline, and skip two-step search billing.",
	},
	{
		slug: "azure-maps",
		name: "Azure Maps",
		shortName: "Azure Maps",
		category: "hosted",
		competitorMetric: "Azure maps only",
		mailwomanMetric: "Any basemap",
		metricLabel: "Display freedom",
		priceOrFootprint: "5K free, then sales quote",
		storageBadge: "Latency cache only",
		storageTone: "caution",
		summary: "Persist coordinates in your database, render on any basemap, and pay a published flat rate.",
	},
	{
		slug: "locationiq",
		name: "LocationIQ",
		shortName: "LocationIQ",
		category: "hosted",
		competitorMetric: "Daily caps",
		mailwomanMetric: "Unlimited local",
		metricLabel: "Request volume",
		priceOrFootprint: "Daily quota plans",
		storageBadge: "Active sub required",
		storageTone: "caution",
		summary:
			"Keep your existing Nominatim client while removing daily limits, caching expiry, and messy-address misses.",
	},
	{
		slug: "nominatim",
		name: "Nominatim",
		shortName: "Nominatim",
		category: "self-hosted",
		competitorMetric: "128 GB+ RAM",
		mailwomanMetric: "< 1 GB RAM",
		metricLabel: "Full-planet memory",
		priceOrFootprint: "PostgreSQL · 1 TB+ disk",
		storageBadge: "OpenStreetMap only",
		storageTone: "neutral",
		summary: "Skip multi-day PostgreSQL planet imports and handle business names and apartment numbers reliably.",
	},
	{
		slug: "pelias-and-libpostal",
		name: "Pelias and libpostal",
		shortName: "Pelias + libpostal",
		category: "self-hosted",
		competitorMetric: "75 GB RAM",
		mailwomanMetric: "< 1 GB RAM",
		metricLabel: "Full-planet memory",
		priceOrFootprint: "6 containers · Elasticsearch",
		storageBadge: "Per-importer terms",
		storageTone: "neutral",
		summary: "Replace six containers and an Elasticsearch cluster with one process and stronger global accuracy.",
	},
	{
		slug: "photon",
		name: "Photon",
		shortName: "Photon",
		category: "self-hosted",
		competitorMetric: "290 ms",
		mailwomanMetric: "8 ms",
		metricLabel: "Typical lookup speed",
		priceOrFootprint: "Java · 2.8 GB RAM",
		storageBadge: "OpenStreetMap only",
		storageTone: "neutral",
		summary: "Answer 35× faster in less memory while handling business names, suites, and non-European addresses.",
	},
]
