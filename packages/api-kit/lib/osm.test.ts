// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OPENSTREETMAP_CREDIT, type SourceCorroboration } from "@mailwoman/core/geocode"
import { LicenseObligation } from "@mailwoman/license/obligations"
import { buildEngineStamp } from "@mailwoman/license/runtime"
import { Hono } from "hono"
import { describe, expect, test, vi } from "vitest"

import { createEdgeAdmissionMiddleware } from "#admission"
import { engineHeaders } from "#engine-stamp"
import {
	attachOSMAttributionHeaders,
	createOSMEnumerationDetector,
	createOSMRateLimiter,
	OPENSTREETMAP_ATTRIBUTION,
	OSM_ATTRIBUTION_HEADER,
	OSM_LINK_HEADER,
	OSM_RELEASE_HEADER,
	type OSMEnumerationEvent,
	resolveClientKey,
	resultHasCorrectionOSMSource,
	resultHasEntityOSMSource,
	resultHasPrimaryOSMSource,
	resultHasSecondaryOSMSource,
	resultOSMRelease,
	resultUsesOSMSource,
} from "#osm"

function makeCorroboration(primarySource: string | null, secondarySource: string | null): SourceCorroboration {
	return {
		status: secondarySource ? "corroborated" : "register_only",
		agreement_threshold_m: 50,
		distance_m: secondarySource ? 2.5 : null,
		primary: {
			lat: 48.8566,
			lon: 2.3522,
			source: primarySource ? { source: primarySource, release: "2026-11-20" } : null,
			epistemic_status: "observed",
		},
		secondary: secondarySource
			? {
					lat: 48.8566,
					lon: 2.3522,
					source: { source: secondarySource, release: "2026-11-20" },
					epistemic_status: "observed",
				}
			: null,
	}
}

