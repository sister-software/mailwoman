// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The tour shows the addresses and coordinates from Earth's recorded responses.
 */
export const TourStops = [
	{
		landmark: "Empire State Building",
		query: "350 5th Ave, New York, NY 10118",
		lang: "en",
		coordinates: [-73.985, 40.7478],
		tier: "interpolated address, ±64 m",
		zoom: 15.5,
		recordedOn: "2026-10-22",
	},
	{
		landmark: "Buckingham Palace",
		query: "Buckingham Palace, London SW1A 1AA",
		lang: "en",
		coordinates: [-0.1416, 51.501],
		tier: "postcode",
		zoom: 15,
		recordedOn: "2026-10-22",
	},
	{
		landmark: "Notre-Dame de Paris",
		query: "6 Parvis Notre-Dame - Place Jean-Paul II, 75004 Paris",
		lang: "fr",
		coordinates: [2.3428, 48.8587],
		tier: "city",
		zoom: 12.5,
		recordedOn: "2026-10-22",
	},
	{
		landmark: "Sagrada Família",
		query: "Carrer de Mallorca, 401, 08013 Barcelona",
		lang: "es",
		coordinates: [2.1531, 41.4036],
		tier: "city",
		zoom: 12.5,
		recordedOn: "2026-10-22",
	},
	{
		landmark: "Shibuya",
		query: "〒150-0043 東京都渋谷区道玄坂1丁目",
		lang: "ja",
		coordinates: [139.7021, 35.6586],
		tier: "borough",
		zoom: 13,
		recordedOn: "2026-10-24",
	},
	{
		landmark: "Space Needle",
		query: "400 Broad St, Seattle, WA 98109",
		lang: "en",
		coordinates: [-122.3493, 47.6205],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-10-22",
	},
] as const

export type TourStop = (typeof TourStops)[number]
