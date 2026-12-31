// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	canonicalStreetKey,
	canonicalStreetsEquivalent,
	findBareCoreStreets,
	findFuzzyEdit1Streets,
	FUZZY_SCOPE_ROW_LIMIT,
	parseCanonicalStreetKey,
	pigeonholeCorePrefixes,
	pigeonholePrefixLength,
	prefixUpperBound,
	readStreetKeyVersion,
	reverseCodePoints,
	STREET_KEY_VERSION,
} from "#labels/street/canonical"
import { streetLocaleForCountry } from "#labels/street/locale"

const ES = streetLocaleForCountry("ES")
const FR = streetLocaleForCountry("FR")
const IT = streetLocaleForCountry("IT")
const US = streetLocaleForCountry("US")
const DE = streetLocaleForCountry("DE")
const NL = streetLocaleForCountry("NL")
const PT = streetLocaleForCountry("PT")
const NO = streetLocaleForCountry("NO")
const SE = streetLocaleForCountry("SE")
const BE = streetLocaleForCountry("BE")
const CH = streetLocaleForCountry("CH")
const IN = streetLocaleForCountry("IN")

describe("canonicalStreetKey", () => {
	it("canonicalizes Spanish and Catalan co-official types, connectors, and apostrophes to identical keys", () => {
		expect(canonicalStreetKey("Carrer de Barcelona", ES)).toEqual({
			key: "way barcelona",
			thoroughfareClass: "way",
			core: "barcelona",
		})

		expect(canonicalStreetKey("CALLE BARCELONA", ES)).toEqual({
			key: "way barcelona",
			thoroughfareClass: "way",
			core: "barcelona",
		})

		expect(canonicalStreetKey("C. de los Cabestreros", ES)).toEqual({
			key: "way cabestreros",
			thoroughfareClass: "way",
			core: "cabestreros",
		})

		expect(canonicalStreetKey("C/ de los Cabestreros", ES)).toEqual({
			key: "way cabestreros",
			thoroughfareClass: "way",
			core: "cabestreros",
		})

		expect(canonicalStreetKey("CALLE CABESTREROS", ES)).toEqual({
			key: "way cabestreros",
			thoroughfareClass: "way",
			core: "cabestreros",
		})

		expect(canonicalStreetKey("C. del Amparo", ES)).toEqual({
			key: "way amparo",
			thoroughfareClass: "way",
			core: "amparo",
		})

		expect(canonicalStreetKey("CALLE AMPARO", ES)).toEqual({
			key: "way amparo",
			thoroughfareClass: "way",
			core: "amparo",
		})

		expect(canonicalStreetKey("Calle d'Enric Granados", ES)).toEqual({
			key: "way enric granados",
			thoroughfareClass: "way",
			core: "enric granados",
		})

		expect(canonicalStreetKey("Carrer d’Enric Granados", ES)).toEqual({
			key: "way enric granados",
			thoroughfareClass: "way",
			core: "enric granados",
		})

		expect(canonicalStreetKey("CALLE D'ENRIC GRANADOS", ES)).toEqual({
			key: "way enric granados",
			thoroughfareClass: "way",
			core: "enric granados",
		})

		expect(canonicalStreetKey("P.º de la Castellana", ES)).toEqual({
			key: "promenade castellana",
			thoroughfareClass: "promenade",
			core: "castellana",
		})

		expect(canonicalStreetKey("Passeig de Gràcia", ES)).toEqual({
			key: "promenade gracia",
			thoroughfareClass: "promenade",
			core: "gracia",
		})
	})

	it("keeps Calle Mayor distinct from Plaza Mayor and Rue distinct from Avenue", () => {
		expect(canonicalStreetKey("Calle Mayor", ES).key).toBe("way mayor")
		expect(canonicalStreetKey("Plaza Mayor", ES).key).toBe("square mayor")
		expect(canonicalStreetKey("Calle Mayor", ES).key).not.toBe(canonicalStreetKey("Plaza Mayor", ES).key)

		expect(canonicalStreetKey("Rue de la Paix", FR).key).toBe("way paix")
		expect(canonicalStreetKey("Avenue de la Paix", FR).key).toBe("avenue paix")
		expect(canonicalStreetKey("Rue de l'Église", FR).key).toBe("way eglise")
		expect(canonicalStreetKey("Rond-Point des Champs-Élysées", FR).key).toBe("roundabout champs elysees")
		expect(canonicalStreetKey("Via dell'Orso", IT).key).toBe("way orso")
	})

	it("never strips connectors without a recognized leading type or when stripping would empty the core", () => {
		expect(canonicalStreetKey("De Gaulle", FR)).toEqual({
			key: "de gaulle",
			thoroughfareClass: null,
			core: "de gaulle",
		})

		expect(canonicalStreetKey("Calle de", ES)).toEqual({
			key: "way de",
			thoroughfareClass: "way",
			core: "de",
		})

		expect(canonicalStreetKey("Calle de los", ES)).toEqual({
			key: "way de los",
			thoroughfareClass: "way",
			core: "de los",
		})
	})

	it("extracts trailing and fused thoroughfare classes for English, German, and Dutch streets", () => {
		expect(canonicalStreetKey("Blanchard St", US)).toEqual({
			key: "way blanchard",
			thoroughfareClass: "way",
			core: "blanchard",
		})

		expect(canonicalStreetKey("N Main St", US)).toEqual({
			key: "way north main",
			thoroughfareClass: "way",
			core: "north main",
		})

		expect(canonicalStreetKey("Hauptstraße", DE)).toEqual({
			key: "way haupt",
			thoroughfareClass: "way",
			core: "haupt",
		})

		expect(canonicalStreetKey("Teschener Weg", DE)).toEqual({
			key: "road teschener",
			thoroughfareClass: "road",
			core: "teschener",
		})

		expect(canonicalStreetKey("Kalverstraat", NL)).toEqual({
			key: "way kalver",
			thoroughfareClass: "way",
			core: "kalver",
		})

		expect(canonicalStreetKey("northeast one microsoft way", US)).toEqual({
			key: "way northeast one microsoft",
			thoroughfareClass: "way",
			core: "northeast one microsoft",
		})

		expect(canonicalStreetKey("Oak Lane", US)).toEqual({
			key: "lane oak",
			thoroughfareClass: "lane",
			core: "oak",
		})

		expect(canonicalStreetKey("Oak Court", US)).toEqual({
			key: "court oak",
			thoroughfareClass: "court",
			core: "oak",
		})

		expect(canonicalStreetKey("Oak Drive", US)).toEqual({
			key: "drive oak",
			thoroughfareClass: "drive",
			core: "oak",
		})

		expect(canonicalStreetKey("Pine Place", US)).toEqual({
			key: "place pine",
			thoroughfareClass: "place",
			core: "pine",
		})

		expect(canonicalStreetKey("Sugar Loaf Trail", US)).toEqual({
			key: "trail sugar loaf",
			thoroughfareClass: "trail",
			core: "sugar loaf",
		})

		expect(canonicalStreetKey("State Highway 35", US)).toEqual({
			key: "highway state 35",
			thoroughfareClass: "highway",
			core: "state 35",
		})

		expect(canonicalStreetKey("County Road K", US)).toEqual({
			key: "road county k",
			thoroughfareClass: "road",
			core: "county k",
		})
	})

	it("splits expanded Germanic/Dutch fused suffixes and Nordic fused suffixes", () => {
		expect(STREET_KEY_VERSION).toBe(3)
		expect(readStreetKeyVersion(["street_key_version:3"])).toBe(3)
		expect(readStreetKeyVersion(["street_key_version:2"])).toBe(2)
		expect(readStreetKeyVersion(undefined)).toBeNull()

		expect(canonicalStreetKey("Kurfürstendamm", DE)).toEqual({
			key: "promenade kurfursten",
			thoroughfareClass: "promenade",
			core: "kurfursten",
		})

		expect(canonicalStreetKey("Hohenzollernring", DE)).toEqual({
			key: "roundabout hohenzollern",
			thoroughfareClass: "roundabout",
			core: "hohenzollern",
		})

		expect(canonicalStreetKey("Maybachufer", DE)).toEqual({
			key: "promenade maybach",
			thoroughfareClass: "promenade",
			core: "maybach",
		})

		expect(canonicalStreetKey("Birkenpfad", DE)).toEqual({
			key: "alley birken",
			thoroughfareClass: "alley",
			core: "birken",
		})

		expect(canonicalStreetKey("Dr. Hans-Böckler-Straße", DE)).toEqual({
			key: "way dr hans bockler",
			thoroughfareClass: "way",
			core: "dr hans bockler",
		})

		expect(canonicalStreetKey("Brusselsesteenweg", NL)).toEqual({
			key: "road brusselse",
			thoroughfareClass: "road",
			core: "brusselse",
		})

		expect(canonicalStreetKey("Lindenhof", DE)).toEqual({
			key: "court linden",
			thoroughfareClass: "court",
			core: "linden",
		})

		expect(canonicalStreetKey("Abelværvegen", NO)).toEqual({
			key: "road abelvaer",
			thoroughfareClass: "road",
			core: "abelvaer",
		})

		expect(canonicalStreetKey("Karl Johans gate", NO)).toEqual({
			key: "way karl johans",
			thoroughfareClass: "way",
			core: "karl johans",
		})

		expect(canonicalStreetKey("Drottninggatan", SE)).toEqual({
			key: "way drottning",
			thoroughfareClass: "way",
			core: "drottning",
		})

		expect(canonicalStreetKey("Sveavägen", SE)).toEqual({
			key: "road svea",
			thoroughfareClass: "road",
			core: "svea",
		})

		expect(canonicalStreetKey("Stortorvet", NO)).toEqual({
			key: "square stor",
			thoroughfareClass: "square",
			core: "stor",
		})
	})

	it("routes Portuguese and multilingual BE, CH, and IN street surfaces to their matching rules", () => {
		expect(canonicalStreetKey("Pc. da República", PT)).toEqual({
			key: "square republica",
			thoroughfareClass: "square",
			core: "republica",
		})

		expect(canonicalStreetKey("Rue de la Loi", BE)).toEqual({
			key: "way loi",
			thoroughfareClass: "way",
			core: "loi",
		})

		expect(canonicalStreetKey("Brusselsesteenweg", BE)).toEqual({
			key: "road brusselse",
			thoroughfareClass: "road",
			core: "brusselse",
		})

		expect(canonicalStreetKey("Bahnhofstrasse", CH)).toEqual({
			key: "way bahnhof",
			thoroughfareClass: "way",
			core: "bahnhof",
		})

		expect(canonicalStreetKey("Rue du Rhône", CH)).toEqual({
			key: "way rhone",
			thoroughfareClass: "way",
			core: "rhone",
		})

		expect(canonicalStreetKey("Via Nassa", CH)).toEqual({
			key: "way nassa",
			thoroughfareClass: "way",
			core: "nassa",
		})

		expect(canonicalStreetKey("Mahatma Gandhi Marg", IN)).toEqual({
			key: "road mahatma gandhi",
			thoroughfareClass: "road",
			core: "mahatma gandhi",
		})

		expect(canonicalStreetKey("Gali Paranthe Wali", IN)).toEqual({
			key: "alley paranthe wali",
			thoroughfareClass: "alley",
			core: "paranthe wali",
		})
	})

	it("matches bilingual hyphen-vs-space cores when explicit thoroughfare classes agree while preserving directional and numeric distinctions", () => {
		const CA = streetLocaleForCountry("CA")

		expect(
			canonicalStreetsEquivalent(
				canonicalStreetKey("Marie-Victorin Boulevard", CA),
				canonicalStreetKey("boul. Marie-Victorin", FR)
			)
		).toBe(true)

		expect(
			canonicalStreetsEquivalent(
				canonicalStreetKey("Saint-Laurent Boulevard", CA),
				canonicalStreetKey("boul. Saint-Laurent", FR)
			)
		).toBe(true)

		// Omitted thoroughfare class never qualifies as equivalent.
		expect(
			canonicalStreetsEquivalent(
				canonicalStreetKey("Marie-Victorin", CA),
				canonicalStreetKey("boul. Marie-Victorin", FR)
			)
		).toBe(false)

		// Distinct explicit thoroughfare classes stay separate.
		expect(
			canonicalStreetsEquivalent(
				canonicalStreetKey("Marie-Victorin Street", CA),
				canonicalStreetKey("boul. Marie-Victorin", FR)
			)
		).toBe(false)

		// Directional and numeric distinctions stay distinct.
		expect(
			canonicalStreetsEquivalent(
				canonicalStreetKey("West Marie-Victorin Boulevard", CA),
				canonicalStreetKey("East Marie-Victorin Boulevard", CA)
			)
		).toBe(false)

		expect(
			canonicalStreetsEquivalent(
				canonicalStreetKey("Marie-Victorin Boulevard", CA),
				canonicalStreetKey("North Marie-Victorin Boulevard", CA)
			)
		).toBe(false)

		expect(canonicalStreetsEquivalent(canonicalStreetKey("1st Avenue", US), canonicalStreetKey("2nd Avenue", US))).toBe(
			false
		)

		expect(
			canonicalStreetsEquivalent(canonicalStreetKey("Highway 10-20", US), canonicalStreetKey("Highway 10-21", US))
		).toBe(false)

		expect(
			canonicalStreetsEquivalent(canonicalStreetKey("Highway 10-20", US), canonicalStreetKey("Highway 1020", US))
		).toBe(false)
	})
})

