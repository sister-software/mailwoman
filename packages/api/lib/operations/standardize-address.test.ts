// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	OPENSTREETMAP_ATTRIBUTION,
	OSM_ATTRIBUTION_HEADER,
	OSM_BATCH_EXCLUDED_ERROR,
	resultUsesOSMSource,
} from "@mailwoman/api-kit"
import {
	type GeocodeResult,
	type StandardizedAddressProjection,
	StandardizedAddressProjectionSchema,
} from "@mailwoman/core/geocode"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { LicenseObligation } from "@mailwoman/license/obligations"
import { OSMStandardizationRefusedError } from "@mailwoman/license/refusals"
import { describe, expect, it, vi } from "vitest"

import { createMailwomanAPI } from "#app"
import type { MailwomanAPIEngine } from "#engine"

const REDMOND_PROJECTION: StandardizedAddressProjection = {
	action: "FIX",
	basis: "address_point",
	components: {
		house_number: "15860",
		street: "NE ONE MICROSOFT WAY",
		locality: "REDMOND",
		region: "WA",
		postcode: "98052",
	},
	formatted: "15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052",
	single_line: "15860 NE ONE MICROSOFT WAY REDMOND WA  98052",
	lines: ["15860 NE ONE MICROSOFT WAY", "REDMOND WA  98052"],
	standard: "usps-pub28",
	field_provenance: {
		house_number: "verified",
		street: "corrected",
		locality: "corrected",
		region: "verified",
		postcode: "enriched",
	},
	componentMatchGrades: {
		house_number: "verified",
		street: "corrected",
		locality: "corrected",
		region: "verified",
		postcode: "appended",
	},
	corrections: [
		{
			field: "street",
			from: "NE ONE MICROWSOFT WAY",
			to: "NE ONE MICROSOFT WAY",
			kind: "semantic",
			reason: "street_fuzzy_edit1",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			obligations: [],
			source_record_id: "NAD-1197343",
		},
		{
			field: "locality",
			from: "REDMUND",
			to: "REDMOND",
			kind: "semantic",
			reason: "register_locality_correction",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			obligations: [],
			source_record_id: "NAD-1197343",
		},
		{
			field: "postcode",
			from: null,
			to: "98052",
			kind: "enrichment",
			reason: "register_postcode_enrichment",
			source: "usgov-nad",
			license: "LicenseRef-USGov-Public-Domain",
			obligations: [],
			source_record_id: "NAD-1197343",
		},
	],
	formatting_changes: [],
	issues: [],
	source_text_disagreement: false,
	record_source: {
		source: "usgov-nad",
		license: "LicenseRef-USGov-Public-Domain",
		obligations: [],
		authority: "co.king.wa.us",
		release: "2026-12-21",
		source_record_id: "NAD-1197343",
	},
}

const OSM_PROJECTION: StandardizedAddressProjection = {
	action: "FIX",
	basis: "address_point",
	components: {
		house_number: "100",
		street: "Friedrichstraße",
		postcode: "10117",
		locality: "Berlin",
	},
	formatted: "Friedrichstraße 100\n10117 Berlin",
	single_line: "Friedrichstraße 100, 10117 Berlin",
	lines: ["Friedrichstraße 100", "10117 Berlin"],
	standard: "din-5008",
	field_provenance: {
		house_number: "verified",
		street: "corrected",
		postcode: "verified",
		locality: "verified",
	},
	componentMatchGrades: {
		house_number: "verified",
		street: "corrected",
		postcode: "verified",
		locality: "verified",
	},
	corrections: [
		{
			field: "street",
			from: "Friedrichstrase",
			to: "Friedrichstraße",
			kind: "semantic",
			reason: "street_fuzzy_edit1",
			source: "openstreetmap:de",
			license: "ODbL-1.0",
			obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike],
			source_record_id: "osm:N100",
		},
	],
	formatting_changes: [],
	issues: [],
	source_text_disagreement: false,
	record_source: {
		source: "openstreetmap:de",
		license: "ODbL-1.0",
		obligations: [LicenseObligation.Attribution, LicenseObligation.ShareAlike],
		release: "2026-10-26",
		source_record_id: "osm:N100",
	},
}

