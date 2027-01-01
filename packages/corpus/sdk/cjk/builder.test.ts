// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The CJK builder helpers answer what the Python helpers answered on the inputs recorded in
 *   `fixtures/builders/cjk-helpers.json`.
 */

import { SeededRandom } from "@mailwoman/core/math/random"
import { directoryHasEntries, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { describe, expect, it } from "vitest"

import {
	buildCharVocab,
	charLabelArrayFromSpans,
	CJKStatsSample,
	coverageStats,
	MAX_RENDERED_CHARS,
	muniBucket,
	readLabelSetTags,
	RecordCheckError,
	RowRenderer,
	saveCharVocab,
	selectExact,
	verifyCJKRecord,
	verifyRecord,
	waterFill,
	writeCJKSplit,
} from "#sdk/cjk/builder"
import { foldHalfwidthKana, intToKanji, kanjiToInt } from "#sdk/cjk/text"
import { JP_PREFECTURE_NAMES, normalizeJPName, normalizeJPNumber, splitJPStreet } from "#sdk/jp/text"
import { ReferenceFixture } from "#tools/test-kit"

interface HelperRecord {
	muni_bucket: Record<string, number>
	select_exact: [boolean[], boolean[], number]
	water_fill: number[]
	kanji_to_int: Record<string, number | null>
	int_to_kanji: Record<string, string>
	fold_halfwidth_kana: Record<string, string>
	normalize_name: Record<string, string>
	normalize_number: Record<string, string>
	split_street: Record<string, [string, number | null]>
	jp_prefectures: string[]
	char_vocab_text: string
	coverage_stats: Record<string, unknown> & { per_tag_rows: Record<string, number> }
}

const CJK_HELPERS_RECORD = resolvePackagePath("@mailwoman/corpus", "fixtures", "builders", "cjk-helpers.json")

/**
 * A report value as JSON reads it: a map as an object and a marked Python float as its number.
 */
function plain(value: unknown): unknown {
	if (value instanceof Map) return Object.fromEntries([...value].map(([key, entry]) => [key, plain(entry)]))

	if (Array.isArray(value) || !value || typeof value !== "object") return value

	if ("value" in value) return (value as { value: unknown }).value

	return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, plain(entry)]))
}

describe("the CJK builder helpers", async () => {
	const reference = await ReferenceFixture.read<HelperRecord>(CJK_HELPERS_RECORD)
	const record = reference.values

	it("bucket a unit as the Python builders did", () => {
		for (const [unit, bucket] of Object.entries(record.muni_bucket)) {
			expect(muniBucket(unit), unit).toBe(bucket)
		}
	})

	it("select exactly, drawing the recorded masks", async () => {
		const rng = new SeededRandom(42)
		const first = [...selectExact(10, 3, rng)]
		const second = [...selectExact(5, 9, rng)]

		expect(first.filter((picked) => picked === true)).toHaveLength(3)
		expect(second.filter((picked) => picked === true)).toHaveLength(5)
		reference.expect("select_exact", [first, second, rng.random()])
		await reference.save()
	})

	it("water-fill a quota", () => {
		expect([
			waterFill(
				new Map([
					["a", 5],
					["b", 1],
					["c", 10],
				]),
				9
			),
			waterFill(new Map(), 3),
			waterFill(new Map([["a", 2]]), 10),
		]).toEqual(record.water_fill)
	})

	it("read and write Japanese numerals and fold half-width kana", () => {
		for (const [text, value] of Object.entries(record.kanji_to_int)) {
			expect(kanjiToInt(text), text).toBe(value)
		}

		for (const [value, text] of Object.entries(record.int_to_kanji)) {
			expect(intToKanji(Number(value))).toBe(text)
		}

		for (const [text, folded] of Object.entries(record.fold_halfwidth_kana)) {
			expect(foldHalfwidthKana(text)).toBe(folded)
		}
	})

	it("normalize and split Japanese fields", () => {
		for (const [text, value] of Object.entries(record.normalize_name)) {
			expect(normalizeJPName(text)).toBe(value)
		}

		for (const [text, value] of Object.entries(record.normalize_number)) {
			expect(normalizeJPNumber(text)).toBe(value)
		}

		for (const [text, value] of Object.entries(record.split_street)) {
			expect(splitJPStreet(text)).toEqual(value)
		}

		expect([...JP_PREFECTURE_NAMES].toSorted()).toEqual(record.jp_prefectures.toSorted())
	})

	it("write a character vocabulary in code-point order, byte for byte", async () => {
		await using scratch = await temporaryDirectory("mailwoman-cjk-vocab-")
		const path = scratch.path("vocab.json")

		await saveCharVocab(buildCharVocab(["abc𠮷", "ab0", "9a"]), path)

		await expect(readLocalTextFile(path)).resolves.toBe(record.char_vocab_text)
	})

	it("report coverage with the Python counts, ordering per_tag_rows by first appearance", () => {
		const stats = coverageStats([
			{
				raw: "〒100-0001 東京都千代田区",
				span_starts: [1, 10, 13],
				span_ends: [9, 13, 17],
				span_tags: ["postcode", "prefecture", "municipality"],
				register: "registry",
			},
			{
				raw: "臺北市大安區",
				span_starts: [0, 3],
				span_ends: [3, 6],
				span_tags: ["region", "subregion"],
				register: "native",
			},
		])

		const observed = plain(stats) as Record<string, unknown>
		const { per_tag_rows: expectedTagRows, ...expected } = record.coverage_stats
		const { per_tag_rows: observedTagRows, ...rest } = observed

		expect(rest).toEqual(expected)
		expect(observedTagRows).toEqual(expectedTagRows)

		expect(Object.keys(observedTagRows as object)).toEqual([
			"postcode",
			"prefecture",
			"municipality",
			"region",
			"subregion",
		])
	})

	it("refuse an overlapping span and a tag outside the label set", async () => {
		const tags = await readLabelSetTags("stage3-cjk")

		expect(() => charLabelArrayFromSpans("abcd", [0, 1], [2, 3], ["region", "street"])).toThrow(/overlap/)

		expect(() =>
			verifyCJKRecord({ raw: "ab", span_starts: [0], span_ends: [2], span_tags: ["building_name_x"] }, tags)
		).toThrow(/outside stage3-cjk/)

		await expect(readLabelSetTags("stage9")).rejects.toThrow(/label-schema\.v1\.json/)
	})
})

