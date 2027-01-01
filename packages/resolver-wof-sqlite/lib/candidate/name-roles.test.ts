// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Tests {@link stampNameRoles}, pass 3c of the candidate build.
 *
 *   Its two detectors decide which alias rows receive a `name_role`.
 *
 *   Each case is one of the checks the detectors are made of, because the failure
 *   mode is a check widening without a failing test: `gloss` is an anomaly signal
 *   that must never reach a place with measured prominence or an admin placetype
 *   (a country legitimately has a name in every language), and `abbr` is a provenance signal
 *   that must never reach a variant recorded in a language the country doesn't speak.
 *   Both stamp non-primary rows only.
 */

import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { stampNameRoles } from "#candidate/name-roles"
import type { PlaceAttrs } from "#candidate/place-attrs"
import { CANDIDATE_COLUMNS, type CandidateDatabase, createCandidateStagingTables } from "#candidate/schema"
import { normalizeLocalityForKey } from "#labels/street"
import type { WOFDatabase } from "#schema"

const CCODES = new Map([
	["FR", 0],
	["US", 1],
	["ES", 2],
	["RU", 3],
	["CN", 4],
	["JP", 5],
	["IN", 6],
	["PS", 7],
	["ZA", 8],
	["CA", 9],
	["BY", 10],
	["UA", 11],
])

const PTCODES = new Map([
	["locality", 0],
	["country", 1],
])

/**
 * Fixture-scale stand-in for {@link GLOSS_KEY_THRESHOLD}: the production threshold is a property of
 * the real key distribution, so a test that reused it would need 50 aliases per place to say anything.
 */
const THRESHOLD = 3

interface PlaceSpec {
	sid: number
	name: string
	country: "FR" | "US" | "ES" | "RU" | "CN" | "JP" | "IN" | "PS" | "ZA" | "CA" | "BY" | "UA"
	placetype: "locality" | "country"
	pop?: number
	imp?: number | null
	aliases: string[]
}

interface NameSpec {
	sid: number
	name: string
	language: string
	privateuse?: string
}

/**
 * Stage each place's primary row plus one non-primary row per alias, then run the
 * detectors over the result and read the stamps back.
 */
async function stamp(places: PlaceSpec[], names: NameSpec[] | null) {
	using src = DatabaseClient.temp<WOFDatabase>()
	using kdb = DatabaseClient.temp<CandidateDatabase>()

	await createCandidateStagingTables(kdb)

	if (names) {
		src.exec(
			"CREATE TABLE names (id INTEGER NOT NULL, name TEXT NOT NULL, language TEXT NOT NULL DEFAULT '', privateuse TEXT NOT NULL DEFAULT '')"
		)

		const insert = src.prepare("INSERT INTO names VALUES (?, ?, ?, ?)")

		for (const n of names) {
			insert.run(n.sid, n.name, n.language, n.privateuse ?? "")
		}
	}

	const attrs = new Map<number, PlaceAttrs>()
	const keyCounts = new Map<number, number>()
	const insStage = kdb.prepare(`INSERT INTO cand_stage VALUES (${CANDIDATE_COLUMNS.map(() => "?").join(", ")})`)

	for (const spec of places) {
		const pkey = normalizeLocalityForKey(spec.name)

		const a: PlaceAttrs = {
			cid: CCODES.get(spec.country)!,
			rid: 0,
			ptid: PTCODES.get(spec.placetype)!,
			name: spec.name,
			lat: 0,
			lon: 0,
			mnLat: 0,
			mnLon: 0,
			mxLat: 0,
			mxLon: 0,
			pop: spec.pop ?? 0,
			neg: 0,
			pkey,
			imp: spec.imp ?? null,
		}

		attrs.set(spec.sid, a)

		const keys = [pkey, ...spec.aliases.map((alias) => normalizeLocalityForKey(alias))]

		for (const [i, key] of keys.entries()) {
			insStage.run(
				key,
				a.cid,
				a.rid,
				a.ptid,
				a.neg,
				spec.sid,
				a.name,
				0,
				0,
				0,
				0,
				0,
				0,
				a.pop,
				i === 0 ? 1 : 0,
				a.imp,
				null,
				null,
				null,
				null
			)
		}

		keyCounts.set(spec.sid, new Set(keys).size)
	}

	const messages: string[] = []

	const result = stampNameRoles({
		src,
		out: kdb,
		attrs,
		keyCounts,
		glossThreshold: THRESHOLD,
		ptcodes: PTCODES,
		ccodes: CCODES,
		progress: (_phase, message) => messages.push(message),
	})

	const rows = allRows<{
		spr_id: number
		name_key: string
		is_primary: number
		name_role: string | null
	}>(kdb.prepare("SELECT spr_id, name_key, is_primary, name_role FROM cand_stage"))

	const roleOf = new Map(rows.map((r) => [`${r.spr_id}:${r.name_key}`, r.name_role]))

	return { ...result, rows, roleOf, messages }
}

