// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { AncestrieMatch } from "@mailwoman/ancestrie"
import { dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { workspacePath } from "@mailwoman/core/paths"
import { describe, expect, it, test, vi } from "vitest"

import { MailwomanTokenizer } from "#input/tokenizer"
import { STAGE2_BIO_LABELS } from "#labels"
import {
	buildFSTEmissionPriors,
	collapseFSTBias,
	groupPiecesIntoWords,
	isStreetShapedSurface,
	normalizeFSTToken,
	type FSTMatcherLike,
	type FSTPlaceEntryLike,
} from "#prior/fst"

const TOKENIZER_MODEL_PATH = workspacePath("neural", "test", "fixtures", "tokenizer-v0.1.0.model")

const PRODUCTION_TOKENIZER_PATH = dataRootPath("models", "tokenizer", "v0.9.0-multisplice", "tokenizer.model")
const haveProductionTokenizer = await pathExists(PRODUCTION_TOKENIZER_PATH)

function labelCol(label: string): number {
	return STAGE2_BIO_LABELS.indexOf(label as (typeof STAGE2_BIO_LABELS)[number])
}

function mockFST(entries: Map<string, FSTPlaceEntryLike[]>): FSTMatcherLike {
	const states = new Map<string, { id: number; entries: FSTPlaceEntryLike[] }>()
	let nextID = 1

	for (const [path, places] of entries) {
		states.set(path, { id: nextID++, entries: places })
	}

	return {
		walk(tokens: string[]): AncestrieMatch | null {
			const key = tokens.join(" ")
			const state = states.get(key)

			if (state) return { stateID: state.id, accepted: state.entries.length > 0, depth: tokens.length }

			for (const [path] of states) {
				if (path.startsWith(key + " ") || path === key) {
					return { stateID: 0, accepted: false, depth: tokens.length }
				}
			}

			return null
		},
		walkFrom(prev: AncestrieMatch, token: string): AncestrieMatch | null {
			for (const [path] of states) {
				const parts = path.split(" ")

				if (parts.length > prev.depth && parts[prev.depth] === token) {
					const subpath = parts.slice(0, prev.depth + 1).join(" ")
					const exactState = states.get(subpath)

					if (exactState) {
						return { stateID: exactState.id, accepted: exactState.entries.length > 0, depth: prev.depth + 1 }
					}

					return { stateID: 0, accepted: false, depth: prev.depth + 1 }
				}
			}

			return null
		},
		accepting(stateID: number): FSTPlaceEntryLike[] {
			for (const [, state] of states) {
				if (state.id === stateID) return state.entries
			}

			return []
		},
	}
}

function makePieces(text: string): Array<{ piece: string; start: number; end: number }> {
	const words = text.split(/\s+/)
	const pieces: Array<{ piece: string; start: number; end: number }> = []
	let cursor = 0

	for (const word of words) {
		const start = text.indexOf(word, cursor)
		pieces.push({ piece: `▁${word}`, start, end: start + word.length })
		cursor = start + word.length
	}

	return pieces
}

describe("buildFSTEmissionPriors", () => {
	it("produces zero matrix when no FST matches", () => {
		const fst = mockFST(new Map())
		const pieces = makePieces("hello world")
		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)

		for (const row of matrix) {
			expect(row.every((v) => v === 0)).toBe(true)
		}
	})

	it("biases matched locality tokens proportional to importance", () => {
		const fst = mockFST(new Map([["portland", [{ wofID: 1, placetype: "locality", referential: 0.72 }]]]))
		const pieces = makePieces("Portland")
		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)
		expect(matrix[0]![labelCol("B-locality")]).toBeCloseTo(0.72 * 3, 2)
		expect(matrix[0]![labelCol("B-street")]).toBeLessThan(0)
	})

	it("biases multi-word place names with B/I convention", () => {
		const fst = mockFST(
			new Map([
				["new", []],
				[
					"new york",
					[
						{ wofID: 2, placetype: "locality", referential: 0.95 },
						{ wofID: 3, placetype: "region", referential: 0.85 },
					],
				],
			])
		)

		const pieces = makePieces("New York")
		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)

		expect(matrix[0]![labelCol("B-locality")]).toBeCloseTo(0.95 * 3, 2)
		expect(matrix[1]![labelCol("I-locality")]).toBeCloseTo(0.95 * 3, 2)
		expect(matrix[0]![labelCol("B-region")]).toBeCloseTo(0.85 * 3, 2)
		expect(matrix[0]![labelCol("B-locality")]).toBeGreaterThan(matrix[0]![labelCol("B-region")]!)
	})

	it("low importance produces proportionally lower bias", () => {
		const fst = mockFST(new Map([["hamlet", [{ wofID: 4, placetype: "locality", referential: 0.05 }]]]))
		const pieces = makePieces("Hamlet")
		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)
		expect(matrix[0]![labelCol("B-locality")]).toBeCloseTo(0.15, 2)
	})

	it("does not bias unmapped placetypes (county)", () => {
		const fst = mockFST(new Map([["cook", [{ wofID: 5, placetype: "county", referential: 0.88 }]]]))
		const pieces = makePieces("Cook")
		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)

		for (const row of matrix) {
			expect(row.every((v) => v === 0)).toBe(true)
		}
	})

	it("Handles subword pieces correctly", () => {
		const fst = mockFST(new Map([["springfield", [{ wofID: 6, placetype: "locality", referential: 0.45 }]]]))

		const pieces = [
			{ piece: "▁Spring", start: 0, end: 6 },
			{ piece: "field", start: 6, end: 11 },
		]

		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)
		expect(matrix[0]![labelCol("B-locality")]).toBeCloseTo(0.45 * 3, 2)
		expect(matrix[1]![labelCol("I-locality")]).toBeCloseTo(0.45 * 3, 2)
	})

	it("folds trailing punctuation into the preceding word's bias, not into a separate placeholder", () => {
		const fst = mockFST(new Map([["washington", [{ wofID: 7, placetype: "locality", referential: 0.85 }]]]))

		const pieces = [
			{ piece: "▁Washington", start: 0, end: 10 },
			{ piece: ",", start: 10, end: 11 },
			{ piece: "▁DC", start: 12, end: 14 },
		]

		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)
		expect(matrix[0]![labelCol("B-locality")]).toBeCloseTo(0.85 * 3, 2)

		expect(matrix[1]![labelCol("I-locality")]).toBeCloseTo(0.85 * 3, 2)

		expect(matrix[2]!.every((v) => v === 0)).toBe(true)
	})

	it("Length-scales street suppression for a single-token match (default `suppression` mode), positive bias intact", () => {
		const fst = mockFST(new Map([["sweeney", [{ wofID: 9, placetype: "locality", referential: 0.5 }]]]))
		const pieces = makePieces("Sweeney")
		const supp = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)

		expect(supp[0]![labelCol("B-locality")]).toBeCloseTo(0.5 * 3, 2)

		expect(supp[0]![labelCol("B-street")]).toBeCloseTo(-1.5 * 0.25, 2)

		const off = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS, { importanceLengthScaleMode: "off" })
		expect(off[0]![labelCol("B-street")]).toBeCloseTo(-1.5, 2)
		expect(off[0]![labelCol("B-locality")]).toBeCloseTo(0.5 * 3, 2)
		const both = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS, { importanceLengthScaleMode: "both" })
		expect(both[0]![labelCol("B-locality")]).toBeCloseTo(0.5 * 3 * 0.25, 2)
	})
})

