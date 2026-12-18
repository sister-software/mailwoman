// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { formatAddressRow } from "#address/format"
import { POSTAL_DESIGNATOR_TABLES } from "#designators/tables"
import { IN_POSTAL_DESIGNATORS, IN_STATE_ABBREVIATIONS, resolveINCityAlias, resolveINStateName } from "#in"

describe("India codex module", () => {
	it("resolves ISO 3166-2:IN abbreviations and historical state aliases", () => {
		expect(Object.keys(IN_STATE_ABBREVIATIONS)).toHaveLength(36)
		expect(resolveINStateName("KA")).toBe("Karnataka")
		expect(resolveINStateName("ka")).toBe("Karnataka")
		expect(resolveINStateName("DL")).toBe("Delhi")
		expect(resolveINStateName("Orissa")).toBe("Odisha")
		expect(resolveINStateName("OR")).toBe("Odisha")
		expect(resolveINStateName("TG")).toBe("Telangana")
		expect(resolveINStateName("Pondicherry")).toBe("Puducherry")
		expect(resolveINStateName("Unknown")).toBeNull()
	})

	it("resolves renamed Indian city aliases to their official spellings", () => {
		expect(resolveINCityAlias("Bangalore")).toBe("Bengaluru")
		expect(resolveINCityAlias("bombay")).toBe("Mumbai")
		expect(resolveINCityAlias("Madras")).toBe("Chennai")
		expect(resolveINCityAlias("Calcutta")).toBe("Kolkata")
		expect(resolveINCityAlias("Gurgaon")).toBe("Gurugram")
		expect(resolveINCityAlias("Allahabad")).toBe("Prayagraj")
		expect(resolveINCityAlias("Bengaluru")).toBeNull()
	})

	it("registers IN_POSTAL_DESIGNATORS in POSTAL_DESIGNATOR_TABLES", () => {
		expect(POSTAL_DESIGNATOR_TABLES).toContain(IN_POSTAL_DESIGNATORS)
	})

	it("renders unit ahead of venue and street in the IN postal layout", () => {
		const rendered = formatAddressRow(
			{
				unit: "Flat 408",
				venue: "Tagore Road Hostel",
				house_number: "32/1",
				street: "Tagore Road",
				dependent_locality: "Jayanagar",
				locality: "Bengaluru",
				region: "Karnataka",
				postcode: "560082",
				country: "India",
			},
			"IN",
			{ singleLine: true }
		)!

		expect(rendered.raw).toContain("Flat 408")
		expect(rendered.raw.indexOf("Flat 408")).toBeLessThan(rendered.raw.indexOf("Tagore Road Hostel"))
		expect(rendered.raw.indexOf("Tagore Road Hostel")).toBeLessThan(rendered.raw.indexOf("32/1, Tagore Road"))
		expect(rendered.components.unit).toBe("Flat 408")
	})
})
