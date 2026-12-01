// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { decodeAsJSON } from "@mailwoman/core/decoder"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { repoRootPath } from "@mailwoman/core/paths"
import { describe, expect, test, vi } from "vitest"

import { ANCHOR_FEATURE_DIM } from "#channels/anchor-inference"
import { CODE_UNIT_FEATURE_DIM } from "#channels/code-unit-features"
import { buildSoftFeatures } from "#channels/soft-features"
import { NeuralAddressClassifier, ScriptRoutedClassifier, type NeuralRunner } from "#classifier"
import { declaredClassifierConfig, parseModelCardDecoder, parseModelCardFormat } from "#classifier/options"
import { decodeSemiMarkov, type SemiCRFTransitions } from "#decode/semi-markov"
import { DEFAULT_BYTE_WINDOW, packByteUnitsToWindow, segmentByteUnits } from "#input/byte-units"
import { encoderDescriptorFromCard } from "#input/char-encoder"
import { bioLabelsOf, LABEL_SETS } from "#labels"
import { decodeInferOutput, packByteStemFeed, packSoftChannelFeeds, packTokenFeed, type InferResult } from "#onnx/feeds"
import { NO_OUTCOME_HINT, outcomeDistribution, outcomeHintID, parseOutcomeTable } from "#outcome/table"

const STAGE3_INTL_BIO_LABELS = bioLabelsOf(LABEL_SETS["stage3-intl"])

