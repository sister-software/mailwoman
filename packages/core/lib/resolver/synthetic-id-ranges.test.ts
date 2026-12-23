// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The synthetic ID registry requires every base to be distinct, ascending
 *   and above any real WOF ID, with room before the next base.
 *
 *   Two builder pairs once shared a base: NZ localities and Code-Point, plus CZ districts and NI OSM.
 *   Each pair kept its own docstring of the ranges it believed taken.
 */

import { describe, expect, test } from "vitest"

import {
	assignSyntheticPostcodeIDs,
	CODEPOINT_ID_BASE,
	formatPlaceID,
	FR_BAN_LOCALITY_ID_BASE,
	frBANCommuneID,
	GEONAMES_ID_BASE,
	GEONAMES_INTL_POSTAL_ID_BASE,
	GEONAMES_POSTAL_ID_BASE,
	INDIA_POST_POSTAL_ID_BASE,
	INDIA_POST_POSTAL_ID_END,
	indiaPostPINID,
	isMailwomanWOFID,
	isODbLPlaceID,
	isODbLSyntheticPlaceID,
	isOverturePartID,
	isOverturePostalID,
	isSyntheticPlaceID,
	isSyntheticPostcodeID,
	isValidPostcodePlaceID,
	isWOFPlaceID,
	LEGACY_GEONAMES_INTL_ID_BASE,
	MAILWOMAN_RESERVED_WOF_IDS,
	MAILWOMAN_WOF_ID_BASE,
	MAILWOMAN_WOF_ID_END,
	nextMailwomanWOFID,
	NI_OSM_ID_BASE,
	NL_PC6_ID_BASE,
	NZ_LOCALITY_ID_BASE,
	ODBL_SYNTHETIC_ID_RANGES,
	OVERTURE_ID_BASE,
	OVERTURE_POSTAL_ID_BASE,
	parsePlaceID,
	placeIDSource,
	sprIDFromPlaceID,
	SYNTHETIC_ID_RANGE_MIN_WIDTH,
	SYNTHETIC_ID_RANGES,
	syntheticIDRangeOf,
	TW_DISTRICT_ID_BASE,
	WOF_ID_CEILING,
	WOF_POSTAL_ID_FLOOR,
} from "#resolver/synthetic-id-ranges"

describe("SYNTHETIC_ID_RANGES", () => {
	test("every base is distinct", () => {
		const bases = SYNTHETIC_ID_RANGES.map((r) => r.base)

		expect(new Set(bases).size).toBe(bases.length)
	})

	test("the table is ascending, and each range has at least the minimum width before the next base", () => {
		for (let i = 1; i < SYNTHETIC_ID_RANGES.length; i++) {
			const previous = SYNTHETIC_ID_RANGES[i - 1]!
			const current = SYNTHETIC_ID_RANGES[i]!

			expect(current.base - previous.base, `${previous.name} → ${current.name}`).toBeGreaterThanOrEqual(
				SYNTHETIC_ID_RANGE_MIN_WIDTH
			)
		}
	})

	test("every base is above any real WOF id and safe as a JavaScript integer", () => {
		for (const { name, base } of SYNTHETIC_ID_RANGES) {
			expect(base, name).toBeGreaterThan(WOF_ID_CEILING)
			expect(Number.isSafeInteger(base + SYNTHETIC_ID_RANGE_MIN_WIDTH), name).toBe(true)
		}
	})

	test("the mailwoman WOF range sits above upstream WOF ids and below every synthetic base", () => {
		expect(MAILWOMAN_WOF_ID_BASE).toBeGreaterThan(WOF_ID_CEILING)

		for (const { name, base } of SYNTHETIC_ID_RANGES) {
			expect(MAILWOMAN_WOF_ID_END, name).toBeLessThanOrEqual(base)
		}
	})
})

describe("isOverturePartID", () => {
	test("admits the whole Overture range and nothing either side of it", () => {
		expect(isOverturePartID(OVERTURE_ID_BASE)).toBe(true)
		expect(isOverturePartID(GEONAMES_ID_BASE - 1)).toBe(true)
		expect(isOverturePartID(OVERTURE_ID_BASE - 1)).toBe(false)
		expect(isOverturePartID(GEONAMES_ID_BASE)).toBe(false)
	})
})

