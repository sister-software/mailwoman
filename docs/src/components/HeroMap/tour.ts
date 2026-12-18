// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Representative rooftop-tier examples rendered on the homepage hero map and showcase card.
 */
export const TourStops = [
	{
		landmark: "Empire State Building",
		query: "350 5th Ave, New York, NY 10118",
		lang: "en",
		coordinates: [-73.9857, 40.7484],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
	},
	{
		landmark: "Notre-Dame de Paris",
		query: "6 Parvis Notre-Dame - Place Jean-Paul II, 75004 Paris",
		lang: "fr",
		coordinates: [2.3499, 48.853],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
	},
	{
		landmark: "Sagrada Família",
		query: "Carrer de Mallorca, 401, 08013 Barcelona",
		lang: "es",
		coordinates: [2.1744, 41.4036],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
	},
	{
		landmark: "Shibuya",
		query: "〒150-0043 東京都渋谷区道玄坂1丁目",
		lang: "ja",
		coordinates: [139.7005, 35.6584],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
	},
	{
		landmark: "Brandenburger Tor",
		query: "Pariser Platz, 10117 Berlin",
		lang: "de",
		coordinates: [13.3777, 52.5163],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
	},
	{
		landmark: "Buckingham Palace",
		query: "Buckingham Palace, London SW1A 1AA",
		lang: "en",
		coordinates: [-0.1419, 51.5014],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
	},
	{
		landmark: "Space Needle",
		query: "400 Broad St, Seattle, WA 98109",
		lang: "en",
		coordinates: [-122.3493, 47.6205],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
	},
] as const

export type TourStop = (typeof TourStops)[number]

/**
 * Picks the first tour stop matching the active site locale.
 *
 * Falls back to index `0` when no stop declares that language.
 */
export function initialTourStopIndex(locale: string): number {
	const primary = locale.toLowerCase().split("-")[0]
	const index = TourStops.findIndex((stop) => stop.lang === primary)

	return index === -1 ? 0 : index
}
