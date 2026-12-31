// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { EMPTY_PLACE_FIELDS, type ResolveOpts, type Resolver } from "@mailwoman/core/resolver"
import { OSMStandardizationRefusedError } from "@mailwoman/license/refusals"
import { afterEach, describe, expect, it, vi } from "vitest"

import { SOURCE_ORDER } from "#geocode/options/source-order"
import {
	applyOSMSourceSuppression,
	assertOSMStandardizationObligationsAccepted,
	assertSourceOrderObligationsAccepted,
	GEOCODE_SWITCH_DEFAULTS,
	geocodeSwitches,
	V14_GEOCODE_SWITCH_DEFAULTS,
} from "#geocode/options/switches"

afterEach(() => {
	vi.unstubAllEnvs()
})

describe("geocodeSwitches sourceOrder precedence and share-alike boundary", () => {
	it("follows explicit > MAILWOMAN_SOURCE_ORDER > config.sourceOrder > registers-first", () => {
		expect(geocodeSwitches({}).sourceOrder).toBe(GEOCODE_SWITCH_DEFAULTS.sourceOrder)

		expect(geocodeSwitches({}, { sourceOrder: SOURCE_ORDER.OSMFirst }).sourceOrder).toBe(SOURCE_ORDER.OSMFirst)

		vi.stubEnv("MAILWOMAN_SOURCE_ORDER", "osm-first-strict")

		expect(geocodeSwitches({}, { sourceOrder: SOURCE_ORDER.OSMFirst }).sourceOrder).toBe(SOURCE_ORDER.OSMFirstStrict)

		expect(
			geocodeSwitches({ sourceOrder: SOURCE_ORDER.RegistersFirst }, { sourceOrder: SOURCE_ORDER.OSMFirst }).sourceOrder
		).toBe(SOURCE_ORDER.RegistersFirst)
	})

	it("treats blank MAILWOMAN_SOURCE_ORDER as unset and throws on invalid non-empty values", () => {
		vi.stubEnv("MAILWOMAN_SOURCE_ORDER", "   ")

		expect(geocodeSwitches({}, { sourceOrder: SOURCE_ORDER.OSMFirst }).sourceOrder).toBe(SOURCE_ORDER.OSMFirst)

		vi.stubEnv("MAILWOMAN_SOURCE_ORDER", "osm-only")

		expect(() => geocodeSwitches({})).toThrow(/Invalid MAILWOMAN_SOURCE_ORDER value "osm-only"/)
	})

	it("refuses osm-first and osm-first-strict when MAILWOMAN_DATA_POLICY refuses share-alike", () => {
		vi.stubEnv("MAILWOMAN_DATA_POLICY", "no-share-alike")

		expect(geocodeSwitches({}).sourceOrder).toBe(SOURCE_ORDER.RegistersFirst)
		expect(geocodeSwitches({ sourceOrder: SOURCE_ORDER.RegistersFirst }).sourceOrder).toBe(SOURCE_ORDER.RegistersFirst)

		expect(() => geocodeSwitches({}, { sourceOrder: SOURCE_ORDER.OSMFirst })).toThrow(
			/MAILWOMAN_DATA_POLICY refuses share-alike/
		)

		expect(() => geocodeSwitches({ sourceOrder: SOURCE_ORDER.OSMFirstStrict })).toThrow(
			/MAILWOMAN_DATA_POLICY refuses share-alike/
		)

		vi.stubEnv("MAILWOMAN_SOURCE_ORDER", "osm-first")

		expect(() => geocodeSwitches({})).toThrow(/MAILWOMAN_DATA_POLICY refuses share-alike/)

		vi.stubEnv("MAILWOMAN_SOURCE_ORDER", "osm-first-strict")

		expect(() => geocodeSwitches({})).toThrow(/MAILWOMAN_DATA_POLICY refuses share-alike/)

		vi.stubEnv("MAILWOMAN_DATA_POLICY", "strict")

		expect(() => geocodeSwitches({})).toThrow(/MAILWOMAN_DATA_POLICY refuses share-alike/)
	})

	it("allows osm-first when MAILWOMAN_DATA_POLICY refuses only unresolved", () => {
		expect(() => assertSourceOrderObligationsAccepted(SOURCE_ORDER.OSMFirst, "no-unresolved")).not.toThrow()
		expect(() => assertSourceOrderObligationsAccepted(SOURCE_ORDER.OSMFirstStrict, "no-unresolved")).not.toThrow()
		expect(() => assertSourceOrderObligationsAccepted(SOURCE_ORDER.OSMFirst, "standard")).not.toThrow()
	})

	it("defaults allowOSMStandardization to false and refuses opt-in under no-share-alike and strict", () => {
		expect(GEOCODE_SWITCH_DEFAULTS.allowOSMStandardization).toBe(false)
		expect(geocodeSwitches({}).allowOSMStandardization).toBe(false)
		expect(geocodeSwitches({ allowOSMStandardization: true }).allowOSMStandardization).toBe(true)

		vi.stubEnv("MAILWOMAN_DATA_POLICY", "no-share-alike")
		expect(geocodeSwitches({}).allowOSMStandardization).toBe(false)
		expect(() => geocodeSwitches({ allowOSMStandardization: true })).toThrow(OSMStandardizationRefusedError)

		vi.stubEnv("MAILWOMAN_DATA_POLICY", "strict")
		expect(geocodeSwitches({}).allowOSMStandardization).toBe(false)
		expect(() => geocodeSwitches({ allowOSMStandardization: true })).toThrow(OSMStandardizationRefusedError)

		expect(() => assertOSMStandardizationObligationsAccepted(true, "standard")).not.toThrow()
		expect(() => assertOSMStandardizationObligationsAccepted(true, "no-unresolved")).not.toThrow()
		expect(() => assertOSMStandardizationObligationsAccepted(false, "strict")).not.toThrow()
	})

	it("defaults learnedRanker and neuralSpanRetrieval to true, keeps corruptionHeadRouting false, and suppresses ODbL resolver hits when excludeOSMSources is true", async () => {
		expect(GEOCODE_SWITCH_DEFAULTS.learnedRanker).toBe(true)
		expect(GEOCODE_SWITCH_DEFAULTS.neuralSpanRetrieval).toBe(true)
		expect(GEOCODE_SWITCH_DEFAULTS.corruptionHeadRouting).toBe(false)

		const seenResolveOpts: ResolveOpts[] = []
		const seenFindPlaceQueries: Array<Parameters<NonNullable<Resolver["findPlace"]>>[0]> = []

		const baseResolver: Resolver = {
			artifactCoverage: null,
			async resolveTree(tree, opts) {
				seenResolveOpts.push(opts ?? {})

				return tree
			},
			async findPlace(query) {
				seenFindPlaceQueries.push(query)

				return [
					{
						...EMPTY_PLACE_FIELDS,
						id: 421_188_309,
						name: "Huambo",
						placetype: "locality",
						country: "AO",
						lat: -12.7761,
						lon: 15.7392,
						score: 6.1,
					},
					{
						...EMPTY_PLACE_FIELDS,
						id: 8_827_432_997_701,
						name: "Huambo",
						placetype: "locality",
						country: "PE",
						lat: -15.731,
						lon: -72.106,
						score: 3.5,
					},
				]
			},
		}

		const untouched = applyOSMSourceSuppression({ excludeOSMSources: false, resolver: baseResolver })

		expect(untouched.resolver).toBe(baseResolver)

		const suppressed = applyOSMSourceSuppression({ excludeOSMSources: true, resolver: baseResolver })

		expect(suppressed.resolver).not.toBe(baseResolver)
		expect(applyOSMSourceSuppression(suppressed).resolver).toBe(suppressed.resolver)

		const hits = await suppressed.resolver.findPlace!({ text: "Huambo", placetype: "locality" })

		expect(hits.map((hit) => hit.id)).toEqual([421_188_309])
		expect(seenFindPlaceQueries[0]?.excludeOSMSources).toBe(true)

		await suppressed.resolver.resolveTree({ raw: "Huambo", roots: [] }, {})
		expect(seenResolveOpts[0]?.excludeOSMSources).toBe(true)
	})

	it("keeps outcomeHeadOrdering off in GEOCODE_SWITCH_DEFAULTS and exposes V14_GEOCODE_SWITCH_DEFAULTS with outcomeHeadOrdering enabled", () => {
		expect(GEOCODE_SWITCH_DEFAULTS.outcomeHeadOrdering).toBe(false)
		expect(geocodeSwitches({}).outcomeHeadOrdering).toBe(false)
		expect(geocodeSwitches({ outcomeHeadOrdering: true }).outcomeHeadOrdering).toBe(true)
		expect(V14_GEOCODE_SWITCH_DEFAULTS.outcomeHeadOrdering).toBe(true)
		expect(geocodeSwitches(V14_GEOCODE_SWITCH_DEFAULTS).outcomeHeadOrdering).toBe(true)
	})
})
