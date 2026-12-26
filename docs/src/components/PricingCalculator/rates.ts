// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Published list rates for forward geocoding, as the pricing calculator compares them.
 *
 * Each entry records the page it was read from and the date.
 * `rates.test.ts` fails once the oldest reading is more than 120 days old,
 * so a stale figure stops the test run instead of staying on the page.
 */

/**
 * One volume band: requests up to `upTo` in a month are billed at `perThousand`.
 */
export interface RateBand {
	upTo: number
	perThousand: number
}

/**
 * One flat monthly subscription tier: up to `upTo` requests per month cost `monthlyPrice`.
 */
export interface MonthlyTier {
	upTo: number
	monthlyPrice: number
	planName?: string
}

export type ProviderCategory = "geocoding" | "validation"

export interface ProviderRate {
	/**
	 * Stable identifier used to filter or highlight a single provider on a comparison page.
	 */
	id: string
	provider: string
	product: string
	/**
	 * Primary workload category for calculator filter tabs.
	 */
	category: ProviderCategory
	/**
	 * Concise coordinate storage / deployment policy shown as an inline row badge.
	 */
	storageBadge: string
	/**
	 * Whether the provider permits permanent coordinate storage (surfaces in the Validation & Storage view).
	 */
	allowsPermanentStorage?: boolean
	/**
	 * Relative link to the matching comparison page when one exists.
	 */
	comparePath?: string
	/**
	 * What the row's figure assumes, in a few words.
	 */
	note: string
	sourceURL: string
	/**
	 * The date the rate was read from `sourceURL`, as `YYYY-MM-DD`.
	 */
	retrievedOn: string
	/**
	 * Requests a month billed at zero, taken off the first band.
	 */
	freePerMonth: number
	/**
	 * Mandatory monthly base subscription or platform floor (USD), applied whenever `requests > freePerMonth`.
	 */
	baseMonthlyFee?: number
	/**
	 * Requests already covered by `baseMonthlyFee` before banded per-1K overages begin.
	 */
	includedInBaseFee?: number
	/**
	 * Rate bands in ascending order, or `null` when a provider uses flat tiers or publishes no figure.
	 *
	 * When the final band has a finite `upTo`, volumes above that cap return `null` (custom quote).
	 */
	bands: readonly RateBand[] | null
	/**
	 * Flat monthly subscription tiers in ascending order.
	 *
	 * Applies to providers priced by plan cap rather than per-1K metering.
	 */
	tiers?: readonly MonthlyTier[]
}

/**
 * The rows the calculator prices, in the order it shows them.
 *
 * Each is a list rate, read from `sourceURL` on `retrievedOn`.
 */
