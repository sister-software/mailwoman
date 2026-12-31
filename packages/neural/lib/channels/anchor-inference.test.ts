// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Cross-language guard for the inference-side anchor features: the feature layout
 *   must match the training encoder (`feature_vector` in `mtf-channels::anchor`)
 *   or the model is fed garbage at inference.
 *
 *   The pinned vectors fail if the TypeScript implementation drifts.
 */
import { mulberry32 } from "@mailwoman/core/math/random"
import {
	aggregateGBSectorEntries,
	PostcodeBinaryLookup,
	serializePostcodeBinary,
} from "@mailwoman/postcode/binary-resolver"
import { describe, expect, it } from "vitest"

import {
	ANCHOR_FEATURE_DIM,
	anchoredPostcodeSpans,
	anchorKey,
	anchoredRegionIDs,
	anchorFeatureVector,
	anchorLookupFromPostcodes,
	BinaryAnchorLookup,
	buildAnchorFeatures,
	countShapedOnlyKeys,
	LEGACY_ANCHOR_FEATURE_DIM,
	mergeAnchorLookups,
	shapedKeyerObligationViolation,
	type AnchorEntry,
	type AnchorLookup,
} from "#channels/anchor-inference"
import type { TokenizedPiece } from "#input/byte-units"
import { LOCALE_COUNTRIES as LOCALE_ORDER } from "#labels"

describe("BinaryAnchorLookup", () => {
	it("answers every key as the merged Map of the same binaries does", () => {
		const random = mulberry32(17)
		const countries = ["US", "DE", "FR"]

		// Three files of 3,000 records each draw from one 6,000-key space, so keys recur across files.
		// About one record in ten is unplaced.
		const files = countries.map((country) =>
			serializePostcodeBinary(
				Array.from({ length: 3000 }, () => ({
					postcode: String(10_000 + Math.floor(random() * 6000)),
					country,
					lat: random() < 0.1 ? 0 : random() * 120 - 60,
					lon: random() < 0.1 ? 0 : random() * 300 - 150,
				}))
			)
		)

		const resolvers = files.map((bytes) => new PostcodeBinaryLookup(bytes))
		const reference = mergeAnchorLookups(resolvers.map((resolver) => anchorLookupFromPostcodes(resolver.groups())))
		const lookup = new BinaryAnchorLookup(resolvers)

		expect(lookup.size).toBe(reference.size)
		expect(new Set(lookup.keys())).toEqual(new Set(reference.keys()))

		for (const key of reference.keys()) {
			expect(lookup.get(key)).toEqual(reference.get(key))
			expect(lookup.has(key)).toBe(true)
		}

		for (const key of ["99999", "", "1000", "１００００", "10000\u0000", "Á0000"]) {
			expect(lookup.get(key)).toBe(reference.get(key))
			expect(lookup.has(key)).toBe(reference.has(key))
		}
	})

	it("falls back from a GB unit postcode to its sector key in a sector-aggregated GB binary", () => {
		const sectorEntries = aggregateGBSectorEntries([
			{ postcode: "SW1A1AA", country: "GB", lat: 51.501, lon: -0.142 },
			{ postcode: "SW1A1AB", country: "GB", lat: 51.503, lon: -0.14 },
			{ postcode: "SW1A", country: "GB", lat: 51.505, lon: -0.132 },
		])

		const lookup = new BinaryAnchorLookup([new PostcodeBinaryLookup(serializePostcodeBinary(sectorEntries))])

		// Direct unit key misses exact match, then resolves via sector SW1A1.
		expect(lookup.has("SW1A1ZZ")).toBe(true)
		const entry = lookup.get("SW1A1ZZ")!
		expect(entry.posterior).toEqual({ GB: 1 })
		expect(entry.lat).toBeCloseTo(51.502, 2)
		expect(entry.lon).toBeCloseTo(-0.141, 2)

		// Unknown sector in a known outward falls through to outward in anchoredPostcodeSpans.
		const spans = anchoredPostcodeSpans("10 Downing Street, London SW1A 9ZZ", lookup, "shaped")
		expect(spans).toHaveLength(1)
		expect(spans[0]!.key).toBe("SW1A")
		expect(spans[0]!.entry.lat).toBeCloseTo(51.505, 2)

		// Known sector paints full unit span in shaped mode.
		const sectorSpans = anchoredPostcodeSpans("Buckingham Palace, London SW1A 1AA", lookup, "shaped")
		expect(sectorSpans).toHaveLength(1)
		expect(sectorSpans[0]!.entry.lat).toBeCloseTo(51.502, 2)
	})
})

