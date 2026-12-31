// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   OpenStreetMap extraction safeguards and attribution helpers for HTTP API surfaces.
 *
 *   These controls activate whenever a geocode result comes directly from an `openstreetmap:`
 *   layer or includes an `openstreetmap:` endpoint in its `corroboration` record.
 *   Results served exclusively from non-OSM tiers skip rate limiting,
 *   enumeration tracking, and OSM attribution headers.
 */

import {
	type FieldCorrection,
	type GeocodeResult,
	isOpenStreetMapSource,
	OPENSTREETMAP_CREDIT,
} from "@mailwoman/core/geocode"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { LicenseObligation, summarizeLicense } from "@mailwoman/license/obligations"
import { ConsoleLogger } from "@mailwoman/logger"
import type { Context } from "hono"
import { z } from "zod"

import { readAuthenticatedRequestCredential } from "#admission"

/**
 * Response header naming the third-party data credit required when a response uses a credited source.
 */
export const OSM_ATTRIBUTION_HEADER = "X-Data-Attribution"

/**
 * Response header reporting the OpenStreetMap planet release date when OpenStreetMap data contributed.
 */
export const OSM_RELEASE_HEADER = "X-OSM-Release"

/**
 * RFC 8288 link header pointing callers to OpenStreetMap's copyright and license page.
 */
export const OSM_LINK_HEADER = '<https://www.openstreetmap.org/copyright>; rel="copyright"'

/**
 * Response header reporting the client's remaining short-window OpenStreetMap budget.
 */
export const OSM_RATE_LIMIT_REMAINING_HEADER = "X-OSM-RateLimit-Remaining"

/**
 * Response header reporting the client's remaining daily OpenStreetMap quota.
 */
export const OSM_QUOTA_REMAINING_HEADER = "X-OSM-Quota-Remaining"

/**
 * Row-level error message returned when `POST /batch` excludes an OpenStreetMap rooftop row.
 */
export const OSM_BATCH_EXCLUDED_ERROR = "openstreetmap tier is excluded from batch endpoints"

/**
 * Structured third-party attribution metadata attached when a geocode response uses a credited source.
 */
export const DataAttributionSchema = z
	.object({
		credit: z.string(),
		license: z.string(),
		url: z.string(),
		notice: z.string(),
	})
	.meta({
		id: "DataAttribution",
		description: "Attribution required when a result comes from or is corroborated by a credited data source.",
	})

export type DataAttribution = z.infer<typeof DataAttributionSchema>

/**
 * Attribution record attached to every geocode result served from or corroborated by OpenStreetMap.
 */
export const OPENSTREETMAP_ATTRIBUTION: DataAttribution = {
	credit: "© OpenStreetMap contributors",
	license: "ODbL-1.0",
	url: "https://www.openstreetmap.org/copyright",
	notice: OPENSTREETMAP_CREDIT,
}

/**
 * Minimal provenance fields inspected to decide whether a result uses OpenStreetMap data.
 */
export type OSMSourceBearingResult = Readonly<
	Partial<
		Pick<
			GeocodeResult,
			"coordinate_source" | "corroboration" | "entity" | "countryCode" | "house_number" | "street" | "components"
		>
	> & {
		corrections?: readonly FieldCorrection[] | null
		standardized?: {
			corrections?: readonly FieldCorrection[] | null
			record_source?: {
				source?: string | null
				license?: string | null
				obligations?: readonly string[] | null
			} | null
			suggestions?: ReadonlyArray<{ source?: string | null }> | null
		} | null
	}
>

function provenanceEntryUsesOSMOrShareAlike(
	entry:
		| {
				source?: string | null
				license?: string | null
				obligations?: readonly string[] | null
		  }
		| null
		| undefined
): boolean {
	if (!entry) return false

	if (isOpenStreetMapSource(entry.source)) return true

	if (entry.obligations?.includes(LicenseObligation.ShareAlike)) return true

	if (
		typeof entry.license === "string" &&
		entry.license.trim().length &&
		summarizeLicense(entry.license).obligations.includes(LicenseObligation.ShareAlike)
	) {
		return true
	}

	return false
}

/**
 * Whether the primary coordinate of `result` comes from an `openstreetmap:` source.
 */
export function resultHasPrimaryOSMSource(result: OSMSourceBearingResult | null | undefined): boolean {
	if (!result) return false

	return (
		isOpenStreetMapSource(result.coordinate_source?.source) ||
		isOpenStreetMapSource(result.corroboration?.primary.source?.source)
	)
}