describe("OSM source detection", () => {
	test("detects direct OpenStreetMap primary sources including #recovered", () => {
		expect(resultUsesOSMSource({ coordinate_source: { source: "openstreetmap:nz", release: "2026-08-06" } })).toBe(true)

		expect(
			resultHasPrimaryOSMSource({ coordinate_source: { source: "openstreetmap:fr#recovered", release: "2026-11-20" } })
		).toBe(true)

		expect(
			resultHasSecondaryOSMSource({ coordinate_source: { source: "openstreetmap:nz", release: "2026-08-06" } })
		).toBe(false)
	})

	test("detects OpenStreetMap in corroboration primary and secondary endpoints", () => {
		const secondaryOSM = {
			coordinate_source: { source: "ban:fr", release: "2026-07-10" },
			corroboration: makeCorroboration("ban:fr", "openstreetmap:fr"),
		}

		expect(resultHasPrimaryOSMSource(secondaryOSM)).toBe(false)
		expect(resultHasSecondaryOSMSource(secondaryOSM)).toBe(true)
		expect(resultUsesOSMSource(secondaryOSM)).toBe(true)

		const primaryOSM = {
			coordinate_source: null,
			corroboration: makeCorroboration("openstreetmap:pl", "overture:pl"),
		}

		expect(resultHasPrimaryOSMSource(primaryOSM)).toBe(true)
		expect(resultUsesOSMSource(primaryOSM)).toBe(true)
	})

	test("returns false for non-OSM registers and absent sources", () => {
		expect(resultUsesOSMSource(null)).toBe(false)
		expect(resultUsesOSMSource({})).toBe(false)

		expect(
			resultUsesOSMSource({
				coordinate_source: { source: "overture:NAD", release: "2026-05-20" },
				corroboration: makeCorroboration("ban:fr", null),
			})
		).toBe(false)
	})

	test("detects OpenStreetMap and share-alike provenance on entity and corrections[]", () => {
		const osmEntityBySource = {
			entity: {
				name: "Corner Cafe",
				categoryID: "cafe",
				confidence: 0.9,
				country: "DE",
				source: "openstreetmap:de",
				license: "ODbL-1.0",
				obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike],
			},
		}

		expect(resultHasEntityOSMSource(osmEntityBySource)).toBe(true)
		expect(resultUsesOSMSource(osmEntityBySource)).toBe(true)

		const shareAlikeEntityByLicense = {
			entity: {
				name: "Station",
				categoryID: "train_station",
				confidence: 1,
				country: "GB",
				source: "stations",
				license: "ODbL-1.0",
			},
		}

		expect(resultHasEntityOSMSource(shareAlikeEntityByLicense)).toBe(true)
		expect(resultUsesOSMSource(shareAlikeEntityByLicense)).toBe(true)

		const permissiveEntity = {
			entity: {
				name: "Chevron",
				categoryID: "gas_station",
				confidence: 0.98,
				country: "US",
				source: "overture:places",
				license: "CDLA-Permissive-2.0",
				obligations: [LicenseObligation.Attribution],
				brand_wikidata: "Q319642",
				source_record_id: "gers-1",
			},
		}

		expect(resultHasEntityOSMSource(permissiveEntity)).toBe(false)
		expect(resultUsesOSMSource(permissiveEntity)).toBe(false)

		const privateEntity = {
			entity: {
				name: "Building 92",
				categoryID: "campus",
				confidence: 1,
				country: "US",
				source: "custom:campus",
				license: "LicenseRef-Customer-Private",
				obligations: [],
			},
		}

		expect(resultHasEntityOSMSource(privateEntity)).toBe(false)
		expect(resultUsesOSMSource(privateEntity)).toBe(false)

		const osmTopLevelCorrection = {
			corrections: [
				{
					field: "street",
					from: "Hauptstr",
					to: "Hauptstraße",
					source: "openstreetmap:de",
					license: "ODbL-1.0",
					obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike],
				},
			],
		}

		expect(resultHasCorrectionOSMSource(osmTopLevelCorrection)).toBe(true)
		expect(resultUsesOSMSource(osmTopLevelCorrection)).toBe(true)

		const osmStandardizedCorrection = {
			standardized: {
				corrections: [
					{
						field: "postcode",
						from: null,
						to: "10117",
						source: "osm-extract",
						license: "ODbL-1.0",
						obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike],
					},
				],
			},
		}

		expect(resultHasCorrectionOSMSource(osmStandardizedCorrection)).toBe(true)
		expect(resultUsesOSMSource(osmStandardizedCorrection)).toBe(true)

		const osmRecordSource = {
			standardized: {
				corrections: [],
				record_source: {
					source: "openstreetmap:fr",
					license: "ODbL-1.0",
					obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike],
				},
			},
		}

		expect(resultHasCorrectionOSMSource(osmRecordSource)).toBe(true)
		expect(resultUsesOSMSource(osmRecordSource)).toBe(true)

		const permissiveCorrections = {
			standardized: {
				corrections: [
					{
						field: "street",
						from: "NE One Microwsoft",
						to: "NE ONE MICROSOFT WAY",
						source: "usgov-nad",
						license: "LicenseRef-USGov-Public-Domain",
						obligations: [],
					},
				],
				record_source: {
					source: "usgov-nad",
					license: "LicenseRef-USGov-Public-Domain",
					obligations: [],
				},
			},
		}

		expect(resultHasCorrectionOSMSource(permissiveCorrections)).toBe(false)
		expect(resultUsesOSMSource(permissiveCorrections)).toBe(false)
	})
})