describe("BuildFSTEmissionPriors — street-context check (syntactic context only, never importance magnitude)", () => {
	const gazetteer = () =>
		mockFST(
			new Map([
				["washington", [{ wofID: 10, placetype: "locality", referential: 0.8 }]],
				["new", []],
				["new york", [{ wofID: 11, placetype: "locality", referential: 0.95 }]],
			])
		)

	const morphology = () =>
		mockFST(
			new Map([
				["blvd", [{ wofID: 900, placetype: "street_affix", referential: 0 }]],
				["rue", [{ wofID: 901, placetype: "street_affix", referential: 0 }]],
				["ave", [{ wofID: 902, placetype: "street_affix", referential: 0 }]],
			])
		)

	it("Suffix adjacency ('Washington Blvd') scales the positive bias ×0.25 (default); suppression keeps length-scaling", () => {
		const pieces = makePieces("Washington Blvd")

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology() },
		})

		expect(conditional[0]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3 * 0.25, 2)

		expect(conditional[0]![labelCol("B-street")]).toBeCloseTo(-1.5 * 0.25, 2)

		expect(conditional[1]!.every((v) => v === 0)).toBe(true)
	})

	it("adjacency stays inside the segment: a name after 'Blvd,' keeps its whole bias", () => {
		const pieces = makePieces("Washington Blvd, New York")

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology() },
		})

		// `Washington` sits before the street type in its own segment and scales down.
		expect(conditional[0]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3 * 0.25, 2)
		// `New York` follows the comma, so the street type before it is in another segment.
		expect(conditional[2]![labelCol("B-locality")]).toBeCloseTo(0.95 * 3, 2)
		expect(conditional[3]![labelCol("I-locality")]).toBeCloseTo(0.95 * 3, 2)
	})

	it("a house number before the comma still scales the name after it, the colonia of a number-after-street line", () => {
		const pieces = makePieces("Camarena 38, Washington")

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology() },
		})

		expect(conditional[2]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3 * 0.25, 2)
	})

	it("prefix adjacency ('Rue Washington', FR shape) scales the positive bias", () => {
		const pieces = makePieces("Rue Washington")

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology() },
		})

		expect(conditional[1]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3 * 0.25, 2)
	})

	it("House-number left ('500 Washington') scales the positive bias — 'the house number is the license'", () => {
		const pieces = makePieces("500 Washington")

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology() },
		})

		expect(conditional[1]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3 * 0.25, 2)
	})

	it("multi-token match with street adjacency ('New York Ave') scales the positive bias on the whole span", () => {
		const pieces = makePieces("New York Ave")

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology() },
		})

		expect(conditional[0]![labelCol("B-locality")]).toBeCloseTo(0.95 * 3 * 0.25, 2)
		expect(conditional[1]![labelCol("I-locality")]).toBeCloseTo(0.95 * 3 * 0.25, 2)
	})

	it("'Washington' alone → full boost, BYTE-IDENTICAL to the unrestricted run (default-safe asymmetry)", () => {
		const pieces = makePieces("Washington")
		const unrestricted = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS)

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology() },
		})

		expect(conditional).toEqual(unrestricted)
		expect(conditional[0]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3, 2)
	})

	it("'Washington DC' → adjacent region, check silent → full boost, byte-identical to unrestricted", () => {
		const pieces = makePieces("Washington DC")
		const unrestricted = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS)

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology() },
		})

		expect(conditional).toEqual(unrestricted)
		expect(conditional[0]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3, 2)
	})

	it("No street context anywhere in the parse → whole matrix byte-identical to unrestricted", () => {
		const pieces = makePieces("Hello Washington Goodbye")
		const unrestricted = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS)

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology() },
		})

		expect(conditional).toEqual(unrestricted)
	})

	it("custom positiveScale is honored (tuning range 0.15–0.4)", () => {
		const pieces = makePieces("Washington Blvd")

		const conditional = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology(), positiveScale: 0.15 },
		})

		expect(conditional[0]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3 * 0.15, 2)
	})
})

