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
	 * Rate bands in ascending order, or `null` when a provider uses flat tiers or publishes no figure.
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
		retrievedOn: "2026-10-22",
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
		note: "5,000 free/month, then $17/1K banded; USPS CASS optional; 30-day cache limit",
		sourceURL: "https://developers.google.com/maps/billing-and-pricing/pricing",
		retrievedOn: "2026-12-14",
		freePerMonth: 5000,
		bands: [
			{ upTo: 100_000, perThousand: 17 },
			{ upTo: 500_000, perThousand: 13.6 },
			{ upTo: 1_000_000, perThousand: 10.2 },
			{ upTo: Infinity, perThousand: 5.1 },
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
		note: "$5/1K up to 500K, then $4/1K; temporary tier ($0.75/1K) forbids storage",
		sourceURL: "https://www.mapbox.com/pricing",
		retrievedOn: "2026-12-14",
		freePerMonth: 0,
		bands: [
			{ upTo: 500_000, perThousand: 5 },
			{ upTo: Infinity, perThousand: 4 },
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
		note: "Result storage permitted ($4/1K)",
		sourceURL: "https://aws.amazon.com/location/pricing/",
		retrievedOn: "2026-10-21",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 4 }],
	},
	{
		id: "smarty-us-verification",
		provider: "Smarty",
		product: "US Address Verification",
		category: "validation",
		storageBadge: "CASS · 30d geo delete",
		comparePath: "/compare/smarty",
		note: "Monthly caps (1K $17, 5K $50, 10K $88, 25K $173, 85K $380, 170K $485, then quote); rooftop & international billed separately",
		sourceURL: "https://www.smarty.com/pricing/us-address-verification",
		retrievedOn: "2026-12-15",
		freePerMonth: 0,
		bands: null,
		tiers: [
			{ upTo: 1000, monthlyPrice: 17, planName: "1K" },
			{ upTo: 5000, monthlyPrice: 50, planName: "5K" },
			{ upTo: 10_000, monthlyPrice: 88, planName: "10K" },
			{ upTo: 25_000, monthlyPrice: 173, planName: "25K" },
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
		note: "Published in GBP excl. VAT (£46/1K, £167/5K, £1,261/50K UK PAF lookups; shown at $1.26/£1; AddressBase+UPRN uses 2.25× credits)",
		sourceURL: "https://postcoder.com/pricing",
		retrievedOn: "2026-12-15",
		freePerMonth: 0,
		bands: null,
		tiers: [
			{ upTo: 1000, monthlyPrice: 58, planName: "2K credits" },
			{ upTo: 5000, monthlyPrice: 210, planName: "10K credits" },
			{ upTo: 50_000, monthlyPrice: 1589, planName: "100K credits" },
		],
	},
	{
		id: "loqate-capture",
		provider: "Loqate (GBG)",
		product: "Address Capture (US/CA list)",
		category: "validation",
		storageBadge: "CASS / postal",
		comparePath: "/compare/address-validation-apis",
		note: "Credit packs list around $41/1K lookups; enterprise volume discounts by quote",
		sourceURL: "https://www.loqate.com/en-us/pricing/",
		retrievedOn: "2026-12-14",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 41 }],
	},
	{
		id: "lob-verification",
		provider: "Lob",
		product: "Address Verification (US Growth)",
		category: "validation",
		storageBadge: "USPS DPV",
		comparePath: "/compare/address-validation-apis",
		note: "USPS DPV mail-deliverability verification (~$10/1K list)",
		sourceURL: "https://www.lob.com/pricing",
		retrievedOn: "2026-12-14",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 10 }],
	},
	{
		id: "radar-validation",
		provider: "Radar",
		product: "Address Validation API",
		category: "validation",
		storageBadge: "Cloud API",
		comparePath: "/compare/radar",
		note: "Hosted address validation at $2/1K; cloud PII processing",
		sourceURL: "https://radar.com/pricing",
		retrievedOn: "2026-12-14",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 2 }],
	},
	{
		id: "ola-maps-validation",
		provider: "Ola Maps",
		product: "Address Validation API",
		category: "validation",
		storageBadge: "India · ML/AI barred",
		comparePath: "/compare/ola-maps",
		note: "Published in INR (100K free/mo, then ₹339/1K to 5M, ₹85/1K above; shown at ₹85/$1); 1,000 req/min cap; ML/AI prohibited",
		sourceURL: "https://maps.olakrutrim.com/pricing",
		retrievedOn: "2026-12-18",
		freePerMonth: 100_000,
		bands: [
			{ upTo: 5_000_000, perThousand: 3.99 },
			{ upTo: Infinity, perThousand: 1 },
		],
	},
	{
		id: "tomtom",
		provider: "TomTom",
		product: "Search & Geocoding API",
		category: "geocoding",
		storageBadge: "No storage",
		comparePath: "/compare/tomtom",
		note: "2,500 free/day (~75K/month), then $0.75/1K forward geocoding; no permanent storage",
		sourceURL: "https://developer.tomtom.com/store/maps-api",
		retrievedOn: "2026-12-14",
		freePerMonth: 75_000,
		bands: [{ upTo: Infinity, perThousand: 0.75 }],
	},
	{
		id: "amazon-location-core",
		provider: "Amazon Location Service",
		product: "Places Geocode, Core",
		category: "geocoding",
		storageBadge: "No storage",
		comparePath: "/compare/amazon-location",
		note: "Results may not be stored ($0.50/1K)",
		sourceURL: "https://aws.amazon.com/location/pricing/",
		retrievedOn: "2026-10-21",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 0.5 }],
	},
	{
		id: "radar-core",
		provider: "Radar",
		product: "Geocoding API, Core",
		category: "geocoding",
		storageBadge: "Cloud API",
		comparePath: "/compare/radar",
		note: "Hosted geocoding at $0.50/1K; no local or air-gapped deployment",
		sourceURL: "https://radar.com/pricing",
		retrievedOn: "2026-12-14",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 0.5 }],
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
		sourceURL: "https://geocode.earth/pricing",
		retrievedOn: "2026-12-14",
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
		note: "Daily-average plans (30-day month: XS 300K, S 900K, M 3.75M, L 9M, then custom)",
		sourceURL: "https://opencagedata.com/pricing",
		retrievedOn: "2026-12-14",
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
		retrievedOn: "2026-12-16",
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
		note: "Daily credit caps (30-day month: Free 90K, API 10 300K, API 25 750K, API 50 1.5M, API 100 3M, API 250 7.5M)",
		sourceURL: "https://www.geoapify.com/pricing/",
		retrievedOn: "2026-12-16",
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
		note: "2,500 free/day (~75K/month), then $1/1K PAYG across US, CA, MX, AU, NZ (UK on Flex/Unlimited); appends bill extra",
		sourceURL: "https://www.geocod.io/pricing/",
		retrievedOn: "2026-12-16",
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
		note: "30,000 free/month, then ~$0.88/1K Geocoding (Base Plan); 30-day cache limit; permanent storage by enterprise quote",
		sourceURL: "https://www.here.com/get-started/pricing",
		retrievedOn: "2026-12-16",
		freePerMonth: 30_000,
		bands: [
			{ upTo: 5_000_000, perThousand: 0.88 },
			{ upTo: Infinity, perThousand: 0.7 },
		],
	},
	{
		id: "ola-maps-geocoding",
		provider: "Ola Maps",
		product: "Geocoding API",
		category: "geocoding",
		storageBadge: "India · ML/AI barred",
		comparePath: "/compare/ola-maps",
		note: "Published in INR (100K free/mo, then ₹99/1K to 5M, ₹25/1K above; shown at ₹85/$1); 2,000 req/min cap; ML/AI prohibited",
		sourceURL: "https://maps.olakrutrim.com/pricing",
		retrievedOn: "2026-12-18",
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
		note: "Daily caps (30-day month: Free 150K with attribution, Dev 750K, Startup 1.8M, then custom)",
		sourceURL: "https://locationiq.com/pricing",
		retrievedOn: "2026-12-14",
		freePerMonth: 150_000,
		bands: null,
		tiers: [
			{ upTo: 750_000, monthlyPrice: 100, planName: "Developer" },
			{ upTo: 1_800_000, monthlyPrice: 200, planName: "Startup" },
		],
	},
	{
		id: "azure-maps",
		provider: "Azure Maps",
		product: "Search",
		category: "geocoding",
		storageBadge: "No storage",
		comparePath: "/compare/azure-maps",
		note: "5,000 free/month, then contact sales; no persistent storage",
		sourceURL: "https://azure.microsoft.com/en-us/pricing/details/azure-maps/",
		retrievedOn: "2026-10-21",
		freePerMonth: 5000,
		bands: null,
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

	if (!rate.bands) return null

	let total = 0
	let lower = 0

	for (const band of rate.bands) {
		const billedFrom = Math.max(lower, rate.freePerMonth)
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