describe("stampNameRoles: the gloss anomaly detector", () => {
	test("stamps the alias rows of a key-tail place with no measured prominence", async () => {
		const { roleGloss, rows, roleOf } = await stamp(
			[{ sid: 1, name: "Poisson", country: "FR", placetype: "locality", aliases: ["Fish", "Pesce", "Pescado"] }],
			[]
		)

		expect(roleGloss).toBe(3)
		expect(roleOf.get("1:poisson")).toBeNull()
		expect(rows.filter((r) => r.name_role === "gloss").every((r) => r.is_primary === 0)).toBe(true)
	})

	test("refuses a place below the key-count threshold", async () => {
		const { roleGloss, keyTailPlaces } = await stamp(
			[{ sid: 1, name: "Poisson", country: "FR", placetype: "locality", aliases: ["Fish"] }],
			[]
		)

		expect(keyTailPlaces).toBe(0)
		expect(roleGloss).toBe(0)
	})

	test("prominence rescues a famous place — population OR a measured importance", async () => {
		const { roleGloss, keyTailPlaces } = await stamp(
			[
				{
					sid: 1,
					name: "New York",
					country: "US",
					placetype: "locality",
					pop: 8_000_000,
					aliases: ["Nueva York", "Nova Iorque", "Neuyork"],
				},
				{
					sid: 2,
					name: "Sunday",
					country: "US",
					placetype: "locality",
					imp: 0.4,
					aliases: ["Dimanche", "Domingo", "Sonntag"],
				},
			],
			[]
		)

		// Both are in the tail the detector reports on.
		// Neither is stamped.
		expect(keyTailPlaces).toBe(2)
		expect(roleGloss).toBe(0)
	})

	test("never flags an admin placetype, where an exonym set is the expected shape", async () => {
		const { roleGloss, keyTailPlaces } = await stamp(
			[
				{
					sid: 1,
					name: "France",
					country: "FR",
					placetype: "country",
					aliases: ["Francia", "Frankreich", "Frankrijk"],
				},
			],
			[]
		)

		expect(keyTailPlaces).toBe(1)
		expect(roleGloss).toBe(0)
	})
})