describe("OSM attribution headers and client key resolution", () => {
	test("attachOSMAttributionHeaders sets X-Data-Attribution and appends Link without clobbering engine rel=license", async () => {
		const app = new Hono()
		const stamp = buildEngineStamp({ version: "12.2.0", expression: "AGPL-3.0-only OR LicenseRef-Commercial" })

		app.use(engineHeaders(stamp))

		app.get("/osm", (c) => {
			attachOSMAttributionHeaders(c, "2026-10-26")

			return c.json({ attribution: OPENSTREETMAP_ATTRIBUTION }, 200)
		})

		const res = await app.request("/osm")

		expect(res.headers.get(OSM_ATTRIBUTION_HEADER)).toBe(OPENSTREETMAP_CREDIT)
		expect(res.headers.get(OSM_RELEASE_HEADER)).toBe("2026-10-26")
		const link = res.headers.get("link") ?? ""
		expect(link).toContain('rel="license"')
		expect(link).toContain(OSM_LINK_HEADER)

		expect(resultOSMRelease({ coordinate_source: { source: "openstreetmap:de", release: "2026-10-26" } })).toBe(
			"2026-10-26"
		)

		expect(resultUsesOSMSource({ coordinate_source: { source: "openstreetmap", release: "2026-10-26" } })).toBe(true)
	})

	test("resolveClientKey ignores unauthenticated auth headers, fingerprints authenticated ones, and falls back to IP", async () => {
		const unauthenticatedApp = new Hono()

		unauthenticatedApp.get("/key", (c) => c.json({ key: resolveClientKey(c) }, 200))

		const readUnauthenticatedKey = async (headers: Record<string, string> = {}): Promise<string> => {
			const res = await unauthenticatedApp.request("/key", { headers })

			return ((await res.json()) as { key: string }).key
		}

		// Unauthenticated Authorization and x-api-key headers are ignored in favor of IP / anonymous.
		expect(
			await readUnauthenticatedKey({
				authorization: "Bearer forged-token-1",
				"cf-connecting-ip": "203.0.113.9",
			})
		).toBe("ip:203.0.113.9")

		expect(
			await readUnauthenticatedKey({
				"x-api-key": "forged-key",
				"x-forwarded-for": "198.51.100.4, 10.0.0.1",
			})
		).toBe("ip:198.51.100.4")

		expect(await readUnauthenticatedKey({ authorization: "Bearer forged-no-ip" })).toBe("anonymous")
		expect(await readUnauthenticatedKey()).toBe("anonymous")

		// Authenticated requests admitted by checkEdgeAdmission fingerprint their verified credential.
		const authenticatedApp = new Hono()

		authenticatedApp.use(
			"*",
			createEdgeAdmissionMiddleware({
				allowedOrigins: "*",
				allowNonBrowser: true,
				apiKey: "verified-secret-key",
			})
		)

		authenticatedApp.get("/key", (c) => c.json({ key: resolveClientKey(c) }, 200))

		const bearerRes = await authenticatedApp.request("/key", {
			headers: { authorization: "Bearer verified-secret-key", "cf-connecting-ip": "203.0.113.9" },
		})

		const bearerKey = ((await bearerRes.json()) as { key: string }).key

		expect(bearerKey.startsWith("auth:")).toBe(true)
		expect(bearerKey).not.toContain("verified-secret-key")

		const apiKeyRes = await authenticatedApp.request("/key", {
			headers: { "x-api-key": "verified-secret-key", "cf-connecting-ip": "203.0.113.9" },
		})

		const apiKeyKey = ((await apiKeyRes.json()) as { key: string }).key

		expect(apiKeyKey.startsWith("key:")).toBe(true)
		expect(apiKeyKey).not.toContain("verified-secret-key")
	})

	test("65 requests with 65 distinct fake Authorization headers from one IP hit 429 on request 61 when unauthenticated", async () => {
		const limiter = createOSMRateLimiter()
		const app = new Hono()

		app.get("/osm", (c) => {
			const decision = limiter.consume(resolveClientKey(c))

			if (!decision.allowed) {
				return c.json({ error: "rate limited" }, 429)
			}

			return c.json({ ok: true }, 200)
		})

		const statuses: number[] = []

		for (let i = 1; i <= 65; i++) {
			const res = await app.request("/osm", {
				headers: {
					authorization: `Bearer fake-token-${i}`,
					"cf-connecting-ip": "203.0.113.42",
				},
			})

			statuses.push(res.status)
		}

		expect(statuses.slice(0, 60).every((status) => status === 200)).toBe(true)
		expect(statuses[60]).toBe(429)
		expect(statuses.slice(60).every((status) => status === 429)).toBe(true)
		expect(limiter.trackedKeys).toBe(1)
	})
})