describe("normalizeFSTToken", () => {
	it("Lowercases and strips hyphens (Stockton-on-Tees → stocktonontees)", () => {
		const result = normalizeFSTToken("Stockton-on-Tees")
		expect(result).toBe("stocktonontees")
	})

	it("leaves spaces intact (Zs, not punctuation) — hyphen/space equivalence comes from the caller's split-then-join", () => {
		expect(normalizeFSTToken("Stockton on Tees")).toBe("stockton on tees")
	})

	it("Preserves diacritics (Álava → álava, not alava)", () => {
		const result = normalizeFSTToken("Álava")
		expect(result).toBe("álava")
	})

	it("Strips punctuation including apostrophes (BISHOP'S → bishops)", () => {
		const result = normalizeFSTToken("BISHOP'S")
		expect(result).toBe("bishops")
	})

	it("returns empty string for punctuation-only input", () => {
		const result = normalizeFSTToken("...")
		expect(result).toBe("")
	})

	it("returns empty string for empty input", () => {
		const result = normalizeFSTToken("")
		expect(result).toBe("")
	})

	it("applies NFKC normalization (ligatures and compatibility forms)", () => {
		const result = normalizeFSTToken("ﬁnance")
		expect(result).toBe("finance")
	})
})

describe("groupPiecesIntoWords with normalizeFSTToken", () => {
	it("Normalizes individual word groups correctly", () => {
		const pieces = [{ piece: "▁Stockton" }, { piece: "-" }, { piece: "▁on" }, { piece: "-" }, { piece: "▁Tees" }]
		const groups = groupPiecesIntoWords(pieces)

		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["stockton", "on", "tees"])
	})

	it("normalizes diacritics consistently in grouped words", () => {
		const pieces = [{ piece: "▁Álava" }]
		const groups = groupPiecesIntoWords(pieces)
		expect(groups[0]!.fstToken).toBe("álava")
	})
})