export const ProviderRates: readonly ProviderRate[] = [
	{
		id: "google-geocoding-api",
		provider: "Google Maps Platform",
		product: "Geocoding API, Essentials",
		category: "geocoding",
		storageBadge: "30-day cache",
		comparePath: "/compare/google-geocoding-api",
		note: "10,000 free/month, then banded; 30-day cache limit",
		sourceURL: "https://developers.google.com/maps/billing-and-pricing/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 10_000,
		bands: [
			{ upTo: 100_000, perThousand: 5 },
			{ upTo: 500_000, perThousand: 4 },
			{ upTo: 1_000_000, perThousand: 3 },
			{ upTo: 5_000_000, perThousand: 1.5 },
			{ upTo: Infinity, perThousand: 0.38 },
		],
	},
	{
		id: "google-address-validation",
		provider: "Google Maps Platform",
		product: "Address Validation API, Pro",
		category: "validation",
		storageBadge: "30-day cache",
		comparePath: "/compare/google-geocoding-api",
		note: "5,000 free/month, then $17/1K banded down to $1.28/1K past 5M; USPS CASS optional; 30-day cache limit",
		sourceURL: "https://developers.google.com/maps/billing-and-pricing/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 5000,
		bands: [
			{ upTo: 100_000, perThousand: 17 },
			{ upTo: 500_000, perThousand: 13.6 },
			{ upTo: 1_000_000, perThousand: 10.2 },
			{ upTo: 5_000_000, perThousand: 5.1 },
			{ upTo: Infinity, perThousand: 1.28 },
		],
	},
	{
		id: "mapbox-permanent",
		provider: "Mapbox",
		product: "Geocoding v6, Permanent",
		category: "geocoding",
		storageBadge: "Permanent (paid)",
		allowsPermanentStorage: true,
		comparePath: "/compare/mapbox",
		note: "$5/1K up to 500K, $4/1K to 1M, then contact sales; temporary tier ($0.75/1K) forbids storage",
		sourceURL: "https://www.mapbox.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: [
			{ upTo: 500_000, perThousand: 5 },
			{ upTo: 1_000_000, perThousand: 4 },
		],
	},
	{
		id: "amazon-location-stored",
		provider: "Amazon Location Service",
		product: "Places Geocode, Stored",
		category: "geocoding",
		storageBadge: "Permanent (paid)",
		allowsPermanentStorage: true,
		comparePath: "/compare/amazon-location",
		note: "Result storage permitted ($4/1K; volume discounts above $5K/mo)",
		sourceURL: "https://aws.amazon.com/location/pricing/",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 4 }],
	},
	{
		id: "amazon-location-validation",
		provider: "Amazon Location Service",
		product: "Places Address Validation, Core",
		category: "validation",
		storageBadge: "Storage permitted (4 countries)",
		allowsPermanentStorage: true,
		comparePath: "/compare/amazon-location",
		note: "Verify + standardize in US, CA, UK, AU ($10.50→$1/1K to 10M; Advanced +geocode $12.50→$1.50/1K); storage permitted under §82.11.2.d",
		sourceURL: "https://aws.amazon.com/location/pricing/",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: [
			{ upTo: 100_000, perThousand: 10.5 },
			{ upTo: 500_000, perThousand: 7.5 },
			{ upTo: 1_000_000, perThousand: 5.5 },
			{ upTo: 5_000_000, perThousand: 2.5 },
			{ upTo: 10_000_000, perThousand: 1 },
		],
	},
	{
		id: "smarty-us-verification",
		provider: "Smarty",
		product: "US Address Verification",
		category: "validation",
		storageBadge: "CASS · US ZIP+4",
		comparePath: "/compare/smarty",
		note: "Monthly caps (1K $17, 5K $50, 10K $88, 25K $173, 50K $258, 85K $380, 170K $485, then quote); US Rooftop Geocoding ($45–$1,100/mo, 30-day delete + 40-day cert) & international billed separately",
		sourceURL: "https://www.smarty.com/pricing/us-address-verification",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: null,
		tiers: [
			{ upTo: 1000, monthlyPrice: 17, planName: "1K" },
			{ upTo: 5000, monthlyPrice: 50, planName: "5K" },
			{ upTo: 10_000, monthlyPrice: 88, planName: "10K" },
			{ upTo: 25_000, monthlyPrice: 173, planName: "25K" },
			{ upTo: 50_000, monthlyPrice: 258, planName: "50K" },
			{ upTo: 85_000, monthlyPrice: 380, planName: "85K" },
			{ upTo: 170_000, monthlyPrice: 485, planName: "170K" },
		],
	},
	{
		id: "postcoder-uk-address",
		provider: "Postcoder (Allies)",
		product: "UK PAF Address Lookup",
		category: "validation",
		storageBadge: "PAF · No extraction",
		comparePath: "/compare/postcoder",
		note: "Published in GBP excl. VAT (£46/1K to £1,261/50K across 9 monthly UK PAF tiers; shown at $1.26/£1; AddressBase+UPRN uses 2.25× credits)",
		sourceURL: "https://postcoder.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: null,
		tiers: [
			{ upTo: 1000, monthlyPrice: 58, planName: "2K credits" },
			{ upTo: 2500, monthlyPrice: 120, planName: "5K credits" },
			{ upTo: 5000, monthlyPrice: 210, planName: "10K credits" },
			{ upTo: 7500, monthlyPrice: 294, planName: "15K credits" },
			{ upTo: 10_000, monthlyPrice: 373, planName: "20K credits" },
			{ upTo: 20_000, monthlyPrice: 668, planName: "40K credits" },
			{ upTo: 25_000, monthlyPrice: 809, planName: "50K credits" },
			{ upTo: 37_500, monthlyPrice: 1192, planName: "75K credits" },
			{ upTo: 50_000, monthlyPrice: 1589, planName: "100K credits" },
		],
	},
	{
		id: "loqate-capture",
		provider: "Loqate (GBG)",
		product: "Address Capture (US/CA packs)",
		category: "validation",
		storageBadge: "CASS / postal",
		comparePath: "/compare/loqate",
		note: "Prepaid US/CA Capture packs ($100 at $50/1K, $300 at $45/1K, $1,000 at $43/1K; Address Verify lists $41/1K at $1K pack; bespoke quote above $1,000)",
		sourceURL: "https://www.loqate.com/en-us/pricing/",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: null,
		tiers: [
			{ upTo: 2000, monthlyPrice: 100, planName: "$100 pack" },
			{ upTo: 6666, monthlyPrice: 300, planName: "$300 pack" },
			{ upTo: 23_255, monthlyPrice: 1000, planName: "$1,000 pack" },
		],
	},
	{
		id: "lob-verification",
		provider: "Lob",
		product: "Address Verification (US Growth)",
		category: "validation",
		storageBadge: "USPS DPV",
		comparePath: "/compare/lob",
		note: "Direct Mail Growth floor ($550/mo platform + $450/mo for 50K US verifications = $1,000/mo), then $9/1K; Developer $50/1K, Startup $260/mo + $25/1K",
		sourceURL: "https://www.lob.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		baseMonthlyFee: 1000,
		includedInBaseFee: 50_000,
		bands: [{ upTo: Infinity, perThousand: 9 }],
	},
	{
		id: "radar-validation",
		provider: "Radar",
		product: "Address Validation API",
		category: "validation",
		storageBadge: "30-day cache",
		comparePath: "/compare/radar",
		note: "Annual sales-quoted contracts only (free & self-serve plans removed; list starts at $2/1K); 30-day cache ban",
		sourceURL: "https://radar.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: null,
	},
	{
		id: "ola-maps-validation",
		provider: "Ola Maps",
		product: "Address Validation API",
		category: "validation",
		storageBadge: "India · ML/AI barred",
		comparePath: "/compare/ola-maps",
		note: "Published in INR prepaid credits (100K free/mo, then ₹339/1K to 5M, ₹85/1K above; shown at ₹85/$1); 1,000 req/min cap; ML/AI prohibited",
		sourceURL: "https://maps.olakrutrim.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 100_000,
		bands: [
			{ upTo: 5_000_000, perThousand: 3.99 },
			{ upTo: Infinity, perThousand: 1 },
		],
	},
	{
		id: "tomtom",
		provider: "TomTom",
		product: "Geocoding API (Maps & Orbis)",
		category: "geocoding",
		storageBadge: "No storage",
		comparePath: "/compare/tomtom",
		note: "Published in EUR (20,000 free/month, then €1.00/1K to 1M, €0.80/1K to 5M, €0.65/1K to 10M, quote above; shown at $1.08/€1); no permanent storage",
		sourceURL: "https://developer.tomtom.com/store/maps-api",
		retrievedOn: "2026-12-26",
		freePerMonth: 20_000,
		bands: [
			{ upTo: 1_000_000, perThousand: 1.08 },
			{ upTo: 5_000_000, perThousand: 0.86 },
			{ upTo: 10_000_000, perThousand: 0.7 },
		],
	},
	{
		id: "amazon-location-core",
		provider: "Amazon Location Service",
		product: "Places Geocode, Core",
		category: "geocoding",
		storageBadge: "No storage",
		comparePath: "/compare/amazon-location",
		note: "Results may not be stored or cached ($0.50/1K; 3-month intro free tier only)",
		sourceURL: "https://aws.amazon.com/location/pricing/",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 0.5 }],
	},
	{
		id: "radar-core",
		provider: "Radar",
		product: "Geocoding API, Core",
		category: "geocoding",
		storageBadge: "30-day cache",
		comparePath: "/compare/radar",
		note: "Annual sales-quoted contracts only (free & self-serve plans removed; list starts at $0.50/1K); 30-day cache ban",
		sourceURL: "https://radar.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: null,
	},
	{
		id: "geocode-earth",
		provider: "Geocode Earth",
		product: "Hosted Pelias",
		category: "geocoding",
		storageBadge: "Permanent (OSM)",
		allowsPermanentStorage: true,
		comparePath: "/compare/geocode-earth",
		note: "Flat monthly tiers (Lite 150K, Basic 400K, Advanced 2M, then custom)",
		sourceURL: "https://geocode.earth/#pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: null,
		tiers: [
			{ upTo: 150_000, monthlyPrice: 100, planName: "Lite" },
			{ upTo: 400_000, monthlyPrice: 200, planName: "Basic" },
			{ upTo: 2_000_000, monthlyPrice: 500, planName: "Advanced" },
		],
	},
	{
		id: "opencage",
		provider: "OpenCage",
		product: "Geocoding API",
		category: "geocoding",
		storageBadge: "Permanent (OSM)",
		allowsPermanentStorage: true,
		comparePath: "/compare/opencage",
		note: "Daily-average plans (30-day month: XS 300K, S 900K, M 3.75M, L 9M Contact Us, then custom)",
		sourceURL: "https://opencagedata.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 0,
		bands: null,
		tiers: [
			{ upTo: 300_000, monthlyPrice: 50, planName: "X-Small" },
			{ upTo: 900_000, monthlyPrice: 125, planName: "Small" },
			{ upTo: 3_750_000, monthlyPrice: 500, planName: "Medium" },
			{ upTo: 9_000_000, monthlyPrice: 1000, planName: "Large" },
		],
	},
	{
		id: "opengeocoding",
		provider: "OpenGeocoding",
		product: "Hosted Geocoding API",
		category: "geocoding",
		storageBadge: "Permanent (OSM)",
		allowsPermanentStorage: true,
		comparePath: "/compare/opengeocoding",
		note: "50K free/month (2 req/s), Starter $29 (300K, 10 req/s), Growth $99 (1.5M, 50 req/s), then Enterprise quote",
		sourceURL: "https://opengeocoding.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 50_000,
		bands: null,
		tiers: [
			{ upTo: 300_000, monthlyPrice: 29, planName: "Starter" },
			{ upTo: 1_500_000, monthlyPrice: 99, planName: "Growth" },
		],
	},
	{
		id: "geoapify",
		provider: "Geoapify",
		product: "Geocoding API",
		category: "geocoding",
		storageBadge: "Permanent (OSM)",
		allowsPermanentStorage: true,
		comparePath: "/compare/geoapify",
		note: "Daily credit caps (30-day month: Free 90K, API 10 300K, API 25 750K, API 50 1.5M, API 100 3M, API 250 7.5M; dedicated server from $860/mo)",
		sourceURL: "https://www.geoapify.com/pricing/",
		retrievedOn: "2026-12-26",
		freePerMonth: 90_000,
		bands: null,
		tiers: [
			{ upTo: 300_000, monthlyPrice: 59, planName: "API 10" },
			{ upTo: 750_000, monthlyPrice: 109, planName: "API 25" },
			{ upTo: 1_500_000, monthlyPrice: 179, planName: "API 50" },
			{ upTo: 3_000_000, monthlyPrice: 299, planName: "API 100" },
			{ upTo: 7_500_000, monthlyPrice: 609, planName: "API 250" },
		],
	},
	{
		id: "geocodio",
		provider: "Geocodio",
		product: "Pay-as-you-go Geocoding",
		category: "geocoding",
		storageBadge: "Permanent (6 countries)",
		allowsPermanentStorage: true,
		comparePath: "/compare/geocodio",
		note: "2,500 free/day (~75K/month), then $1/1K PAYG across US, CA, MX, AU, NZ (UK on Flex/Unlimited; Self-Serve Unlimited $1,600/mo)",
		sourceURL: "https://www.geocod.io/pricing/",
		retrievedOn: "2026-12-26",
		freePerMonth: 75_000,
		bands: [{ upTo: Infinity, perThousand: 1 }],
	},
	{
		id: "here-geocoding",
		provider: "HERE Technologies",
		product: "Geocoding & Search (Base Plan)",
		category: "geocoding",
		storageBadge: "30-day cache",
		comparePath: "/compare/here",
		note: "30,000 free/month, then ~€0.70 ($0.88)/1K to 5M and ~€0.56 ($0.70)/1K to 10M (quote above); 30-day cache limit; permanent storage by enterprise quote",
		sourceURL: "https://www.here.com/get-started/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 30_000,
		bands: [
			{ upTo: 5_000_000, perThousand: 0.88 },
			{ upTo: 10_000_000, perThousand: 0.7 },
		],
	},
	{
		id: "ola-maps-geocoding",
		provider: "Ola Maps",
		product: "Geocoding API",
		category: "geocoding",
		storageBadge: "India · ML/AI barred",
		comparePath: "/compare/ola-maps",
		note: "Published in INR prepaid credits (100K free/mo, then ₹99/1K to 5M, ₹25/1K above; shown at ₹85/$1); 2,000 req/min cap; ML/AI prohibited",
		sourceURL: "https://maps.olakrutrim.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 100_000,
		bands: [
			{ upTo: 5_000_000, perThousand: 1.16 },
			{ upTo: Infinity, perThousand: 0.29 },
		],
	},
	{
		id: "locationiq",
		provider: "LocationIQ",
		product: "Hosted Nominatim",
		category: "geocoding",
		storageBadge: "Active sub only",
		comparePath: "/compare/locationiq",
		note: "Free 150K/mo (5K/day w/ attribution), Dev $100 (750K), Startup $200 (1.8M), Growth Plus $500 (7.5M/mo), Business Plus $950 (30M/mo), then custom",
		sourceURL: "https://locationiq.com/pricing",
		retrievedOn: "2026-12-26",
		freePerMonth: 150_000,
		bands: null,
		tiers: [
			{ upTo: 750_000, monthlyPrice: 100, planName: "Developer" },
			{ upTo: 1_800_000, monthlyPrice: 200, planName: "Startup" },
			{ upTo: 7_500_000, monthlyPrice: 500, planName: "Growth Plus" },
			{ upTo: 30_000_000, monthlyPrice: 950, planName: "Business Plus" },
		],
	},
	{
		id: "azure-maps",
		provider: "Azure Maps",
		product: "Search (Gen2)",
		category: "geocoding",
		storageBadge: "No storage",
		comparePath: "/compare/azure-maps",
		note: "5,000 free/month, then $4.50/1K up to 500K/month (contact sales past 500K; discounts negotiable from 100K); no persistent storage",
		sourceURL: "https://azure.microsoft.com/en-us/pricing/details/azure-maps/",
		retrievedOn: "2026-12-26",
		freePerMonth: 5000,
		bands: [{ upTo: 500_000, perThousand: 4.5 }],
	},
]