describe("nextMailwomanWOFID", () => {
	test("starts the range at its base and continues past the largest minted id, ignoring ids outside it", () => {
		expect(nextMailwomanWOFID([])).toBe(MAILWOMAN_WOF_ID_BASE)

		expect(nextMailwomanWOFID([85_806_761, MAILWOMAN_WOF_ID_BASE + 4, MAILWOMAN_WOF_ID_BASE + 1])).toBe(
			MAILWOMAN_WOF_ID_BASE + 5
		)
	})

	test("passes over an id reserved for a property or source definition", () => {
		for (const reserved of MAILWOMAN_RESERVED_WOF_IDS.keys()) {
			const next = nextMailwomanWOFID([reserved - 1])

			expect(next).toBeGreaterThan(reserved)
			expect(MAILWOMAN_RESERVED_WOF_IDS.has(next)).toBe(false)
		}
	})

	test("reserves each id inside the range, for one definition of one repository", () => {
		const definitions = new Set<string>()

		for (const [id, { repository, definition }] of MAILWOMAN_RESERVED_WOF_IDS) {
			expect(isMailwomanWOFID(id)).toBe(true)
			expect(definition).not.toBe("")

			definitions.add(`${repository} ${definition}`)
		}

		expect(definitions.size).toBe(MAILWOMAN_RESERVED_WOF_IDS.size)
	})

	test("refuses to mint past the range", () => {
		expect(() => nextMailwomanWOFID([MAILWOMAN_WOF_ID_END - 1])).toThrow("the mailwoman WOF id range ends at")
	})
})