describe("parseCanonicalStreetKey and findFuzzyEdit1Streets", () => {
	it("round-trips classified and unclassified canonical keys", () => {
		expect(parseCanonicalStreetKey("way cabestreros")).toEqual({
			key: "way cabestreros",
			thoroughfareClass: "way",
			core: "cabestreros",
		})

		expect(parseCanonicalStreetKey("de gaulle")).toEqual({
			key: "de gaulle",
			thoroughfareClass: null,
			core: "de gaulle",
		})
	})

	it("matches 1-edit core typos inside the same thoroughfare class and filters other classes", () => {
		const q = canonicalStreetKey("Calle de Cabstreros", ES)

		const rows = [
			{ street_canon: "way cabestreros", street_norm: "calle cabestreros" },
			{ street_canon: "square cabestreros", street_norm: "plaza cabestreros" },
			{ street_canon: "way barcelona", street_norm: "calle barcelona" },
		]

		expect(findFuzzyEdit1Streets(q, rows)).toEqual(["calle cabestreros"])
	})

	it("abstains on short cores (< 5 chars) and mega-scopes (> 1,500 rows)", () => {
		const shortQ = canonicalStreetKey("Calle Paz", ES)

		expect(findFuzzyEdit1Streets(shortQ, [{ street_canon: "way pas", street_norm: "calle pas" }])).toEqual([])

		const longQ = canonicalStreetKey("Calle de Cabstreros", ES)

		const megaScope = Array.from({ length: FUZZY_SCOPE_ROW_LIMIT + 1 }, (_, i) => ({
			street_canon: i === 0 ? "way cabestreros" : `way street${i}`,
			street_norm: i === 0 ? "calle cabestreros" : `calle street${i}`,
		}))

		expect(findFuzzyEdit1Streets(longQ, megaScope)).toEqual([])
	})
})

