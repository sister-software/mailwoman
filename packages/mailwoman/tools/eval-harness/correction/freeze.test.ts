// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import { ScriptPowerStatus } from "#tools/eval-harness/correction/audit"
import { freezeCorrectionSplits, verifyFrozenCorrectionSplits } from "#tools/eval-harness/correction/freeze"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

function makeCase(
	overrides: Partial<CorrectionEvalCase> & Pick<CorrectionEvalCase, "caseID" | "input">
): CorrectionEvalCase {
	return {
		source: "freeze-fixture",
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
		trainingExposure: TrainingExposureStatus.Unseen,
		trainingExposureEvidence: "fixture-audit",
		pinnedSplit: null,
		notes: null,
		...overrides,
	}
}

describe("correction/freeze", () => {
	it("freezes splits with SHA-256 checksums, verifies cleanly, and rejects tampered files", async () => {
		await using temp = await temporaryDirectory("correction-freeze-")
		const outDir = PathBuilder.from(temp.path)("splits")

		const cases: CorrectionEvalCase[] = [
			makeCase({
				caseID: "stress-1",
				input: '"Quoted Venue", 100 Business Ave, Los Angeles, CA 90001',
				category: CorrectionCategory.SyntheticStress,
				entityGroupID: "stress:100",
				addressKey: "addr:us|90001|los angeles|business ave|100|",
			}),
			makeCase({
				caseID: "absent-1",
				input: "99999 Unmapped Rd, Ghost Town, WY 82001",
				category: CorrectionCategory.AbsentFromRegister,
				expectAbstain: true,
				entityGroupID: "absent:1",
				atlas_searchable: AtlasSearchableStatus.Absent,
			}),
		]

		for (let i = 0; i < 20; i++) {
			cases.push(
				makeCase({
					caseID: `clean-${i}`,
					input: `${10 + i} Main St, Redmond, WA 98052`,
					entityGroupID: `nad:${i}`,
					addressKey: `addr:us|98052|redmond|main st|${10 + i}|`,
				})
			)
		}

		const frozen = await freezeCorrectionSplits({
			cases,
			outDir,
			seed: "freeze-test-seed",
			verifyAtlas: false,
			createdAt: "2026-12-21T00:00:00.000Z",
		})

		expect(frozen.receipt.overlapAudit.passed).toBe(true)
		expect(frozen.manifest.counts.totalCases).toBe(22)
		expect(frozen.manifest.counts.syntheticStressCases).toBe(1)
		expect(frozen.manifest.counts.realCases).toBe(21)
		expect(frozen.receipt.cleanScriptPowerAudit.byScript[0]!.status).toBe(ScriptPowerStatus.InsufficientEvidence)

		const checksumsText = await readLocalTextFile(outDir("CHECKSUMS.sha256"))

		expect(checksumsText).toContain("MANIFEST.json")
		expect(checksumsText).toContain("AUDIT_RECEIPT.json")
		expect(checksumsText).toContain("confirm.jsonl")

		const verified = await verifyFrozenCorrectionSplits(outDir)

		expect(verified.checksumsVerified).toBe(6)
		expect(verified.overlapAudit.passed).toBe(true)
		expect(verified.manifest.version).toBe(frozen.manifest.version)

		// A modified confirm.jsonl must fail checksum verification.
		const confirmPath = outDir("confirm.jsonl")
		const original = await readLocalTextFile(confirmPath)

		await writeLocalTextFile(`${original}\n`, confirmPath)

		await expect(verifyFrozenCorrectionSplits(outDir)).rejects.toThrow(/has sha256/u)
	})

	it("refuses duplicate caseIDs before freezing", async () => {
		await using temp = await temporaryDirectory("correction-freeze-dup-")

		await expect(
			freezeCorrectionSplits({
				cases: [makeCase({ caseID: "dup:1", input: "1 Main St" }), makeCase({ caseID: "dup:1", input: "2 Main St" })],
				outDir: PathBuilder.from(temp.path)("splits"),
				verifyAtlas: false,
			})
		).rejects.toThrow(/duplicate correction evaluation caseID/u)
	})
})
