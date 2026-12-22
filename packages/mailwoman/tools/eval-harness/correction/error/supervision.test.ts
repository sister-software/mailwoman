// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONLFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { CORRUPTION_CLASS_NAMES, CorruptionClass } from "@mailwoman/neural/mwn1/corruption"
import { describe, expect, it } from "vitest"

import {
	assertZeroSupervisionOverlap,
	loadErrorSupervisionExclusionFilter,
	writeCorruptionSupervisionDataset,
} from "#tools/eval-harness/correction/error/supervision"
import { alignCorruptionTokenLabels } from "#tools/eval-harness/correction/error/supervision/align"
import {
	generateGeminiCorruptions,
	type GeminiHTTPClient,
} from "#tools/eval-harness/correction/error/supervision/gemini"
import { generateDeterministicCorruptions } from "#tools/eval-harness/correction/error/supervision/generators"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

function makeTrainCase(
	overrides: Partial<CorrectionEvalCase> & Pick<CorrectionEvalCase, "caseID" | "input">
): CorrectionEvalCase {
	return {
		source: "train-fixture",
		country: "US",
		script: "Latin",
		category: CorrectionCategory.Clean,
		entityGroupID: `ent:${overrides.caseID}`,
		linkedAliasGroupIDs: [],
		acceptableRecordIDs: [],
		expectAbstain: false,
		acceptableFieldChanges: [],
		expectedComponents: null,
		addressKey: null,
		atlas_searchable: AtlasSearchableStatus.Unverified,
		atlasEvidence: null,
		trainingExposure: TrainingExposureStatus.Unseen,
		trainingExposureEvidence: null,
		pinnedSplit: null,
		notes: null,
		...overrides,
	}
}

