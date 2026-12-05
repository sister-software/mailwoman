// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { afterEach, describe, expect, it, vi } from "vitest"

import { SOURCE_ORDER } from "#geocode/options/source-order"
import {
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

	it("refuses osm-first and osm-first-strict when MAILWOMAN_REFUSE_OBLIGATIONS refuses share-alike", () => {
		vi.stubEnv("MAILWOMAN_REFUSE_OBLIGATIONS", "share-alike")

		expect(geocodeSwitches({}).sourceOrder).toBe(SOURCE_ORDER.RegistersFirst)
		expect(geocodeSwitches({ sourceOrder: SOURCE_ORDER.RegistersFirst }).sourceOrder).toBe(SOURCE_ORDER.RegistersFirst)

		expect(() => geocodeSwitches({}, { sourceOrder: SOURCE_ORDER.OSMFirst })).toThrow(
			/MAILWOMAN_REFUSE_OBLIGATIONS refuses share-alike/
		)

		expect(() => geocodeSwitches({ sourceOrder: SOURCE_ORDER.OSMFirstStrict })).toThrow(
			/MAILWOMAN_REFUSE_OBLIGATIONS refuses share-alike/
		)

		vi.stubEnv("MAILWOMAN_SOURCE_ORDER", "osm-first")

		expect(() => geocodeSwitches({})).toThrow(/MAILWOMAN_REFUSE_OBLIGATIONS refuses share-alike/)

		vi.stubEnv("MAILWOMAN_SOURCE_ORDER", "osm-first-strict")

		expect(() => geocodeSwitches({})).toThrow(/MAILWOMAN_REFUSE_OBLIGATIONS refuses share-alike/)
	})

	it("allows osm-first when MAILWOMAN_REFUSE_OBLIGATIONS refuses only unresolved", () => {
		expect(() => assertSourceOrderObligationsAccepted(SOURCE_ORDER.OSMFirst, "unresolved")).not.toThrow()
		expect(() => assertSourceOrderObligationsAccepted(SOURCE_ORDER.OSMFirstStrict, "unresolved")).not.toThrow()
	})
})