describe("stampNameRoles: the abbr provenance detector", () => {
	test("stamps a variant recorded in one of the country's official languages", async () => {
		const { roleAbbr, roleOf } = await stamp(
			[{ sid: 1, name: "Toledo", country: "ES", placetype: "locality", aliases: ["Tolete"] }],
			[{ sid: 1, name: "Tolete", language: "spa", privateuse: "variant" }]
		)

		expect(roleAbbr).toBe(1)
		expect(roleOf.get("1:tolete")).toBe("abbr")
	})

	test("refuses a variant in a language the country does not speak", async () => {
		const { roleAbbr, roleOf } = await stamp(
			[{ sid: 1, name: "Toledo", country: "ES", placetype: "locality", aliases: ["Tolete"] }],
			[{ sid: 1, name: "Tolete", language: "cat", privateuse: "variant" }]
		)

		expect(roleAbbr).toBe(0)
		expect(roleOf.get("1:tolete")).toBeNull()
	})

	test("takes an abbreviation/short name by KIND, whatever language column it arrives in", async () => {
		const { roleAbbr, roleOf } = await stamp(
			[{ sid: 1, name: "Toledo", country: "ES", placetype: "locality", aliases: ["TO", "Tol"] }],
			[
				{ sid: 1, name: "TO", language: "abbr" },
				{ sid: 1, name: "Tol", language: "short" },
			]
		)

		expect(roleAbbr).toBe(2)
		expect(roleOf.get("1:to")).toBe("abbr")
		expect(roleOf.get("1:tol")).toBe("abbr")
	})

	test("wins the row where both detectors fire — gloss only fills what abbr left unclaimed", async () => {
		const { roleAbbr, roleGloss, roleOf } = await stamp(
			[{ sid: 1, name: "Poisson", country: "FR", placetype: "locality", aliases: ["Fish", "Pesce", "Pescado"] }],
			[{ sid: 1, name: "Fish", language: "eng", privateuse: "variant" }]
		)

		expect(roleAbbr).toBe(1)
		expect(roleOf.get("1:fish")).toBe("abbr")
		// The other two alias rows still take the anomaly stamp.
		expect(roleGloss).toBe(2)
		expect(roleOf.get("1:pesce")).toBe("gloss")
	})

	test("says so when the source carries no `names` table, and still runs the gloss detector", async () => {
		const { roleAbbr, roleGloss, messages } = await stamp(
			[{ sid: 1, name: "Poisson", country: "FR", placetype: "locality", aliases: ["Fish", "Pesce", "Pescado"] }],
			null
		)

		expect(roleAbbr).toBe(0)
		expect(roleGloss).toBe(3)
		// Zero abbr stamps from a skipped detector is a different fact from zero variants found.
		expect(messages.some((m) => m.includes("no `names` table"))).toBe(true)
	})
})

describe("stampNameRoles: the key-tail census", () => {
	test("reports the stamped fraction with its denominator", async () => {
		const { keyTailPlaces, keyTailWithRole } = await stamp(
			[
				{ sid: 1, name: "Poisson", country: "FR", placetype: "locality", aliases: ["Fish", "Pesce", "Pescado"] },
				{
					sid: 2,
					name: "New York",
					country: "US",
					placetype: "locality",
					pop: 8_000_000,
					aliases: ["Nueva York", "Nova Iorque", "Neuyork"],
				},
				{ sid: 3, name: "Toledo", country: "ES", placetype: "locality", aliases: ["Tolete"] },
			],
			[]
		)

		// Toledo is below the threshold, so it isn't in the denominator.
		// New York is present.
		// It has no role.
		expect(keyTailPlaces).toBe(2)
		expect(keyTailWithRole).toBe(1)
	})
})