/**
 * Whether the secondary corroborating endpoint of `result` comes from an `openstreetmap:` source.
 */
export function resultHasSecondaryOSMSource(result: OSMSourceBearingResult | null | undefined): boolean {
	if (!result) return false

	return isOpenStreetMapSource(result.corroboration?.secondary?.source?.source)
}

/**
 * Whether `result.entity` comes from an OpenStreetMap or share-alike source.
 */
export function resultHasEntityOSMSource(result: OSMSourceBearingResult | null | undefined): boolean {
	if (!result) return false

	return provenanceEntryUsesOSMOrShareAlike(result.entity)
}

/**
 * Whether any field correction in `result.corrections` or `result.standardized`
 * comes from an OpenStreetMap or share-alike source.
 */
export function resultHasCorrectionOSMSource(result: OSMSourceBearingResult | null | undefined): boolean {
	if (!result) return false

	if (result.corrections?.some((entry) => provenanceEntryUsesOSMOrShareAlike(entry))) {
		return true
	}

	if (result.standardized?.corrections?.some((entry) => provenanceEntryUsesOSMOrShareAlike(entry))) {
		return true
	}

	if (result.standardized?.suggestions?.some((entry) => provenanceEntryUsesOSMOrShareAlike(entry))) {
		return true
	}

	return provenanceEntryUsesOSMOrShareAlike(result.standardized?.record_source)
}

/**
 * Whether `result` uses OpenStreetMap or share-alike data in its primary coordinate,
 * corroboration record, matched entity, or field corrections.
 */
export function resultUsesOSMSource(result: OSMSourceBearingResult | null | undefined): boolean {
	return (
		resultHasPrimaryOSMSource(result) ||
		resultHasSecondaryOSMSource(result) ||
		resultHasEntityOSMSource(result) ||
		resultHasCorrectionOSMSource(result)
	)
}

/**
 * Returns the OpenStreetMap release tag recorded on `result`, or `null` when absent.
 */
export function resultOSMRelease(result: OSMSourceBearingResult | null | undefined): string | null {
	if (!result) return null

	if (isOpenStreetMapSource(result.coordinate_source?.source) && result.coordinate_source?.release) {
		return result.coordinate_source.release
	}

	if (
		isOpenStreetMapSource(result.corroboration?.primary.source?.source) &&
		result.corroboration?.primary.source?.release
	) {
		return result.corroboration.primary.source.release
	}

	if (
		isOpenStreetMapSource(result.corroboration?.secondary?.source?.source) &&
		result.corroboration?.secondary?.source?.release
	) {
		return result.corroboration.secondary.source.release
	}

	return null
}

/**
 * Attach OpenStreetMap attribution headers to a Hono response without overwriting existing `Link` headers.
 */
export function attachOSMAttributionHeaders(c: Context, osmRelease?: string | null): void {
	c.header(OSM_ATTRIBUTION_HEADER, OPENSTREETMAP_CREDIT)
	c.header("Link", OSM_LINK_HEADER, { append: true })

	if (osmRelease) {
		c.header(OSM_RELEASE_HEADER, osmRelease)
	}
}

/**
 * Pure-JS 64-bit FNV-1a hex digest used to fingerprint API keys without Node-only crypto imports.
 *
 * The fingerprint keeps raw bearer tokens and API keys out of warning logs and works in Workers.
 */
function fingerprintSecret(raw: string): string {
	let hash = 0xcb_f2_9c_e4_84_22_23_25n
	const prime = 0x1_00_00_00_01_b3n
	const mask = 0xff_ff_ff_ff_ff_ff_ff_ffn

	for (let i = 0; i < raw.length; i++) {
		hash ^= BigInt(raw.charCodeAt(i))
		hash = (hash * prime) & mask
	}

	return hash.toString(16).padStart(16, "0")
}

/**
 * Derive a non-secret per-client key from verified credentials or forwarding IP headers.
 *
 * `Authorization` and `x-api-key` headers are used only when edge admission authenticated
 * the request, preventing unauthenticated callers from rotating arbitrary headers to
 * bypass OSM rate limits, daily quotas, or enumeration buckets.
 */