describe("anchorLookupFromPostcodes", () => {
	it("weights each member country 1 and averages only the non-zero places", () => {
		const lookup = anchorLookupFromPostcodes([
			{
				postcode: "75008",
				places: [
					{ country: "FR", lat: 48.873, lon: 2.313 },
					{ country: "US", lat: 33.02, lon: -96.83 },
					{ country: "IT", lat: 0, lon: 0 },
				],
			},
			{ postcode: "80144", places: [{ country: "IT", lat: 0, lon: 0 }] },
		])

		const shared = lookup.get("75008")!

		expect(shared.posterior).toEqual({ FR: 1, US: 1, IT: 1 })
		expect(shared.lat).toBeCloseTo((48.873 + 33.02) / 2, 6)
		expect(shared.lon).toBeCloseTo((2.313 - 96.83) / 2, 6)
		expect(lookup.get("80144")).toEqual({ posterior: { IT: 1 }, lat: 0, lon: 0 })
	})
})

describe("anchorFeatureVector — pinned to the training encoder (`mtf-channels`)", () => {
	it("locale order matches the training encoder's locale table", () => {
		expect([...LOCALE_ORDER]).toEqual(["US", "FR", "DE", "CA", "GB", "JP", "ES", "IT", "NL"])
	})

	it("a DE+US collision (10115) byte-matches the training encoder", () => {
		// The training encoder's feature_vector({"DE":0.5,"US":0.5}, 52.5323, 13.3846)
		const v = anchorFeatureVector({ DE: 0.5, US: 0.5 }, 52.5323, 13.3846)
		const expectedPrefix = [0.5, 0, 0.5, 0, 0, 0, 0, 0, 0]
		expectedPrefix.forEach((e, i) => expect(v[i]!).toBeCloseTo(e, 5))

		expect(v[expectedPrefix.length]!).toBeCloseTo(
			Math.cos((52.5323 * Math.PI) / 180) * Math.cos((13.3846 * Math.PI) / 180),
			5
		)

		expect(v[expectedPrefix.length + 1]!).toBeCloseTo(
			Math.cos((52.5323 * Math.PI) / 180) * Math.sin((13.3846 * Math.PI) / 180),
			5
		)

		expect(v[expectedPrefix.length + 2]!).toBeCloseTo(Math.sin((52.5323 * Math.PI) / 180), 5)
	})

	it("a DE-only code byte-matches the training encoder", () => {
		const v = anchorFeatureVector({ DE: 1 }, 49.4848, 8.4668)
		const expectedPrefix = [0, 0, 1, 0, 0, 0, 0, 0, 0]
		expectedPrefix.forEach((e, i) => expect(v[i]!).toBeCloseTo(e, 5))

		expect(v[expectedPrefix.length]!).toBeCloseTo(
			Math.cos((49.4848 * Math.PI) / 180) * Math.cos((8.4668 * Math.PI) / 180),
			5
		)

		expect(v[expectedPrefix.length + 1]!).toBeCloseTo(
			Math.cos((49.4848 * Math.PI) / 180) * Math.sin((8.4668 * Math.PI) / 180),
			5
		)

		expect(v[expectedPrefix.length + 2]!).toBeCloseTo(Math.sin((49.4848 * Math.PI) / 180), 5)
	})

	it("renormalizes over the in-set mass (ignores out-of-set countries)", () => {
		const v = anchorFeatureVector({ DE: 0.5, ZZ: 0.5 }, 0, 0) // ZZ not in the locale set
		expect(v[LOCALE_ORDER.indexOf("DE")]!).toBeCloseTo(1, 6) // DE renormalized to full mass
	})

	it("emits 11-dim legacy [9 locales, lat/90, lon/180] and rejects unsupported feature widths", () => {
		const v11 = anchorFeatureVector({ US: 1 }, 38.8977, -77.0365, LEGACY_ANCHOR_FEATURE_DIM)
		expect(v11).toHaveLength(11)
		expect(v11.slice(0, 9)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0])
		expect(v11[9]!).toBeCloseTo(38.8977 / 90, 6)
		expect(v11[10]!).toBeCloseTo(-77.0365 / 180, 6)

		const v36 = anchorFeatureVector({ US: 1 }, 38.8977, -77.0365, ANCHOR_FEATURE_DIM)
		expect(v36).toHaveLength(36)

		expect(() => anchorFeatureVector({ US: 1 }, 38.8977, -77.0365, 7)).toThrow(RangeError)
	})
})

