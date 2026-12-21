// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { auditCorrectionSplitOverlap } from "#tools/eval-harness/correction/audit"
import { buildEntityClusters, groupAndSplitCorrectionCases } from "#tools/eval-harness/correction/grouping"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	REAL_CORRECTION_SPLITS,
	RealCorrectionSplit,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

function makeCase(
	overrides: Partial<CorrectionEvalCase> & Pick<CorrectionEvalCase, "caseID" | "input">
): CorrectionEvalCase {
	return {
		source: "fixture",
		country: "DE",
		script: "Latin",
		category: CorrectionCategory.Clean,
		entityGroupID: `entity:${overrides.caseID}`,
		linkedAliasGroupIDs: [],
		acceptableRecordIDs: [],
		expectAbstain: false,
		acceptableFieldChanges: [],
		expectedComponents: null,
		addressKey: null,
		atlas_searchable: AtlasSearchableStatus.Unverified,
		atlasEvidence: null,
		trainingExposure: TrainingExposureStatus.Unknown,
		trainingExposureEvidence: null,
		pinnedSplit: null,
		notes: null,
		...overrides,
	}
}

describe("correction/grouping", () => {
	it("groups linked aliases and cross-script variants of the same entity before splitting", () => {
		const cases: CorrectionEvalCase[] = [
			makeCase({
				caseID: "berlin-canonical",
				input: "Kurfürstendamm 12, 10719 Berlin",
				entityGroupID: "building:kudamm-12",
				linkedAliasGroupIDs: ["alias:kudamm-group"],
				category: CorrectionCategory.Clean,
			}),
			makeCase({
				caseID: "berlin-colloquial",
				input: "Ku'damm 12, Berlin",
				entityGroupID: "colloquial:kudamm-12",
				linkedAliasGroupIDs: ["alias:kudamm-group"],
				category: CorrectionCategory.Colloquial,
			}),
			makeCase({
				caseID: "berlin-translit",
				input: "Курфюрстендамм 12, Берлин",
				script: "Cyrillic",
				entityGroupID: "alias:kudamm-group",
				linkedAliasGroupIDs: [],
				category: CorrectionCategory.Transliterated,
			}),
		]

		// Add unrelated entities so every split gets populated.
		for (let i = 0; i < 40; i++) {
			cases.push(
				makeCase({
					caseID: `other-${i}`,
					input: `${100 + i} Hauptstrasse, 10115 Berlin`,
					entityGroupID: `building:other-${i}`,
					addressKey: `addr:de|10115|berlin|hauptstrasse|${100 + i}|`,
				})
			)
		}

		const clusters = buildEntityClusters(cases)

		const kudammCluster = clusters.find((cluster) => cluster.cases.some((item) => item.caseID === "berlin-canonical"))

		expect(kudammCluster).toBeDefined()

		expect(kudammCluster!.cases.map((item) => item.caseID)).toEqual([
			"berlin-canonical",
			"berlin-colloquial",
			"berlin-translit",
		])

		const result = groupAndSplitCorrectionCases(cases, { seed: "test-seed-1" })

		const splitsHoldingKudamm = REAL_CORRECTION_SPLITS.filter((split) =>
			result.splits[split].some((item) => item.caseID.startsWith("berlin-"))
		)

		expect(splitsHoldingKudamm).toHaveLength(1)

		const targetSplit = splitsHoldingKudamm[0]!

		const kudammIDsInSplit = result.splits[targetSplit]
			.filter((item) => item.caseID.startsWith("berlin-"))
			.map((item) => item.caseID)

		expect(kudammIDsInSplit).toEqual(["berlin-canonical", "berlin-colloquial", "berlin-translit"])
		expect(auditCorrectionSplitOverlap(result.splits).passed).toBe(true)
	})

	it("pins an entire connected cluster to confirm when any member is pinned to confirm", () => {
		const cases: CorrectionEvalCase[] = [
			makeCase({
				caseID: "wof-en",
				input: "Aydin Province, Turkey",
				country: "TR",
				entityGroupID: "wof:85679195",
				pinnedSplit: null,
			}),
			makeCase({
				caseID: "wof-ja",
				input: "トルコ アイドゥン県",
				country: "TR",
				script: "Japanese",
				category: CorrectionCategory.Transliterated,
				entityGroupID: "wof:85679195",
				pinnedSplit: RealCorrectionSplit.Confirm,
			}),
		]

		const result = groupAndSplitCorrectionCases(cases, { seed: "pin-seed" })

		expect(result.splits.confirm.map((item) => item.caseID)).toEqual(["wof-en", "wof-ja"])
		expect(result.splits.train).toHaveLength(0)
		expect(result.splits.dev).toHaveLength(0)
		expect(result.splits.calibration).toHaveLength(0)
	})

	it("keeps synthetic_stress rows strictly separate and excludes stress collisions with real splits", () => {
		const cases: CorrectionEvalCase[] = [
			makeCase({
				caseID: "real-1",
				input: "123 Main St, Buffalo, NY 14201",
				country: "US",
				entityGroupID: "ent:real-1",
				addressKey: "addr:us|14201|buffalo|main st|123|",
			}),
			makeCase({
				caseID: "real-2",
				input: "456 Oak Ave, Portland, OR 97205",
				country: "US",
				entityGroupID: "ent:real-2",
				addressKey: "addr:us|97205|portland|oak ave|456|",
			}),
			makeCase({
				caseID: "stress-clean-disjoint",
				input: '"Quoted Venue", 789 Pine Rd, Seattle, WA 98101',
				country: "US",
				category: CorrectionCategory.SyntheticStress,
				entityGroupID: "stress:789",
				addressKey: "addr:us|98101|seattle|pine rd|789|",
			}),
			makeCase({
				caseID: "stress-address-collision",
				input: "123 Main St, Buffalo, NY14201",
				country: "US",
				category: CorrectionCategory.SyntheticStress,
				entityGroupID: "stress:123",
				addressKey: "addr:us|14201|buffalo|main st|123|",
			}),
			makeCase({
				caseID: "stress-group-collision",
				input: "456 Oka Ave, Portlnd, OR 97205",
				country: "US",
				category: CorrectionCategory.SyntheticStress,
				entityGroupID: "ent:real-2",
				addressKey: null,
			}),
		]

		const result = groupAndSplitCorrectionCases(cases, { seed: "stress-seed" })

		for (const split of REAL_CORRECTION_SPLITS) {
			expect(result.splits[split].every((item) => item.category !== CorrectionCategory.SyntheticStress)).toBe(true)
		}

		expect(result.splits.synthetic_stress.map((item) => item.caseID)).toEqual(["stress-clean-disjoint"])

		expect(result.excludedSyntheticStressCollisions).toEqual([
			{
				caseID: "stress-address-collision",
				source: "fixture",
				reason: "address_key",
				key: "addr:us|14201|buffalo|main st|123|",
			},
			{
				caseID: "stress-group-collision",
				source: "fixture",
				reason: "group",
				key: "ent:real-2",
			},
		])

		expect(auditCorrectionSplitOverlap(result.splits).passed).toBe(true)
	})

	it("produces identical split assignments regardless of input row order", () => {
		const forward: CorrectionEvalCase[] = []

		for (let i = 0; i < 32; i++) {
			forward.push(
				makeCase({
					caseID: `case-${String(i).padStart(3, "0")}`,
					input: `${i + 1} Rue Victor Hugo, 75016 Paris`,
					country: "FR",
					entityGroupID: `ban:${i}`,
					addressKey: `addr:fr|75016|paris|rue victor hugo|${i + 1}|`,
				})
			)
		}

		const reversed = [...forward].toReversed()
		const first = groupAndSplitCorrectionCases(forward, { seed: "determinism-seed" })
		const second = groupAndSplitCorrectionCases(reversed, { seed: "determinism-seed" })

		expect(first.splits).toEqual(second.splits)
	})
})