describe("createOSMRateLimiter", () => {
	test("enforces short-window rate limits and daily quotas per key and resets on window expiry", () => {
		let clock = 1_700_000_000_000

		const limiter = createOSMRateLimiter({
			maxPerWindow: 2,
			windowMs: 60_000,
			maxPerDay: 3,
			dayWindowMs: 86_400_000,
			now: () => clock,
		})

		expect(limiter.consume("key-a")).toMatchObject({ allowed: true, windowRemaining: 1, dayRemaining: 2 })
		expect(limiter.consume("key-a")).toMatchObject({ allowed: true, windowRemaining: 0, dayRemaining: 1 })

		const blockedWindow = limiter.consume("key-a")
		expect(blockedWindow.allowed).toBe(false)
		expect(blockedWindow.reason).toBe("window_rate_limit")
		expect(blockedWindow.retryAfterSeconds).toBe(60)

		// A second key stays isolated from key-a's exhausted window.
		expect(limiter.consume("key-b")).toMatchObject({ allowed: true, windowRemaining: 1, dayRemaining: 2 })

		// Advance past the 1-minute window.
		// The 3rd daily call succeeds, and the 4th hits the daily quota.
		clock += 60_000
		expect(limiter.consume("key-a")).toMatchObject({ allowed: true, windowRemaining: 1, dayRemaining: 0 })

		const blockedDay = limiter.consume("key-a")
		expect(blockedDay.allowed).toBe(false)
		expect(blockedDay.reason).toBe("daily_quota")
		expect(blockedDay.retryAfterSeconds).toBeGreaterThan(80_000)

		// Advance past the 24-hour window so both budgets refill.
		clock += 86_400_000
		expect(limiter.consume("key-a")).toMatchObject({ allowed: true, windowRemaining: 1, dayRemaining: 2 })
	})

	test("caps tracked keys via LRU eviction and rejects non-positive limits", () => {
		const limiter = createOSMRateLimiter({ maxTrackedKeys: 2 })

		limiter.consume("k1")
		limiter.consume("k2")
		limiter.consume("k3")
		expect(limiter.trackedKeys).toBe(2)

		expect(() => createOSMRateLimiter({ maxPerWindow: 0 })).toThrow(RangeError)
		expect(() => createOSMRateLimiter({ maxPerDay: -1 })).toThrow(RangeError)
	})
})