describe("correction/error-supervision", () => {
	it("programmatically aligns all 8 corruption error classes and preserves valid cross-script/exonym/abbreviation inputs", () => {
		// 1. Valid abbreviation swap maps Street -> St to valid_abbreviation.
		const abbr = alignCorruptionTokenLabels({
			cleanAddress: "123 Main Street, Redmond, WA 98052",
			corruptedAddress: "123 Main St, Redmond, WA 98052",
			country: "US",
		})

		expect(abbr.hasError).toBe(false)
		expect(abbr.labels).toContain(CorruptionClass.ValidAbbreviation)

		// 2. Valid non-Latin clean input stays valid_non_latin with zero error tokens.
		const cleanJP = alignCorruptionTokenLabels({
			cleanAddress: "東京都渋谷区神南1丁目",
			corruptedAddress: "東京都渋谷区神南1丁目",
			country: "JP",
		})

		expect(cleanJP.hasError).toBe(false)
		expect(cleanJP.labels).toContain(CorruptionClass.ValidNonLatin)

		// 3. Valid exonym / transliterated input stays valid_exonym with zero error tokens.
		const exonym = alignCorruptionTokenLabels({
			cleanAddress: "Москва",
			corruptedAddress: "Moscow",
			country: "RU",
			isValidExonymOrTransliteration: true,
		})

		expect(exonym.hasError).toBe(false)
		expect(exonym.labels).toContain(CorruptionClass.ValidExonym)

		// 4. typo_edit1
		const typo = alignCorruptionTokenLabels({
			cleanAddress: "123 Maple Street, Redmond, WA 98052",
			corruptedAddress: "123 Mqple Street, Redmond, WA 98052",
			country: "US",
		})

		expect(typo.errorClassesPresent).toEqual([CorruptionClass.TypoEdit1])

		// 5. transposition
		const transp = alignCorruptionTokenLabels({
			cleanAddress: "123 Maple Street, Redmond, WA 98052",
			corruptedAddress: "123 Malpe Street, Redmond, WA 98052",
			country: "US",
		})

		expect(transp.errorClassesPresent).toEqual([CorruptionClass.Transposition])

		// 6. phonetic_or_orthographic (Latin + Japanese chome slip)
		const phonetic = alignCorruptionTokenLabels({
			cleanAddress: "450 Phineas Road, Seattle, WA 98101",
			corruptedAddress: "450 Fineas Road, Seattle, WA 98101",
			country: "US",
		})

		expect(phonetic.errorClassesPresent).toEqual([CorruptionClass.PhoneticOrOrthographic])

		const jpChome = alignCorruptionTokenLabels({
			cleanAddress: "東京都渋谷区神南1丁目",
			corruptedAddress: "東京都渋谷区神南1ちょうめ",
			country: "JP",
			script: "Japanese",
		})

		expect(jpChome.errorClassesPresent).toEqual([CorruptionClass.PhoneticOrOrthographic])

		// 7. omitted_suffix
		const noSuffix = alignCorruptionTokenLabels({
			cleanAddress: "123 Maple Street, Redmond, WA 98052",
			corruptedAddress: "123 Maple, Redmond, WA 98052",
			country: "US",
		})

		expect(noSuffix.errorClassesPresent).toEqual([CorruptionClass.OmittedSuffix])

		// 8. omitted_directional
		const noDir = alignCorruptionTokenLabels({
			cleanAddress: "15860 NE One Microsoft Way, Redmond, WA 98052",
			corruptedAddress: "15860 One Microsoft Way, Redmond, WA 98052",
			country: "US",
		})

		expect(noDir.errorClassesPresent).toEqual([CorruptionClass.OmittedDirectional])

		// 9. wrong_postcode (OCR O/0 swap)
		const badZip = alignCorruptionTokenLabels({
			cleanAddress: "123 Maple Street, Redmond, WA 98052",
			corruptedAddress: "123 Maple Street, Redmond, WA 98O52",
			country: "US",
			expectedComponents: { postcode: "98052", locality: "Redmond" },
		})

		expect(badZip.errorClassesPresent).toEqual([CorruptionClass.WrongPostcode])

		// 10. adjacent_suburb
		const badSuburb = alignCorruptionTokenLabels({
			cleanAddress: "123 Maple Street, Redmond, WA 98052",
			corruptedAddress: "123 Maple Street, Bellevue, WA 98052",
			country: "US",
			expectedComponents: { postcode: "98052", locality: "Redmond" },
		})

		expect(badSuburb.errorClassesPresent).toEqual([CorruptionClass.AdjacentSuburb])

		// 11. malformed_or_ambiguous (glued tokens + noise)
		const malformed = alignCorruptionTokenLabels({
			cleanAddress: "123 Maple Street, Redmond, WA 98052",
			corruptedAddress: "123 MapleStreet, Redmond, WA 98052",
			country: "US",
		})

		expect(malformed.errorClassesPresent).toEqual([CorruptionClass.MalformedOrAmbiguous])
	})

	it("generates balanced deterministic corruptions across all 12 classes with zero overlap against held-out splits", async () => {
		await using temp = await temporaryDirectory("correction-err-sup-")
		const splitsDir = temp.path("splits")
		const outDir = temp.path("out")

		const trainCases: CorrectionEvalCase[] = [
			makeTrainCase({
				caseID: "t1",
				input: "15860 NE Phillips Street, Redmond, WA 98052",
				expectedComponents: {
					house_number: "15860",
					street: "NE Phillips Street",
					locality: "Redmond",
					region: "WA",
					postcode: "98052",
				},
			}),
			makeTrainCase({
				caseID: "t2",
				input: "420 South Oakridge Avenue, Bellevue, WA 98004",
				expectedComponents: {
					house_number: "420",
					street: "South Oakridge Avenue",
					locality: "Bellevue",
					region: "WA",
					postcode: "98004",
				},
			}),
			makeTrainCase({
				caseID: "t3",
				input: "10 Rue de la Republique, 75008 Paris",
				country: "FR",
				expectedComponents: {
					house_number: "10",
					street: "Rue de la Republique",
					locality: "Paris",
					postcode: "75008",
				},
			}),
			makeTrainCase({
				caseID: "t4",
				input: "東京都渋谷区神南1丁目",
				country: "JP",
				script: "Japanese",
				expectedComponents: { region: "東京都", locality: "渋谷区" },
			}),
			makeTrainCase({
				caseID: "t5",
				input: "Moscow",
				country: "RU",
				script: "Latin",
				category: CorrectionCategory.Transliterated,
			}),
			// Case whose entityGroupID appears in confirm.jsonl must be excluded.
			makeTrainCase({
				caseID: "t-leaked",
				input: "999 Secret Road, Austin, TX 78701",
				entityGroupID: "ent:heldout-confirm-1",
			}),
		]

		await writeLocalJSONLFile(trainCases, splitsDir("train.jsonl"))
		await writeLocalJSONLFile([], splitsDir("dev.jsonl"))
		await writeLocalJSONLFile([], splitsDir("calibration.jsonl"))

		await writeLocalJSONLFile(
			[
				makeTrainCase({
					caseID: "c1",
					input: "999 Secret Road, Austin, TX 78701",
					entityGroupID: "ent:heldout-confirm-1",
				}),
			],
			splitsDir("confirm.jsonl")
		)

		const filter = await loadErrorSupervisionExclusionFilter(splitsDir)

		const generated = generateDeterministicCorruptions(trainCases, {
			exclusionFilter: filter,
			targetPerErrorClass: 5,
			cleanControlTarget: 10,
			seed: "unit-test-seed",
		})

		expect(generated.droppedByExclusionCount).toBeGreaterThanOrEqual(1)
		expect(generated.records.some((r) => r.entityGroupID === "ent:heldout-confirm-1")).toBe(false)

		for (const cls of CORRUPTION_CLASS_NAMES) {
			expect(generated.classTokenCounts[cls], `expected nonzero tokens for ${cls}`).toBeGreaterThan(0)
		}

		expect(() => assertZeroSupervisionOverlap(generated.records, filter)).not.toThrow()

		const written = await writeCorruptionSupervisionDataset({
			records: generated.records,
			outDir,
			splitsDir,
			trainSplitSHA256: "a".repeat(64),
			exclusionFilter: filter,
			droppedByExclusionCount: generated.droppedByExclusionCount,
		})

		expect(written.manifest.verifiedZeroOverlapWithHeldout).toBe(true)
		expect(written.manifest.errorTokens).toBeGreaterThan(0)
	})

	it("labels Gemini-returned corrupted strings strictly through alignCorruptionTokenLabels and drops held-out collisions", async () => {
		const trainCases: CorrectionEvalCase[] = [
			makeTrainCase({
				caseID: "g1",
				input: "123 Maple Street, Redmond, WA 98052",
				expectedComponents: { locality: "Redmond", postcode: "98052" },
			}),
			makeTrainCase({
				caseID: "g2",
				input: "456 Cedar Road, Kirkland, WA 98033",
				expectedComponents: { locality: "Kirkland", postcode: "98033" },
			}),
		]

		const mockClient: GeminiHTTPClient = {
			fetch: async <T>() => ({
				data: {
					candidates: [
						{
							content: {
								parts: [
									{
										text: stringifyJSON([
											{ index: 0, corrupted: "123 Malpe Street, Redmond, WA 98O52" },
											{ index: 1, corrupted: "456 Cedar Road, Kirkland, WA 98033" }, // unchanged -> skipped
										]),
									},
								],
							},
						},
					],
				} as T,
			}),
		}

		const result = await generateGeminiCorruptions(trainCases, {
			apiKey: "test-key",
			client: mockClient,
			maxExamples: 2,
		})

		expect(result.requestsMade).toBe(1)
		expect(result.records).toHaveLength(1)
		expect(result.records[0]?.generator).toBe("gemini")
		expect(result.records[0]?.errorClassesPresent).toContain(CorruptionClass.Transposition)
		expect(result.records[0]?.errorClassesPresent).toContain(CorruptionClass.WrongPostcode)
	})
})
