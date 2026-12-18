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
		landmark: "Colosseo",
		query: "Piazza del Colosseo, 1, 00184 Roma RM",
		lang: "it",
		coordinates: [12.4922, 41.8902],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
	},
	{
		landmark: "MASP",
		query: "Av. Paulista, 1578 - Bela Vista, São Paulo - SP, 01310-200",
		lang: "pt-BR",
		coordinates: [-46.6559, -23.5614],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
	},
	{
		landmark: "مكتبة الإسكندرية",
		query: "طريق الجيش، الأزاريطة والشاطبي، الإسكندرية 21526",
		lang: "ar",
		coordinates: [29.9092, 31.2089],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
	},
	{
		landmark: "上海中心大厦",
		query: "上海市浦东新区银城中路501号",
		lang: "zh-Hans",
		coordinates: [121.5057, 31.2335],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
	},
	{
		landmark: "台北101",
		query: "110 台北市信義區信義路五段7號",
		lang: "zh-Hant",
		coordinates: [121.5645, 25.0339],
		tier: "address point, ≤10 m",
		zoom: 16,
		recordedOn: "2026-12-18",
	},
	{
		landmark: "경복궁",
		query: "서울특별시 종로구 사직로 161",
		lang: "ko",
		coordinates: [126.977, 37.5796],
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