describe("groupPiecesIntoWords — interior punctuation (real fixture tokenizer)", () => {
	it('groups "Stockton-on-Tees" into a single word ("stocktonontees"), not a truncated fragment', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("Stockton-on-Tees")

		const groups = groupPiecesIntoWords(pieces)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["stocktonontees"])
	})

	it('groups "Ashby-de-la-Zouch" into a single word ("ashbydelazouch")', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("Ashby-de-la-Zouch")
		const groups = groupPiecesIntoWords(pieces)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["ashbydelazouch"])
	})

	it('groups "Weston-super-Mare" into a single word ("westonsupermare")', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("Weston-super-Mare")
		const groups = groupPiecesIntoWords(pieces)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["westonsupermare"])
	})

	it('groups "Bishop\'s Stortford" into two words ("bishops", "stortford") — the apostrophe is absorbed, the space is not', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("Bishop's Stortford")

		const groups = groupPiecesIntoWords(pieces)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["bishops", "stortford"])
	})

	it('groups "Stoke-on-Trent" into a single word ("stokeontrent")', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("Stoke-on-Trent")
		const groups = groupPiecesIntoWords(pieces)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["stokeontrent"])
	})

	it('recovers "on" in "Stockton on the Forest" via pending-word-start', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("Stockton on the Forest")
		const groups = groupPiecesIntoWords(pieces)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["stockton", "on", "the", "forest"])
	})

	it('Still yields ["stockton", "", "lancashire"]-shaped groups for "Stockton, Lancashire" (comma stands alone without fusion)', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("Stockton , Lancashire")

		const groups = groupPiecesIntoWords(pieces)
		expect(groups.filter((g) => g.fstToken === "")).toHaveLength(2)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["stockton", "lancashire"])
	})

	it("splits byte-stem pieces at UTF-16 whitespace gaps while keeping interior hyphens and apostrophes joined", () => {
		const spaced = [
			{ piece: "1600", start: 0, end: 4 },
			{ piece: "North", start: 5, end: 10 },
			{ piece: "Avenue", start: 11, end: 17 },
			{ piece: ",", start: 17, end: 18 },
			{ piece: "Kasbeer", start: 19, end: 26 },
			{ piece: ",", start: 26, end: 27 },
			{ piece: "IL", start: 28, end: 30 },
		]

		const spacedTokens = groupPiecesIntoWords(spaced)
			.filter((g) => g.fstToken !== "")
			.map((g) => g.fstToken)

		expect(spacedTokens).toEqual(["1600", "north", "avenue", "kasbeer", "il"])

		const hyphenated = [
			{ piece: "Bishop", start: 0, end: 6 },
			{ piece: "'", start: 6, end: 7 },
			{ piece: "s", start: 7, end: 8 },
			{ piece: "Stortford", start: 9, end: 18 },
		]

		const hyphenTokens = groupPiecesIntoWords(hyphenated)
			.filter((g) => g.fstToken !== "")
			.map((g) => g.fstToken)

		expect(hyphenTokens).toEqual(["bishops", "stortford"])
	})
})

