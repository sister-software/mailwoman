// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Wikidata and Wikipedia place summary aggregation for `GET /v1/place-summary`.
 *
 *   Fetches compact structured facts from Wikidata (population, area, elevation, website)
 *   and the lead summary and thumbnail from Wikipedia's REST API, returning a small normalized
 *   JSON payload suitable for edge caching in Cloudflare's Cache API and Earth's service worker.
 */

import type { PlaceSummaryResponse } from "@mailwoman/resolver-wof-wasm/remote/place-info"

/**
 * Descriptive User-Agent requested by Wikimedia's API etiquette policy.
 */
const WIKIMEDIA_USER_AGENT = "MailwomanEarth/1.0 (https://earth.mailwoman.post)"

const QID_PATTERN = /^Q\d{1,12}$/u
const TITLE_MAX_LENGTH = 160
const EXTRACT_MAX_LENGTH = 420

interface WikidataClaim {
	rank?: string
	mainsnak?: {
		datavalue?: {
			type?: string
			value?: unknown
		}
	}
}

interface WikidataEntity {
	labels?: { en?: { value?: string } }
	descriptions?: { en?: { value?: string } }
	sitelinks?: { enwiki?: { title?: string } }
	claims?: Record<string, WikidataClaim[]>
}

interface WikipediaSummaryPayload {
	title?: string
	description?: string
	extract?: string
	wikibase_item?: string
	thumbnail?: { source?: string }
	content_urls?: { desktop?: { page?: string } }
}

const SQUARE_KILOMETER_QID = "http://www.wikidata.org/entity/Q712226"
const SQUARE_METER_QID = "http://www.wikidata.org/entity/Q25343"
const HECTARE_QID = "http://www.wikidata.org/entity/Q35852"
const SQUARE_MILE_QID = "http://www.wikidata.org/entity/Q232291"
const ACRE_QID = "http://www.wikidata.org/entity/Q81292"

const METER_QID = "http://www.wikidata.org/entity/Q11573"
const FOOT_QID = "http://www.wikidata.org/entity/Q3710"
const KILOMETER_QID = "http://www.wikidata.org/entity/Q828224"

const SQ_MILE_TO_SQ_KM = 2.589988110336
const ACRE_TO_SQ_KM = 0.0040468564224
const FOOT_TO_METER = 0.3048

function preferredClaim(claims: readonly WikidataClaim[] | undefined): WikidataClaim | null {
	if (!claims?.length) return null

	return (
		claims.find((claim) => claim.rank === "preferred") ?? claims.find((claim) => claim.rank !== "deprecated") ?? null
	)
}

function numericClaim(claims: readonly WikidataClaim[] | undefined): { amount: number; unit: string | null } | null {
	const claim = preferredClaim(claims)
	const value = claim?.mainsnak?.datavalue?.value

	if (!value || typeof value !== "object") return null

	const record = value as { amount?: unknown; unit?: unknown }
	const amount = typeof record.amount === "string" ? Number(record.amount) : Number.NaN

	if (!Number.isFinite(amount)) return null

	return { amount, unit: typeof record.unit === "string" ? record.unit : null }
}

function areaKm2Claim(claims: readonly WikidataClaim[] | undefined): number | null {
	const reading = numericClaim(claims)

	if (!reading || reading.amount <= 0) return null

	if (reading.unit === SQUARE_KILOMETER_QID) return Math.round(reading.amount * 100) / 100

	if (reading.unit === SQUARE_METER_QID) return Math.round((reading.amount / 1_000_000) * 100) / 100

	if (reading.unit === HECTARE_QID) return Math.round((reading.amount / 100) * 100) / 100

	if (reading.unit === SQUARE_MILE_QID) return Math.round(reading.amount * SQ_MILE_TO_SQ_KM * 100) / 100

	if (reading.unit === ACRE_QID) return Math.round(reading.amount * ACRE_TO_SQ_KM * 100) / 100

	return null
}

function elevationMClaim(claims: readonly WikidataClaim[] | undefined): number | null {
	const reading = numericClaim(claims)

	if (!reading) return null

	if (reading.unit === METER_QID) return Math.round(reading.amount)

	if (reading.unit === FOOT_QID) return Math.round(reading.amount * FOOT_TO_METER)

	if (reading.unit === KILOMETER_QID) return Math.round(reading.amount * 1000)

	return null
}

function websiteClaim(claims: readonly WikidataClaim[] | undefined): string | null {
	const claim = preferredClaim(claims)
	const raw = claim?.mainsnak?.datavalue?.value

	if (typeof raw !== "string") return null

	try {
		const parsed = new URL(raw)

		return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null
	} catch {
		return null
	}
}