export function resolveClientKey(c: Context): string {
	const authenticated = readAuthenticatedRequestCredential(c.req.raw)

	if (authenticated) {
		return `${authenticated.kind}:${fingerprintSecret(authenticated.value)}`
	}

	const cfIP = c.req.header("cf-connecting-ip")?.trim()

	if (cfIP) {
		return `ip:${cfIP}`
	}

	const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim()

	if (forwarded) {
		return `ip:${forwarded}`
	}

	return "anonymous"
}

function assertPositiveInteger(value: number, name: string): void {
	if (!Number.isInteger(value) || value < 1) {
		throw new RangeError(`${name} must be a positive integer, got ${value}`)
	}
}

/**
 * Configuration for {@link createOSMRateLimiter}.
 */
export interface OSMRateLimiterOptions {
	/**
	 * Maximum OpenStreetMap-sourced results per key within one short window.
	 *
	 * @defaultValue `60`
	 */
	maxPerWindow?: number
	/**
	 * Short rate-limit window duration in milliseconds.
	 *
	 * @defaultValue `60_000` (1 minute)
	 */
	windowMs?: number
	/**
	 * Maximum OpenStreetMap-sourced results per key within one daily quota window.
	 *
	 * @defaultValue `1_000`
	 */
	maxPerDay?: number
	/**
	 * Daily quota window duration in milliseconds.
	 *
	 * @defaultValue `86_400_000` (24 hours)
	 */
	dayWindowMs?: number
	/**
	 * Maximum distinct client keys retained in memory before least-recently-used eviction.
	 *
	 * @defaultValue `10_000`
	 */
	maxTrackedKeys?: number
	/**
	 * Clock function returning the current epoch time in milliseconds.
	 */
	now?: () => number
}

/**
 * Default conservative limits for {@link createOSMRateLimiter}.
 */
export const DEFAULT_OSM_RATE_LIMIT_OPTIONS = {
	maxPerWindow: 60,
	windowMs: 60_000,
	maxPerDay: 1000,
	dayWindowMs: 86_400_000,
	maxTrackedKeys: 10_000,
} as const

/**
 * Outcome of charging one OpenStreetMap-sourced result against a client key's budgets.
 */
export interface OSMRateLimitDecision {
	allowed: boolean
	reason: "window_rate_limit" | "daily_quota" | null
	retryAfterSeconds: number
	windowRemaining: number
	dayRemaining: number
}

/**
 * Per-key short-window rate limiter and daily quota tracker for OpenStreetMap-sourced results.
 */
export interface OSMRateLimiter {
	consume(clientKey: string): OSMRateLimitDecision
	readonly trackedKeys: number
}

interface KeyBudgetState {
	windowStart: number
	windowCount: number
	dayStart: number
	dayCount: number
}

/**
 * Create a bounded per-key rate limiter and daily quota guard for OpenStreetMap-sourced API results.
 *
 * State lives in an LRU-evicted map capped at `maxTrackedKeys`, so key-rotation
 * traffic cannot grow memory without bound.
 */
