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

export interface ProviderRate {
	/**
	 * Stable identifier used to filter or highlight a single provider on a comparison page.
	 */
	id: string
	provider: string
	product: string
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
		id: "amazon-location-stored",
		provider: "Amazon Location Service",
		product: "Places Geocode, Stored",
		note: "Result storage permitted",
		sourceURL: "https://aws.amazon.com/location/pricing/",
		retrievedOn: "2026-10-21",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 4 }],
	},
	{
		id: "tomtom",
		provider: "TomTom",
		product: "Search & Geocoding API",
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
		note: "Results may not be stored",
		sourceURL: "https://aws.amazon.com/location/pricing/",
		retrievedOn: "2026-10-21",
		freePerMonth: 0,
		bands: [{ upTo: Infinity, perThousand: 0.5 }],
	},
	{
		id: "geocode-earth",
		provider: "Geocode Earth",
		product: "Hosted Pelias",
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
		id: "locationiq",
		provider: "LocationIQ",
		product: "Hosted Nominatim",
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
