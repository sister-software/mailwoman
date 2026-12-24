// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared chart datasets and logarithmic memory-scale helpers for comparison and homepage visuals.
 */

/**
 * CSS token for generic competitor chart series.
 */
export const COMPETITOR_COLOR = "var(--mw-chart-competitor)"

/**
 * CSS token for Mailwoman chart series.
 */
export const MAILWOMAN_COLOR = "var(--mw-chart-mailwoman)"

/**
 * CSS token for Nominatim chart series.
 */
export const NOMINATIM_COLOR = "var(--mw-chart-nominatim)"

/**
 * CSS token for Pelias chart series.
 */
export const PELIAS_COLOR = "var(--mw-chart-pelias)"

/**
 * CSS token for Photon chart series.
 */
export const PHOTON_COLOR = "var(--mw-chart-photon)"

export interface MemoryPlatformRow {
	readonly id: string
	readonly label: string
	readonly sizeLabel: string
	readonly memoryMB: number
	readonly platforms: readonly string[]
	readonly color: string
	readonly isMailwoman?: boolean
}

const MEMORY_SCALE_MIN_MB = 10
const MEMORY_SCALE_MAX_MB = 131_072
const SERVERLESS_CEILING_MB = 1024

export function logScalePercent(memoryMB: number): number {
	const clamped = Math.max(MEMORY_SCALE_MIN_MB, Math.min(MEMORY_SCALE_MAX_MB, memoryMB))
	const denom = Math.log10(MEMORY_SCALE_MAX_MB / MEMORY_SCALE_MIN_MB)

	return (Math.log10(clamped / MEMORY_SCALE_MIN_MB) / denom) * 100
}

/**
 * Horizontal percentage position of the 1 GB serverless ceiling on the logarithmic memory scale.
 */
export const SERVERLESS_CEILING_PCT = logScalePercent(SERVERLESS_CEILING_MB)

/**
 * Memory footprint and target runtime rows displayed in the homepage and self-hosted RAM chart.
 */
export const MEMORY_PLATFORM_ROWS: readonly MemoryPlatformRow[] = [
	{
		id: "mailwoman-parser",
		label: "Mailwoman parser",
		sizeLabel: "22 MB",
		memoryMB: 22,
		platforms: ["Browser tab", "Mobile device", "Cloudflare Worker"],
		color: MAILWOMAN_COLOR,
		isMailwoman: true,
	},
	{
		id: "mailwoman-planet",
		label: "Mailwoman full planet",
		sizeLabel: "0.8 GB",
		memoryMB: 819,
		platforms: ["AWS Lambda", "Firebase Cloud Functions", "$6–$24/mo container"],
		color: MAILWOMAN_COLOR,
		isMailwoman: true,
	},
	{
		id: "photon",
		label: "Photon",
		sizeLabel: "2.8 GB",
		memoryMB: 2867,
		platforms: ["Small VPS (JVM + OpenSearch)"],
		color: PHOTON_COLOR,
	},
	{
		id: "pelias",
		label: "Pelias",
		sizeLabel: "75 GB",
		memoryMB: 77_107,
		platforms: ["Dedicated server (6 containers + Elasticsearch)"],
		color: PELIAS_COLOR,
	},
	{
		id: "nominatim",
		label: "Nominatim",
		sizeLabel: "128 GB+",
		memoryMB: 131_072,
		platforms: ["Dedicated server (PostgreSQL + 1 TB NVMe)"],
		color: NOMINATIM_COLOR,
	},
]

export interface HostingRequirementRow {
	requirement: string
	detail: string
	nominatim: string
	pelias: string
	photon: string
	mailwoman: string
	highlightMailwoman?: boolean
}

/**
 * Hardware, setup, and runtime comparison rows across Nominatim, Pelias, Photon, and Mailwoman.
 */
export const HOSTING_REQUIREMENTS: readonly HostingRequirementRow[] = [
	{
		requirement: "Full-planet RAM",
		detail: "Warm memory for worldwide geocoding",
		nominatim: "128 GB+",
		pelias: "75 GB",
		photon: "2.8 GB",
		mailwoman: "< 1 GB",
		highlightMailwoman: true,
	},
	{
		requirement: "Typical cloud host",
		detail: "Monthly compute for one planet node",
		nominatim: "$500–$1,000+/mo",
		pelias: "$400–$800/mo",
		photon: "$24–$48/mo",
		mailwoman: "$6–$24/mo",
		highlightMailwoman: true,
	},
	{
		requirement: "Runtime architecture",
		detail: "Processes and storage engine to operate",
		nominatim: "PostgreSQL + 1 TB+ NVMe",
		pelias: "6 containers + Elasticsearch",
		photon: "Single JVM + OpenSearch",
		mailwoman: "1 Node.js process + read-only SQLite",
	},
	{
		requirement: "Initial planet setup",
		detail: "Index build work after downloading data",
		nominatim: "24–72+ hours import",
		pelias: "18–48+ hours import",
		photon: "Prebuilt index download",
		mailwoman: "0 min build (prebuilt SQLite)",
	},
	{
		requirement: "Browser-tab parsing",
		detail: "Client-side address parsing without a server",
		nominatim: "Not supported",
		pelias: "Not supported",
		photon: "Not supported",
		mailwoman: "Supported (22 MB WebAssembly)",
		highlightMailwoman: true,
	},
]

export interface AccuracyScenarioCard {
	title: string
	description: string
	scores: readonly { engine: string; value: number; color: string; isMailwoman?: boolean }[]
}

/**
 * Measured accuracy scores across four real-world query categories for self-hosted geocoders.
 */
export const ALL_ENGINES_SCENARIOS: readonly AccuracyScenarioCard[] = [
	{
		title: "Standard street addresses",
		description: "Complete postal addresses resolved against national registers and OpenStreetMap.",
		scores: [
			{ engine: "Nominatim", value: 62, color: NOMINATIM_COLOR },
			{ engine: "Pelias", value: 72, color: PELIAS_COLOR },
			{ engine: "Photon", value: 69, color: PHOTON_COLOR },
			{ engine: "Mailwoman", value: 97, color: MAILWOMAN_COLOR, isMailwoman: true },
		],
	},
	{
		title: "Business name before street",
		description: "Storefront or organization name pasted ahead of the street line.",
		scores: [
			{ engine: "Nominatim", value: 0, color: NOMINATIM_COLOR },
			{ engine: "Pelias", value: 49, color: PELIAS_COLOR },
			{ engine: "Photon", value: 26, color: PHOTON_COLOR },
			{ engine: "Mailwoman", value: 94, color: MAILWOMAN_COLOR, isMailwoman: true },
		],
	},
	{
		title: "Apartments and unit numbers",
		description: "Multi-unit and suite addresses matched without losing building precision.",
		scores: [
			{ engine: "Nominatim", value: 0, color: NOMINATIM_COLOR },
			{ engine: "Pelias", value: 65, color: PELIAS_COLOR },
			{ engine: "Photon", value: 58, color: PHOTON_COLOR },
			{ engine: "Mailwoman", value: 90, color: MAILWOMAN_COLOR, isMailwoman: true },
		],
	},
	{
		title: "Non-address input abstention",
		description: "Delivery notes and free text correctly rejected instead of returning a false coordinate.",
		scores: [
			{ engine: "Nominatim", value: 60, color: NOMINATIM_COLOR },
			{ engine: "Pelias", value: 30, color: PELIAS_COLOR },
			{ engine: "Photon", value: 42, color: PHOTON_COLOR },
			{ engine: "Mailwoman", value: 92, color: MAILWOMAN_COLOR, isMailwoman: true },
		],
	},
]
