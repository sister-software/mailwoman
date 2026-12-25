// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { compareRaBitQQuantization, createRaBitQRotation } from "@mailwoman/neural/rabitq"
import { describe, expect, it } from "vitest"

import type { LearnedRoutingTelemetry } from "#geocode/correction/learned-routing"
import {
	buildCleanClusterIDByCaseID,
	CHECKPOINT3_MAX_CLEAN_ERROR_UPPER_BOUND,
	CHECKPOINT3_MAX_RECEIPT_FP_FIX_DIAGNOSTICS,
	CHECKPOINT3_MIN_CLEAN_CLUSTERS,
	checkpoint3ExitCode,
	Checkpoint3Verdict,
	classifyCheckpoint3FixKind,
	clopperPearsonUpperBound,
	evaluateCheckpoint3,
	evaluateCleanErrorBoundsByScript,
	evaluateHardNegativePanel,
	evaluatePerScriptPromotionVerdicts,
	isCheckpoint3FixEligible,
	isCheckpoint3HardNegative,
	normalizeCheckpoint3Action,
	type Checkpoint3FPFixDiagnostic,
	type Checkpoint3HardNegativeQuery,
	type Checkpoint3PairedQueryResult,
} from "#tools/eval-harness/correction/checkpoint3"
import {
	aggregateCheckpoint3RowOutputs,
	selectCheckpoint3LatencySlice,
	type Checkpoint3RowOutput,
} from "#tools/eval-harness/correction/checkpoint3/row"
import { HeadroomOutcome } from "#tools/eval-harness/correction/headroom/types"
import {
	AtlasSearchableStatus,
	CorrectionCategory,
	type CorrectionEvalCase,
	FieldChangeKind,
	TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"

function makeZeroTelemetry(overrides: Partial<LearnedRoutingTelemetry> = {}): LearnedRoutingTelemetry {
	return {
		exactPathShortCircuited: true,
		gbdtRankerCalls: 0,
		spanEmbedCalls: 0,
		rabitqBlobReads: 0,
		detailDBReads: 0,
		degradedFromRaBitQError: false,
		privacyBypassedSharedCache: false,
		hardInvariantBlocks: 0,
		...overrides,
	}
}

function makeCleanBatch(script: string, count: number, erroneousCount: number): Checkpoint3PairedQueryResult[] {
	return Array.from({ length: count }, (_, idx) => ({
		caseID: `clean:${script}:${idx}`,
		entityGroupID: `cluster:${script}:${idx}`,
		script,
		category: CorrectionCategory.Clean,
		needsCorrection: false,
		deterministic: { action: "ACCEPT", correct: true, cleanErroneousSemanticFix: false, latencyMs: 3 },
		learned: {
			action: idx < erroneousCount ? "FIX" : "ACCEPT",
			correct: idx >= erroneousCount,
			cleanErroneousSemanticFix: idx < erroneousCount,
			invokedFallback: false,
			latencyMs: 3.1,
		},
	}))
}

describe("correction/checkpoint3 confirmation evaluator", () => {
	it("computes exact one-sided 95% Clopper-Pearson upper bounds and enforces >= 1,497 clean clusters", () => {
		const ub1497 = clopperPearsonUpperBound(0, 1497, 0.05)!
		const ub1496 = clopperPearsonUpperBound(0, 1496, 0.05)!

		expect(ub1497).toBeLessThan(CHECKPOINT3_MAX_CLEAN_ERROR_UPPER_BOUND)
		expect(ub1496).toBeGreaterThan(CHECKPOINT3_MAX_CLEAN_ERROR_UPPER_BOUND)

		// 1,496 clusters returns insufficient_evidence.
		const underpowered = evaluateCleanErrorBoundsByScript(makeCleanBatch("Latin", 1496, 0))

		expect(underpowered[0]?.verdict).toBe(Checkpoint3Verdict.InsufficientEvidence)

		// 1,497 clean clusters with 0 errors passes < 0.2%.
		const passing = evaluateCleanErrorBoundsByScript(makeCleanBatch("Latin", CHECKPOINT3_MIN_CLEAN_CLUSTERS, 0))

		expect(passing[0]?.verdict).toBe(Checkpoint3Verdict.Pass)
		expect(passing[0]?.upperBound95).toBeLessThan(0.002)

		// 1,500 clean clusters with 2 errors (upper bound ~0.0042 > 0.002) fails.
		const failing = evaluateCleanErrorBoundsByScript(makeCleanBatch("Latin", 1500, 2))

		expect(failing[0]?.verdict).toBe(Checkpoint3Verdict.Fail)
		expect(failing[0]?.upperBound95).toBeGreaterThan(0.002)
	})

	it("fails blanket refusal on the 99% hard-negative panel when positive cases are included", () => {
		const blanketRefusalPanel: Checkpoint3HardNegativeQuery[] = [
			...Array.from({ length: 100 }, (_, i) => ({
				queryID: `neg:${i}`,
				isHardNegative: true,
				action: "ABSTAIN" as const,
				correct: true,
			})),
			...Array.from({ length: 50 }, (_, i) => ({
				queryID: `pos:${i}`,
				isHardNegative: false,
				action: "ABSTAIN" as const,
				correct: false,
			})),
		]

		const refusalSummary = evaluateHardNegativePanel(blanketRefusalPanel)

		expect(refusalSummary.negativeDiscriminationRate).toBe(1)
		expect(refusalSummary.positiveRecall).toBe(0)
		expect(refusalSummary.blanketRefusalDetected).toBe(true)
		expect(refusalSummary.verdict).toBe(Checkpoint3Verdict.Fail)

		const goodPanel: Checkpoint3HardNegativeQuery[] = [
			...Array.from({ length: 100 }, (_, i) => ({
				queryID: `neg:${i}`,
				isHardNegative: true,
				action: i === 0 ? ("FIX" as const) : ("ABSTAIN" as const),
				correct: i !== 0,
			})),
			...Array.from({ length: 50 }, (_, i) => ({
				queryID: `pos:${i}`,
				isHardNegative: false,
				action: "FIX" as const,
				correct: i < 45,
			})),
		]

		const goodSummary = evaluateHardNegativePanel(goodPanel)

		expect(goodSummary.negativeDiscriminationRate).toBe(0.99)
		expect(goodSummary.positiveRecall).toBe(0.9)
		expect(goodSummary.blanketRefusalDetected).toBe(false)
		expect(goodSummary.verdict).toBe(Checkpoint3Verdict.Pass)
	})

	it("grades paired baseline vs. learned pipeline, quantization flips, zero-overhead spy, and runtime receipt", async () => {
		const rotation = await createRaBitQRotation(16, "cp3-test")

		const vectors = Array.from({ length: 12 }, (_, idx) => {
			const v = new Array<number>(16).fill(0)

			v[idx % 16] = 1
			v[(idx + 1) % 16] = 0.25

			return v
		})

		const quantReport = compareRaBitQQuantization({
			recordIDs: Array.from({ length: 12 }, (_, i) => i + 1),
			vectors,
			queries: vectors.slice(0, 4),
			k: 3,
			bitDepths: [1, 2],
			rotation,
			encoderVersion: "span-embed-v1",
			normalizerVersion: "norm-v1",
			sourceSnapshotHash: "snap-cp3",
		})

		const pairedResults: Checkpoint3PairedQueryResult[] = [
			...makeCleanBatch("Latin", CHECKPOINT3_MIN_CLEAN_CLUSTERS, 0),
			...Array.from({ length: 100 }, (_, idx) => ({
				caseID: `messy:${idx}`,
				entityGroupID: `messy-cluster:${idx}`,
				script: "Latin",
				category: CorrectionCategory.MixedError,
				needsCorrection: true,
				deterministic: { action: "ABSTAIN" as const, correct: false, cleanErroneousSemanticFix: false, latencyMs: 4 },
				learned: {
					action: idx < 90 ? ("FIX" as const) : ("CONFIRM" as const),
					correct: idx !== 0, // 89/90 = 98.89% FIX precision
					cleanErroneousSemanticFix: false,
					invokedFallback: true,
					latencyMs: 6.5,
				},
			})),
		]

		const hardNegativeQueries: Checkpoint3HardNegativeQuery[] = [
			...Array.from({ length: 100 }, (_, i) => ({
				queryID: `neg:${i}`,
				isHardNegative: true,
				action: "ABSTAIN" as const,
				correct: true,
			})),
			...Array.from({ length: 40 }, (_, i) => ({
				queryID: `pos:${i}`,
				isHardNegative: false,
				action: "FIX" as const,
				correct: true,
			})),
		]

		const passReceipt = evaluateCheckpoint3({
			pairedResults,
			hardNegativeQueries,
			exactPathQueriesChecked: CHECKPOINT3_MIN_CLEAN_CLUSTERS,
			exactPathTelemetry: makeZeroTelemetry(),
			quantization: {
				report: quantReport,
				int8DecisionFlips: 0,
				rabitqDecisionFlipsByBitDepth: { "1": 1, "2": 0 },
			},
			runtimeBench: {
				coldLatenciesMs: [12, 14, 13],
				warmLatenciesMs: [4, 4.2, 4.5, 5, 6],
				bytesTransferred: 65_536,
				requestsCount: 2,
				fallbackInvocations: 100,
				totalQueries: pairedResults.length,
				peakResidentRSSBytes: 60 * 1024 * 1024,
			},
			artifactTuple: {
				parserVersion: "v13.1.0",
				corruptionHeadVersion: "corr-v1",
				retrieverVersion: "span-embed-v1",
				rabitqIndexSnapshot: "snap-cp3",
				rankerArtifactSHA256: "c".repeat(64),
				routingPolicyVersion: "stage6b-v1",
			},
		})

		expect(passReceipt.verdict).toBe(Checkpoint3Verdict.Pass)
		expect(passReceipt.fixPrecisionCheckPassed).toBe(true)
		expect(passReceipt.learned.fixPrecision).toBeCloseTo(89 / 90, 5)
		expect(passReceipt.learned.confirmCount).toBe(10)
		expect(passReceipt.exactPath.zeroOverheadVerified).toBe(true)
		expect(passReceipt.quantization?.report.rabitq).toHaveLength(2)

		// Any nonzero exact-path counter fails Checkpoint 3 even when accuracy passes.
		const overheadFailReceipt = evaluateCheckpoint3({
			pairedResults,
			hardNegativeQueries,
			exactPathQueriesChecked: CHECKPOINT3_MIN_CLEAN_CLUSTERS,
			exactPathTelemetry: makeZeroTelemetry({ gbdtRankerCalls: 1 }),
			quantization: null,
			runtimeBench: {
				coldLatenciesMs: [12],
				warmLatenciesMs: [4],
				bytesTransferred: 0,
				requestsCount: 0,
				fallbackInvocations: 100,
				totalQueries: pairedResults.length,
				peakResidentRSSBytes: 60 * 1024 * 1024,
			},
			artifactTuple: {
				parserVersion: "v13.1.0",
				corruptionHeadVersion: null,
				retrieverVersion: null,
				rabitqIndexSnapshot: null,
				rankerArtifactSHA256: "c".repeat(64),
				routingPolicyVersion: "stage6b-v1",
			},
		})

		expect(overheadFailReceipt.verdict).toBe(Checkpoint3Verdict.Fail)
		expect(overheadFailReceipt.exactPath.zeroOverheadVerified).toBe(false)
		expect(overheadFailReceipt.promotedScripts).toEqual([])
		expect(overheadFailReceipt.heldScripts).toEqual(["Latin"])
	})

	it("reports independent per-script promotion verdicts and ranker veto summaries", () => {
		const pairedResults: Checkpoint3PairedQueryResult[] = [
			// Cyrillic passes: >= 1,497 clean clusters with 0 errors + 100% FIX precision (50/50).
			...makeCleanBatch("Cyrillic", CHECKPOINT3_MIN_CLEAN_CLUSTERS, 0),
			...Array.from({ length: 50 }, (_, idx) => ({
				caseID: `cyrl-fix:${idx}`,
				entityGroupID: `cyrl-fix-cluster:${idx}`,
				script: "Cyrillic",
				category: CorrectionCategory.MixedError,
				needsCorrection: true,
				deterministic: { action: "ABSTAIN" as const, correct: false, cleanErroneousSemanticFix: false, latencyMs: 3 },
				learned: {
					action: "FIX" as const,
					correct: true,
					cleanErroneousSemanticFix: false,
					invokedFallback: true,
					latencyMs: 5,
				},
			})),
			// Latin fails: 5 clean errors (> 0.2% UB) + 1 ranker veto recorded.
			...makeCleanBatch("Latin", CHECKPOINT3_MIN_CLEAN_CLUSTERS, 5),
			{
				caseID: "latin-veto:0",
				entityGroupID: "latin-veto-cluster:0",
				script: "Latin",
				category: CorrectionCategory.AbsentFromRegister,
				needsCorrection: false,
				deterministic: { action: "FIX", correct: false, cleanErroneousSemanticFix: false, latencyMs: 4 },
				learned: {
					action: "ABSTAIN",
					correct: true,
					cleanErroneousSemanticFix: false,
					invokedFallback: true,
					latencyMs: 6,
					rankerVetoed: true,
					vetoReason: "downgraded_fix_to_abstain",
					hardInvariantBlocks: 1,
				},
			},
			// Greek has only 25 clean clusters -> insufficient_evidence.
			...makeCleanBatch("Greek", 25, 0),
		]

		const hardNegativeQueries: Checkpoint3HardNegativeQuery[] = [
			...Array.from({ length: 100 }, (_, i) => ({
				queryID: `neg:${i}`,
				script: i < 50 ? "Cyrillic" : "Latin",
				isHardNegative: true,
				action: "ABSTAIN" as const,
				correct: true,
			})),
			...Array.from({ length: 50 }, (_, i) => ({
				queryID: `pos:${i}`,
				script: "Cyrillic",
				isHardNegative: false,
				action: "FIX" as const,
				correct: true,
			})),
		]

		const receipt = evaluateCheckpoint3({
			pairedResults,
			hardNegativeQueries,
			exactPathQueriesChecked: 1500,
			exactPathTelemetry: makeZeroTelemetry(),
			quantization: null,
			runtimeBench: {
				coldLatenciesMs: [10],
				warmLatenciesMs: [4],
				bytesTransferred: 0,
				requestsCount: 0,
				fallbackInvocations: 51,
				totalQueries: pairedResults.length,
				peakResidentRSSBytes: 50 * 1024 * 1024,
			},
			artifactTuple: {
				parserVersion: "v13.1.0",
				corruptionHeadVersion: "corr-v2",
				retrieverVersion: "span-embed-v2",
				rabitqIndexSnapshot: "snap-v2",
				rankerArtifactSHA256: "d".repeat(64),
				routingPolicyVersion: "stage6b-v2",
			},
		})

		expect(receipt.verdict).toBe(Checkpoint3Verdict.Fail)
		expect(receipt.promotedScripts).toEqual(["Cyrillic"])
		expect(receipt.heldScripts).toEqual(["Latin"])
		expect(receipt.insufficientEvidenceScripts).toEqual(["Greek"])
		expect(receipt.rankerVetoSummary.totalVetoedQueries).toBe(1)
		expect(receipt.rankerVetoSummary.vetoedHardNegativeQueries).toBe(1)
		expect(receipt.rankerVetoSummary.hardInvariantBlocks).toBe(1)
		expect(receipt.rankerVetoSummary.byReason).toEqual({ downgraded_fix_to_abstain: 1 })
		expect(receipt.rankerVetoSummary.byScript).toEqual({ Latin: 1 })

		const greekRow = receipt.perScriptPromotion.find((entry) => entry.script === "Greek")

		expect(greekRow?.hardNegativeSupportMissing).toBe(true)
		expect(greekRow?.hardNegativeQueryCount).toBe(0)
	})

	it("fails blanket refusal (0 FIXes) in both evaluateHardNegativePanel and evaluatePerScriptPromotionVerdicts even when ACCEPT/CONFIRM pass", () => {
		const acceptAndConfirmOnlyPanel: Checkpoint3HardNegativeQuery[] = [
			...Array.from({ length: 100 }, (_, i) => ({
				queryID: `neg:${i}`,
				script: "Latin",
				isHardNegative: true,
				action: "ABSTAIN" as const,
				correct: true,
			})),
			...Array.from({ length: 30 }, (_, i) => ({
				queryID: `pos-accept:${i}`,
				script: "Latin",
				isHardNegative: false,
				action: "ACCEPT" as const,
				correct: true,
			})),
			...Array.from({ length: 20 }, (_, i) => ({
				queryID: `pos-confirm:${i}`,
				script: "Latin",
				isHardNegative: false,
				action: "CONFIRM" as const,
				correct: true,
			})),
		]

		const hnSummary = evaluateHardNegativePanel(acceptAndConfirmOnlyPanel)

		expect(hnSummary.positiveCorrectFixCount).toBe(0)
		expect(hnSummary.positiveConfirmCorrectCount).toBe(20)
		expect(hnSummary.positiveRecall).toBe(0)
		expect(hnSummary.blanketRefusalDetected).toBe(true)
		expect(hnSummary.verdict).toBe(Checkpoint3Verdict.Fail)

		// Per-script promotion refuses a script with 0 FIXes even with >= 1,497 clean clusters.
		const zeroFixPaired: Checkpoint3PairedQueryResult[] = [
			...makeCleanBatch("Latin", CHECKPOINT3_MIN_CLEAN_CLUSTERS, 0),
			...Array.from({ length: 40 }, (_, idx) => ({
				caseID: `messy-confirm:${idx}`,
				entityGroupID: `messy-cluster:${idx}`,
				script: "Latin",
				category: CorrectionCategory.MixedError,
				needsCorrection: true,
				deterministic: { action: "FIX" as const, correct: true, cleanErroneousSemanticFix: false, latencyMs: 3 },
				learned: {
					action: "CONFIRM" as const,
					correct: true,
					cleanErroneousSemanticFix: false,
					invokedFallback: true,
					latencyMs: 4,
				},
			})),
		]

		const cleanErrorByScript = evaluateCleanErrorBoundsByScript(zeroFixPaired)

		const zeroFixPromo = evaluatePerScriptPromotionVerdicts({
			pairedResults: zeroFixPaired,
			cleanErrorByScript,
			hardNegativeQueries: acceptAndConfirmOnlyPanel,
			globalHardNegative: hnSummary,
			exactPathQueriesChecked: CHECKPOINT3_MIN_CLEAN_CLUSTERS,
			zeroOverheadVerified: true,
		})

		expect(zeroFixPromo.promotedScripts).toEqual([])
		expect(zeroFixPromo.heldScripts).toEqual(["Latin"])
		expect(zeroFixPromo.perScriptPromotion[0]?.fixPrecisionPassed).toBe(false)

		// Even if global hard-negative passed on another script, a script with 0 FIXes or 0 hard negatives never promotes.
		const passingGlobalHN = evaluateHardNegativePanel([
			...Array.from({ length: 100 }, (_, i) => ({
				queryID: `neg:${i}`,
				script: "Cyrillic",
				isHardNegative: true,
				action: "ABSTAIN" as const,
				correct: true,
			})),
			...Array.from({ length: 40 }, (_, i) => ({
				queryID: `pos:${i}`,
				script: "Cyrillic",
				isHardNegative: false,
				action: "FIX" as const,
				correct: true,
			})),
		])

		const underSupportedPromo = evaluatePerScriptPromotionVerdicts({
			pairedResults: makeCleanBatch("Latin", CHECKPOINT3_MIN_CLEAN_CLUSTERS, 0),
			cleanErrorByScript: evaluateCleanErrorBoundsByScript(makeCleanBatch("Latin", CHECKPOINT3_MIN_CLEAN_CLUSTERS, 0)),
			hardNegativeQueries: [],
			globalHardNegative: passingGlobalHN,
			exactPathQueriesChecked: CHECKPOINT3_MIN_CLEAN_CLUSTERS,
			zeroOverheadVerified: true,
		})

		expect(underSupportedPromo.promotedScripts).toEqual([])
		expect(underSupportedPromo.insufficientEvidenceScripts).toEqual(["Latin"])
		expect(underSupportedPromo.perScriptPromotion[0]?.fixPrecisionPassed).toBe(false)
		expect(underSupportedPromo.perScriptPromotion[0]?.hardNegativeSupportMissing).toBe(true)
	})

	it("records artifactTuple.corruptionHeadVersion as null when corruptionHeadRouting did not execute and keeps pure enrichment separate from clean semantic errors", () => {
		const receipt = evaluateCheckpoint3({
			pairedResults: makeCleanBatch("Latin", 10, 0),
			hardNegativeQueries: [],
			exactPathQueriesChecked: 10,
			exactPathTelemetry: makeZeroTelemetry(),
			quantization: null,
			runtimeBench: {
				coldLatenciesMs: [5],
				warmLatenciesMs: [3],
				bytesTransferred: 0,
				requestsCount: 0,
				fallbackInvocations: 0,
				totalQueries: 10,
				peakResidentRSSBytes: 40 * 1024 * 1024,
			},
			corruptionHeadRoutingExecuted: false,
			artifactTuple: {
				parserVersion: "v13.1.0",
				corruptionHeadVersion: "corr-v2",
				retrieverVersion: null,
				rabitqIndexSnapshot: null,
				rankerArtifactSHA256: "e".repeat(64),
				routingPolicyVersion: "stage6b-v2",
			},
		})

		expect(receipt.artifactTuple.corruptionHeadVersion).toBeNull()
		expect(receipt.cleanErrorByScript[0]?.erroneousClusterCount).toBe(0)
	})

	it("computes positiveRecall over isFixEligible queries, still fails 0-FIX blanket refusal, and separates semantic vs enrichment FIXes", () => {
		// Mix 100 rejected hard negatives, 400 non-FIX-eligible positives, and 50 FIX-eligible
		// positives (40 correct FIXes gives 80% eligible recall, above the 50% floor).
		const scopedPanel: Checkpoint3HardNegativeQuery[] = [
			...Array.from({ length: 100 }, (_, i) => ({
				queryID: `neg:${i}`,
				script: "Latin",
				isHardNegative: true,
				isFixEligible: false,
				action: "ABSTAIN" as const,
				correct: true,
			})),
			...Array.from({ length: 400 }, (_, i) => ({
				queryID: `non-eligible:${i}`,
				script: "Latin",
				isHardNegative: false,
				isFixEligible: false,
				action: "CONFIRM" as const,
				correct: true,
			})),
			...Array.from({ length: 50 }, (_, i) => ({
				queryID: `eligible:${i}`,
				script: "Latin",
				isHardNegative: false,
				isFixEligible: true,
				action: i < 40 ? ("FIX" as const) : ("CONFIRM" as const),
				correct: true,
			})),
		]

		const scopedSummary = evaluateHardNegativePanel(scopedPanel)

		expect(scopedSummary.positiveQueryCount).toBe(450)
		expect(scopedSummary.positiveEligibleCount).toBe(50)
		expect(scopedSummary.positiveRecall).toBeCloseTo(0.8, 5)
		expect(scopedSummary.blanketRefusalDetected).toBe(false)
		expect(scopedSummary.verdict).toBe(Checkpoint3Verdict.Pass)

		// Blanket refusal (learnedFixCount === 0) still fails even if every positive has isFixEligible: false.
		const zeroFixPanel: Checkpoint3HardNegativeQuery[] = [
			...Array.from({ length: 100 }, (_, i) => ({
				queryID: `neg:${i}`,
				isHardNegative: true,
				isFixEligible: false,
				action: "ABSTAIN" as const,
				correct: true,
			})),
			...Array.from({ length: 20 }, (_, i) => ({
				queryID: `pos:${i}`,
				isHardNegative: false,
				isFixEligible: false,
				action: "CONFIRM" as const,
				correct: true,
			})),
		]

		const zeroFixSummary = evaluateHardNegativePanel(zeroFixPanel, { learnedFixCount: 0 })

		expect(zeroFixSummary.blanketRefusalDetected).toBe(true)
		expect(zeroFixSummary.verdict).toBe(Checkpoint3Verdict.Fail)

		// Verify semantic vs enrichment FIX separation on Checkpoint3ArmSummary.
		const pairedWithKinds: Checkpoint3PairedQueryResult[] = [
			...makeCleanBatch("Latin", CHECKPOINT3_MIN_CLEAN_CLUSTERS, 0),
			...Array.from({ length: 30 }, (_, i) => ({
				caseID: `sem:${i}`,
				entityGroupID: `sem-g:${i}`,
				script: "Latin",
				category: CorrectionCategory.MixedError,
				needsCorrection: true,
				isFixEligible: true,
				deterministic: {
					action: "FIX" as const,
					correct: true,
					cleanErroneousSemanticFix: false,
					fixKind: "semantic" as const,
					latencyMs: 3,
				},
				learned: {
					action: "FIX" as const,
					correct: i < 29,
					cleanErroneousSemanticFix: false,
					fixKind: "semantic" as const,
					invokedFallback: true,
					latencyMs: 4,
				},
			})),
			...Array.from({ length: 70 }, (_, i) => ({
				caseID: `enr:${i}`,
				entityGroupID: `enr-g:${i}`,
				script: "Latin",
				category: CorrectionCategory.MixedError,
				needsCorrection: true,
				isFixEligible: true,
				deterministic: {
					action: "FIX" as const,
					correct: true,
					cleanErroneousSemanticFix: false,
					fixKind: "enrichment" as const,
					latencyMs: 3,
				},
				learned: {
					action: "FIX" as const,
					correct: true,
					cleanErroneousSemanticFix: false,
					fixKind: "enrichment" as const,
					invokedFallback: true,
					latencyMs: 4,
				},
			})),
		]

		const receipt = evaluateCheckpoint3({
			pairedResults: pairedWithKinds,
			hardNegativeQueries: scopedPanel,
			exactPathQueriesChecked: CHECKPOINT3_MIN_CLEAN_CLUSTERS,
			exactPathTelemetry: makeZeroTelemetry(),
			quantization: null,
			runtimeBench: {
				coldLatenciesMs: [5],
				warmLatenciesMs: [3],
				bytesTransferred: 0,
				requestsCount: 0,
				fallbackInvocations: 100,
				totalQueries: pairedWithKinds.length,
				peakResidentRSSBytes: 40 * 1024 * 1024,
			},
			artifactTuple: {
				parserVersion: "v13.1.0",
				corruptionHeadVersion: null,
				retrieverVersion: null,
				rabitqIndexSnapshot: null,
				rankerArtifactSHA256: "f".repeat(64),
				routingPolicyVersion: "stage6b-v2",
			},
		})

		expect(receipt.learned.fixCount).toBe(100)
		expect(receipt.learned.fixCorrectCount).toBe(99)
		expect(receipt.learned.fixPrecision).toBeCloseTo(0.99, 5)
		expect(receipt.learned.semanticFixCount).toBe(30)
		expect(receipt.learned.semanticFixCorrectCount).toBe(29)
		expect(receipt.learned.semanticFixPrecision).toBeCloseTo(29 / 30, 5)
		expect(receipt.learned.enrichmentFixCount).toBe(70)
		expect(receipt.learned.enrichmentFixCorrectCount).toBe(70)
		expect(receipt.learned.enrichmentFixPrecision).toBe(1)
		expect(classifyCheckpoint3FixKind("FIX", [{ kind: "enrichment" }])).toBe("enrichment")
		expect(classifyCheckpoint3FixKind("FIX", [{ kind: "enrichment" }, { kind: "semantic" }])).toBe("semantic")
		expect(classifyCheckpoint3FixKind("CONFIRM", [{ kind: "enrichment" }])).toBeNull()

		// Verify isCheckpoint3FixEligible excludes transliterated, colloquial, clean, and uncovered-register rows.
		const makeEvalCase = (overrides: Partial<CorrectionEvalCase>): CorrectionEvalCase => ({
			caseID: "elig:1",
			source: "messy-streets",
			input: "15860 NE One Microwsoft Way, Redmund, WA",
			country: "US",
			script: "Latin",
			category: CorrectionCategory.MixedError,
			entityGroupID: "elig-g:1",
			linkedAliasGroupIDs: [],
			acceptableRecordIDs: [],
			expectAbstain: false,
			acceptableFieldChanges: [
				{ field: "locality", from: "Redmund", to: "Redmond", kind: FieldChangeKind.LocalityRepair },
			],
			expectedComponents: { house_number: "15860", street: "NE One Microsoft Way", locality: "Redmond" },
			addressKey: null,
			atlas_searchable: AtlasSearchableStatus.Searchable,
			atlasEvidence: null,
			trainingExposure: TrainingExposureStatus.Unknown,
			trainingExposureEvidence: null,
			pinnedSplit: null,
			notes: null,
			...overrides,
		})

		const coveredTruth = {
			wofRecord: null,
			truthLat: null,
			truthLon: null,
			truthGeohash10: null,
			coordinateToleranceM: null,
			expectTier: null,
			expectPlaceName: null,
			defaultCountry: "US",
			allowedAddressLayerInstalled: true,
			nearbyAddressRecordFound: true,
			expectedScopeInCandidateDB: true,
		}

		expect(isCheckpoint3FixEligible(makeEvalCase({}), coveredTruth)).toBe(true)

		expect(isCheckpoint3FixEligible(makeEvalCase({}), { ...coveredTruth, allowedAddressLayerInstalled: false })).toBe(
			false
		)

		expect(isCheckpoint3FixEligible(makeEvalCase({}), { ...coveredTruth, nearbyAddressRecordFound: false })).toBe(false)

		// Unverified nearbyAddressRecordFound: null is never FIX-eligible.
		expect(isCheckpoint3FixEligible(makeEvalCase({}), { ...coveredTruth, nearbyAddressRecordFound: null })).toBe(false)

		// Zero-change rows (`mx-us-order-*` and clean `messy-streets` with empty acceptableFieldChanges) are excluded.
		expect(
			isCheckpoint3FixEligible(
				makeEvalCase({
					caseID: "structure-heldout-v2:mx-us-order-14",
					source: "structure-heldout-v2",
					input: "1 CALLE BOSQUE DEL REY, Huixquilucan 52784",
					country: "MX",
					acceptableFieldChanges: [],
				}),
				coveredTruth
			)
		).toBe(false)

		expect(
			isCheckpoint3FixEligible(
				makeEvalCase({
					caseID: "messy-streets:2214656",
					source: "messy-streets",
					acceptableFieldChanges: [],
					expectedComponents: null,
				}),
				coveredTruth
			)
		).toBe(false)

		// Contradictory postcode-city conflicts with null target values are excluded.
		expect(
			isCheckpoint3FixEligible(
				makeEvalCase({
					caseID: "falsehoods-postcode-city-conflicts:15",
					source: "falsehoods-postcode-city-conflicts",
					input: "EH1 1AA London",
					country: "GB",
					expectedComponents: { locality: "London", postcode: "EH1 1AA" },
					acceptableFieldChanges: [{ field: "postcode", from: null, to: null, kind: FieldChangeKind.PostcodeRepair }],
				}),
				coveredTruth
			)
		).toBe(false)

		expect(isCheckpoint3FixEligible(makeEvalCase({ category: CorrectionCategory.Transliterated }), coveredTruth)).toBe(
			false
		)

		expect(isCheckpoint3FixEligible(makeEvalCase({ category: CorrectionCategory.Colloquial }), coveredTruth)).toBe(
			false
		)

		expect(isCheckpoint3FixEligible(makeEvalCase({ category: CorrectionCategory.Clean }), coveredTruth)).toBe(false)
	})

	it("collapses grouped entity variants into connected buildEntityClusters denominators, marks missing actions UNGRADED, checks all exact-path counters, and sets non-zero exit codes on non-pass verdicts", () => {
		const makeCleanCase = (idx: number, overrides: Partial<CorrectionEvalCase> = {}): CorrectionEvalCase => ({
			caseID: `clean-var:${idx}`,
			source: "cordis",
			input: `Unique Address ${idx}, 78000 Banja Luka`,
			country: "BA",
			script: "Latin",
			category: CorrectionCategory.Clean,
			entityGroupID: `cordis:ent-${idx}`,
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
		})

		// Two different entityGroupIDs sharing identical folded input text collapse into one connected cluster.
		const cases: CorrectionEvalCase[] = [
			makeCleanCase(0, {
				entityGroupID: "cordis:cordis-446eec9cf292",
				input: "markez nikola savo, sime miljusa 78, 78000 banja luka",
			}),
			makeCleanCase(1, {
				entityGroupID: "cordis:cordis-ec27f02763ce",
				input: "Markez Nikola Savo, Sime Miljusa 78, 78000 Banja Luka",
			}),
			makeCleanCase(2, {
				entityGroupID: "cordis:alias-a",
				linkedAliasGroupIDs: ["cordis:shared-alias"],
				input: "Address Alpha 1",
			}),
			makeCleanCase(3, {
				entityGroupID: "cordis:alias-b",
				linkedAliasGroupIDs: ["cordis:shared-alias"],
				input: "Address Beta 2",
			}),
			makeCleanCase(4, {
				entityGroupID: "cordis:solo",
				input: "Address Gamma 3",
			}),
		]

		const clusterByCaseID = buildCleanClusterIDByCaseID(cases)

		expect(clusterByCaseID.get("clean-var:0")).toBe(clusterByCaseID.get("clean-var:1"))
		expect(clusterByCaseID.get("clean-var:2")).toBe(clusterByCaseID.get("clean-var:3"))
		expect(clusterByCaseID.get("clean-var:4")).not.toBe(clusterByCaseID.get("clean-var:0"))

		const paired: Checkpoint3PairedQueryResult[] = cases.map((item, idx) => ({
			caseID: item.caseID,
			entityGroupID: item.entityGroupID,
			clusterID: clusterByCaseID.get(item.caseID)!,
			script: item.script,
			category: item.category,
			needsCorrection: false,
			deterministic: { action: "ACCEPT", correct: true, cleanErroneousSemanticFix: false, latencyMs: 2 },
			learned: {
				action: idx === 0 ? "FIX" : "ACCEPT",
				correct: idx !== 0,
				cleanErroneousSemanticFix: idx === 0,
				invokedFallback: false,
				latencyMs: 2,
			},
		}))

		// 5 raw entityGroupIDs collapse to 3 connected clusters via buildEntityClusters.
		const groupedBounds = evaluateCleanErrorBoundsByScript(paired, { minClusters: 3 })

		expect(groupedBounds[0]?.cleanQueryCount).toBe(5)
		expect(groupedBounds[0]?.independentClusterCount).toBe(3)
		expect(groupedBounds[0]?.erroneousClusterCount).toBe(1)

		// Missing observations return UNGRADED (never ABSTAIN) and prevent passing.
		expect(normalizeCheckpoint3Action(undefined)).toBe("UNGRADED")
		expect(normalizeCheckpoint3Action(null)).toBe("UNGRADED")
		expect(normalizeCheckpoint3Action("BOGUS")).toBe("UNGRADED")
		expect(normalizeCheckpoint3Action("ABSTAIN")).toBe("ABSTAIN")

		const ungradedHN = evaluateHardNegativePanel([
			{ queryID: "neg:ungraded", isHardNegative: true, action: "UNGRADED", correct: false },
		])

		expect(ungradedHN.negativeQueryCount).toBe(0)
		expect(ungradedHN.negativeAbstainedCount).toBe(0)
		expect(ungradedHN.ungradedCount).toBe(1)

		// Non-zero constrainedDecodeCalls or rankerVetoCalls fail exact-path zero-overhead check.
		const constrainedFail = evaluateCheckpoint3({
			pairedResults: makeCleanBatch("Latin", 10, 0),
			hardNegativeQueries: [],
			exactPathQueriesChecked: 10,
			exactPathTelemetry: makeZeroTelemetry({ constrainedDecodeCalls: 1 }),
			quantization: null,
			runtimeBench: {
				coldLatenciesMs: [5],
				warmLatenciesMs: [3],
				bytesTransferred: 0,
				requestsCount: 0,
				fallbackInvocations: 0,
				totalQueries: 10,
				peakResidentRSSBytes: 40 * 1024 * 1024,
			},
			artifactTuple: {
				parserVersion: "v13.1.0",
				corruptionHeadVersion: null,
				retrieverVersion: null,
				rabitqIndexSnapshot: null,
				rankerArtifactSHA256: "a".repeat(64),
				routingPolicyVersion: "stage6b-opt-in-v2",
			},
		})

		expect(constrainedFail.exactPath.zeroOverheadVerified).toBe(false)
		expect(constrainedFail.verdict).toBe(Checkpoint3Verdict.Fail)

		const vetoFail = evaluateCheckpoint3({
			pairedResults: makeCleanBatch("Latin", 10, 0),
			hardNegativeQueries: [],
			exactPathQueriesChecked: 10,
			exactPathTelemetry: makeZeroTelemetry({ rankerVetoCalls: 1 }),
			quantization: null,
			runtimeBench: {
				coldLatenciesMs: [5],
				warmLatenciesMs: [3],
				bytesTransferred: 0,
				requestsCount: 0,
				fallbackInvocations: 0,
				totalQueries: 10,
				peakResidentRSSBytes: 40 * 1024 * 1024,
			},
			artifactTuple: {
				parserVersion: "v13.1.0",
				corruptionHeadVersion: null,
				retrieverVersion: null,
				rabitqIndexSnapshot: null,
				rankerArtifactSHA256: "a".repeat(64),
				routingPolicyVersion: "stage6b-opt-in-v2",
			},
		})

		expect(vetoFail.exactPath.zeroOverheadVerified).toBe(false)
		expect(vetoFail.verdict).toBe(Checkpoint3Verdict.Fail)

		// Non-zero exit code on fail or insufficient_evidence, and 0 only on pass.
		expect(checkpoint3ExitCode(Checkpoint3Verdict.Pass)).toBe(0)
		expect(checkpoint3ExitCode(Checkpoint3Verdict.Fail)).toBe(1)
		expect(checkpoint3ExitCode(Checkpoint3Verdict.InsufficientEvidence)).toBe(1)
	})

	it("includes CorrectionCategory.Ambiguous (omitted_thoroughfare_class) in Checkpoint 3 hard negatives", () => {
		expect(
			isCheckpoint3HardNegative({
				expectAbstain: false,
				category: CorrectionCategory.Ambiguous,
			})
		).toBe(true)

		expect(
			isCheckpoint3HardNegative({
				expectAbstain: false,
				category: CorrectionCategory.AbsentFromRegister,
			})
		).toBe(true)

		expect(
			isCheckpoint3HardNegative({
				expectAbstain: true,
				category: CorrectionCategory.MixedError,
			})
		).toBe(true)

		expect(
			isCheckpoint3HardNegative({
				expectAbstain: false,
				category: CorrectionCategory.MixedError,
			})
		).toBe(false)

		expect(
			isCheckpoint3HardNegative({
				expectAbstain: false,
				category: CorrectionCategory.Clean,
			})
		).toBe(false)

		// An omitted_thoroughfare_class row (`category: "ambiguous"`) routed via isCheckpoint3HardNegative
		// is scored in negativeQueryCount and penalized if it receives an automatic FIX.
		const ambiguousCases = [
			{
				caseID: "omitted-thoroughfare:1",
				script: "Latin",
				expectAbstain: false,
				category: CorrectionCategory.Ambiguous,
				action: "CONFIRM" as const,
				correct: true,
			},
			{
				caseID: "omitted-thoroughfare:2",
				script: "Latin",
				expectAbstain: false,
				category: CorrectionCategory.Ambiguous,
				action: "FIX" as const,
				correct: false,
			},
		]

		const panel: Checkpoint3HardNegativeQuery[] = [
			...ambiguousCases
				.filter((item) => isCheckpoint3HardNegative(item))
				.map((item) => ({
					queryID: item.caseID,
					script: item.script,
					isHardNegative: true,
					isFixEligible: false,
					action: item.action,
					correct: item.correct,
				})),
			{
				queryID: "pos:1",
				script: "Latin",
				isHardNegative: false,
				isFixEligible: true,
				action: "FIX",
				correct: true,
			},
		]

		const summary = evaluateHardNegativePanel(panel)

		expect(summary.negativeQueryCount).toBe(2)
		expect(summary.negativeConfirmCount).toBe(1)
		expect(summary.negativeWrongFixCount).toBe(1)
		expect(summary.negativeDiscriminationRate).toBe(0.5)
		expect(summary.verdict).toBe(Checkpoint3Verdict.Fail)
	})

	it("samples latency slices deterministically across the input array", () => {
		const rows = Array.from({ length: 20 }, (_, i) => i)

		expect(selectCheckpoint3LatencySlice(rows, 0)).toEqual([])
		expect(selectCheckpoint3LatencySlice([], 5)).toEqual([])
		expect(selectCheckpoint3LatencySlice(rows, 25)).toEqual(rows)
		expect(selectCheckpoint3LatencySlice(rows, 5)).toEqual([0, 4, 8, 12, 16])
		expect(selectCheckpoint3LatencySlice(rows, 5)).toEqual(selectCheckpoint3LatencySlice(rows, 5))
	})

	it("aggregates worker row outputs identically regardless of completion order and caps receipt fpFixDiagnostics at 500", () => {
		const makeDiagnostic = (idx: number, isVeto: boolean): Checkpoint3FPFixDiagnostic => ({
			caseID: `diag:${idx}`,
			country: "US",
			script: "Latin",
			category: isVeto ? CorrectionCategory.AbsentFromRegister : CorrectionCategory.MixedError,
			source: "messy-streets",
			input: `${idx} Main St, Springfield`,
			fixKind: isVeto ? null : "semantic",
			resolutionTier: "locality",
			detAction: "ABSTAIN",
			learnedAction: isVeto ? "ABSTAIN" : "FIX",
			detOutcome: HeadroomOutcome.Abstention,
			learnedOutcome: isVeto ? HeadroomOutcome.Pass : HeadroomOutcome.RankingError,
			detReason: "abstained",
			learnedReason: isVeto ? "vetoed" : "wrong_candidate",
			corrections: isVeto
				? []
				: [{ field: "locality", from: "Redmund", to: "Redmond", reason: "ranker_pick", kind: "semantic" }],
			expectedComponents: { locality: "Redmond" },
			acceptableFieldChanges: [
				{ field: "locality", from: "Redmund", to: "Redmond", kind: FieldChangeKind.LocalityRepair },
			],
			rankerVetoReason: isVeto ? "low_distinguishability_margin" : null,
			cleanSemanticFix: false,
		})

		const rowOutputs: Checkpoint3RowOutput[] = Array.from({ length: 505 }, (_, idx) => {
			const isVeto = idx % 100 === 0
			const isFPFix = !isVeto
			const diagnostic = makeDiagnostic(idx, isVeto)

			return {
				rowIndex: idx,
				pairedResult: {
					caseID: diagnostic.caseID,
					entityGroupID: `group:${idx}`,
					script: "Latin",
					category: diagnostic.category,
					needsCorrection: !isVeto,
					isFixEligible: !isVeto,
					deterministic: {
						action: "ABSTAIN",
						correct: false,
						cleanErroneousSemanticFix: false,
						fixKind: null,
						latencyMs: 2,
					},
					learned: {
						action: diagnostic.learnedAction,
						correct: isVeto,
						cleanErroneousSemanticFix: false,
						fixKind: diagnostic.fixKind,
						invokedFallback: true,
						latencyMs: 3,
						rankerVetoed: isVeto,
						vetoReason: diagnostic.rankerVetoReason,
						hardInvariantBlocks: 0,
					},
				},
				hardNegativeQuery: {
					queryID: diagnostic.caseID,
					script: "Latin",
					isHardNegative: isVeto,
					isFixEligible: !isVeto,
					action: diagnostic.learnedAction,
					correct: isVeto,
				},
				isDeterministicExact: false,
				exactPathTelemetryDelta: null,
				invokedFallback: true,
				isLearnedFPFix: isFPFix,
				diagnostic,
			}
		})

		const sequential = aggregateCheckpoint3RowOutputs(rowOutputs)
		const scrambled = aggregateCheckpoint3RowOutputs([...rowOutputs].toReversed())

		expect(scrambled).toEqual(sequential)
		expect(sequential.allDiagnosticRows).toHaveLength(505)
		expect(sequential.fpFixDiagnostics).toHaveLength(499)

		const extraFPOutputs: Checkpoint3RowOutput[] = [
			...rowOutputs,
			...Array.from({ length: 10 }, (_, offset) => {
				const idx = 505 + offset
				const diagnostic = makeDiagnostic(idx, false)

				return {
					rowIndex: idx,
					pairedResult: {
						caseID: diagnostic.caseID,
						entityGroupID: `group:${idx}`,
						script: "Latin",
						category: CorrectionCategory.MixedError,
						needsCorrection: true,
						isFixEligible: true,
						deterministic: {
							action: "ABSTAIN" as const,
							correct: false,
							cleanErroneousSemanticFix: false,
							fixKind: null,
							latencyMs: 2,
						},
						learned: {
							action: "FIX" as const,
							correct: false,
							cleanErroneousSemanticFix: false,
							fixKind: "semantic" as const,
							invokedFallback: true,
							latencyMs: 3,
							rankerVetoed: false,
							vetoReason: null,
							hardInvariantBlocks: 0,
						},
					},
					hardNegativeQuery: {
						queryID: diagnostic.caseID,
						script: "Latin",
						isHardNegative: false,
						isFixEligible: true,
						action: "FIX" as const,
						correct: false,
					},
					isDeterministicExact: false,
					exactPathTelemetryDelta: null,
					invokedFallback: true,
					isLearnedFPFix: true,
					diagnostic,
				}
			}),
		]

		const aggForward = aggregateCheckpoint3RowOutputs(extraFPOutputs)
		const aggReversed = aggregateCheckpoint3RowOutputs([...extraFPOutputs].toReversed())

		expect(aggReversed).toEqual(aggForward)
		expect(aggForward.fpFixDiagnostics).toHaveLength(509)
		expect(aggForward.allDiagnosticRows).toHaveLength(515)

		const buildReceipt = (agg: typeof aggForward) =>
			evaluateCheckpoint3({
				pairedResults: agg.pairedResults,
				hardNegativeQueries: agg.hardNegativeQueries,
				exactPathQueriesChecked: agg.exactPathQueriesChecked,
				exactPathTelemetry: agg.exactPathTelemetry,
				quantization: null,
				fpFixDiagnostics: agg.fpFixDiagnostics,
				runtimeBench: {
					coldLatenciesMs: [5],
					warmLatenciesMs: [3, 4],
					latencySliceSize: 3,
					bytesTransferred: 0,
					requestsCount: 0,
					fallbackInvocations: agg.fallbackInvocations,
					totalQueries: agg.pairedResults.length,
					peakResidentRSSBytes: 40 * 1024 * 1024,
				},
				artifactTuple: {
					parserVersion: "v13.1.0",
					corruptionHeadVersion: null,
					retrieverVersion: null,
					rabitqIndexSnapshot: null,
					rankerArtifactSHA256: "b".repeat(64),
					routingPolicyVersion: "stage6b-opt-in-v2",
				},
			})

		const receiptForward = buildReceipt(aggForward)
		const receiptReversed = buildReceipt(aggReversed)

		expect(receiptReversed).toEqual(receiptForward)
		expect(receiptForward.fpFixDiagnostics).toHaveLength(CHECKPOINT3_MAX_RECEIPT_FP_FIX_DIAGNOSTICS)
		expect(receiptForward.runtime.latencySliceSize).toBe(3)
	})
})