function safeHTTPURL(raw: string | undefined): string | null {
	if (!raw) return null

	try {
		const parsed = new URL(raw)

		return parsed.protocol === "https:" ? parsed.href : null
	} catch {
		return null
	}
}

function clipText(text: string | undefined, limit: number): string | null {
	const trimmed = text?.trim()

	if (!trimmed) return null

	if (trimmed.length <= limit) return trimmed

	const slice = trimmed.slice(0, limit)
	const boundary = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf(" "))

	return `${(boundary > limit * 0.6 ? slice.slice(0, boundary) : slice).trimEnd()}…`
}

/**
 * Validates and normalizes a Wikidata QID parameter (`Q` followed by 1–12 digits).
 */
export function parseQID(raw: string | null): string | null {
	const trimmed = raw?.trim() ?? ""

	return QID_PATTERN.test(trimmed) ? trimmed : null
}

/**
 * Validates and trims a Wikipedia title query parameter.
 */
export function parseSummaryTitle(raw: string | null): string | null {
	const trimmed = raw?.trim() ?? ""

	return trimmed.length && trimmed.length <= TITLE_MAX_LENGTH ? trimmed : null
}

/**
 * Fetches a normalized place summary from Wikidata and Wikipedia REST APIs.
 *
 * Returns `null` when neither upstream source has a matching article or entity.
 */
export async function fetchPlaceSummary(
	query: { qid: string | null; title: string | null },
	fetchFn: typeof fetch = fetch
): Promise<PlaceSummaryResponse | null> {
	const headers = { Accept: "application/json", "User-Agent": WIKIMEDIA_USER_AGENT }
	let entity: WikidataEntity | null = null
	let qid = query.qid
	let wikiTitle = query.title

	if (qid) {
		const wdURL =
			`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(qid)}` +
			"&props=labels|descriptions|claims|sitelinks&languages=en&sitefilter=enwiki&format=json"

		const wdResponse = await fetchFn(wdURL, { headers })

		if (wdResponse.ok) {
			const payload = (await wdResponse.json()) as { entities?: Record<string, WikidataEntity> }

			entity = payload.entities?.[qid] ?? null
			wikiTitle = entity?.sitelinks?.enwiki?.title ?? wikiTitle ?? entity?.labels?.en?.value ?? null
		}
	}

	let summary: WikipediaSummaryPayload | null = null

	if (wikiTitle) {
		const normalizedTitle = wikiTitle.replaceAll(" ", "_")
		const wpURL = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(normalizedTitle)}`
		const wpResponse = await fetchFn(wpURL, { headers })

		if (wpResponse.ok) {
			summary = (await wpResponse.json()) as WikipediaSummaryPayload
		}
	}

	// When the caller passed only a title and Wikipedia links a QID, read structured facts once.
	if (!entity && summary?.wikibase_item && QID_PATTERN.test(summary.wikibase_item)) {
		qid = summary.wikibase_item

		const wdURL =
			`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(qid)}` +
			"&props=labels|descriptions|claims&languages=en&format=json"

		const wdResponse = await fetchFn(wdURL, { headers })

		if (wdResponse.ok) {
			const payload = (await wdResponse.json()) as { entities?: Record<string, WikidataEntity> }

			entity = payload.entities?.[qid] ?? null
		}
	}

	const title = summary?.title?.trim() ?? entity?.labels?.en?.value?.trim() ?? null

	if (!title) return null

	const population = numericClaim(entity?.claims?.P1082)

	return {
		qid,
		title,
		description: summary?.description?.trim() ?? entity?.descriptions?.en?.value?.trim() ?? null,
		extract: clipText(summary?.extract, EXTRACT_MAX_LENGTH),
		thumbnailURL: safeHTTPURL(summary?.thumbnail?.source),
		wikipediaURL: safeHTTPURL(summary?.content_urls?.desktop?.page),
		facts: {
			population: population && population.amount >= 0 ? Math.round(population.amount) : null,
			areaKm2: areaKm2Claim(entity?.claims?.P2046),
			elevationM: elevationMClaim(entity?.claims?.P2044),
			website: websiteClaim(entity?.claims?.P856),
		},
		attribution: summary ? "Wikipedia & Wikidata contributors" : "Wikidata contributors",
		license: summary ? "CC BY-SA 4.0 / CC0-1.0" : "CC0-1.0",
	}
}