describe("synthetic postcode ranges and source classification", () => {
	test("assignSyntheticPostcodeIDs is deterministic, order-independent, and disjoint across countries", () => {
		const caA = assignSyntheticPostcodeIDs("CA", ["K1A 0B1", "M5V 3L9", "V6B 1A1"], OVERTURE_POSTAL_ID_BASE)
		const caB = assignSyntheticPostcodeIDs("ca", ["V6B 1A1", "K1A 0B1", "M5V 3L9"], OVERTURE_POSTAL_ID_BASE)

		expect([...caA.entries()]).toEqual([...caB.entries()])

		const es = assignSyntheticPostcodeIDs("ES", ["K1A 0B1", "28001"], OVERTURE_POSTAL_ID_BASE)

		expect(caA.get("K1A 0B1")).not.toBe(es.get("K1A 0B1"))

		for (const id of [...caA.values(), ...es.values()]) {
			expect(isOverturePostalID(id)).toBe(true)
			expect(isSyntheticPostcodeID(id)).toBe(true)
			expect(isValidPostcodePlaceID(id)).toBe(true)
			expect(isWOFPlaceID(id)).toBe(false)
			expect(placeIDSource(id)).toBe("overture-postal")
			expect(formatPlaceID(id)).toBe(`overture-postal:${id}`)
		}
	})

	test("classifies every synthetic postcode range as synthetic postcode and admin ranges as non-postcode", () => {
		for (const base of [
			GEONAMES_POSTAL_ID_BASE,
			NL_PC6_ID_BASE,
			CODEPOINT_ID_BASE,
			NI_OSM_ID_BASE,
			OVERTURE_POSTAL_ID_BASE,
			GEONAMES_INTL_POSTAL_ID_BASE,
		]) {
			expect(isSyntheticPlaceID(base)).toBe(true)
			expect(isSyntheticPostcodeID(base)).toBe(true)
			expect(isValidPostcodePlaceID(base)).toBe(true)
		}

		for (const base of [
			OVERTURE_ID_BASE,
			GEONAMES_ID_BASE,
			NZ_LOCALITY_ID_BASE,
			TW_DISTRICT_ID_BASE,
			FR_BAN_LOCALITY_ID_BASE,
		]) {
			expect(isSyntheticPlaceID(base)).toBe(true)
			expect(isSyntheticPostcodeID(base)).toBe(false)
			expect(isValidPostcodePlaceID(base)).toBe(false)
		}

		expect(syntheticIDRangeOf(INDIA_POST_POSTAL_ID_END)).toBeNull()
		expect(isSyntheticPostcodeID(INDIA_POST_POSTAL_ID_END)).toBe(false)
	})

	test("isValidPostcodePlaceID rejects Null Island, low sequential ids, and unregistered gaps", () => {
		expect(isValidPostcodePlaceID(0)).toBe(false)
		expect(isValidPostcodePlaceID(1)).toBe(false)
		expect(isValidPostcodePlaceID(843_739)).toBe(false)
		expect(isValidPostcodePlaceID(WOF_POSTAL_ID_FLOOR - 1)).toBe(false)
		expect(isValidPostcodePlaceID(WOF_POSTAL_ID_FLOOR)).toBe(true)
		expect(isValidPostcodePlaceID(421_307_191)).toBe(true)
		expect(isValidPostcodePlaceID(WOF_ID_CEILING)).toBe(false)
		expect(isValidPostcodePlaceID(LEGACY_GEONAMES_INTL_ID_BASE + 1)).toBe(false)
		expect(isValidPostcodePlaceID(MAILWOMAN_WOF_ID_BASE)).toBe(true)
	})

	test("formatPlaceID and parsePlaceID label ids by source and reject non-gazetteer prefixes", () => {
		expect(formatPlaceID(85_633_793)).toBe("wof:85633793")
		expect(formatPlaceID(MAILWOMAN_WOF_ID_BASE + 1)).toBe(`wof:${MAILWOMAN_WOF_ID_BASE + 1}`)
		expect(formatPlaceID(OVERTURE_ID_BASE + 7)).toBe(`overture:${OVERTURE_ID_BASE + 7}`)
		expect(formatPlaceID(GEONAMES_POSTAL_ID_BASE + 5)).toBe(`geonames-postal:${GEONAMES_POSTAL_ID_BASE + 5}`)
		expect(formatPlaceID(OVERTURE_POSTAL_ID_BASE + 9)).toBe(`overture-postal:${OVERTURE_POSTAL_ID_BASE + 9}`)

		expect(formatPlaceID(GEONAMES_INTL_POSTAL_ID_BASE + 3)).toBe(
			`geonames-intl-postal:${GEONAMES_INTL_POSTAL_ID_BASE + 3}`
		)

		expect(formatPlaceID(LEGACY_GEONAMES_INTL_ID_BASE + 1)).toBe(`place:${LEGACY_GEONAMES_INTL_ID_BASE + 1}`)

		expect(parsePlaceID("wof:85633793")).toEqual({ source: "wof", id: 85_633_793 })

		expect(parsePlaceID(`overture-postal:${OVERTURE_POSTAL_ID_BASE + 9}`)).toEqual({
			source: "overture-postal",
			id: OVERTURE_POSTAL_ID_BASE + 9,
		})

		expect(parsePlaceID(`geonames:${GEONAMES_ID_BASE + 1}`)).toEqual({
			source: "geonames",
			id: GEONAMES_ID_BASE + 1,
		})

		// A GeoNames landmark id sits outside the synthetic geonames range and isn't a gazetteer spr_id.
		expect(parsePlaceID("geonames:5820753")).toBeNull()
		expect(parsePlaceID("wikidata:Q160409")).toBeNull()
		expect(parsePlaceID("openstreetmap:W427818536")).toBeNull()
		expect(parsePlaceID(`codepoint:${OVERTURE_POSTAL_ID_BASE + 1}`)).toBeNull()
		expect(sprIDFromPlaceID(`codepoint:${CODEPOINT_ID_BASE + 42}`)).toBe(CODEPOINT_ID_BASE + 42)
	})

	test("frBANCommuneID maps five-digit and Corsican INSEE codes deterministically into fr-ban-locality", () => {
		const montaigu = frBANCommuneID("85146")
		const avirons = frBANCommuneID("97401")
		const ajaccio = frBANCommuneID("2A004")
		const bastia = frBANCommuneID("2b033")

		expect(montaigu).toBe(FR_BAN_LOCALITY_ID_BASE + 85_146)
		expect(avirons).toBe(FR_BAN_LOCALITY_ID_BASE + 97_401)
		expect(ajaccio).not.toBe(bastia)

		for (const id of [montaigu, avirons, ajaccio, bastia]) {
			expect(syntheticIDRangeOf(id)?.name).toBe("fr-ban-locality")
			expect(placeIDSource(id)).toBe("fr-ban-locality")
			expect(formatPlaceID(id)).toBe(`fr-ban-locality:${id}`)
			expect(parsePlaceID(`fr-ban-locality:${id}`)).toEqual({ source: "fr-ban-locality", id })
			expect(isWOFPlaceID(id)).toBe(false)
			expect(isSyntheticPostcodeID(id)).toBe(false)
		}

		expect(() => frBANCommuneID("9122")).toThrow("INSEE commune code")
		expect(() => frBANCommuneID("2C001")).toThrow("INSEE commune code")
		expect(() => frBANCommuneID("")).toThrow("INSEE commune code")
	})

	test("indiaPostPINID maps six-digit Indian PIN codes deterministically into indiapost-postal", () => {
		const yelahanka = indiaPostPINID("560092")
		const malleshwaram = indiaPostPINID("560 055")
		const delhi = indiaPostPINID("110001")

		expect(yelahanka).toBe(INDIA_POST_POSTAL_ID_BASE + 560_092)
		expect(malleshwaram).toBe(INDIA_POST_POSTAL_ID_BASE + 560_055)
		expect(delhi).toBe(INDIA_POST_POSTAL_ID_BASE + 110_001)

		for (const id of [yelahanka, malleshwaram, delhi]) {
			expect(syntheticIDRangeOf(id)?.name).toBe("indiapost-postal")
			expect(placeIDSource(id)).toBe("indiapost-postal")
			expect(formatPlaceID(id)).toBe(`indiapost-postal:${id}`)
			expect(parsePlaceID(`indiapost-postal:${id}`)).toEqual({ source: "indiapost-postal", id })
			expect(isWOFPlaceID(id)).toBe(false)
			expect(isSyntheticPostcodeID(id)).toBe(true)
			expect(isValidPostcodePlaceID(id)).toBe(true)
		}

		expect(() => indiaPostPINID("56009")).toThrow("India Post PIN")
		expect(() => indiaPostPINID("060092")).toThrow("India Post PIN")
		expect(() => indiaPostPINID("960092")).toThrow("India Post PIN")
		expect(() => indiaPostPINID("56009A")).toThrow("India Post PIN")
	})

	test("classifies ODbL synthetic ranges and formatted place IDs without flagging permissive Overture Places", () => {
		expect(ODBL_SYNTHETIC_ID_RANGES.map((range) => range.name)).toEqual(["overture", "ni-osm", "overture-postal"])

		for (const id of [8_827_432_997_701, 8_993_610_587_523, NI_OSM_ID_BASE + 1, OVERTURE_POSTAL_ID_BASE + 9]) {
			expect(isODbLSyntheticPlaceID(id)).toBe(true)
			expect(isODbLPlaceID(id)).toBe(true)
			expect(isODbLPlaceID(String(id))).toBe(true)
			expect(isODbLPlaceID(formatPlaceID(id))).toBe(true)
		}

		expect(isODbLPlaceID("openstreetmap:W427818536")).toBe(true)
		expect(isODbLPlaceID("osm:node:12345")).toBe(true)
		expect(isODbLPlaceID("overture-divisions:123")).toBe(true)

		for (const id of [101_729_803, GEONAMES_ID_BASE + 1, CODEPOINT_ID_BASE + 1, FR_BAN_LOCALITY_ID_BASE + 1]) {
			expect(isODbLSyntheticPlaceID(id)).toBe(false)
			expect(isODbLPlaceID(id)).toBe(false)
			expect(isODbLPlaceID(formatPlaceID(id))).toBe(false)
		}

		// Overture Places and Overture address layers use CDLA-Permissive-2.0 rather than ODbL-1.0.
		expect(isODbLPlaceID("overture:places")).toBe(false)
		expect(isODbLPlaceID("overture:fi/countrywide-fi")).toBe(false)
		expect(isODbLPlaceID("overture-places:123")).toBe(false)
		expect(isODbLPlaceID(null)).toBe(false)
		expect(isODbLPlaceID("")).toBe(false)
	})
})
