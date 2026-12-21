// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories } from "@mailwoman/core/fs/writers"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import { verifyAtlasSearchability } from "#tools/eval-harness/correction/atlas"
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
		source: "atlas-fixture",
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

interface TestCandidateDB {
	candidate_interval: {
		spr_id: number
		pre: number
		post: number
	}
}

describe("correction/atlas", () => {
	it("verifies WOF candidate.db presence without guessing unverified records as absent", async () => {
		await using temp = await temporaryDirectory("correction-atlas-")
		const dataRoot = PathBuilder.from(temp.path)
		const wofDir = dataRoot("db", "wof")
		const candidateDBPath = wofDir("candidate.db")

		await makeDirectories(wofDir)

		{
			using db = new DatabaseClient<TestCandidateDB>(candidateDBPath)

			db.exec(
				"CREATE TABLE candidate_interval (spr_id INTEGER PRIMARY KEY, pre INTEGER NOT NULL, post INTEGER NOT NULL)"
			)

			db.prepare("INSERT INTO candidate_interval VALUES (?, ?, ?)").run(85_679_195, 1, 2)
		}

		const cases: CorrectionEvalCase[] = [
			makeCase({
				caseID: "wof-present",
				input: "Aydin, Turkey",
				country: "TR",
				entityGroupID: "wof:85679195",
			}),
			makeCase({
				caseID: "wof-missing",
				input: "Nonexistent Place",
				entityGroupID: "wof:999999999",
			}),
			makeCase({
				caseID: "absent-register",
				input: "99999 Phantom Ave, Nowhere, ZZ",
				category: CorrectionCategory.AbsentFromRegister,
				expectAbstain: true,
			}),
			makeCase({
				caseID: "unlinked-address",
				input: "1600 Pennsylvania Ave NW, Washington, DC 20500",
				entityGroupID: "golden:1",
			}),
		]

		const { cases: verified, summary } = await verifyAtlasSearchability(cases, { dataRoot })
		const byID = new Map(verified.map((item) => [item.caseID, item] as const))

		expect(summary.candidateDBChecked).toBe(true)
		expect(summary.wofIDsProbed).toBe(2)
		expect(summary.wofIDsFound).toBe(1)
		expect(summary.wofIDsMissing).toBe(1)
		expect(summary.statusCounts).toEqual({ searchable: 1, absent: 2, unverified: 1 })

		expect(byID.get("wof-present")!.atlas_searchable).toBe(AtlasSearchableStatus.Searchable)
		expect(byID.get("wof-present")!.acceptableRecordIDs).toEqual(["wof:85679195"])
		expect(byID.get("wof-missing")!.atlas_searchable).toBe(AtlasSearchableStatus.Absent)
		expect(byID.get("absent-register")!.atlas_searchable).toBe(AtlasSearchableStatus.Absent)
		expect(byID.get("unlinked-address")!.atlas_searchable).toBe(AtlasSearchableStatus.Unverified)
	})
})