describe("buildAnchorFeatures — alignment onto SP pieces", () => {
	// "Strasse 12 10115 Berlin". The postcode "10115" is chars [11, 16).
	const TEXT = "Strasse 12 10115 Berlin"

	const piece = (p: string, start: number, end: number): TokenizedPiece => ({ piece: p, id: 0, start, end })

	// pieces, with the postcode split across two (101 | 15)
	const PIECES = [
		piece("▁Strasse", 0, 7),
		piece("▁12", 8, 10),
		piece("▁101", 11, 14),
		piece("15", 14, 16),
		piece("▁Berlin", 17, 23),
	]

	const LOOKUP: AnchorLookup = new Map([["10115", { posterior: { DE: 0.5, US: 0.5 }, lat: 52.5323, lon: 13.3846 }]])

	it("lands confidence + features on exactly the postcode pieces", () => {
		const { features, confidence } = buildAnchorFeatures(TEXT, PIECES, LOOKUP)
		expect(confidence).toEqual([0, 0, 1, 1, 0])
		const de = anchorFeatureVector({ DE: 0.5, US: 0.5 }, 52.5323, 13.3846)
		expect(features[2]).toEqual(de)
		expect(features[3]).toEqual(de)
		expect(features[0]).toEqual(new Array(ANCHOR_FEATURE_DIM).fill(0))
		expect(features[4]).toEqual(new Array(ANCHOR_FEATURE_DIM).fill(0))
	})

	it("yields no anchor when the postcode isn't in the lookup", () => {
		const { confidence } = buildAnchorFeatures("Nowhere 99999 City", PIECES, LOOKUP)
		expect(confidence.every((c) => c === 0)).toBe(true)
	})

	it("honors featureDim: 11 for pre-v14 11-wide anchor graphs", () => {
		const { features, confidence } = buildAnchorFeatures(TEXT, PIECES, LOOKUP, {
			featureDim: LEGACY_ANCHOR_FEATURE_DIM,
		})

		expect(confidence).toEqual([0, 0, 1, 1, 0])
		expect(features[0]).toHaveLength(11)
		expect(features[2]).toEqual(anchorFeatureVector({ DE: 0.5, US: 0.5 }, 52.5323, 13.3846, 11))
		expect(features[2]![9]!).toBeCloseTo(52.5323 / 90, 6)
		expect(features[2]![10]!).toBeCloseTo(13.3846 / 180, 6)
	})
})

/**
 * The train-parity fix has two obligations.
 *
 * The default stays byte-identical to the pre-fix scan.
 * The test compares against a verbatim copy rather than a hash, so the oracle is readable.
 *
 * It also checks that `spanMode: "shaped"` keys a span exactly the way the trainer's `_paint_anchor_chars`
 * does (`raw[begin:end].replace(" ", "").upper()`) and paints the span's full extent.
 */