describe("findBareCoreStreets", () => {
	it("matches exact bare cores when the query omitted a thoroughfare class", () => {
		const blanchard = canonicalStreetKey("Blanchard", US)
		const microsoft = canonicalStreetKey("NE ONE MICROSOFT", US)

		const rows = [
			{ street_canon: "way blanchard", street_norm: "blanchard street" },
			{ street_canon: "way northeast one microsoft", street_norm: "northeast one microsoft way" },
		]

		expect(findBareCoreStreets(blanchard, rows, { allowEdgeDirectionalStrip: true })).toEqual({
			exact: ["blanchard street"],
			directionalRelaxed: [],
		})

		expect(findBareCoreStreets(microsoft, rows, { allowEdgeDirectionalStrip: true })).toEqual({
			exact: ["northeast one microsoft way"],
			directionalRelaxed: [],
		})

		// Queries that already state a thoroughfare class never enter bare-core matching.
		expect(findBareCoreStreets(canonicalStreetKey("Blanchard Ave", US), rows)).toEqual({
			exact: [],
			directionalRelaxed: [],
		})
	})

	it("matches compatible edge-directional-stripped English cores and refuses conflicting directionals", () => {
		const omittedDir = canonicalStreetKey("One Microsoft", US)
		const swappedDir = canonicalStreetKey("NE One Microsoft", US)
		const explicitNorth = canonicalStreetKey("N Main", US)

		expect(
			findBareCoreStreets(
				omittedDir,
				[{ street_canon: "way northeast one microsoft", street_norm: "northeast one microsoft way" }],
				{ allowEdgeDirectionalStrip: true }
			)
		).toEqual({
			exact: [],
			directionalRelaxed: ["northeast one microsoft way"],
		})

		expect(
			findBareCoreStreets(
				swappedDir,
				[{ street_canon: "way one microsoft northeast", street_norm: "one microsoft way northeast" }],
				{ allowEdgeDirectionalStrip: true }
			)
		).toEqual({
			exact: [],
			directionalRelaxed: ["one microsoft way northeast"],
		})

		// Explicit N never matches S.
		expect(
			findBareCoreStreets(explicitNorth, [{ street_canon: "way south main", street_norm: "south main street" }], {
				allowEdgeDirectionalStrip: true,
			})
		).toEqual({
			exact: [],
			directionalRelaxed: [],
		})

		// Explicit N doesn't fall back to bare Main St when conflicting S Main St shares the scope.
		expect(
			findBareCoreStreets(
				explicitNorth,
				[
					{ street_canon: "way main", street_norm: "main street" },
					{ street_canon: "way south main", street_norm: "south main street" },
				],
				{ allowEdgeDirectionalStrip: true }
			)
		).toEqual({
			exact: [],
			directionalRelaxed: [],
		})
	})

	it("abstains when the candidate scan exceeds the row limit", () => {
		const query = canonicalStreetKey("Main", US)

		const truncated = Array.from({ length: FUZZY_SCOPE_ROW_LIMIT + 1 }, (_, i) => ({
			street_canon: i === 0 ? "way main" : i === FUZZY_SCOPE_ROW_LIMIT ? "avenue main" : `way filler${i}`,
			street_norm: i === 0 ? "main street" : i === FUZZY_SCOPE_ROW_LIMIT ? "main avenue" : `filler${i} street`,
		}))

		expect(findBareCoreStreets(query, truncated, { allowEdgeDirectionalStrip: true })).toEqual({
			exact: [],
			directionalRelaxed: [],
		})
	})
})