describe("the record check and the renderer", () => {
	const record = (raw: string, end: number) => ({ raw, span_starts: [0], span_ends: [end], span_tags: ["region"] })
	const tags = new Set(["region"])

	it("names the label set its caller gave", () => {
		const foreign = { ...record("東京都", 3), span_tags: ["nonsense"] }

		expect(() => verifyRecord(foreign, tags, { labelSetName: "stage3-cjk" })).toThrow(/stage3-cjk/)
		expect(() => verifyRecord(foreign, tags, { labelSetName: "stage3-jp" })).toThrow(/stage3-jp/)
	})

	it("forbids whitespace inside a span by default and admits it on request", () => {
		expect(() => verifyRecord(record("東京 都", 4), tags, { labelSetName: "stage3-jp" })).toThrow(
			"whitespace inside span region@[0,4): '東京 都'"
		)

		expect(() =>
			verifyRecord(record("東京 都", 4), tags, { labelSetName: "stage3-cjk", forbidWhitespace: false })
		).not.toThrow()
	})

	it("refuses a row that would truncate, counting code points", () => {
		const long = "𠮷".repeat(MAX_RENDERED_CHARS + 1)

		expect(() => verifyRecord(record(long, MAX_RENDERED_CHARS + 1), tags, { labelSetName: "stage3-jp" })).toThrow(
			RecordCheckError
		)

		expect(() =>
			verifyRecord(record("𠮷".repeat(MAX_RENDERED_CHARS), MAX_RENDERED_CHARS), tags, { labelSetName: "stage3-jp" })
		).not.toThrow()
	})

	it("records a code-point span per labeled field", () => {
		const renderer = new RowRenderer()

		renderer.put("region", "𠮷野")
		renderer.glue(" ")
		renderer.put("locality", "千代田区")

		expect([renderer.raw, renderer.tags, renderer.starts, renderer.ends]).toEqual([
			"𠮷野 千代田区",
			["region", "locality"],
			[0, 3],
			[2, 7],
		])

		expect(muniBucket("千代田区")).toBe(muniBucket("千代田　区"))
	})
})

describe("writeCJKSplit", () => {
	it("refuses a part size below one row before it creates the directory", async () => {
		await using scratch = await temporaryDirectory("mailwoman-cjk-split-")

		for (const rowsPerPart of [0, -1, 0.5, Number.NaN]) {
			await expect(
				writeCJKSplit({
					directory: scratch.path("train"),
					rows: [1, 2, 3],
					rowsPerPart,
					encodePart: () => [],
					partPrefix: "part",
					context: "test",
					statsSample: { kind: CJKStatsSample.FirstOfEachPart, rows: 1 },
				})
			).rejects.toThrow(/rowsPerPart must be a positive integer/)
		}

		await expect(directoryHasEntries(scratch.path)).resolves.toBe(false)
	})
})

describe("directoryHasEntries", () => {
	it("counts a directory holding only a dot-file as holding an entry", async () => {
		await using scratch = await temporaryDirectory("mailwoman-cjk-out-")

		await expect(directoryHasEntries(scratch.path)).resolves.toBe(false)

		await makeDirectories(scratch.path(".corpus-build.lock"))

		await expect(directoryHasEntries(scratch.path)).resolves.toBe(true)
	})
})