describe("segmentByteUnits and packByteUnitsToWindow", () => {
	test("exports canonical byte-stem constants", () => {
		expect(DEFAULT_BYTE_WINDOW).toBe(32)
	})

	test("segments Latin, digits, punctuation, and skips Unicode whitespace with exact UTF-16 offsets", () => {
		const raw = "  123\u00A0Main-St.,\u3000NYC\n10001 "
		const units = segmentByteUnits(raw)

		expect(units.map((u) => u.text)).toEqual(["123", "Main", "-", "St", ".", ",", "NYC", "10001"])

		for (const u of units) {
			expect(raw.slice(u.start, u.end)).toBe(u.text)
			expect(new TextDecoder().decode(u.bytes)).toBe(u.text)
		}
	})

	test("splits Han, Hiragana, Katakana (including ー), and Hangul syllables/jamo into 1-scalar units", () => {
		const jp = "〒100-0001 東京都千代田区センター1-2"
		const jpUnits = segmentByteUnits(jp)

		expect(jpUnits.map((u) => u.text)).toEqual([
			"〒",
			"100",
			"-",
			"0001",
			"東",
			"京",
			"都",
			"千",
			"代",
			"田",
			"区",
			"セ",
			"ン",
			"タ",
			"ー",
			"1",
			"-",
			"2",
		])

		const kr = "서울특별시 강남구 테헤란로 152"
		const krUnits = segmentByteUnits(kr)

		expect(krUnits.map((u) => u.text)).toEqual([
			"서",
			"울",
			"특",
			"별",
			"시",
			"강",
			"남",
			"구",
			"테",
			"헤",
			"란",
			"로",
			"152",
		])

		const krUnspaced = "경기도안산시단원구풍도1길16"
		const krUnspacedUnits = segmentByteUnits(krUnspaced)

		expect(krUnspacedUnits.map((u) => u.text)).toEqual([
			"경",
			"기",
			"도",
			"안",
			"산",
			"시",
			"단",
			"원",
			"구",
			"풍",
			"도",
			"1",
			"길",
			"16",
		])

		const jamo = "\u1100\u1161\u3131"

		expect(segmentByteUnits(jamo).map((u) => u.text)).toEqual(["\u1100", "\u1161", "\u3131"])
	})

	test("keeps Devanagari, Arabic, Cyrillic, and accented Latin words with combining marks intact", () => {
		// Devanagari with vowel signs (\p{Mc}/\p{Mn}), Arabic with shadda/fatha, NFD Latin e + combining acute
		const raw = "नई दिल्ली मुम्बई مَكَّة Москва Cafe\u0301"
		const units = segmentByteUnits(raw)

		expect(units.map((u) => u.text)).toEqual(["नई", "दिल्ली", "मुम्बई", "مَكَّة", "Москва", "Cafe\u0301"])

		for (const u of units) {
			expect(raw.slice(u.start, u.end)).toBe(u.text)
		}
	})

	test("handles astral CJK Extension B surrogate pairs with 2-code-unit UTF-16 spans", () => {
		const astral = "\u{20000}"
		const raw = `A ${astral} 9`
		const units = segmentByteUnits(raw)

		expect(units.map((u) => [u.text, u.start, u.end])).toEqual([
			["A", 0, 1],
			[astral, 2, 4],
			["9", 5, 6],
		])

		expect(units[1]!.bytes).toHaveLength(4)
	})

	test("packs byte units into [1, seqLen, byteWindow] padded with 256n and truncated past byteWindow", () => {
		const units = segmentByteUnits("Abcdef 42")
		const packed = packByteUnitsToWindow(units, 3, 4)

		expect(packed).toHaveLength(12)
		// "Abcdef" truncated to 4 bytes: A(65), b(98), c(99), d(100)
		expect(Array.from(packed.slice(0, 4))).toEqual([65n, 98n, 99n, 100n])
		// "42" padded to 4 bytes: '4'(52), '2'(50), 256, 256
		expect(Array.from(packed.slice(4, 8))).toEqual([52n, 50n, 256n, 256n])
		// Row 2 is trailing sequence padding: all 256
		expect(Array.from(packed.slice(8, 12))).toEqual([256n, 256n, 256n, 256n])
	})

	test("matches Rust segment_byte_units on every case in test/fixtures/byte-units-parity.json", async () => {
		const fixture = await readLocalJSONFile<{
			byteVocabSize: number
			bytePadId: number
			defaultByteWindow: number
			cases: Array<{
				name: string
				text: string
				units: Array<{ text: string; begin: number; end: number; bytes: number[] }>
			}>
		}>(repoRootPath("test", "fixtures", "byte-units-parity.json"))

		expect(fixture.byteVocabSize).toBe(257)
		expect(fixture.bytePadId).toBe(256)
		expect(DEFAULT_BYTE_WINDOW).toBe(fixture.defaultByteWindow)

		for (const item of fixture.cases) {
			const units = segmentByteUnits(item.text)

			expect(
				units.map((u) => ({
					text: u.text,
					bytes: Array.from(u.bytes),
				})),
				item.name
			).toEqual(
				item.units.map((u) => ({
					text: u.text,
					bytes: u.bytes,
				}))
			)
		}
	})
})

describe("dynamic sequence length and byte-stem ONNX feed packing", () => {
	test("packTokenFeed with fixedSeqLen: null packs exact [1, realSeqLen] without padding to 128", () => {
		const packed = packTokenFeed([10, 20, 30, 40, 50], null)

		expect(packed.seqLen).toBe(5)
		expect(packed.tensorSeqLen).toBe(5)
		expect(packed.inputIDs.dims).toEqual([1, 5])
		expect(packed.attentionMask.dims).toEqual([1, 5])
		expect(Array.from(packed.inputIDs.data)).toEqual([10n, 20n, 30n, 40n, 50n])
		expect(Array.from(packed.attentionMask.data)).toEqual([1n, 1n, 1n, 1n, 1n])
	})

	test("packTokenFeed with fixedSeqLen: null clamps to maxSeqLen", () => {
		const longIDs = Array.from({ length: 150 }, (_, i) => i + 1)
		const packed = packTokenFeed(longIDs, null, 128)

		expect(packed.seqLen).toBe(128)
		expect(packed.tensorSeqLen).toBe(128)
		expect(packed.inputIDs.dims).toEqual([1, 128])
	})

	test("packByteStemFeed and packSoftChannelFeeds pack exact dynamic dimensions", () => {
		const units = segmentByteUnits("10 Main St")
		const stem = packByteStemFeed(units, null, 32)

		expect(stem.seqLen).toBe(3)
		expect(stem.byteIDs.dims).toEqual([1, 3, 32])
		expect(stem.attentionMask.dims).toEqual([1, 3])

		const channels = packSoftChannelFeeds(["anchor_features", "code_unit_features"], null, stem.seqLen)

		expect(channels.map(([n, f]) => [n, f.dims])).toEqual([
			["anchor_features", [1, 3, ANCHOR_FEATURE_DIM]],
			["anchor_confidence", [1, 3]],
			["code_unit_features", [1, 3, CODE_UNIT_FEATURE_DIM]],
			["code_unit_confidence", [1, 3]],
		])
	})

	test("decodeInferOutput decodes optional grammar_logits", () => {
		const out = decodeInferOutput(
			{
				logits: { data: new Float32Array([1, 2, 3, 4, 5, 6]), dims: [1, 2, 3] },
				grammarLogits: { data: new Float32Array([0.1, 0.9, -0.2]), dims: [1, 3] },
			},
			2
		)

		expect(out.grammarLogits?.length).toBe(3)
		expect(out.grammarLogits![1]).toBeCloseTo(0.9, 5)
	})
})