describe("Pigeonhole core prefix theorem", () => {
	it("covers every substitution, insertion, deletion, and adjacent transposition including midpoint swaps for L >= 5", () => {
		const cores = ["mainx", "cabestreros", "westheimer", "northeast one microsoft", "kurfursten"]

		const matchesBounds = (target: string, query: string): boolean => {
			const bounds = pigeonholeCorePrefixes(query)

			if (!bounds) return false

			const revTarget = reverseCodePoints(target)

			const inForward = target >= bounds.forwardPrefix && (bounds.forwardUpper === null || target < bounds.forwardUpper)

			const inReverse =
				revTarget >= bounds.reversePrefix && (bounds.reverseUpper === null || revTarget < bounds.reverseUpper)

			return inForward || inReverse
		}

		for (const target of cores) {
			const chars = Array.from(target)

			expect(pigeonholePrefixLength(chars.length) * 2).toBeLessThan(chars.length)

			// Substitutions at every position (including 0, middle, end).
			for (let i = 0; i < chars.length; i++) {
				const sub = chars[i] === "z" ? "q" : "z"
				const query = chars.slice(0, i).join("") + sub + chars.slice(i + 1).join("")

				expect(matchesBounds(target, query), `sub(${target}, ${i})`).toBe(true)
			}

			// Insertions at every position.
			for (let i = 0; i <= chars.length; i++) {
				const query = chars.slice(0, i).join("") + "x" + chars.slice(i).join("")

				expect(matchesBounds(target, query), `ins(${target}, ${i})`).toBe(true)
			}

			// Deletions when query remains >= 5 chars.
			if (chars.length >= 6) {
				for (let i = 0; i < chars.length; i++) {
					const query = chars.slice(0, i).join("") + chars.slice(i + 1).join("")

					expect(matchesBounds(target, query), `del(${target}, ${i})`).toBe(true)
				}
			}

			// Adjacent transpositions at every position, including midpoint swaps.
			for (let i = 0; i + 1 < chars.length; i++) {
				if (chars[i] === chars[i + 1]) continue

				const query = chars.slice(0, i).join("") + chars[i + 1] + chars[i] + chars.slice(i + 2).join("")

				expect(matchesBounds(target, query), `trans(${target}, ${i})`).toBe(true)
			}
		}

		expect(pigeonholeCorePrefixes("abcd")).toBeNull()
		expect(prefixUpperBound("bag")).toBe("bah")
		expect(reverseCodePoints("a\u{1F30D}bc")).toBe("cb\u{1F30D}a")
	})

	it("refuses 1-4 character Han and Japanese street edit-1 matches while keeping 5+ character cores eligible", () => {
		const TW = streetLocaleForCountry("TW")

		// 5-char query cannot match a 4-char Han core via single-character deletion.
		const fiveCharHan = canonicalStreetKey("高鐵七路段", TW)

		expect(
			findFuzzyEdit1Streets(fiveCharHan, [
				{ street_canon: canonicalStreetKey("高鐵七路", TW).key, street_norm: "高鐵七路" },
			])
		).toEqual([])

		// 5+ char Han cores remain eligible.
		const longHanQuery = canonicalStreetKey("新竹縣高鐵七路", TW)

		expect(
			findFuzzyEdit1Streets(longHanQuery, [
				{ street_canon: canonicalStreetKey("新竹縣高鐵八路", TW).key, street_norm: "新竹縣高鐵八路" },
			])
		).toEqual(["新竹縣高鐵八路"])
	})
})