describe("buildAnchorFeatures — span modes", () => {
	/**
	 * `buildAnchorFeatures`'s span collection as it stood before the fix,
	 * verbatim — the oracle for obligation 1.
	 */
	function legacyBuildAnchorFeatures(
		text: string,
		pieces: ReadonlyArray<TokenizedPiece>,
		lookup: AnchorLookup
	): { features: number[][]; confidence: number[] } {
		const features: number[][] = pieces.map(() => new Array<number>(ANCHOR_FEATURE_DIM).fill(0))
		const confidence: number[] = pieces.map(() => 0)
		const tokenRe = /[A-Za-z0-9]+/g
		let m: RegExpExecArray | null

		while ((m = tokenRe.exec(text))) {
			const entry = lookup.get(m[0].toUpperCase())

			if (!entry) continue
			const spanBegin = m.index
			const spanEnd = m.index + m[0].length
			const vec = anchorFeatureVector(entry.posterior, entry.lat, entry.lon)

			for (let i = 0; i < pieces.length; i++) {
				const p = pieces[i]!

				for (let c = p.start; c < p.end; c++) {
					if (c < text.length && !/\s/.test(text[c]!)) {
						if (c >= spanBegin && c < spanEnd) {
							features[i] = vec
							confidence[i] = 1
						}

						break
					}
				}
			}
		}

		return { features, confidence }
	}

	/**
	 * Split `text` into non-whitespace runs, each halved, so every anchor span is covered
	 * by more than one piece — the geometry that makes a wrong paint extent visible.
	 */
	function piecesFor(text: string): TokenizedPiece[] {
		const out: TokenizedPiece[] = []

		for (const m of text.matchAll(/\S+/g)) {
			const start = m.index
			const end = start + m[0].length
			const mid = start + Math.max(1, Math.floor(m[0].length / 2))

			out.push({ piece: text.slice(start, mid), id: 0, start, end: mid })

			if (mid < end) {
				out.push({ piece: text.slice(mid, end), id: 0, start: mid, end })
			}
		}

		return out
	}

	/**
	 * A v2-shaped lookup: the five-digit pilot keys plus the letter-containing
	 * ones only a widened build produces.
	 */
	const V2: AnchorLookup = new Map<string, AnchorEntry>([
		["10115", { posterior: { DE: 0.5, US: 0.5 }, lat: 52.5323, lon: 13.3846 }],
		["SW1A2AA", { posterior: { GB: 1 }, lat: 51.50354, lon: -0.1277 }],
		["SW1A", { posterior: { GB: 1 }, lat: 51.50452, lon: -0.13216 }],
		["1012LG", { posterior: { NL: 1 }, lat: 52.37689, lon: 4.89772 }],
	])

	const CORPUS = [
		"Strasse 12 10115 Berlin",
		"Buckingham Palace, London SW1A 2AA",
		"10 Downing Street, London, SW1A 2AA, United Kingdom",
		"Prins Hendrikkade 1, 1012 LG Amsterdam",
		"Prins Hendrikkade 1, 1012LG Amsterdam",
		"Nowhere 99999 City",
		"SW1A on its own",
		"221B Baker Street, London NW1 6XE",
	]

	it("(a) the default is byte-identical to the pre-fix scan on every register", () => {
		for (const text of CORPUS) {
			for (const register of [text, text.toLowerCase(), text.toUpperCase()]) {
				const pieces = piecesFor(register)

				expect(buildAnchorFeatures(register, pieces, V2)).toEqual(legacyBuildAnchorFeatures(register, pieces, V2))

				expect(buildAnchorFeatures(register, pieces, V2, { spanMode: "alnum-run" })).toEqual(
					legacyBuildAnchorFeatures(register, pieces, V2)
				)
			}
		}
	})

	it("(b) shaped paints `SW1A 2AA` as ONE full-span key matching the train painter", () => {
		const text = "Buckingham Palace, London SW1A 2AA"
		const spanStart = text.indexOf("SW1A 2AA")
		const spanEnd = spanStart + "SW1A 2AA".length
		const pieces = piecesFor(text)
		const { features, confidence } = buildAnchorFeatures(text, pieces, V2, { spanMode: "shaped" })
		const gb = anchorFeatureVector({ GB: 1 }, 51.50354, -0.1277)

		// The unit key won rather than the outward key — the outward centroid differs, so this distinguishes them.
		pieces.forEach((p, i) => {
			const inside = p.start >= spanStart && p.end <= spanEnd

			expect(confidence[i]).toBe(inside ? 1 : 0)
			expect(features[i]).toEqual(inside ? gb : new Array(ANCHOR_FEATURE_DIM).fill(0))
		})

		// Both halves of the unit are painted.
		// The outward-only default paints 2 pieces rather than 4.
		expect(confidence.filter((c) => c === 1)).toHaveLength(4)
	})

	it("(b2) shaped keys an NL postcode the same whether it is written glued or spaced", () => {
		const nl = anchorFeatureVector({ NL: 1 }, 52.37689, 4.89772)

		for (const text of ["Prins Hendrikkade 1, 1012 LG Amsterdam", "Prins Hendrikkade 1, 1012LG Amsterdam"]) {
			const pieces = piecesFor(text)
			const { features, confidence } = buildAnchorFeatures(text, pieces, V2, { spanMode: "shaped" })

			expect(confidence.some((c) => c === 1)).toBe(true)
			expect(features[confidence.indexOf(1)]).toEqual(nl)
		}
	})

	it("(c) an unknown GB unit falls back to its outward district, painting the WHOLE unit span", () => {
		// SW1A 1AA isn't in V2 but its outward SW1A is.
		// NI codes behave the same way.
		const text = "London SW1A 1AA"
		const spanStart = text.indexOf("SW1A 1AA")
		const pieces = piecesFor(text)
		const { features, confidence } = buildAnchorFeatures(text, pieces, V2, { spanMode: "shaped" })
		const outward = anchorFeatureVector({ GB: 1 }, 51.50452, -0.13216)

		pieces.forEach((p, i) => {
			const inside = p.start >= spanStart

			expect(confidence[i]).toBe(inside ? 1 : 0)

			if (inside) {
				expect(features[i]).toEqual(outward)
			}
		})
	})

	it("(d) a shaped span that misses the lookup paints nothing — exactly like the train painter", () => {
		const text = "221B Baker Street, London NW1 6XE"
		const pieces = piecesFor(text)

		expect(buildAnchorFeatures(text, pieces, V2, { spanMode: "shaped" }).confidence.every((c) => c === 0)).toBe(true)
	})

	it("(e) postal keys a lower-case postcode, which shaped on the raw text cannot", () => {
		const text = "buckingham palace, london sw1a 2aa"
		const spans = anchoredPostcodeSpans(text, V2, "postal")

		expect(spans.map((span) => [text.slice(span.start, span.end), span.key])).toEqual([["sw1a 2aa", "SW1A2AA"]])
	})

	it("(f) postal falls through a longer candidate the lookup lacks to the ZIP code inside it", () => {
		// `VT 05401` fits a two-letter, five-digit shape of another country,
		// and that candidate is longer than the ZIP code.
		const lookup: AnchorLookup = new Map([["05401", { posterior: { US: 1 }, lat: 44.48, lon: -73.21 }]])
		const text = "Burlington, VT 05401 USA"

		expect(anchoredPostcodeSpans(text, lookup, "postal").map((span) => text.slice(span.start, span.end))).toEqual([
			"05401",
		])
	})

	it("(g) postal gives a hyphenated code to the longer candidate, so its head anchors no other country", () => {
		// 69152 is a key of other countries, and `69152-656` is a Brazilian CEP.
		const lookup: AnchorLookup = new Map([["69152", { posterior: { DE: 1 }, lat: 53.09, lon: 14.26 }]])

		expect(anchoredPostcodeSpans("RUA SEM DENOMINACAO 1, Parintins, 69152-656", lookup, "postal")).toEqual([])
	})

	it("(i) postal resolves a candidate only under a country its shapes belong to, and paints that part of the posterior", () => {
		// `111 09` fits the three-and-two digit shapes of CZ, GR, SE and SK, and the entry for 11109 holds FR and US only.
		const french: AnchorLookup = new Map([["11109", { posterior: { FR: 0.5, US: 0.5 }, lat: 43.16, lon: 3.02 }]])
		const text = "76TH RD SUITE A3, FOREST HILLS, 111 09"

		expect(anchoredPostcodeSpans(text, french, "postal")).toEqual([])

		const czech: AnchorLookup = new Map([["11109", { posterior: { CZ: 0.5, FR: 0.5 }, lat: 50.08, lon: 14.43 }]])
		const spans = anchoredPostcodeSpans(text, czech, "postal")

		expect(spans.map((span) => text.slice(span.start, span.end))).toEqual(["111 09"])
		// The entry of the span holds the posterior on the countries the shape belongs to, and no other.
		expect(spans[0]!.entry.posterior).toEqual({ CZ: 0.5 })
	})

	it("(h) postal anchors the same spans under the same keys that the encoder's key function computes", () => {
		expect(anchorKey("sw1a 2aa")).toBe("SW1A2AA")
		expect(anchorKey("1012 lg")).toBe("1012LG")
	})
})

