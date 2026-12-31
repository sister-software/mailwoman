// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	CONTINENT_IDS,
	ECONOMIC_CLASSIFICATION_IDS,
	ECONOMIC_FORUM_IDS,
	GROUPING_IDS,
	POLITICAL_ORG_IDS,
	TRADE_UNION_IDS,
} from "#artifacts/groupings/groupings"
import {
	getGrouping,
	groupingMembers,
	groupingsOf,
	isContinentID,
	isEconomicClassificationID,
	isEconomicForumID,
	isPoliticalOrgID,
	isTradeUnionID,
} from "#groupings"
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

	it("partitions GROUPING_IDS across the five subcategory tuples without overlap or omission", () => {
		const byCategory = [
			{ category: "economic-classification", ids: ECONOMIC_CLASSIFICATION_IDS, guard: isEconomicClassificationID },
			{ category: "economic-forum", ids: ECONOMIC_FORUM_IDS, guard: isEconomicForumID },
			{ category: "trade-union", ids: TRADE_UNION_IDS, guard: isTradeUnionID },
			{ category: "political-org", ids: POLITICAL_ORG_IDS, guard: isPoliticalOrgID },
			{ category: "continent", ids: CONTINENT_IDS, guard: isContinentID },
		] as const

		const seen = new Set<string>()

		for (const { category, ids, guard } of byCategory) {
			for (const id of ids) {
				expect(seen.has(id), `${id} duplicated across subcategory tuples`).toBe(false)
				seen.add(id)
				expect(getGrouping(id).category).toBe(category)
				expect(guard(id)).toBe(true)
			}

			for (const other of byCategory) {
				if (other.category === category) continue

				for (const id of other.ids) {
					expect(guard(id), `${category} guard on ${id}`).toBe(false)
				}
			}

			expect(guard("not-a-grouping")).toBe(false)
		}

		expect([...seen].toSorted()).toEqual([...GROUPING_IDS].toSorted())
	})

	it("includes EU member states and EFTA states in eea with inception and Brexit dates preserved", () => {
		const codes = (at: string) => groupingMembers("eea", { at }).map((member) => member.code)

		const active2026 = codes("2026-12-27")

		expect(active2026).toHaveLength(30)

		for (const code of ["FR", "ES", "IT", "PL", "IS", "LI", "NO"]) {
			expect(active2026, `${code} in eea on 2026-12-27`).toContain(code)
		}

		expect(active2026).not.toContain("GB")
		expect(codes("2019-06-01")).toContain("GB")
		expect(codes("2019-06-01")).toHaveLength(31)
		expect(codes("2020-02-01")).not.toContain("GB")
		expect(codes("1993-12-31")).toEqual([])
	})

	it("excludes observer MX and post-suspension VE from active mercosur members", () => {
		const codes = (at: string) => groupingMembers("mercosur", { at }).map((member) => member.code)

		expect(codes("2026-12-27")).toEqual(["AR", "BO", "BR", "PY", "UY"])
		expect(codes("2015-01-01")).toContain("VE")
		expect(codes("2015-01-01")).not.toContain("MX")
		expect(codes("2016-12-02")).not.toContain("VE")
	})
})
