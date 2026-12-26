// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONLFile } from "@mailwoman/core/fs/writers"
import { describe, expect, it } from "vitest"

import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"
import {
	auditCrossVersionOverlap,
	loadPriorCorrectionSplitExclusions,
} from "#tools/eval-harness/correction/sources/cross-script"
import {
	buildHanFoldVariant,
	perturbArabicName,
	perturbCyrillicName,
	perturbDevanagariName,
	perturbHangulJamo,
	perturbJapaneseRomanization,
	perturbKatakanaExonym,
	perturbLatinMultiEdit,
	perturbTaiwanRomanization,
} from "#tools/eval-harness/correction/sources/cross-script/perturb"

function makeCase(overrides: Partial<CorrectionEvalCase>): CorrectionEvalCase {
	return {
		caseID: "case:1",
		source: "wof-cross-script-noisy",
		input: "ニューヨク, US",
		country: "US",
		script: "Japanese",
		category: CorrectionCategory.Transliterated,
		entityGroupID: "wof:85977539",
		linkedAliasGroupIDs: [],
		acceptableRecordIDs: ["wof:85977539"],
		expectAbstain: false,
		acceptableFieldChanges: [],
		expectedComponents: { locality: "New York" },
		addressKey: "place:us||new york|",
		atlas_searchable: AtlasSearchableStatus.Searchable,
		atlasEvidence: null,
		trainingExposure: TrainingExposureStatus.Unseen,
		trainingExposureEvidence: null,
		pinnedSplit: null,
		notes: null,
		...overrides,
	}
}

describe("correction/sources/cross-script", () => {
	it("generates deterministic cross-script perturbations across katakana, stacked JP/TW romanization, Han fold, Hangul Jamo, Arabic, Cyrillic, Devanagari, and multi-edit Latin", () => {
		expect(perturbKatakanaExonym("ニューヨーク", 0)).toBe("ニュヨーク")
		expect(perturbKatakanaExonym("サンフランシスコ", 1)).toBe("サンランシスコ")
		expect(perturbJapaneseRomanization("Shinjuku", 0)).toBe("Sinjuku")
		expect(perturbJapaneseRomanization("Fukushima", 3)).toBe("Hukushima")
		expect(perturbTaiwanRomanization("Xinzhu", 1)).toBe("Hsinzhu")
		expect(perturbTaiwanRomanization("Zhongli", 0)).toBe("Jhongli")
		expect(buildHanFoldVariant("廣州市")).toBe("广州市")
		expect(buildHanFoldVariant("新竹縣")).toBe("新竹县")
		expect(buildHanFoldVariant("广州市")).toBeNull()
		expect(perturbHangulJamo("강남구", 0)).not.toBe("강남구")
		expect(perturbHangulJamo("강남구", 0)).not.toBeNull()
		expect(perturbArabicName("القاهرة", 0)).toBe("القاهره")
		expect(perturbCyrillicName("Новосибирск", 0)).not.toBe("Новосибирск")
		expect(perturbDevanagariName("चंडीगढ़", 0)).toBe("चंडीगढ")

		const multiEdit = perturbLatinMultiEdit("San Francisco", 0)

		expect(multiEdit).not.toBeNull()
		expect(multiEdit).not.toBe("San Francisco")
	})

	it("loads prior correction split exclusions and detects zero or colliding cross-version overlap", async () => {
		await using scratch = await temporaryDirectory()
		const priorSplitPath = scratch.path("eval", "correction-splits", "v3.1", "dev.jsonl")

		const priorRow = makeCase({
			caseID: "prior:1",
			input: "Existing City, US",
			entityGroupID: "wof:101",
			addressKey: "place:us||existing city|",
		})

		await writeLocalJSONLFile([priorRow], priorSplitPath)

		const exclusions = await loadPriorCorrectionSplitExclusions(scratch.path(), ["v3.1"])

		expect(exclusions.caseIDs.has("prior:1")).toBe(true)
		expect(exclusions.groupIDs.has("wof:101")).toBe(true)
		expect(exclusions.wofIDs.has(101)).toBe(true)
		expect(exclusions.addressKeys.has("place:us||existing city|")).toBe(true)

		const disjointAudit = auditCrossVersionOverlap(
			{
				train: [
					makeCase({
						caseID: "new:1",
						input: "New City, US",
						entityGroupID: "wof:202",
						addressKey: "place:us||new city|",
					}),
				],
				dev: [],
				calibration: [],
				confirm: [],
				synthetic_stress: [],
			},
			exclusions,
			["v3.1"]
		)

		expect(disjointAudit.passed).toBe(true)
		expect(disjointAudit.caseIDCollisions).toBe(0)
		expect(disjointAudit.groupIDCollisions).toBe(0)

		const collidingAudit = auditCrossVersionOverlap(
			{
				train: [
					makeCase({
						caseID: "new:2",
						input: "Existing City, US",
						entityGroupID: "wof:303",
						addressKey: "place:us||other|",
					}),
				],
				dev: [],
				calibration: [],
				confirm: [],
				synthetic_stress: [],
			},
			exclusions,
			["v3.1"]
		)

		expect(collidingAudit.passed).toBe(false)
		expect(collidingAudit.foldedTextCollisions).toBe(1)
	})
})