/**
 * The shaped keyer and the lowercase register: `POSTCODE_PATTERNS`' alphanumeric shapes
 * require `[A-Z]`, so `collectMatches` finds no match in raw lowercase and the shaped
 * keyer fired 0/120 on the gb-golden board when case normalization was off.
 *
 * The default parse path never saw it because `normalizeInputCase` restores GB postcode
 * casing first, but lowercase is the user register and a `caseNormalization: "preserve"`
 * parse lost the entire GB/NL anchor channel in silence.
 */
describe("buildAnchorFeatures — shaped mode case-folds before shape detection (#1512)", () => {
	const V2: AnchorLookup = new Map<string, AnchorEntry>([
		["SW1A2AA", { posterior: { GB: 1 }, lat: 51.50354, lon: -0.1277 }],
		["1012LG", { posterior: { NL: 1 }, lat: 52.37689, lon: 4.89772 }],
	])

	/**
	 * One piece per whitespace-delimited word, split in half — enough structure for the char→piece projection.
	 */
	function piecesFor(text: string): TokenizedPiece[] {
		const out: TokenizedPiece[] = []

		for (const m of text.matchAll(/\S+/g)) {
			const start = m.index!
			const end = start + m[0].length
			const mid = start + Math.max(1, Math.floor(m[0].length / 2))

			out.push({ piece: text.slice(start, mid), id: 0, start, end: mid })

			if (mid < end) {
				out.push({ piece: text.slice(mid, end), id: 0, start: mid, end })
			}
		}

		return out
	}

	it("paints the SAME pieces in every register, with no case normalization upstream", () => {
		const asWritten = "Buckingham Palace, London SW1A 2AA"

		const reference = buildAnchorFeatures(asWritten, piecesFor(asWritten), V2, { spanMode: "shaped" })
		expect(reference.confidence.filter((c) => c === 1)).toHaveLength(4)

		for (const text of [asWritten.toLowerCase(), asWritten.toUpperCase()]) {
			const { features, confidence } = buildAnchorFeatures(text, piecesFor(text), V2, { spanMode: "shaped" })

			expect(confidence).toEqual(reference.confidence)
			expect(features).toEqual(reference.features)
		}
	})

	it("the fold is LENGTH-PRESERVING, so a `ß` upstream cannot shift the painted span", () => {
		// `"ß".toUpperCase()` is "SS", and a naive uppercase would slide every later
		// offset by one and paint the wrong pieces.
		// ASCII-only folding cannot do that.
		const text = "straße 1, amsterdam 1012 lg"
		const pieces = piecesFor(text)
		const { confidence } = buildAnchorFeatures(text, pieces, V2, { spanMode: "shaped" })
		const painted = pieces.filter((_, i) => confidence[i] === 1)

		expect(painted.length).toBeGreaterThan(0)

		for (const piece of painted) {
			expect(text.slice(piece.start, piece.end)).toMatch(/^[\d a-z]+$/)
		}

		// The pieces are word-split, so the span's interior space belongs to no piece.
		expect(painted.map((p) => text.slice(p.start, p.end)).join("")).toBe("1012lg")
	})
})