export function createOSMRateLimiter(options: OSMRateLimiterOptions = {}): OSMRateLimiter {
	const maxPerWindow = options.maxPerWindow ?? DEFAULT_OSM_RATE_LIMIT_OPTIONS.maxPerWindow
	const windowMs = options.windowMs ?? DEFAULT_OSM_RATE_LIMIT_OPTIONS.windowMs
	const maxPerDay = options.maxPerDay ?? DEFAULT_OSM_RATE_LIMIT_OPTIONS.maxPerDay
	const dayWindowMs = options.dayWindowMs ?? DEFAULT_OSM_RATE_LIMIT_OPTIONS.dayWindowMs
	const maxTrackedKeys = options.maxTrackedKeys ?? DEFAULT_OSM_RATE_LIMIT_OPTIONS.maxTrackedKeys
	const now = options.now ?? Date.now

	assertPositiveInteger(maxPerWindow, "maxPerWindow")
	assertPositiveInteger(windowMs, "windowMs")
	assertPositiveInteger(maxPerDay, "maxPerDay")
	assertPositiveInteger(dayWindowMs, "dayWindowMs")
	assertPositiveInteger(maxTrackedKeys, "maxTrackedKeys")

	const keys = new Map<string, KeyBudgetState>()

	function touch(clientKey: string, state: KeyBudgetState): void {
		keys.delete(clientKey)
		keys.set(clientKey, state)

		while (keys.size > maxTrackedKeys) {
			const oldest = keys.keys().next().value

			if (oldest == null) break
			keys.delete(oldest)
		}
	}

	return {
		consume(clientKey: string): OSMRateLimitDecision {
			const ts = now()
			const existing = keys.get(clientKey)

			const state: KeyBudgetState = existing
				? { ...existing }
				: { windowStart: ts, windowCount: 0, dayStart: ts, dayCount: 0 }

			if (ts - state.windowStart >= windowMs) {
				state.windowStart = ts
				state.windowCount = 0
			}

			if (ts - state.dayStart >= dayWindowMs) {
				state.dayStart = ts
				state.dayCount = 0
			}

			if (state.dayCount >= maxPerDay) {
				touch(clientKey, state)

				const remainingMs = Math.max(1000, dayWindowMs - (ts - state.dayStart))

				return {
					allowed: false,
					reason: "daily_quota",
					retryAfterSeconds: Math.ceil(remainingMs / 1000),
					windowRemaining: Math.max(0, maxPerWindow - state.windowCount),
					dayRemaining: 0,
				}
			}

			if (state.windowCount >= maxPerWindow) {
				touch(clientKey, state)

				const remainingMs = Math.max(1000, windowMs - (ts - state.windowStart))

				return {
					allowed: false,
					reason: "window_rate_limit",
					retryAfterSeconds: Math.ceil(remainingMs / 1000),
					windowRemaining: 0,
					dayRemaining: Math.max(0, maxPerDay - state.dayCount),
				}
			}

			state.windowCount += 1
			state.dayCount += 1
			touch(clientKey, state)

			return {
				allowed: true,
				reason: null,
				retryAfterSeconds: 0,
				windowRemaining: Math.max(0, maxPerWindow - state.windowCount),
				dayRemaining: Math.max(0, maxPerDay - state.dayCount),
			}
		},
		get trackedKeys(): number {
			return keys.size
		},
	}
}

/**
 * Structured event emitted when a client appears to enumerate house numbers along one street.
 */
export interface OSMEnumerationEvent {
	event: "osm_enumeration_suspected"
	reason: "sequential" | "high_cardinality"
	clientKey: string
	country: string
	street: string
	distinctHouseNumbers: number
	sequentialRunLength: number
	windowMs: number
	timestamp: string
}

/**
 * Result returned by {@link OSMEnumerationDetector.observe}.
 */
export interface OSMEnumerationResult {
	flagged: boolean
	event: OSMEnumerationEvent | null
}

/**
 * Configuration for {@link createOSMEnumerationDetector}.
 */
export interface OSMEnumerationDetectorOptions {
	/**
	 * Duration in milliseconds of the sliding window that counts distinct house numbers on one street.
	 *
	 * @defaultValue `600_000` (10 minutes)
	 */
	windowMs?: number
	/**
	 * Minimum sequential house-number run length that flags a `(clientKey, country, street)` bucket.
	 *
	 * @defaultValue `5`
	 */
	sequentialThreshold?: number
	/**
	 * Maximum numeric gap between consecutive sorted house numbers in a sequential run.
	 *
	 * `2` detects both contiguous numbering (`1, 2, 3, 4, 5`) and one-sided
	 * odd/even walking (`2, 4, 6, 8, 10`).
	 *
	 * @defaultValue `2`
	 */
	maxSequentialStep?: number
	/**
	 * Minimum distinct house numbers on one street within `windowMs` that flags even unordered sweeps.
	 *
	 * @defaultValue `15`
	 */
	distinctThreshold?: number
	/**
	 * Maximum distinct client keys retained in memory.
	 *
	 * @defaultValue `10_000`
	 */
	maxTrackedKeys?: number
	/**
	 * Maximum distinct `(country, street)` buckets retained per client key.
	 *
	 * @defaultValue `64`
	 */
	maxStreetsPerKey?: number
	/**
	 * Maximum distinct house numbers retained per street bucket.
	 *
	 * @defaultValue `64`
	 */
	maxHouseNumbersPerStreet?: number
	/**
	 * Clock function returning the current epoch time in milliseconds.
	 */
	now?: () => number
	/**
	 * Handler called when enumeration is flagged.
	 *
	 * Defaults to writing the structured JSON event with `console.warn`.
	 */
	onFlag?: (event: OSMEnumerationEvent) => void
	/**
	 * Fingerprint `street` and raw `clientKey` values in emitted enumeration events.
	 *
	 * Structured warning logs then contain no plaintext street names or client IP addresses.
	 * Auth-header and API-key fingerprints (`auth:` and `key:`) stay unchanged.
	 *
	 * @defaultValue `false`
	 */
	redact?: boolean
}