describe("v9 model-card fields and outcome table parent/temperature modes", () => {
	test("parses encoder: byte-stem, format.dynamic_sequence_length, decoder.mode, and requires.input_mode_suppression", () => {
		expect(encoderDescriptorFromCard({ encoder: "byte-stem" }, "card.json")).toEqual({
			kind: "byte-stem",
			byteWindow: 32,
			maxLength: 128,
		})

		expect(encoderDescriptorFromCard({ encoder: "byte-stem", byte_window: 24, max_length: 96 }, "card.json")).toEqual({
			kind: "byte-stem",
			byteWindow: 24,
			maxLength: 96,
		})

		expect(parseModelCardFormat({ dynamic_sequence_length: true }, "card.json")).toEqual({
			dynamicSequenceLength: true,
		})

		expect(parseModelCardDecoder({ mode: "semi-crf" }, "card.json")).toEqual({ mode: "semi-crf" })
		expect(declaredClassifierConfig({ input_mode_suppression: false }).inputModeSuppression).toBe(false)
	})

	test("outcomeHintID maps leaf subtypes to parent index in headClasses under parent mode and applies temperature", () => {
		const table = parseOutcomeTable(
			{
				revision: "rev1",
				sha256: "abc",
				hint_classes: ["address", "place", "natural", "venue", "transit", "region"],
				head_classes: ["address", "place", "natural", "venue", "transit", "region"],
				hint_mode: "parent",
				temperature: 2,
			},
			"card.json"
		)!

		expect(table.hintMode).toBe("parent")
		expect(table.temperature).toBe(2)
		expect(outcomeHintID(table, "natural.mountain")).toBe(2)
		expect(outcomeHintID(table, "natural")).toBe(2)
		expect(outcomeHintID(table, "landmark")).toBe(NO_OUTCOME_HINT)

		const cold = outcomeDistribution({ ...table, temperature: 1 }, [2, 0, 0, 0, 0, 0])
		const warm = outcomeDistribution(table, [2, 0, 0, 0, 0, 0])

		expect(warm[0]!.probability).toBeLessThan(cold[0]!.probability)
		expect(warm.reduce((sum, p) => sum + p.probability, 0)).toBeCloseTo(1, 6)
	})
})