/**
 * The ship obligation check: a lookup carrying keys only the shaped keyer can reach,
 * next to a card that doesn't declare `span_mode: "shaped"`, is a channel that loads clean
 * and feeds zeros on every row it exists for.
 */
describe("shapedKeyerObligationViolation", () => {
	const withUnits: AnchorLookup = new Map<string, AnchorEntry>([
		["10115", { posterior: { DE: 1 }, lat: 52.5323, lon: 13.3846 }],
		["SW1A2AA", { posterior: { GB: 1 }, lat: 51.50354, lon: -0.1277 }],
	])

	const withoutUnits: AnchorLookup = new Map<string, AnchorEntry>([
		["10115", { posterior: { DE: 1 }, lat: 52.5323, lon: 13.3846 }],
		["SW1A", { posterior: { GB: 1 }, lat: 51.50452, lon: -0.13216 }],
		["1012LG", { posterior: { NL: 1 }, lat: 52.37689, lon: 4.89772 }],
	])

	it("counts GB unit keys, and nothing else", () => {
		expect(countShapedOnlyKeys(withUnits)).toBe(1)
		// Outward districts, NL PC6 and every numeric system are reachable by the alnum-run scan.
		expect(countShapedOnlyKeys(withoutUnits)).toBe(0)
	})

	it("flags an undeclared card against a unit-key lookup, naming the remedy", () => {
		const violation = shapedKeyerObligationViolation(withUnits, null, "postcode-gb.bin")

		expect(violation).toContain("span_mode")
		expect(violation).toContain("shaped")
		expect(violation).toContain("postcode-gb.bin")
	})

	it("flags an explicit `alnum-run` declaration too — omission and denial are the same defect", () => {
		expect(shapedKeyerObligationViolation(withUnits, "alnum-run", "postcode-gb.bin")).not.toBeNull()
	})

	it("passes a coherent pairing, and any pairing without unit keys", () => {
		expect(shapedKeyerObligationViolation(withUnits, "shaped", "postcode-gb.bin")).toBeNull()
		expect(shapedKeyerObligationViolation(withUnits, "postal", "postcode-gb.bin")).toBeNull()
		expect(shapedKeyerObligationViolation(withoutUnits, null, "postcode-gb.bin")).toBeNull()
		expect(shapedKeyerObligationViolation(null, null, null)).toBeNull()
	})
})

