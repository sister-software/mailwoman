// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { isDeterministicDIGIPINDisplay, isDeterministicSpatial } from "#deterministic/spatial"
import { SpatialKind } from "#spatial.generated"

describe("isDeterministicDIGIPINDisplay", () => {
	it("accepts validated display-form DIGIPIN spans with at least one letter, including embedded spans", () => {
		const text = "89/1, Bellary Rd, 4P3-JK8-52C9, Bengaluru"
		const start = text.indexOf("4P3-JK8-52C9")

		const recognition = {
			kind: SpatialKind.DigipinDisplay,
			start,
			end: start + 12,
			validation: { status: "validated" },
		}

		expect(isDeterministicDIGIPINDisplay(recognition, text)).toBe(true)
		expect(isDeterministicSpatial(recognition, text)).toBe(false)
	})

	it("rejects all-digit 3-3-4 spans so phone numbers are never treated as DIGIPINs", () => {
		const text = "234-567-8932"

		const recognition = {
			kind: SpatialKind.DigipinDisplay,
			start: 0,
			end: text.length,
			validation: { status: "validated" },
		}

		expect(isDeterministicDIGIPINDisplay(recognition, text)).toBe(false)
		expect(isDeterministicSpatial(recognition, text)).toBe(false)
	})

	it("rejects non-validated or non-display-form spans", () => {
		const text = "4P3-JK8-52C9"

		expect(
			isDeterministicDIGIPINDisplay(
				{ kind: SpatialKind.DigipinDisplay, start: 0, end: text.length, validation: { status: "rejected" } },
				text
			)
		).toBe(false)

		expect(
			isDeterministicDIGIPINDisplay(
				{ kind: SpatialKind.DigipinCompact, start: 0, end: text.length, validation: { status: "validated" } },
				text
			)
		).toBe(false)
	})
})