describe("createOSMEnumerationDetector", () => {
	test("flags sequential and odd/even house-number walking on the same street and emits structured events", () => {
		let clock = 1_700_000_000_000
		const events: OSMEnumerationEvent[] = []

		const detector = createOSMEnumerationDetector({
			windowMs: 600_000,
			sequentialThreshold: 5,
			maxSequentialStep: 2,
			distinctThreshold: 15,
			now: () => clock,
			onFlag: (event) => events.push(event),
		})

		const streetResult = (house: string, street = "Queen Street", countryCode = "NZ") => ({
			countryCode,
			street,
			house_number: house,
		})

		// Four odd-numbered queries stay under the threshold of 5.
		for (const house of ["1", "3", "5", "7"]) {
			expect(detector.observe("client-1", streetResult(house)).flagged).toBe(false)
		}

		expect(events).toHaveLength(0)

		// Fifth sequential odd number crosses the threshold, even with different casing and suffix.
		const fifth = detector.observe("client-1", streetResult("9A", "  queen   street "))
		expect(fifth.flagged).toBe(true)

		expect(fifth.event).toMatchObject({
			event: "osm_enumeration_suspected",
			reason: "sequential",
			clientKey: "client-1",
			country: "NZ",
			street: "queen street",
			distinctHouseNumbers: 5,
			sequentialRunLength: 5,
		})

		expect(events).toHaveLength(1)

		// Expired observations leave the sliding window.
		clock += 600_000
		expect(detector.observe("client-1", streetResult("11")).flagged).toBe(false)
	})

	test("flags high-cardinality unordered street sweeps and bounds memory across keys", () => {
		const events: OSMEnumerationEvent[] = []

		const detector = createOSMEnumerationDetector({
			sequentialThreshold: 5,
			maxSequentialStep: 2,
			distinctThreshold: 6,
			maxTrackedKeys: 2,
			onFlag: (event) => events.push(event),
		})

		// Widely spaced numbers (step 10) never form a sequential run but cross distinctThreshold=6.
		for (const n of [10, 20, 30, 40, 50]) {
			expect(
				detector.observe("sweep-key", { countryCode: "DE", street: "Hauptstrasse", house_number: String(n) }).flagged
			).toBe(false)
		}

		const sixth = detector.observe("sweep-key", { countryCode: "DE", street: "Hauptstrasse", house_number: "60" })
		expect(sixth.flagged).toBe(true)
		expect(sixth.event?.reason).toBe("high_cardinality")

		detector.observe("key-2", { countryCode: "DE", street: "A", house_number: "1" })
		detector.observe("key-3", { countryCode: "DE", street: "B", house_number: "1" })
		expect(detector.trackedKeys).toBe(2)
	})

	test("writes structured JSON via console.warn when no custom onFlag handler is passed", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

		try {
			const detector = createOSMEnumerationDetector({ sequentialThreshold: 3, distinctThreshold: 10 })

			detector.observe("client-warn", { countryCode: "GB", street: "High Street", house_number: "1" })
			detector.observe("client-warn", { countryCode: "GB", street: "High Street", house_number: "2" })
			const hit = detector.observe("client-warn", { countryCode: "GB", street: "High Street", house_number: "3" })

			expect(hit.flagged).toBe(true)
			expect(warn).toHaveBeenCalledTimes(1)
			expect(String(warn.mock.calls[0]?.[0])).toContain('"event":"osm_enumeration_suspected"')
		} finally {
			warn.mockRestore()
		}
	})

	test("redacts plaintext street names and IP client keys when redact is enabled", () => {
		const events: OSMEnumerationEvent[] = []

		const detector = createOSMEnumerationDetector({
			sequentialThreshold: 3,
			distinctThreshold: 10,
			redact: true,
			onFlag: (event) => events.push(event),
		})

		detector.observe("ip:203.0.113.42", { countryCode: "US", street: "Elm Street", house_number: "1" })
		detector.observe("ip:203.0.113.42", { countryCode: "US", street: "Elm Street", house_number: "2" })
		const ipHit = detector.observe("ip:203.0.113.42", { countryCode: "US", street: "Elm Street", house_number: "3" })

		expect(ipHit.flagged).toBe(true)
		expect(ipHit.event?.street).toMatch(/^redacted:[0-9a-f]{16}$/)
		expect(ipHit.event?.street).not.toContain("elm")
		expect(ipHit.event?.clientKey).toMatch(/^ip:redacted:[0-9a-f]{16}$/)
		expect(ipHit.event?.clientKey).not.toContain("203.0.113.42")

		// Already-fingerprinted auth keys pass through unchanged while street names remain redacted.
		const authKey = "auth:0123456789abcdef"

		detector.observe(authKey, { countryCode: "US", street: "Elm Street", house_number: "10" })
		detector.observe(authKey, { countryCode: "US", street: "Elm Street", house_number: "11" })
		const authHit = detector.observe(authKey, { countryCode: "US", street: "Elm Street", house_number: "12" })

		expect(authHit.flagged).toBe(true)
		expect(authHit.event?.clientKey).toBe(authKey)
		expect(authHit.event?.street).toBe(ipHit.event?.street)
		expect(events).toHaveLength(2)
	})
})