/**
 * Default thresholds and memory bounds for {@link createOSMEnumerationDetector}.
 */
export const DEFAULT_OSM_ENUMERATION_OPTIONS = {
	windowMs: 600_000,
	sequentialThreshold: 5,
	maxSequentialStep: 2,
	distinctThreshold: 15,
	maxTrackedKeys: 10_000,
	maxStreetsPerKey: 64,
	maxHouseNumbersPerStreet: 64,
} as const

/**
 * A detector that tracks distinct house numbers on a street over a sliding window and flags enumeration.
 */
export interface OSMEnumerationDetector {
	observe(clientKey: string, result: OSMSourceBearingResult): OSMEnumerationResult
	readonly trackedKeys: number
}

function normalizeStreetToken(value: string): string {
	return value.trim().toLowerCase().replaceAll(/\s+/g, " ")
}

function parseLeadingHouseInteger(houseNumber: string): number | null {
	const match = /^\d+/.exec(houseNumber.trim())

	if (!match) return null

	const parsed = Number.parseInt(match[0], 10)

	return Number.isSafeInteger(parsed) ? parsed : null
}

function longestSequentialRun(numbers: readonly number[], maxStep: number): number {
	if (!numbers.length) return 0

	const sorted = [...new Set(numbers)].toSorted((a, b) => a - b)
	let best = 1
	let current = 1

	for (let i = 1; i < sorted.length; i++) {
		const diff = sorted[i]! - sorted[i - 1]!

		if (diff >= 1 && diff <= maxStep) {
			current += 1

			if (current > best) {
				best = current
			}
		} else {
			current = 1
		}
	}

	return best
}

function defaultLogEnumerationFlag(event: OSMEnumerationEvent): void {
	ConsoleLogger.prefix("osm").warn(stringifyJSON(event))
}

function redactEnumerationClientKey(clientKey: string): string {
	if (clientKey.startsWith("auth:") || clientKey.startsWith("key:")) {
		return clientKey
	}

	if (clientKey.startsWith("ip:")) {
		return `ip:redacted:${fingerprintSecret(clientKey.slice(3))}`
	}

	return `client:redacted:${fingerprintSecret(clientKey)}`
}

/**
 * Create a bounded per-key detector that logs and flags sequential house-number enumeration on OSM results.
 *
 * Tracks distinct house numbers per `(clientKey, country, street)` over a sliding time window,
 * bounding tracked keys, streets per key, and house numbers per street via LRU eviction.
 */