describe("groupPiecesIntoWords — byte-fallback placeholder never leaks into fstToken (paired-punctuation audit)", () => {
	it('Folds "{Block C}, Leeds" to clean words without "0x7b"/"0x7d" garbage', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("{Block C}, Leeds")
		const groups = groupPiecesIntoWords(pieces)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["block", "c", "leeds"])
	})

	it('Folds curly-quoted "“The Grange”, Fishburn" the SAME as straight-quoted (neither hex garbage nor dropped word)', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("“The Grange”, Fishburn")
		const groups = groupPiecesIntoWords(pieces)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["the", "grange", "fishburn"])
	})

	it('folds guillemet-quoted "«The Grange», Fishburn" the same way', async () => {
		const tokenizer = await MailwomanTokenizer.loadFromFile(TOKENIZER_MODEL_PATH)
		const { pieces } = tokenizer.encode("«The Grange», Fishburn")
		const groups = groupPiecesIntoWords(pieces)
		const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
		expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(["the", "grange", "fishburn"])
	})
})

describe.skipIf(!haveProductionTokenizer)(
	"groupPiecesIntoWords — bare-▁-orphan recovery, PRODUCTION tokenizer vocabulary",
	() => {
		const cases: Array<{ raw: string; expected: string[] }> = [
			{ raw: "Stockton on the Forest", expected: ["stockton", "on", "the", "forest"] },
			{ raw: "Newcastle upon Tyne", expected: ["newcastle", "upon", "tyne"] },
			{ raw: "Weston super Mare", expected: ["weston", "super", "mare"] },
			{ raw: "Kingston upon Hull", expected: ["kingston", "upon", "hull"] },
			{ raw: "123 Main Street, Springfield, IL", expected: ["123", "main", "street", "springfield", "il"] },
		]

		test.each(cases)("$raw → $expected", async ({ raw, expected }) => {
			const tokenizer = await MailwomanTokenizer.loadFromFile(PRODUCTION_TOKENIZER_PATH)
			const { pieces } = tokenizer.encode(raw)
			const groups = groupPiecesIntoWords(pieces)
			const nonEmptyGroups = groups.filter((g) => g.fstToken !== "")
			expect(nonEmptyGroups.map((g) => g.fstToken)).toEqual(expected)
		})
	}
)

describe("Street-shaped surface check on the C4 mapped tiers", () => {
	test.each([
		[["king", "street", "east"], true],
		[["king", "street", "west"], true],
		[["madison", "square"], true],
		[["8th", "avenue", "south"], true],
		[["valencia", "road"], true],

		[["biggin", "hill"], false],
		[["soho"], false],
		[["camden", "town"], false],

		[["square"], false],
		[["street"], false],
		[["square", "west"], false],
		[["east"], false],
		[[], false],
	])("isStreetShapedSurface(%j) = %s", (tokens, expected) => {
		expect(isStreetShapedSurface(tokens as string[])).toBe(expected)
	})

	it("a neighborhood entry on a street-shaped surface draws no locality bias", () => {
		const fst = mockFST(
			new Map([
				["king", []],
				["king street", []],
				["king street east", [{ wofID: 9, placetype: "neighbourhood", referential: 0.8 }]],
			])
		)

		const pieces = makePieces("King Street East")
		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)

		for (const row of matrix) {
			expect(row[labelCol("B-locality")]).toBe(0)
			expect(row[labelCol("I-locality")]).toBe(0)
		}
	})

	it("a DIRECT locality entry on the same street-shaped surface still biases", () => {
		const fst = mockFST(
			new Map([
				["king", []],
				["king street", []],
				["king street east", [{ wofID: 10, placetype: "locality", referential: 0.8 }]],
			])
		)

		const pieces = makePieces("King Street East")
		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)

		expect(matrix[0]![labelCol("B-locality")]).toBeGreaterThan(0)
	})

	it("the Biggin Hill class keeps its mapped-tier bias", () => {
		const fst = mockFST(
			new Map([
				["biggin", []],
				["biggin hill", [{ wofID: 11, placetype: "neighbourhood", referential: 0.7 }]],
			])
		)

		const pieces = makePieces("Biggin Hill")
		const matrix = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)

		expect(matrix[0]![labelCol("B-locality")]).toBeGreaterThan(0)
		expect(matrix[1]![labelCol("I-locality")]).toBeGreaterThan(0)
	})

	it("collapseFSTBias applies the same check through its surface parameter", () => {
		const entries = [{ placetype: "neighbourhood", importance: 0.8 }]

		expect(collapseFSTBias(entries, ["king", "street", "east"]).size).toBe(0)
		expect(collapseFSTBias(entries, ["biggin", "hill"]).get("locality")).toBeCloseTo(0.8, 5)
	})
})