/**
 * The monthly cost of `requests` lookups at `rate`, in dollars.
 *
 * Returns `null` when volume needs a quote or the provider publishes no figure.
 */
export function monthlyCost(rate: ProviderRate, requests: number): number | null {
	if (requests <= rate.freePerMonth) return 0

	if (rate.tiers != null) {
		const matched = rate.tiers.find((tier) => requests <= tier.upTo)

		return matched != null ? matched.monthlyPrice : null
	}

	if (!rate.bands || !rate.bands.length) return null

	const lastBand = rate.bands.at(-1)

	if (lastBand != null && requests > lastBand.upTo) return null

	let total = rate.baseMonthlyFee ?? 0
	const includedAllowance = Math.max(rate.freePerMonth, rate.includedInBaseFee ?? 0)
	let lower = 0

	for (const band of rate.bands) {
		const billedFrom = Math.max(lower, includedAllowance)
		const billedTo = Math.min(requests, band.upTo)

		if (billedTo > billedFrom) {
			total += ((billedTo - billedFrom) / 1000) * band.perThousand
		}

		if (requests <= band.upTo) break

		lower = band.upTo
	}

	return total
}

/**
 * The oldest `retrievedOn` value across all rates.
 * The page prints it beside the table.
 */
export function oldestReading(rates: readonly ProviderRate[] = ProviderRates): string {
	return rates.map((rate) => rate.retrievedOn).toSorted()[0] ?? ""
}