export function createOSMEnumerationDetector(options: OSMEnumerationDetectorOptions = {}): OSMEnumerationDetector {
	const windowMs = options.windowMs ?? DEFAULT_OSM_ENUMERATION_OPTIONS.windowMs
	const sequentialThreshold = options.sequentialThreshold ?? DEFAULT_OSM_ENUMERATION_OPTIONS.sequentialThreshold
	const maxSequentialStep = options.maxSequentialStep ?? DEFAULT_OSM_ENUMERATION_OPTIONS.maxSequentialStep
	const distinctThreshold = options.distinctThreshold ?? DEFAULT_OSM_ENUMERATION_OPTIONS.distinctThreshold
	const maxTrackedKeys = options.maxTrackedKeys ?? DEFAULT_OSM_ENUMERATION_OPTIONS.maxTrackedKeys
	const maxStreetsPerKey = options.maxStreetsPerKey ?? DEFAULT_OSM_ENUMERATION_OPTIONS.maxStreetsPerKey

	const maxHouseNumbersPerStreet =
		options.maxHouseNumbersPerStreet ?? DEFAULT_OSM_ENUMERATION_OPTIONS.maxHouseNumbersPerStreet

	const now = options.now ?? Date.now
	const onFlag = options.onFlag ?? defaultLogEnumerationFlag
	const redact = options.redact === true

	assertPositiveInteger(windowMs, "windowMs")
	assertPositiveInteger(sequentialThreshold, "sequentialThreshold")
	assertPositiveInteger(maxSequentialStep, "maxSequentialStep")
	assertPositiveInteger(distinctThreshold, "distinctThreshold")
	assertPositiveInteger(maxTrackedKeys, "maxTrackedKeys")
	assertPositiveInteger(maxStreetsPerKey, "maxStreetsPerKey")
	assertPositiveInteger(maxHouseNumbersPerStreet, "maxHouseNumbersPerStreet")

	const keyBuckets = new Map<string, Map<string, Map<string, number>>>()

	function touchKey(clientKey: string, streets: Map<string, Map<string, number>>): void {
		keyBuckets.delete(clientKey)
		keyBuckets.set(clientKey, streets)

		while (keyBuckets.size > maxTrackedKeys) {
			const oldest = keyBuckets.keys().next().value

			if (oldest == null) break
			keyBuckets.delete(oldest)
		}
	}

	function touchStreet(
		streets: Map<string, Map<string, number>>,
		streetKey: string,
		houses: Map<string, number>
	): void {
		streets.delete(streetKey)
		streets.set(streetKey, houses)

		while (streets.size > maxStreetsPerKey) {
			const oldest = streets.keys().next().value

			if (oldest == null) break
			streets.delete(oldest)
		}
	}

	return {
		observe(clientKey: string, result: OSMSourceBearingResult): OSMEnumerationResult {
			const rawStreet = result.street ?? result.components?.street
			const rawHouse = result.house_number ?? result.components?.house_number

			if (!rawStreet || !rawHouse) {
				return { flagged: false, event: null }
			}

			const street = normalizeStreetToken(rawStreet)
			const house = normalizeStreetToken(rawHouse)

			if (!street || !house) {
				return { flagged: false, event: null }
			}

			const country = (result.countryCode ?? "").trim().toUpperCase() || "UNKNOWN"
			const streetKey = `${country}|${street}`
			const ts = now()

			const streets = keyBuckets.get(clientKey) ?? new Map<string, Map<string, number>>()
			const houses = streets.get(streetKey) ?? new Map<string, number>()

			for (const [seenHouse, seenAt] of houses) {
				if (ts - seenAt >= windowMs) {
					houses.delete(seenHouse)
				}
			}

			houses.delete(house)
			houses.set(house, ts)

			while (houses.size > maxHouseNumbersPerStreet) {
				const oldest = houses.keys().next().value

				if (oldest == null) break
				houses.delete(oldest)
			}

			touchStreet(streets, streetKey, houses)
			touchKey(clientKey, streets)

			const numericHouses: number[] = []

			for (const seenHouse of houses.keys()) {
				const parsed = parseLeadingHouseInteger(seenHouse)

				if (parsed != null) {
					numericHouses.push(parsed)
				}
			}

			const runLength = longestSequentialRun(numericHouses, maxSequentialStep)
			const distinctCount = houses.size

			let reason: OSMEnumerationEvent["reason"] | null = null

			if (runLength >= sequentialThreshold) {
				reason = "sequential"
			} else if (distinctCount >= distinctThreshold) {
				reason = "high_cardinality"
			}

			if (!reason) {
				return { flagged: false, event: null }
			}

			const event: OSMEnumerationEvent = {
				event: "osm_enumeration_suspected",
				reason,
				clientKey: redact ? redactEnumerationClientKey(clientKey) : clientKey,
				country,
				street: redact ? `redacted:${fingerprintSecret(street)}` : street,
				distinctHouseNumbers: distinctCount,
				sequentialRunLength: runLength,
				windowMs,
				timestamp: new Date(ts).toISOString(),
			}

			onFlag(event)

			return { flagged: true, event }
		},
		get trackedKeys(): number {
			return keyBuckets.size
		},
	}
}

/**
 * Combined OpenStreetMap extraction-protection options accepted by HTTP API factories.
 */
export interface OSMProtectionOptions {
	/**
	 * Per-key short-window rate limit and daily quota for OSM-sourced results.
	 *
	 * Pass `false` to disable rate limiting for trusted private deployments.
	 */
	rateLimit?: OSMRateLimiterOptions | false
	/**
	 * Sequential house-number enumeration detector for OSM-sourced results.
	 * Pass `false` to disable enumeration logging.
	 */
	enumeration?: OSMEnumerationDetectorOptions | false
	/**
	 * Exclude the OpenStreetMap rooftop tier and OSM corroboration data from batch endpoints.
	 *
	 * @defaultValue `true`
	 */
	excludeFromBatch?: boolean
	/**
	 * Custom function extracting a per-client budget key from an incoming Hono request context.
	 * Defaults to {@link resolveClientKey}.
	 */
	clientKey?: (c: Context) => string
}