describe("stampNameRoles: the foreign-script detector", () => {
	test("exempts Latin aliases on non-Latin countries (moskva, peking, tokio)", async () => {
		const { roleForeignScript, roleOf } = await stamp(
			[
				{ sid: 1, name: "Москва", country: "RU", placetype: "locality", pop: 11_503_501, aliases: ["Moskva"] },
				{ sid: 2, name: "北京市", country: "CN", placetype: "locality", pop: 19_612_368, aliases: ["Peking"] },
				{ sid: 3, name: "東京都", country: "JP", placetype: "locality", pop: 13_159_388, aliases: ["Tokio"] },
			],
			[]
		)

		expect(roleForeignScript).toBe(0)
		expect(roleOf.get("1:moskva")).not.toBe("foreign-script")
		expect(roleOf.get("2:peking")).toBeNull()
		expect(roleOf.get("3:tokio")).toBeNull()
	})

	test("exempts regional official scripts from COUNTRY_WRITTEN_SCRIPTS (சென்னை in IN, בית לחם in PS)", async () => {
		const { roleForeignScript, roleOf } = await stamp(
			[
				{ sid: 1, name: "Chennai", country: "IN", placetype: "locality", pop: 4_646_732, aliases: ["சென்னை"] },
				{
					sid: 2,
					name: "Bethlehem (Beit Lahm)",
					country: "PS",
					placetype: "locality",
					aliases: ["בית לחם"],
				},
			],
			[]
		)

		expect(roleForeignScript).toBe(0)
		expect(roleOf.get("1:சென்னை")).toBeNull()
		expect(roleOf.get("2:בית לחם")).toBeNull()
	})

	test("stamps non-Latin foreign-script aliases on US and ZA namesakes, never primary rows", async () => {
		const { roleForeignScript, roleOf } = await stamp(
			[
				{
					sid: 1,
					name: "Mount Tabor",
					country: "US",
					placetype: "locality",
					pop: 211,
					aliases: ["הר תבור", "Фавор", "Berg Tabor"],
				},
				{
					sid: 2,
					name: "Bethlehem",
					country: "ZA",
					placetype: "locality",
					pop: 83_654,
					aliases: ["בית לחם"],
				},
				{
					sid: 3,
					name: "הר תבור",
					country: "US",
					placetype: "locality",
					aliases: [],
				},
			],
			[]
		)

		expect(roleForeignScript).toBe(3)
		expect(roleOf.get("1:הר תבור")).toBe("foreign-script")
		expect(roleOf.get("1:фавор")).toBe("foreign-script")
		expect(roleOf.get("1:berg tabor")).toBeNull()
		expect(roleOf.get("2:בית לחם")).toBe("foreign-script")
		// A primary row never receives foreign-script, whatever its script.
		expect(roleOf.get("3:הר תבור")).toBeNull()
	})

	test("runs before gloss so zero-population key-tail hamlets take foreign-script on non-Latin exonyms", async () => {
		const { roleForeignScript, roleGloss, roleOf } = await stamp(
			[
				{
					sid: 1,
					name: "Sunset",
					country: "US",
					placetype: "locality",
					pop: 0,
					aliases: ["Закат", "شروق الشمس", "Coucher de soleil", "Sonnenuntergang"],
				},
			],
			[]
		)

		expect(roleForeignScript).toBe(2)
		expect(roleGloss).toBe(2)
		expect(roleOf.get("1:закат")).toBe("foreign-script")
		expect(roleOf.get("1:شروق الشمس")).toBe("foreign-script")
		expect(roleOf.get("1:coucher de soleil")).toBe("gloss")
		expect(roleOf.get("1:sonnenuntergang")).toBe("gloss")
	})

	test("runs before variant so Cyrillic exonyms on Latin-script namesakes take foreign-script while legitimate variants stay variant", async () => {
		const { roleForeignScript, roleVariant, roleOf } = await stamp(
			[
				{ sid: 1, name: "Odessa", country: "US", placetype: "locality", pop: 114_428, aliases: ["Одесса"] },
				{ sid: 2, name: "London", country: "CA", placetype: "locality", pop: 422_324, aliases: ["Лондон"] },
				{ sid: 3, name: "Брэст", country: "BY", placetype: "locality", pop: 343_985, aliases: ["Brest"] },
				{ sid: 4, name: "Харьков", country: "UA", placetype: "locality", pop: 1_430_885, aliases: ["Харків"] },
				{ sid: 5, name: "Одесса", country: "UA", placetype: "locality", pop: 1_015_826, aliases: ["Одеса"] },
			],
			[]
		)

		expect(roleForeignScript).toBe(2)
		expect(roleVariant).toBe(2)
		expect(roleOf.get("1:одесса")).toBe("foreign-script")
		expect(roleOf.get("2:лондон")).toBe("foreign-script")
		expect(roleOf.get("3:brest")).toBe("variant")
		expect(roleOf.get("4:харків")).toBe("variant")
		// Home-script Cyrillic in UA is never foreign-script (0.833 < 0.85 stays unstamped rather than variant).
		expect(roleOf.get("5:одеса")).toBeNull()
	})
})