describe("buildFSTEmissionPriors — anchor-region boost", () => {
	const VERMONT = 85_688_763
	const DISTRICT_OF_COLUMBIA = 85_688_741

	const gazetteer = () =>
		mockFST(
			new Map([
				[
					"vermont",
					[
						{ wofID: VERMONT, placetype: "region", referential: 0.667, name: "Vermont" },
						{
							wofID: 85_939_145,
							placetype: "locality",
							referential: 0.046,
							name: "Vermont",
							parentChain: [404_496_095, 102_086_207, 85_688_697, 85_633_793],
						},
					],
				],
				[
					"wyoming",
					[
						{ wofID: 85_688_475, placetype: "region", referential: 0.657, name: "Wyoming" },
						{
							wofID: 101_734_189,
							placetype: "locality",
							referential: 0.003,
							name: "Albany",
							parentChain: [102_080_731, 85_688_475, 85_633_793],
						},
						{
							wofID: 1_343_576_949,
							placetype: "locality",
							referential: 0,
							name: "Wyoming",
							parentChain: [102_080_731, 85_688_475, 85_633_793],
						},
					],
				],
				["new", []],
				[
					"new york",
					[
						{ wofID: 85_688_543, placetype: "region", referential: 1, name: "New York" },
						{
							wofID: 85_977_539,
							placetype: "locality",
							referential: 0.936,
							name: "New York",
							parentChain: [102_081_863, 85_688_543, 85_633_793],
						},
					],
				],
				[
					"washington",
					[
						{ wofID: DISTRICT_OF_COLUMBIA, placetype: "region", referential: 0.672, name: "District of Columbia" },
						{ wofID: 85_977_000, placetype: "locality", referential: 0.9, name: "Washington" },
					],
				],
				["st", [{ wofID: 900, placetype: "street_affix", referential: 0 }]],
			])
		)

	it("raises an anchored region whose name is written to the full bias, past the street-context scale", () => {
		const pieces = makePieces("New St Vermont")
		const hits = new Set<number>()

		const matrix = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: gazetteer(), positiveScale: 0 },
			anchorRegionIDs: new Set([VERMONT]),
			anchorRegionHits: hits,
		})

		expect(matrix[2]![labelCol("B-region")]).toBeCloseTo(3, 5)
		// The gazetteer has no locality called Vermont inside Vermont, so the locality reading is suppressed.
		expect(matrix[2]![labelCol("B-locality")]).toBeCloseTo(-3, 5)
		// The street labels are suppressed at full scale rather than the one-word scale.
		expect(matrix[2]![labelCol("B-street")]).toBeCloseTo(-1.5, 5)
		expect([...hits]).toEqual([VERMONT])
	})

	it("suppresses the locality reading when the in-region rows are an alias and a locality with no referential", () => {
		const pieces = makePieces("Wyoming")

		const matrix = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			anchorRegionIDs: new Set([85_688_475]),
		})

		expect(matrix[0]![labelCol("B-region")]).toBeCloseTo(3, 5)
		expect(matrix[0]![labelCol("B-locality")]).toBeCloseTo(-3, 5)
	})

	it("keeps the locality reading of a name whose locality lies inside the anchored region", () => {
		const pieces = makePieces("New York")

		const matrix = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			anchorRegionIDs: new Set([85_688_543]),
		})

		expect(matrix[0]![labelCol("B-region")]).toBeCloseTo(3, 5)
		expect(matrix[0]![labelCol("B-locality")]).toBeCloseTo(0.936 * 3, 5)
		expect(matrix[1]![labelCol("I-locality")]).toBeCloseTo(0.936 * 3, 5)
	})

	it("leaves the referential bias in place for a region the anchor does not assert", () => {
		const pieces = makePieces("Vermont")

		const matrix = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			anchorRegionIDs: new Set([DISTRICT_OF_COLUMBIA]),
		})

		expect(matrix[0]![labelCol("B-region")]).toBeCloseTo(0.667 * 3, 5)
	})

	it("gives an alias no boost: `Washington` is not the District of Columbia's own name", () => {
		const pieces = makePieces("Washington")
		const hits = new Set<number>()

		const matrix = buildFSTEmissionPriors(gazetteer(), pieces, STAGE2_BIO_LABELS, {
			anchorRegionIDs: new Set([DISTRICT_OF_COLUMBIA]),
			anchorRegionHits: hits,
		})

		expect(matrix[0]![labelCol("B-region")]).toBeCloseTo(0.672 * 3, 5)
		expect(hits.size).toBe(0)
	})
})

