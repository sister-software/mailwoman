// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { GROUPING_IDS } from "#artifacts/groupings/groupings"
import { getGrouping, groupingMembers, groupingsOf } from "#groupings"
import { getCountryByAlpha2 } from "#iso3166/records"

describe("groupingMembers", () => {
	it("answers on a date: the United Kingdom is an EU member before 2020-01-31 and not after", () => {
		const codes = (at: string) => groupingMembers("eu", { at }).map((member) => member.code)

		expect(codes("2019-06-01")).toContain("GB")
		expect(codes("2020-06-01")).not.toContain("GB")
	})

	it("agrees with groupingsOf for every answering grouping on one date", () => {
		const at = "2026-11-24"

		for (const id of GROUPING_IDS) {
			if (getGrouping(id).blockedBy.length) continue

			for (const member of groupingMembers(id, { at })) {
				expect(groupingsOf(member.code, { at }), `${member.code} in ${id}`).toContain(id)
			}
		}
	})

	it("states an ISO 3166-1 record for every member whose code status is ISO", () => {
		for (const id of GROUPING_IDS) {
			if (getGrouping(id).blockedBy.length) continue

			for (const member of groupingMembers(id, { at: "2026-11-24" })) {
				if (member.codeStatus === "source-extension") continue

				expect(getCountryByAlpha2(member.code), `${member.code} in ${id}`).not.toBeNull()
			}
		}
	})

	it("refuses a date outside YYYY-MM-DD", () => {
		expect(() => groupingMembers("g7", { at: "2026" })).toThrow(RangeError)
	})

	it("answers all seven geographic continent groupings with transcontinental metadata and statement provenance", () => {
		const at = "2026-12-10"
		const continents = ["europe", "africa", "asia", "north-america", "south-america", "oceania", "antarctica"] as const

		for (const id of continents) {
			const record = getGrouping(id)

			expect(record.kind).toBe("continent")
			expect(record.blockedBy).toEqual([])
			expect(groupingMembers(id, { at }).length).toBeGreaterThan(0)
		}

		const europe = groupingMembers("europe", { at })
		const byCode = new Map(europe.map((member) => [member.code, member]))

		expect(byCode.get("GB")?.transcontinental).toBe(false)
		expect(byCode.get("GB")?.continents).toEqual(["europe"])
		expect(byCode.get("GB")?.evidence.length).toBeGreaterThan(0)

		for (const code of ["AZ", "CY", "GE", "KZ", "RU", "TR"]) {
			const member = byCode.get(code)

			expect(member, `${code} in europe`).toBeDefined()
			expect(member?.transcontinental, `${code} transcontinental`).toBe(true)
			expect(member?.continents, `${code} continents`).toContain("europe")
			expect(member?.continents, `${code} continents`).toContain("asia")

			expect(
				member?.evidence.every((item) => item.startsWith("wikidata:")),
				`${code} provenance`
			).toBe(true)
		}

		// Date scoping excludes ended historical continent claims (US ended Asian territory claim in 1946).
		const asiaNow = groupingMembers("asia", { at }).map((member) => member.code)
		const asia1930 = groupingMembers("asia", { at: "1930-01-01" }).map((member) => member.code)

		expect(asiaNow).not.toContain("US")
		expect(asia1930).toContain("US")
	})
})