function makeGeocodeRow(overrides: Partial<GeocodeResult> = {}): GeocodeResult {
	return {
		input: "15860 NE ONE MICROWSOFT WAY\nREDMUND WA",
		components: {
			house_number: "15860",
			street: "NE ONE MICROWSOFT WAY",
			locality: "REDMUND",
			region: "WA",
		},
		dropped_components: null,
		unfollowed_components: null,
		lat: 47.640115,
		lon: -122.128886,
		resolution_tier: "address_point",
		epistemic_status: "designated",
		derivation: null,
		entity: null,
		rooftop: { localityNorm: "redmond", postcode: "98052" },
		coordinate_source: { source: "usgov-nad", release: "2026-12-21" },
		uncertainty_m: 1,
		locality: "REDMUND",
		region: "WA",
		postcode: null,
		house_number: "15860",
		street: "NE ONE MICROWSOFT WAY",
		venue: null,
		dependent_locality: null,
		unit: null,
		countryCode: "US",
		hierarchy: [],
		candidates: [],
		postcode_country_scope: null,
		capital_promotion: null,
		variant_alias_exemption: "not_applied",
		intent_markers: [],
		admin_coherence: null,
		authoritative: null,
		...overrides,
	}
}

describe("POST /standardize and POST /geocode standardized projection", () => {
	it("threads include_standardized and postal_standard on POST /geocode and keeps parsed fields verbatim", async () => {
		const geocodeSpy = vi.fn(
			async (_address: string, opts: Parameters<NonNullable<MailwomanAPIEngine["geocode"]>>[1]) => ({
				...makeGeocodeRow(opts.includeStandardized ? { standardized: REDMOND_PROJECTION } : {}),
				tree: null,
			})
		)

		const app = createMailwomanAPI({ geocode: geocodeSpy })

		const res = await app.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				address: "15860 NE ONE MICROWSOFT WAY\nREDMUND WA",
				include_standardized: true,
				postal_standard: "usps-pub28",
			}),
		})

		expect(res.status).toBe(200)

		expect(geocodeSpy).toHaveBeenCalledWith(
			"15860 NE ONE MICROWSOFT WAY\nREDMUND WA",
			expect.objectContaining({ includeStandardized: true, postalStandard: "usps-pub28" })
		)

		const body = (await res.json()) as Record<string, unknown>

		expect(body["locality"]).toBe("REDMUND")
		expect(body["postcode"]).toBeNull()
		expect(body["standardized"]).toEqual(REDMOND_PROJECTION)
		expect(res.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()
	})

	it("serves POST /standardize for both raw address text and component dictionaries", async () => {
		const standardizeSpy = vi.fn(async (input, init) => ({
			...REDMOND_PROJECTION,
			input: input.address ?? "15860 NE ONE MICROWSOFT WAY\nREDMUND WA",
			parsed_components: {
				house_number: "15860",
				street: "NE ONE MICROWSOFT WAY",
				locality: "REDMUND",
				region: "WA",
			},
			countryCode: "US",
			lat: 47.640115,
			lon: -122.128886,
			resolution_tier: "address_point" as const,
			epistemic_status: "designated" as const,
			standard: init.postalStandard === "national" ? ("usps-pub28" as const) : init.postalStandard,
		}))

		const app = createMailwomanAPI({ standardize: standardizeSpy })

		const rawRes = await app.request("/standardize", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				address: "15860 NE ONE MICROWSOFT WAY\nREDMUND WA",
				postal_standard: "usps-pub28",
			}),
		})

		expect(rawRes.status).toBe(200)
		const rawBody = (await rawRes.json()) as Record<string, unknown>

		expect(rawBody["action"]).toBe("FIX")
		expect(rawBody["formatted"]).toBe("15860 NE ONE MICROSOFT WAY\nREDMOND WA  98052")
		expect(rawBody["lines"]).toEqual(["15860 NE ONE MICROSOFT WAY", "REDMOND WA  98052"])
		expect(rawBody["corrections"]).toEqual(REDMOND_PROJECTION.corrections)
		expect(rawBody["parsed_components"]).toMatchObject({ locality: "REDMUND" })

		const dictRes = await app.request("/standardize", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				components: {
					house_number: "15860",
					street: "NE ONE MICROWSOFT WAY",
					locality: "REDMUND",
					region: "WA",
				},
				country: "US",
				postal_standard: "usps-pub28",
			}),
		})

		expect(dictRes.status).toBe(200)

		expect(standardizeSpy).toHaveBeenLastCalledWith(
			expect.objectContaining({
				components: {
					house_number: "15860",
					street: "NE ONE MICROWSOFT WAY",
					locality: "REDMUND",
					region: "WA",
				},
				country: "US",
			}),
			expect.objectContaining({ postalStandard: "usps-pub28", allowOSMStandardization: false })
		)

		// Empty request is rejected with 400.
		const emptyRes = await app.request("/standardize", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({}),
		})

		expect(emptyRes.status).toBe(400)
	})

	it("prevents OSM leakage on POST /standardize when allow_osm_standardization is false, returns 403 under strict policy, and stamps ODbL headers when opted in", async () => {
		const leakyEngine: MailwomanAPIEngine = {
			standardize: async (input, init) => {
				if (init.allowOSMStandardization && input.country === "POLICY_REFUSED") {
					throw new OSMStandardizationRefusedError()
				}

				return {
					...OSM_PROJECTION,
					input: input.address ?? "100 Friedrichstrase, 10117 Berlin",
					parsed_components: {
						house_number: "100",
						street: "Friedrichstrase",
						postcode: "10117",
						locality: "Berlin",
					},
					countryCode: "DE",
					lat: 52.5208,
					lon: 13.3883,
					resolution_tier: "address_point",
					epistemic_status: "observed",
				}
			},
		}

		// 1. Default allow_osm_standardization: false under strict policy strips OSM corrections.
		const strictApp = createMailwomanAPI(leakyEngine, { dataPolicy: "strict" })

		const defaultRes = await strictApp.request("/standardize", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				address: "100 Friedrichstrase, 10117 Berlin",
				country: "DE",
				postal_standard: "din-5008",
			}),
		})

		expect(defaultRes.status).toBe(200)
		expect(defaultRes.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()

		const defaultBody = (await defaultRes.json()) as Record<string, unknown>

		expect(defaultBody["action"]).toBe("ABSTAIN")
		expect(defaultBody["basis"]).toBe("input_only")
		expect(defaultBody["corrections"]).toEqual([])
		expect(defaultBody["record_source"]).toBeNull()
		expect(defaultBody["attribution"]).toBeUndefined()

		const defaultGrades = Object.values((defaultBody["componentMatchGrades"] as Record<string, string>) ?? {})

		expect(defaultGrades).not.toContain("corrected")
		expect(defaultGrades).not.toContain("appended")
		expect(resultUsesOSMSource({ standardized: StandardizedAddressProjectionSchema.parse(defaultBody) })).toBe(false)

		// 2. allow_osm_standardization: true under MAILWOMAN_DATA_POLICY=strict returns 403.
		const refusedRes = await strictApp.request("/standardize", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				address: "100 Friedrichstrase, 10117 Berlin",
				country: "DE",
				postal_standard: "din-5008",
				allow_osm_standardization: true,
			}),
		})

		expect(refusedRes.status).toBe(403)
		await expect(refusedRes.json()).resolves.toMatchObject({ error: "osm_standardization_refused" })

		// 3. allow_osm_standardization: true under standard policy serves ODbL attribution and headers.
		const openApp = createMailwomanAPI(leakyEngine, { dataPolicy: "standard" })

		const allowedRes = await openApp.request("/standardize", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				address: "100 Friedrichstrase, 10117 Berlin",
				country: "DE",
				postal_standard: "din-5008",
				allow_osm_standardization: true,
			}),
		})

		expect(allowedRes.status).toBe(200)
		expect(allowedRes.headers.get(OSM_ATTRIBUTION_HEADER)).toBe(OPENSTREETMAP_ATTRIBUTION.notice)

		const allowedBody = (await allowedRes.json()) as Record<string, unknown>

		expect(allowedBody["action"]).toBe("FIX")
		expect(allowedBody["attribution"]).toEqual(OPENSTREETMAP_ATTRIBUTION)
	})

	it("excludes rows carrying OSM-sourced standardized corrections from default POST /batch", async () => {
		const batchSpy = vi.fn(async () => ({
			results: [
				makeGeocodeRow({ standardized: REDMOND_PROJECTION }),
				makeGeocodeRow({
					input: "100 Friedrichstrase, 10117 Berlin",
					coordinate_source: { source: "whosonfirst", release: null },
					standardized: OSM_PROJECTION,
				}),
			],
		}))

		const app = createMailwomanAPI({ batch: batchSpy })

		const res = await app.request("/batch", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({
				addresses: ["15860 NE ONE MICROWSOFT WAY\nREDMUND WA", "100 Friedrichstrase, 10117 Berlin"],
			}),
		})

		expect(res.status).toBe(200)
		expect(res.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()

		expect(batchSpy).toHaveBeenCalledWith(
			expect.any(Array),
			expect.objectContaining({ excludeOSMSources: true, allowOSMStandardization: false })
		)

		const body = (await res.json()) as { results: Array<Record<string, unknown>> }

		expect(body.results).toHaveLength(2)
		expect(body.results[0]?.["standardized"]).toEqual(REDMOND_PROJECTION)

		expect(body.results[1]).toEqual({
			input: "100 Friedrichstrase, 10117 Berlin",
			error: OSM_BATCH_EXCLUDED_ERROR,
		})
	})

	it("returns suggestions[] on POST /standardize CONFIRM/ABSTAIN and strips OSM suggestions under strict policy", async () => {
		const engine: MailwomanAPIEngine = {
			standardize: async (input) => ({
				...OSM_PROJECTION,
				action: "CONFIRM",
				basis: "admin",
				corrections: [],
				record_source: { source: "whosonfirst", license: "CC0-1.0", obligations: [] },
				suggestions: [
					{
						label: "Mississauga, ON",
						formatted: "Mississauga, ON",
						score: 9.2,
						marginToTop: 0,
						basis: "admin",
						reason: "confirm_candidate",
						source: "whosonfirst",
					},
					{
						label: "OSM Candidate",
						formatted: "OSM Candidate",
						score: 9.1,
						marginToTop: 0.1,
						basis: "address_point",
						reason: "confirm_candidate",
						source: "openstreetmap:ca",
					},
				],
				input: input.address ?? "Missis",
				parsed_components: { locality: "Missis" },
				countryCode: "CA",
				lat: 43.589,
				lon: -79.6441,
				resolution_tier: "admin",
				epistemic_status: "observed",
			}),
		}

		const strictApp = createMailwomanAPI(engine, { dataPolicy: "strict" })

		const res = await strictApp.request("/standardize", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "Missis" }),
		})

		expect(res.status).toBe(200)
		expect(res.headers.get(OSM_ATTRIBUTION_HEADER)).toBeNull()

		const body = (await res.json()) as {
			action: string
			suggestions?: Array<{ label: string; source?: string | null }>
		}

		expect(body.suggestions?.map((entry) => entry.label)).toEqual(["Mississauga, ON"])
		expect(resultUsesOSMSource({ standardized: StandardizedAddressProjectionSchema.parse(body) })).toBe(false)
	})
})