describe("buildFSTEmissionPriors — fuzzyFSTPrior (default-off attenuated 1-delete recovery)", () => {
	const makeGazetteer = () =>
		mockFST(
			new Map([
				["auckland", [{ wofID: 101, placetype: "locality", referential: 0.8 }]],
				["pennsylvania", [{ wofID: 102, placetype: "region", referential: 0.96 }]],
				["portland", [{ wofID: 103, placetype: "locality", referential: 0.85 }]],
				["cortland", [{ wofID: 104, placetype: "locality", referential: 0.25 }]],
				["springtown", [{ wofID: 105, placetype: "locality", referential: 0.55 }]],
				["stringtown", [{ wofID: 106, placetype: "locality", referential: 0.5 }]],
				["roma", [{ wofID: 107, placetype: "locality", referential: 0.9 }]],
				["san", []],
				["san francisco", [{ wofID: 108, placetype: "locality", referential: 0.92 }]],
			])
		)

	it("keeps default behavior unchanged when fuzzyFSTPrior is omitted or false", () => {
		const lookupFuzzyToken = vi.fn(() => ["auckland"])
		const fst = { ...makeGazetteer(), del1Sidecar: { lookupFuzzyToken } }
		const pieces = makePieces("Aucklnad")

		const omitted = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS)
		const explicitFalse = buildFSTEmissionPriors(fst, pieces, STAGE2_BIO_LABELS, { fuzzyFSTPrior: false })

		expect(omitted).toEqual(explicitFalse)
		expect(omitted[0]!.every((v) => v === 0)).toBe(true)
		expect(lookupFuzzyToken).not.toHaveBeenCalled()
	})

	it("emits attenuated (0.5x) positive bias with zero street suppression on Aucklnad and a 1-delete Pennsylvania typo", () => {
		const paTypo = "Pennsylv" + "nia"

		const sidecarMap = new Map<string, string[]>([
			["aucklnad", ["auckland"]],
			[paTypo.toLowerCase(), ["pennsylvania"]],
		])

		const del1Sidecar = { lookupFuzzyToken: vi.fn((q: string) => sidecarMap.get(q) ?? []) }
		const fst = makeGazetteer()

		const aucklandMatrix = buildFSTEmissionPriors(fst, makePieces("Aucklnad"), STAGE2_BIO_LABELS, {
			fuzzyFSTPrior: true,
			del1Sidecar,
		})

		expect(aucklandMatrix[0]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3 * 0.5, 5)
		expect(aucklandMatrix[0]![labelCol("B-street")]).toBe(0)
		expect(aucklandMatrix[0]![labelCol("I-street")]).toBe(0)
		expect(aucklandMatrix[0]![labelCol("B-house_number")]).toBe(0)
		expect(aucklandMatrix[0]![labelCol("B-venue")]).toBe(0)

		const paMatrix = buildFSTEmissionPriors(fst, makePieces(paTypo), STAGE2_BIO_LABELS, {
			fuzzyFSTPrior: true,
			del1Sidecar,
		})

		expect(paMatrix[0]![labelCol("B-region")]).toBeCloseTo(0.96 * 3 * 0.5, 5)
		expect(paMatrix[0]![labelCol("B-street")]).toBe(0)
		expect(paMatrix[0]![labelCol("B-venue")]).toBe(0)
	})

	it("never invokes the sidecar on exact FST hits or on numeric/short tokens", () => {
		const lookupFuzzyToken = vi.fn(() => ["auckland"])
		const fst = { ...makeGazetteer(), del1Sidecar: { lookupFuzzyToken } }

		const exactMatrix = buildFSTEmissionPriors(fst, makePieces("Auckland"), STAGE2_BIO_LABELS, {
			fuzzyFSTPrior: true,
		})

		expect(exactMatrix[0]![labelCol("B-locality")]).toBeCloseTo(0.8 * 3, 5)
		expect(exactMatrix[0]![labelCol("B-street")]).toBeLessThan(0)
		expect(lookupFuzzyToken).not.toHaveBeenCalled()

		buildFSTEmissionPriors(fst, makePieces("12345 sw1a1 yrok"), STAGE2_BIO_LABELS, {
			fuzzyFSTPrior: true,
		})

		expect(lookupFuzzyToken).not.toHaveBeenCalled()
	})

	it("abstains on referential ties and selects a clearly dominant candidate", () => {
		const fst = makeGazetteer()

		const tieMatrix = buildFSTEmissionPriors(fst, makePieces("spxingtown"), STAGE2_BIO_LABELS, {
			fuzzyFSTPrior: true,
			del1Sidecar: { lookupFuzzyToken: () => ["springtown", "stringtown"] },
		})

		expect(tieMatrix[0]!.every((v) => v === 0)).toBe(true)

		const dominantMatrix = buildFSTEmissionPriors(fst, makePieces("xortland"), STAGE2_BIO_LABELS, {
			fuzzyFSTPrior: true,
			del1Sidecar: { lookupFuzzyToken: () => ["portland", "cortland"] },
		})

		expect(dominantMatrix[0]![labelCol("B-locality")]).toBeCloseTo(0.85 * 3 * 0.5, 5)
		expect(dominantMatrix[0]![labelCol("B-street")]).toBe(0)
	})

	it("recovers a fuzzy continuation token in a multi-word place with attenuated bias and zero suppression", () => {
		const fst = makeGazetteer()

		const matrix = buildFSTEmissionPriors(fst, makePieces("San Frnacisco"), STAGE2_BIO_LABELS, {
			fuzzyFSTPrior: true,
			del1Sidecar: { lookupFuzzyToken: (q) => (q === "frnacisco" ? ["francisco"] : []) },
		})

		expect(matrix[0]![labelCol("B-locality")]).toBeCloseTo(0.92 * 3 * 0.5, 5)
		expect(matrix[1]![labelCol("I-locality")]).toBeCloseTo(0.92 * 3 * 0.5, 5)
		expect(matrix[0]![labelCol("B-street")]).toBe(0)
		expect(matrix[1]![labelCol("B-street")]).toBe(0)
	})

	it("treats leading punctuation-qualified 1-char street prefixes as street context only when fuzzyFSTPrior is true", () => {
		const morphology = mockFST(new Map())
		const pieces = makePieces("V. Roma")

		const defaultOff = buildFSTEmissionPriors(makeGazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology },
		})

		const fuzzyOn = buildFSTEmissionPriors(makeGazetteer(), pieces, STAGE2_BIO_LABELS, {
			streetContext: { fst: morphology },
			fuzzyFSTPrior: true,
		})

		expect(defaultOff[1]![labelCol("B-locality")]).toBeCloseTo(0.9 * 3, 5)
		expect(fuzzyOn[1]![labelCol("B-locality")]).toBeCloseTo(0.9 * 3 * 0.25, 5)
	})
})
