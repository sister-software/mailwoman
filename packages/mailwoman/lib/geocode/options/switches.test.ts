// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OSMStandardizationRefusedError } from "@mailwoman/license/refusals"
import { afterEach, describe, expect, it, vi } from "vitest"

import { SOURCE_ORDER } from "#geocode/options/source-order"
import {
	assertOSMStandardizationObligationsAccepted,
	assertSourceOrderObligationsAccepted,
	GEOCODE_SWITCH_DEFAULTS,
	geocodeSwitches,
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
})