describe("v9 NeuralAddressClassifier byte-stem, semi-crf decoder, and ScriptRoutedClassifier bypass", () => {
	const semiGrammar: SemiCRFTransitions = {
		segmentTypes: ["O", "house_number", "street", "locality"],
		maxSpan: 4,
		transitions: [
			[0, 0, 0, 0],
			[0, -10, 2, -5],
			[0, -10, -10, 2],
			[0, -10, -10, -10],
		],
		startTransitions: [0, 1, 0, 0],
		endTransitions: [0, 0, 0, 1],
	}

	test("byte-stem keeps streetType and localitySurface active in formatted mode without streetContext requirement", async () => {
		const seenChannels: Array<{
			streetType: unknown
			localitySurface: unknown
		}> = []

		const runner: NeuralRunner = {
			infer: vi.fn(),
			inferByteStem: vi.fn(async (units, _bw, _a, _g, _c, evidence): Promise<InferResult> => {
				seenChannels.push({
					streetType: evidence?.streetType ?? null,
					localitySurface: evidence?.localitySurface ?? null,
				})

				const logits = units.map(() => new Array<number>(STAGE3_INTL_BIO_LABELS.length).fill(0))

				return {
					logits,
					numLabels: STAGE3_INTL_BIO_LABELS.length,
					localeLogits: null,
					addressSystemLogits: null,
					spanScores: null,
					maxSpan: null,
				}
			}),
		}

		const streetTypeLexicon = {
			featureDim: 1,
			slots: ["street_type"],
			bits: { street_type: 1 },
			maxNgram: 1,
			entries: new Map([["avenue", 1]]),
			codeEntries: new Map<string, number>(),
			digitGuard: false,
		}

		const localitySurfaceLexicon = {
			featureDim: 2,
			slots: ["locality", "locality_homograph"],
			bits: { locality: 1, locality_homograph: 2 },
			maxNgram: 1,
			entries: new Map([["paris", 1]]),
			codeEntries: new Map<string, number>(),
			digitGuard: false,
		}

		const classifier = new NeuralAddressClassifier({
			byteStem: { byteWindow: 32, maxLength: 128 },
			runner,
			labels: STAGE3_INTL_BIO_LABELS,
			streetTypeLexicon,
			localitySurfaceLexicon,
		})

		// "Paris" has no streetType hit and inputMode is "formatted" — v9 still paints localitySurface.
		await classifier.parse("Paris", { inputMode: "formatted" })

		expect(seenChannels).toHaveLength(1)
		expect(seenChannels[0]!.streetType).not.toBeNull()
		expect(seenChannels[0]!.localitySurface).not.toBeNull()

		// Confirm v8 buildSoftFeatures default still requires streetType context before painting localitySurface.
		const v8Soft = buildSoftFeatures("Paris", [{ piece: "Paris", id: 0, start: 0, end: 5 }], {
			suppressGazetteerNearPostcode: "off",
			streetTypeLexicon,
			localitySurfaceLexicon,
		})

		expect(v8Soft.localitySurface).toBeNull()
	})

	test("semi-crf decoder uses spanScores + semiCRFGrammar and ScriptRoutedClassifier still routes CJK", async () => {
		const labels = ["O", "B-house_number", "I-house_number", "B-street", "I-street", "B-locality", "I-locality"]

		// 4 units: "10", "Main", "St", "Boston"
		const spanScores: number[][][] = [
			[
				[0, 5, 0, 0],
				[0, 0, 0, 0],
				[0, 0, 0, 0],
				[0, 0, 0, 0],
			],
			[
				[0, 0, 1, 0],
				[0, 0, 8, 0], // "Main St" length 2 = street!
				[0, 0, 0, 0],
				[0, 0, 0, 0],
			],
			[
				[0, 0, 1, 0],
				[0, 0, 0, 0],
				[0, 0, 0, 0],
				[0, 0, 0, 0],
			],
			[
				[0, 0, 0, 6], // "Boston" length 1 = locality!
				[0, 0, 0, 0],
				[0, 0, 0, 0],
				[0, 0, 0, 0],
			],
		]

		const decoded = decodeSemiMarkov(spanScores, 4, semiGrammar, labels)
		expect(decoded.path.map((idx) => labels[idx])).toEqual(["B-house_number", "B-street", "I-street", "B-locality"])

		const runner: NeuralRunner = {
			infer: vi.fn(),
			inferByteStem: vi.fn(async (units): Promise<InferResult> => ({
				// Raw token logits all favor "O" — proving semi-crf used spanScores instead of Viterbi over logits!
				logits: units.map(() => [5, -5, -5, -5, -5, -5, -5]),
				numLabels: labels.length,
				localeLogits: null,
				addressSystemLogits: null,
				spanScores: spanScores.slice(0, units.length),
				maxSpan: 4,
			})),
		}

		const classifier = new NeuralAddressClassifier({
			byteStem: { byteWindow: 32, maxLength: 128 },
			runner,
			labels,
			semiCRFGrammar: semiGrammar,
			decode: "semi-crf",
		})

		const tree = await classifier.parse("10 Main St Boston")

		expect(decodeAsJSON(tree)).toEqual({
			house_number: "10",
			street: "Main St",
			locality: "Boston",
		})

		// ScriptRoutedClassifier still routes CJK inputs to the CJK family when primary is byte-stem
		const cjkClassifier = new NeuralAddressClassifier({
			byteStem: { byteWindow: 32, maxLength: 128 },
			runner,
			labels,
		})

		const loadFamily = vi.fn(async () => cjkClassifier)
		const routed = new ScriptRoutedClassifier({ primary: classifier, loadFamily })

		expect(await routed.forInput("東京都千代田区1-1")).toBe(cjkClassifier)
		expect(loadFamily).toHaveBeenCalledWith("cjk")
	})

	test("byte-stem with viterbi decode skips SentencePiece word-consistency merging across separate words", async () => {
		const labels = ["O", "B-house_number", "I-house_number", "B-street", "I-street", "B-locality", "I-locality"]

		const runner: NeuralRunner = {
			infer: vi.fn(),
			inferByteStem: vi.fn(async (): Promise<InferResult> => ({
				// 3 space-separated byte units: "10", "Main", "Boston"
				logits: [
					[-5, 6, -5, -5, -5, -5, -5],
					[-5, -5, -5, 6, -5, -5, -5],
					[-5, -5, -5, -5, -5, 6, -5],
				],
				numLabels: labels.length,
				localeLogits: null,
				addressSystemLogits: null,
				spanScores: null,
				maxSpan: null,
			})),
		}

		const classifier = new NeuralAddressClassifier({
			byteStem: { byteWindow: 32, maxLength: 128 },
			runner,
			labels,
			decode: "viterbi",
		})

		const tree = await classifier.parse("10 Main Boston")
		const trace = await classifier.traceParse("10 Main Boston")

		expect(decodeAsJSON(tree)).toEqual({
			house_number: "10",
			street: "Main",
			locality: "Boston",
		})

		expect(trace.repairs.find((r) => r.pass === "wordConsistency")).toBeUndefined()
	})

	test("learned startTransitions still forbid starting a sequence with an I-* BIO label", async () => {
		const labels = ["O", "B-venue", "I-venue"]

		const runner: NeuralRunner = {
			infer: vi.fn(),
			inferByteStem: vi.fn(async (): Promise<InferResult> => ({
				// Raw logits favor I-venue on position 0, and the structural start mask still blocks it.
				logits: [
					[-5, 2, 10],
					[-5, 1, 5],
				],
				numLabels: labels.length,
				localeLogits: null,
				addressSystemLogits: null,
				spanScores: null,
				maxSpan: null,
			})),
		}

		const classifier = new NeuralAddressClassifier({
			byteStem: { byteWindow: 32, maxLength: 128 },
			runner,
			labels,
			decode: "viterbi",
			startTransitions: [0, 0, 0],
		})

		const trace = await classifier.traceParse("North Plaza")

		expect(trace.tokens.map((t) => t.label)).toEqual(["B-venue", "I-venue"])
	})

	test("leading combining marks group with following word characters matching Rust segment_byte_units", () => {
		const units = segmentByteUnits("\u0301a \u2E80")

		expect(units.map((u) => ({ text: u.text, start: u.start, end: u.end }))).toEqual([
			{ text: "\u0301a", start: 0, end: 2 },
			{ text: "\u2E80", start: 3, end: 4 },
		])
	})
})
