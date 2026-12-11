// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { repairCandidateMojibake } from "#candidate/mojibake"

describe("repairCandidateMojibake", () => {
	test("repairs Quattroshapes U+00B5 micro sign to š in Slavic place names", () => {
		expect(repairCandidateMojibake("Ni\u00B5")).toBe("Niš")
		expect(repairCandidateMojibake("Vr\u00B5ac")).toBe("Vršac")
		expect(repairCandidateMojibake("Du\u00B5anovac")).toBe("Dušanovac")
		expect(repairCandidateMojibake("Nova Varo\u00B5")).toBe("Nova Varoš")
		expect(repairCandidateMojibake("Santo\u00B5ka")).toBe("Santoška")
		expect(repairCandidateMojibake("V\u00FD\u00B5kovice")).toBe("Výškovice")
		expect(repairCandidateMojibake("Kr\u00B5ko")).toBe("Krško")
		expect(repairCandidateMojibake("Vi\u00B5egrad")).toBe("Višegrad")
	})

	test("leaves clean Latin names and Greek U+03BC untouched", () => {
		expect(repairCandidateMojibake("Niš")).toBe("Niš")
		expect(repairCandidateMojibake("Belgrade")).toBe("Belgrade")
		expect(repairCandidateMojibake("Μυτιλήνη")).toBe("Μυτιλήνη")
		expect(repairCandidateMojibake("100 \u00B5")).toBe("100 \u00B5")
	})
})
