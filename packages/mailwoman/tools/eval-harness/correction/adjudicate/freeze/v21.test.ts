// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sha256File } from "@mailwoman/core/crypto/hash"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { describe, expect, it } from "vitest"

import {
	AdjudicationPermittedAction,
	AdjudicationScope,
	AdjudicationStatus,
} from "#tools/eval-harness/correction/adjudicate/agreement"
import { freezeV21CorrectionSplits } from "#tools/eval-harness/correction/adjudicate/freeze/v21"
import { freezeCorrectionSplits, verifyFrozenCorrectionSplits } from "#tools/eval-harness/correction/freeze"
import {
	AtlasSearchableStatus,
	canonicalCorrectionAddressKey,
	CorrectionCategory,
	type CorrectionEvalCase,
	RealCorrectionSplit,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

function makeEvalCase(params: {
	caseID: string
	input: string
	entityGroupID: string
	linkedAliasGroupIDs?: string[]
	category?: CorrectionCategory
	source?: string
	pinnedSplit?: RealCorrectionSplit | null
	locality?: string
	postcode?: string
}): CorrectionEvalCase {
	const locality = params.locality ?? "Redmond"
	const postcode = params.postcode ?? "98052"
	const components = { locality, postcode }

	return {
		caseID: params.caseID,
		source: params.source ?? "usgov-nad",
		input: params.input,
		country: "US",
		script: "Latin",
		category: params.category ?? CorrectionCategory.Clean,
		entityGroupID: params.entityGroupID,
		linkedAliasGroupIDs: params.linkedAliasGroupIDs ?? [],
		acceptableRecordIDs: [],
		expectAbstain: false,
		acceptableFieldChanges: [],
		expectedComponents: components,
		addressKey: canonicalCorrectionAddressKey({ country: "US", components }),
		atlas_searchable: AtlasSearchableStatus.Searchable,
		atlasEvidence: "usgov-nad:2026-12-21",
		trainingExposure: TrainingExposureStatus.Unseen,
		trainingExposureEvidence: "test",
		pinnedSplit: params.pinnedSplit ?? null,
		notes: null,
	}
}

function makeCompletedAdjudicationRow(
	caseID: string,
	status: AdjudicationStatus = AdjudicationStatus.Clean
): Record<string, unknown> {
	const action =
		status === AdjudicationStatus.VerifiedRepair
			? AdjudicationPermittedAction.Fix
			: status === AdjudicationStatus.Ambiguity || status === AdjudicationStatus.Conflict
				? AdjudicationPermittedAction.Confirm
				: status === AdjudicationStatus.Unknown
					? AdjudicationPermittedAction.Abstain
					: AdjudicationPermittedAction.Accept

	const field = status === AdjudicationStatus.VerifiedRepair ? "locality" : "none"
	const targetValue = status === AdjudicationStatus.VerifiedRepair ? "Redmond" : ""

	const base = {
		permittedAction: action,
		field,
		originalValue: status === AdjudicationStatus.VerifiedRepair ? "Redmund" : "",
		targetValue,
		acceptableRecordID: "wof:101729803",
		locale: "en-US",
		scope: AdjudicationScope.Premise,
		adjudicationStatus: status,
		registerSourceDate: "usgov-nad 2026-12-21",
		notes: "checked against NAD",
	}

	return {
		caseID,
		stratum: "other_clean_latin",
		inclusionWeight: 10,
		reviewer1_permittedAction: base.permittedAction,
		reviewer1_field: base.field,
		reviewer1_originalValue: base.originalValue,
		reviewer1_targetValue: base.targetValue,
		reviewer1_acceptableRecordID: base.acceptableRecordID,
		reviewer1_locale: base.locale,
		reviewer1_scope: base.scope,
		reviewer1_adjudicationStatus: base.adjudicationStatus,
		reviewer1_registerSourceDate: base.registerSourceDate,
		reviewer1_notes: base.notes,
		reviewer2_permittedAction: base.permittedAction,
		reviewer2_field: base.field,
		reviewer2_originalValue: base.originalValue,
		reviewer2_targetValue: base.targetValue,
		reviewer2_acceptableRecordID: base.acceptableRecordID,
		reviewer2_locale: base.locale,
		reviewer2_scope: base.scope,
		reviewer2_adjudicationStatus: base.adjudicationStatus,
		reviewer2_registerSourceDate: base.registerSourceDate,
		reviewer2_notes: base.notes,
		consensus_permittedAction: base.permittedAction,
		consensus_field: base.field,
		consensus_originalValue: base.originalValue,
		consensus_targetValue: base.targetValue,
		consensus_acceptableRecordID: base.acceptableRecordID,
		consensus_locale: base.locale,
		consensus_scope: base.scope,
		consensus_adjudicationStatus: base.adjudicationStatus,
		consensus_registerSourceDate: base.registerSourceDate,
		consensus_notes: base.notes,
	}
}

describe("correction/adjudicate/freeze-v21", () => {
	it("preserves v2 byte-for-byte, quarantines direct and transitive confirm collisions without leaking confirm text, and refuses unreviewed consensus or ODbL candidates", async () => {
		await using temp = await temporaryDirectory("adjudicate-freeze-v21-")
		const v2Dir = temp.path("v2")
		const v21Dir = temp.path("v2.1")

		const v2Cases: CorrectionEvalCase[] = [
			makeEvalCase({
				caseID: "v2:train:1",
				input: "10 Train St, Seattle, WA 98101",
				entityGroupID: "ent:train:1",
				pinnedSplit: RealCorrectionSplit.Train,
				locality: "Seattle",
				postcode: "98101",
			}),
			makeEvalCase({
				caseID: "v2:dev:1",
				input: "20 Dev St, Redmund, WA 98052",
				entityGroupID: "ent:dev:1",
				category: CorrectionCategory.MixedError,
				pinnedSplit: RealCorrectionSplit.Dev,
				locality: "Redmund",
				postcode: "98052",
			}),
			makeEvalCase({
				caseID: "v2:dev:2",
				input: "25 Ambiguous Ave, Bellevue, WA 98004",
				entityGroupID: "ent:dev:2",
				pinnedSplit: RealCorrectionSplit.Dev,
				locality: "Bellevue",
				postcode: "98004",
			}),
			makeEvalCase({
				caseID: "v2:cal:1",
				input: "30 Cal St, Tacoma, WA 98402",
				entityGroupID: "ent:cal:1",
				pinnedSplit: RealCorrectionSplit.Calibration,
				locality: "Tacoma",
				postcode: "98402",
			}),
			makeEvalCase({
				caseID: "v2:confirm:secret",
				input: "99 Secret Confirm Blvd, Olympia, WA 98501",
				entityGroupID: "ent:confirm:secret",
				linkedAliasGroupIDs: ["alias:confirm:bridge"],
				pinnedSplit: RealCorrectionSplit.Confirm,
				locality: "Olympia",
				postcode: "98501",
			}),
		]

		await freezeCorrectionSplits({
			cases: v2Cases,
			outDir: v2Dir,
			datasetID: "correction-splits-v2",
			verifyAtlas: false,
		})

		const v2ConfirmHashBefore = await sha256File(v2Dir("confirm.jsonl"))
		const v2ManifestHashBefore = await sha256File(v2Dir("MANIFEST.json"))

		// 1. Refuses to emit v2.1/MANIFEST.json without completed consensus adjudication.
		await expect(
			freezeV21CorrectionSplits({
				v2Dir,
				outDir: v21Dir,
			})
		).rejects.toThrow(/completed two-reviewer consensus adjudication is required/u)

		expect(await pathExists(v21Dir("MANIFEST.json"))).toBe(false)

		// 2. Refuses incomplete/unreviewed adjudication rows and still emits no MANIFEST.json.
		await expect(
			freezeV21CorrectionSplits({
				v2Dir,
				outDir: v21Dir,
				adjudicationRows: [{ caseID: "v2:dev:1", inclusionWeight: 10, reviewer1_permittedAction: "" }],
			})
		).rejects.toThrow(/validation failed/u)

		expect(await pathExists(v21Dir("MANIFEST.json"))).toBe(false)

		// 3. Refuses overwriting immutable v2 directory.
		await expect(
			freezeV21CorrectionSplits({
				v2Dir,
				outDir: v2Dir,
				adjudicationRows: [makeCompletedAdjudicationRow("v2:dev:1", AdjudicationStatus.VerifiedRepair)],
			})
		).rejects.toThrow(/immutable v2 directory/u)

		// 4. Refuses new v2.1 candidates with ODbL/OSM provenance before writing MANIFEST.json.
		await expect(
			freezeV21CorrectionSplits({
				v2Dir,
				outDir: v21Dir,
				adjudicationRows: [makeCompletedAdjudicationRow("v2:dev:1", AdjudicationStatus.VerifiedRepair)],
				newCandidates: [
					makeEvalCase({
						caseID: "v21:odbl:bad",
						source: "openstreetmap",
						input: "50 OSM Way, Spokane, WA 99201",
						entityGroupID: "ent:osm:1",
						locality: "Spokane",
						postcode: "99201",
					}),
				],
			})
		).rejects.toThrow(/zero-ODbL provenance/u)

		expect(await pathExists(v21Dir("MANIFEST.json"))).toBe(false)

		// 5. Full valid v2.1 freeze with:
		//    - Direct confirm collision by entityGroupID
		//    - Transitive confirm cluster merge via a bridge alias linked to another new row
		//    - Independent clean new zero-ODbL candidate
		//    - Excluded synthetic_stress row colliding with v2:train:1
		const result = await freezeV21CorrectionSplits({
			v2Dir,
			outDir: v21Dir,
			adjudicationRows: [
				makeCompletedAdjudicationRow("v2:dev:1", AdjudicationStatus.VerifiedRepair),
				makeCompletedAdjudicationRow("v2:dev:2", AdjudicationStatus.Unknown),
			],
			operatorSignOff: "signed-by-operator-test",
			newCandidates: [
				// Direct collision with v2/confirm by folded text.
				makeEvalCase({
					caseID: "v21:direct-confirm-collide",
					input: "99 Secret Confirm Blvd, Olympia, WA 98501",
					entityGroupID: "ent:v21:direct",
					locality: "Olympia",
					postcode: "98501",
				}),
				// Direct collision with v2/confirm by alias + bridge for transitive candidate below.
				makeEvalCase({
					caseID: "v21:alias-bridge-a",
					input: "101 Bridge Way, Lacey, WA 98503",
					entityGroupID: "ent:v21:bridge-shared",
					linkedAliasGroupIDs: ["alias:confirm:bridge"],
					locality: "Lacey",
					postcode: "98503",
				}),
				// Links transitively into v2/confirm via `alias:confirm:bridge` only when clustered with v2/confirm!
				makeEvalCase({
					caseID: "v21:transitive-confirm-collide",
					input: "102 Transitive Ave, Tumwater, WA 98512",
					entityGroupID: "ent:v21:trans-1",
					linkedAliasGroupIDs: ["alias:v21:trans-link"],
					locality: "Tumwater",
					postcode: "98512",
				}),
				// Distinct new zero-ODbL candidate admitted into the new v2.1 split.
				makeEvalCase({
					caseID: "v21:independent-clean",
					input: "777 Brand New Way, Bellingham, WA 98225",
					entityGroupID: "ent:v21:bellingham",
					locality: "Bellingham",
					postcode: "98225",
				}),
				// Synthetic stress colliding with v2:train:1 must be removed.
				makeEvalCase({
					caseID: "v21:stress:collide",
					input: "10 Train St, Seattle, WA 98101",
					entityGroupID: "ent:stress:1",
					category: CorrectionCategory.SyntheticStress,
					locality: "Seattle",
					postcode: "98101",
				}),
			],
		})

		// Baseline v2 files remain byte-for-byte untouched.
		expect(await sha256File(v2Dir("confirm.jsonl"))).toBe(v2ConfirmHashBefore)
		expect(await sha256File(v2Dir("MANIFEST.json"))).toBe(v2ManifestHashBefore)

		// Overlap audit passed and the standard freeze verifier accepted v2.1.
		expect(result.receipt.overlapAudit.passed).toBe(true)

		const verified = await verifyFrozenCorrectionSplits(v21Dir)

		expect(verified.overlapAudit.passed).toBe(true)

		// Quarantined direct confirm collisions excluded from every split and never leak confirm input text.
		const quarantinedIDs = result.quarantinedConfirmCollisions.map((entry) => entry.caseID)

		expect(quarantinedIDs).toContain("v21:direct-confirm-collide")
		expect(quarantinedIDs).toContain("v21:alias-bridge-a")

		const serializedQuarantine = stringifyJSON(result.quarantinedConfirmCollisions)

		expect(serializedQuarantine).not.toContain("Secret Confirm Blvd")
		expect(serializedQuarantine).not.toContain("v2:confirm:secret")
		expect(serializedQuarantine).not.toContain("ent:confirm:secret")

		for (const splitRows of Object.values(result.splits)) {
			expect(splitRows.some((row) => row.caseID === "v21:direct-confirm-collide")).toBe(false)
			expect(splitRows.some((row) => row.caseID === "v21:alias-bridge-a")).toBe(false)
		}

		// Independent new candidate was admitted and synthetic_stress collision was excluded.
		const allRealIDs = [
			...result.splits.train,
			...result.splits.dev,
			...result.splits.calibration,
			...result.splits.confirm,
		].map((row) => row.caseID)

		expect(allRealIDs).toContain("v21:independent-clean")
		expect(result.manifest.excludedSyntheticStressCollisions.some((c) => c.caseID === "v21:stress:collide")).toBe(true)

		// Consensus adjudication updated v2:dev:1 (verified_repair) and recorded v2:dev:2 (unknown).
		const updatedDev1 = result.splits.dev.find((row) => row.caseID === "v2:dev:1")

		expect(updatedDev1?.acceptableFieldChanges[0]?.to).toBe("Redmond")
		expect(result.quarantinedUnknownCaseIDs).toEqual(["v2:dev:2"])
		expect(result.manifest.operatorSignOff).toBe("signed-by-operator-test")
	})

	it("quarantines transitive confirm cluster merges when a new candidate joins a confirm cluster through another new candidate", async () => {
		await using temp = await temporaryDirectory("adjudicate-freeze-v21-trans-")
		const v2Dir = temp.path("v2")
		const v21Dir = temp.path("v2.1")

		const v2Cases: CorrectionEvalCase[] = [
			makeEvalCase({
				caseID: "v2:dev:1",
				input: "20 Dev St, Redmond, WA 98052",
				entityGroupID: "ent:dev:1",
				pinnedSplit: RealCorrectionSplit.Dev,
				locality: "Redmond",
				postcode: "98052",
			}),
			makeEvalCase({
				caseID: "v2:confirm:1",
				input: "88 Holdout Rd, Everett, WA 98201",
				entityGroupID: "ent:confirm:1",
				pinnedSplit: RealCorrectionSplit.Confirm,
				locality: "Everett",
				postcode: "98201",
			}),
		]

		await freezeCorrectionSplits({
			cases: v2Cases,
			outDir: v2Dir,
			datasetID: "correction-splits-v2",
			verifyAtlas: false,
		})

		// Candidate A collides with v2:confirm:1 via folded text and shares `ent:bridge:ab`.
		// Candidate B shares `ent:bridge:ab` with a distinct input and addressKey.
		// Connected-component clustering must quarantine both A and B.
		const result = await freezeV21CorrectionSplits({
			v2Dir,
			outDir: v21Dir,
			adjudicationRows: [makeCompletedAdjudicationRow("v2:dev:1", AdjudicationStatus.Clean)],
			newCandidates: [
				makeEvalCase({
					caseID: "v21:confirm-folded-match",
					input: "88  HOLDOUT   RD, EVERETT, WA 98201",
					entityGroupID: "ent:bridge:ab",
					locality: "Everett",
					postcode: "98201",
				}),
				makeEvalCase({
					caseID: "v21:transitive-via-bridge",
					input: "404 Transitive Ln, Mukilteo, WA 98275",
					entityGroupID: "ent:bridge:ab",
					locality: "Mukilteo",
					postcode: "98275",
				}),
			],
		})

		expect(result.quarantinedConfirmCollisions).toHaveLength(2)

		const byCaseID = new Map(result.quarantinedConfirmCollisions.map((entry) => [entry.caseID, entry] as const))

		expect(byCaseID.get("v21:confirm-folded-match")?.reason).toBe("confirm_folded_text")
		expect(byCaseID.get("v21:transitive-via-bridge")?.reason).toBe("confirm_cluster_merge")
		expect(result.receipt.overlapAudit.passed).toBe(true)

		for (const splitRows of Object.values(result.splits)) {
			expect(splitRows.some((row) => row.caseID === "v21:confirm-folded-match")).toBe(false)
			expect(splitRows.some((row) => row.caseID === "v21:transitive-via-bridge")).toBe(false)
		}
	})
})