describe("anchoredRegionIDs", () => {
	const lookup: AnchorLookup = new Map<string, AnchorEntry>([
		["05448", { posterior: { US: 1 }, lat: 44.75, lon: -72.9 }],
		["SW1A2AA", { posterior: { GB: 1 }, lat: 51.5, lon: -0.12 }],
		["10000", { posterior: { US: 1, FR: 1 }, lat: 0, lon: 0 }],
	])

	const regions = {
		ancestorsFor: (postcode: string, country: string) =>
			postcode === "05448" && country === "US"
				? [
						{ placetype: "country", wofID: 85_633_793, name: "United States" },
						{ placetype: "region", wofID: 85_688_763, name: "Vermont" },
					]
				: postcode === "SW1A2AA" && country === "GB"
					? [{ placetype: "macroregion", wofID: 404_227_469, name: "England" }]
					: [],
	}

	it("returns the region ancestors of each anchored postcode, keyed as the painter keys them", () => {
		expect([...anchoredRegionIDs("05448 New St Vermont", lookup, "alnum-run", regions)]).toEqual([85_688_763])

		expect(anchoredPostcodeSpans("05448 New St Vermont", lookup, "alnum-run").map((span) => span.key)).toEqual([
			"05448",
		])
	})

	it("reads a shaped GB unit under its space-stripped key and keeps a non-region ancestor out", () => {
		expect(anchoredRegionIDs("10 Downing St SW1A 2AA", lookup, "shaped", regions).size).toBe(0)

		expect(anchoredPostcodeSpans("10 Downing St SW1A 2AA", lookup, "shaped").map((span) => span.key)).toEqual([
			"SW1A2AA",
		])
	})

	it("asserts no region for a postcode whose posterior spans two countries", () => {
		expect(anchoredRegionIDs("10000 Main St", lookup, "alnum-run", regions).size).toBe(0)
	})
})
