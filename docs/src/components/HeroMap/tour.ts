// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Representative rooftop-tier examples rendered on the homepage hero map and showcase card.
 *
 * Each stop stores its country overview camera and the precomputed spans from the published parser.
 * Precomputed spans let the homepage show parsing and geocoding without downloading model weights.
 */
export const TourStops = [
	{
		landmark: "Empire State Building",
		country: "United States",
		countryCenter: [-96, 39] as const,
		countryZoom: 3.4,
		query: "350 5th Ave, New York, NY 10118",
		lang: "en",
		coordinates: [-73.9857, 40.7484] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
		spans: [
			{ tag: "house_number", start: 0, end: 3, confidence: 0.96 },
			{ tag: "street", start: 4, end: 7, confidence: 0.97 },
			{ tag: "street_suffix", start: 8, end: 11, confidence: 0.96 },
			{ tag: "locality", start: 13, end: 21, confidence: 0.97 },
			{ tag: "region", start: 23, end: 25, confidence: 0.96 },
			{ tag: "postcode", start: 26, end: 31, confidence: 0.96 },
		],
	},
	{
		landmark: "Notre-Dame de Paris",
		country: "France",
		countryCenter: [2.2, 46.6] as const,
		countryZoom: 5,
		query: "6 Parvis Notre-Dame - Place Jean-Paul II, 75004 Paris",
		lang: "fr",
		coordinates: [2.3499, 48.853] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
		spans: [
			{ tag: "house_number", start: 0, end: 1, confidence: 0.96 },
			{ tag: "street_prefix", start: 2, end: 8, confidence: 0.96 },
			{ tag: "street", start: 9, end: 37, confidence: 0.97 },
			{ tag: "street_suffix", start: 38, end: 40, confidence: 0.97 },
			{ tag: "postcode", start: 42, end: 47, confidence: 0.96 },
			{ tag: "locality", start: 48, end: 53, confidence: 0.97 },
		],
	},
	{
		landmark: "Sagrada Família",
		country: "Spain",
		countryCenter: [-3.7, 40.2] as const,
		countryZoom: 5,
		query: "Carrer de Mallorca, 401, 08013 Barcelona",
		lang: "es",
		coordinates: [2.1744, 41.4036] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
		spans: [
			{ tag: "street", start: 0, end: 18, confidence: 0.97 },
			{ tag: "house_number", start: 20, end: 23, confidence: 0.96 },
			{ tag: "postcode", start: 25, end: 30, confidence: 0.96 },
			{ tag: "locality", start: 31, end: 40, confidence: 0.94 },
		],
	},
	{
		landmark: "Shibuya",
		country: "Japan",
		countryCenter: [138.2, 36.2] as const,
		countryZoom: 4.8,
		query: "〒150-0043 東京都渋谷区道玄坂1丁目",
		lang: "ja",
		coordinates: [139.7005, 35.6584] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
		spans: [
			{ tag: "postcode", start: 1, end: 9, confidence: 0.96 },
			{ tag: "prefecture", start: 10, end: 13, confidence: 0.96 },
			{ tag: "municipality", start: 13, end: 16, confidence: 0.96 },
			{ tag: "district", start: 16, end: 19, confidence: 0.96 },
			{ tag: "block", start: 19, end: 22, confidence: 0.94 },
		],
	},
	{
		landmark: "Brandenburger Tor",
		country: "Germany",
		countryCenter: [10.4, 51.2] as const,
		countryZoom: 5.2,
		query: "Pariser Platz, 10117 Berlin",
		lang: "de",
		coordinates: [13.3777, 52.5163] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
		spans: [
			{ tag: "street", start: 0, end: 13, confidence: 0.97 },
			{ tag: "postcode", start: 15, end: 20, confidence: 0.96 },
			{ tag: "locality", start: 21, end: 27, confidence: 0.97 },
		],
	},
	{
		landmark: "Colosseo",
		country: "Italy",
		countryCenter: [12.6, 42.5] as const,
		countryZoom: 5,
		query: "Piazza del Colosseo, 1, 00184 Roma RM",
		lang: "it",
		coordinates: [12.4922, 41.8902] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
		spans: [
			{ tag: "street", start: 0, end: 19, confidence: 0.97 },
			{ tag: "house_number", start: 21, end: 22, confidence: 0.97 },
			{ tag: "postcode", start: 24, end: 29, confidence: 0.96 },
			{ tag: "locality", start: 30, end: 37, confidence: 0.96 },
		],
	},
	{
		landmark: "MASP",
		country: "Brazil",
		countryCenter: [-52, -14.2] as const,
		countryZoom: 3.4,
		query: "Av. Paulista, 1578 - Bela Vista, São Paulo - SP, 01310-200",
		lang: "pt-BR",
		coordinates: [-46.6559, -23.5614] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
		spans: [
			{ tag: "street", start: 0, end: 12, confidence: 0.97 },
			{ tag: "house_number", start: 14, end: 18, confidence: 0.96 },
			{ tag: "street", start: 21, end: 25, confidence: 0.01 },
			{ tag: "street_suffix", start: 26, end: 31, confidence: 0.93 },
			{ tag: "locality", start: 33, end: 42, confidence: 0.97 },
			{ tag: "region", start: 45, end: 47, confidence: 0.97 },
			{ tag: "postcode", start: 49, end: 58, confidence: 0.96 },
		],
	},
	{
		landmark: "مكتبة الإسكندرية",
		country: "Egypt",
		countryCenter: [30.8, 26.8] as const,
		countryZoom: 5,
		query: "طريق الجيش، الأزاريطة والشاطبي، الإسكندرية 21526",
		lang: "ar",
		coordinates: [29.9092, 31.2089] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
		spans: [
			{ tag: "street", start: 0, end: 21, confidence: 0.96 },
			{ tag: "dependent_locality", start: 22, end: 30, confidence: 0.74 },
			{ tag: "region", start: 32, end: 42, confidence: 0.76 },
			{ tag: "postcode", start: 43, end: 48, confidence: 0.96 },
		],
	},
	{
		landmark: "上海中心大厦",
		country: "China",
		countryCenter: [104.2, 35.8] as const,
		countryZoom: 3.5,
		query: "上海市浦东新区银城中路501号",
		lang: "zh-Hans",
		coordinates: [121.5057, 31.2335] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
		spans: [
			{ tag: "region", start: 0, end: 3, confidence: 0.95 },
			{ tag: "subregion", start: 3, end: 7, confidence: 0.91 },
			{ tag: "street", start: 7, end: 14, confidence: 0.91 },
			{ tag: "house_number", start: 14, end: 15, confidence: 0.05 },
		],
	},
	{
		landmark: "台北101",
		country: "Taiwan",
		countryCenter: [121, 23.7] as const,
		countryZoom: 6.5,
		query: "110 台北市信義區信義路五段7號",
		lang: "zh-Hant",
		coordinates: [121.5645, 25.0339] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
		spans: [
			{ tag: "house_number", start: 0, end: 3, confidence: 0.52 },
			{ tag: "region", start: 4, end: 7, confidence: 0.95 },
			{ tag: "subregion", start: 7, end: 10, confidence: 0.93 },
			{ tag: "street", start: 10, end: 15, confidence: 0.97 },
			{ tag: "house_number", start: 15, end: 17, confidence: 0.96 },
		],
	},
	{
		landmark: "경복궁",
		country: "South Korea",
		countryCenter: [127.8, 36.4] as const,
		countryZoom: 6,
		query: "서울특별시 종로구 사직로 161",
		lang: "ko",
		coordinates: [126.977, 37.5796] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
		spans: [
			{ tag: "region", start: 0, end: 5, confidence: 0.95 },
			{ tag: "subregion", start: 6, end: 9, confidence: 0.94 },
			{ tag: "street", start: 10, end: 13, confidence: 0.97 },
			{ tag: "house_number", start: 14, end: 17, confidence: 0.96 },
		],
	},
	{
		landmark: "Buckingham Palace",
		country: "United Kingdom",
		countryCenter: [-2.8, 54.4] as const,
		countryZoom: 5,
		query: "Buckingham Palace, London SW1A 1AA",
		lang: "en",
		coordinates: [-0.1419, 51.5014] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
		spans: [
			{ tag: "street", start: 0, end: 17, confidence: 0.62 },
			{ tag: "locality", start: 19, end: 25, confidence: 0.97 },
			{ tag: "postcode", start: 26, end: 34, confidence: 0.96 },
		],
	},
	{
		landmark: "Space Needle",
		country: "United States",
		countryCenter: [-98.5, 39.8] as const,
		countryZoom: 3.4,
		query: "400 Broad St, Seattle, WA 98109",
		lang: "en",
		coordinates: [-122.3493, 47.6205] as const,
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-14",
		spans: [
			{ tag: "house_number", start: 0, end: 3, confidence: 0.96 },
			{ tag: "street", start: 4, end: 9, confidence: 0.97 },
			{ tag: "street_suffix", start: 10, end: 12, confidence: 0.96 },
			{ tag: "locality", start: 14, end: 21, confidence: 0.97 },
			{ tag: "region", start: 23, end: 25, confidence: 0.96 },
			{ tag: "postcode", start: 26, end: 31, confidence: 0.96 },
		],
	},
] as const

export type TourStop = (typeof TourStops)[number]

export type TourSpan = TourStop["spans"][number]

/**
 * Picks the first tour stop matching the active site locale.
 *
 * Checks exact normalized BCP 47 tags (`zh-Hans`, `zh-Hant`, `pt-BR`) before primary language subtags.
 * Falls back to index `0` when no stop declares that language.
 */
export function initialTourStopIndex(locale: string): number {
	const normalized = locale.trim().toLowerCase()
	const exact = TourStops.findIndex((stop) => stop.lang.toLowerCase() === normalized)

	if (exact !== -1) return exact

	const primary = normalized.split("-")[0]
	const index = TourStops.findIndex((stop) => stop.lang.toLowerCase().split("-")[0] === primary)

	return index === -1 ? 0 : index
}
