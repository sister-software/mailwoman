// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	assertZeroCorrectionOverlap,
	auditCleanScriptPower,
	auditCorrectionSplitOverlap,
	auditHardNegativePower,
	MIN_CONFIRM_HARD_NEGATIVES,
	MIN_INDEPENDENT_CLEAN_GROUPS_PER_SCRIPT,
	requiredCleanGroupsForUpperBound,
	ScriptPowerStatus,
} from "#tools/eval-harness/correction/audit"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	type CorrectionSplit,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

function emptySplits(): Record<CorrectionSplit, CorrectionEvalCase[]> {
	return {
		train: [],
		dev: [],
		calibration: [],
		confirm: [],
		synthetic_stress: [],
	}
}

function makeCase(
	overrides: Partial<CorrectionEvalCase> & Pick<CorrectionEvalCase, "caseID" | "input">
): CorrectionEvalCase {
	return {
		source: "audit-fixture",
		country: "US",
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

describe("correction/audit", () => {
	it("catches entity and linked-alias group collisions across splits", () => {
		const splits = emptySplits()

		splits.train.push(
			makeCase({
				caseID: "train-1",
				input: "Kurfürstendamm 12, Berlin",
				entityGroupID: "building:1",
				linkedAliasGroupIDs: ["alias:kudamm"],
			})
		)

		splits.confirm.push(
			makeCase({
				caseID: "confirm-1",
				input: "Ku'damm 12, Berlin",
				entityGroupID: "alias:kudamm",
				linkedAliasGroupIDs: [],
			})
		)

		const result = auditCorrectionSplitOverlap(splits)

		expect(result.passed).toBe(false)
		expect(result.collisionsByKind).toEqual({ group: 1, folded_text: 0, address_key: 0 })
		expect(result.collisionsBySplitPair["confirm::train"]).toEqual({ group: 1, folded_text: 0, address_key: 0 })
		expect(() => assertZeroCorrectionOverlap(result)).toThrow(/1 group collision/u)
	})

	it("catches folded-text collisions across case, accents, fullwidth forms, and punctuation", () => {
		const splits = emptySplits()

		splits.dev.push(
			makeCase({
				caseID: "dev-1",
				input: "10 Rue de la République, 75008 Paris",
				entityGroupID: "ent:a",
			})
		)

		splits.calibration.push(
			makeCase({
				caseID: "cal-1",
				input: "10 rue de la republique 75008 PARIS!",
				entityGroupID: "ent:b",
			})
		)

		const result = auditCorrectionSplitOverlap(splits)

		expect(result.passed).toBe(false)
		expect(result.collisionsByKind).toEqual({ group: 0, folded_text: 1, address_key: 0 })
		expect(() => assertZeroCorrectionOverlap(result)).toThrow(/1 folded_text collision/u)
	})

	it("catches canonical addressKey collisions when entity IDs and surface text differ", () => {
		const splits = emptySplits()

		splits.train.push(
			makeCase({
				caseID: "train-addr",
				input: "225 County 2 RD, CARDINAL K0E1E0",
				entityGroupID: "ent:old-uuid",
				addressKey: "addr:ca|k0e1e0|cardinal|county 2 rd|225|",
			})
		)

		splits.confirm.push(
			makeCase({
				caseID: "confirm-addr",
				input: "225 County 2 RD, CARDINAL ON K0E 1E0",
				entityGroupID: "ent:new-uuid",
				addressKey: "addr:ca|k0e1e0|cardinal|county 2 rd|225|",
			})
		)

		const result = auditCorrectionSplitOverlap(splits)

		expect(result.passed).toBe(false)
		expect(result.collisionsByKind).toEqual({ group: 0, folded_text: 0, address_key: 1 })
		expect(() => assertZeroCorrectionOverlap(result)).toThrow(/1 address_key collision/u)
	})

	it("rejects synthetic_stress rows placed inside real splits and real rows inside synthetic_stress", () => {
		const splits = emptySplits()

		splits.dev.push(
			makeCase({
				caseID: "leaked-stress",
				input: "123 Main St,, Boston,, MA",
				category: CorrectionCategory.SyntheticStress,
			})
		)

		splits.synthetic_stress.push(
			makeCase({
				caseID: "misplaced-clean",
				input: "456 Beacon St, Boston, MA",
				category: CorrectionCategory.Clean,
			})
		)

		const result = auditCorrectionSplitOverlap(splits)

		expect(result.passed).toBe(false)
		expect(result.syntheticStressIsolationPassed).toBe(false)
		expect(result.syntheticStressViolations).toHaveLength(2)
		expect(() => assertZeroCorrectionOverlap(result)).toThrow(/synthetic_stress isolation violation/u)
	})

	it("computes the exact 1,497 threshold and flags insufficient_evidence accurately per script", () => {
		expect(requiredCleanGroupsForUpperBound(0.002, 0.95)).toBe(MIN_INDEPENDENT_CLEAN_GROUPS_PER_SCRIPT)
		expect(MIN_INDEPENDENT_CLEAN_GROUPS_PER_SCRIPT).toBe(1497)

		const splits = emptySplits()

		// 1,497 independent Latin clean entities -> sufficient (ub95 < 0.002)
		for (let i = 0; i < 1497; i++) {
			splits.confirm.push(
				makeCase({
					caseID: `lat-${i}`,
					input: `${i + 1} Oak St, Madison, WI 53703`,
					script: "Latin",
					entityGroupID: `lat-ent:${i}`,
				})
			)
		}

		// 1,496 independent Cyrillic clean entities -> insufficient_evidence (shortfall = 1)
		for (let i = 0; i < 1496; i++) {
			splits.confirm.push(
				makeCase({
					caseID: `cyrl-${i}`,
					input: `Улица Ленина ${i + 1}, Казань`,
					country: "RU",
					script: "Cyrillic",
					entityGroupID: `cyrl-ent:${i}`,
				})
			)
		}

		// 2,000 Arabic clean rows sharing only 500 entities -> only 500 independent groups -> insufficient_evidence
		for (let i = 0; i < 2000; i++) {
			const entityIndex = i % 500

			splits.confirm.push(
				makeCase({
					caseID: `arab-${i}`,
					input: `شارع الملك فهد ${i + 1}`,
					country: "SA",
					script: "Arabic",
					entityGroupID: `arab-ent:${entityIndex}`,
				})
			)
		}

		// Non-clean Arabic cases do not count toward clean sufficiency.
		for (let i = 0; i < 1200; i++) {
			splits.confirm.push(
				makeCase({
					caseID: `arab-translit-${i}`,
					input: `شارع رقم ${i + 10_000}`,
					country: "SA",
					script: "Arabic",
					category: CorrectionCategory.MixedError,
					entityGroupID: `arab-err:${i}`,
				})
			)
		}

		const power = auditCleanScriptPower(splits, {
			targetScripts: ["Latin", "Cyrillic", "Arabic", "Devanagari"],
		})

		expect(power.requiredIndependentCleanGroups).toBe(1497)
		expect(power.sufficientScripts).toEqual(["Latin"])
		expect(power.insufficientScripts).toEqual(["Cyrillic", "Arabic", "Devanagari"])

		const byScript = new Map(power.byScript.map((entry) => [entry.script, entry] as const))

		expect(byScript.get("Latin")!.status).toBe(ScriptPowerStatus.Sufficient)
		expect(byScript.get("Latin")!.zeroErrorUpperBound95).toBeLessThan(0.002)
		expect(byScript.get("Latin")!.shortfall).toBe(0)

		expect(byScript.get("Cyrillic")!.status).toBe(ScriptPowerStatus.InsufficientEvidence)
		expect(byScript.get("Cyrillic")!.zeroErrorUpperBound95).toBeGreaterThanOrEqual(0.002)
		expect(byScript.get("Cyrillic")!.shortfall).toBe(1)

		expect(byScript.get("Arabic")!.confirmCleanRows).toBe(2000)
		expect(byScript.get("Arabic")!.confirmIndependentCleanGroups).toBe(500)
		expect(byScript.get("Arabic")!.shortfall).toBe(997)
		expect(byScript.get("Arabic")!.status).toBe(ScriptPowerStatus.InsufficientEvidence)

		expect(byScript.get("Devanagari")!.confirmIndependentCleanGroups).toBe(0)
		expect(byScript.get("Devanagari")!.zeroErrorUpperBound95).toBe(1)
		expect(byScript.get("Devanagari")!.status).toBe(ScriptPowerStatus.InsufficientEvidence)
	})

	it("audits verifiable absent_from_register hard-negative coverage against the >= 500 confirmation floor", () => {
		const splits = emptySplits()

		for (let i = 0; i < MIN_CONFIRM_HARD_NEGATIVES; i++) {
			splits.confirm.push(
				makeCase({
					caseID: `absent-${i}`,
					input: `${50_000 + i} Aldercrest Way, Redmond, WA 98052`,
					category: CorrectionCategory.AbsentFromRegister,
					expectAbstain: true,
					entityGroupID: `absent-ent:${i}`,
					atlas_searchable: AtlasSearchableStatus.Absent,
				})
			)
		}

		const sufficient = auditHardNegativePower(splits)

		expect(sufficient.status).toBe(ScriptPowerStatus.Sufficient)
		expect(sufficient.confirmAbsentCount).toBe(MIN_CONFIRM_HARD_NEGATIVES)
		expect(sufficient.confirmIndependentHardNegativeGroups).toBe(MIN_CONFIRM_HARD_NEGATIVES)

		splits.confirm.pop()
		const underpowered = auditHardNegativePower(splits)

		expect(underpowered.status).toBe(ScriptPowerStatus.InsufficientEvidence)
		expect(underpowered.confirmIndependentHardNegativeGroups).toBe(MIN_CONFIRM_HARD_NEGATIVES - 1)
	})
})
