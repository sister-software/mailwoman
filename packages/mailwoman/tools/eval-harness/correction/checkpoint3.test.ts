// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { compareRaBitQQuantization, createRaBitQRotation } from "@mailwoman/neural/rabitq"
import { describe, expect, it } from "vitest"

import type { LearnedRoutingTelemetry } from "#geocode/correction/learned-routing"
import {
	CHECKPOINT3_MAX_CLEAN_ERROR_UPPER_BOUND,
	CHECKPOINT3_MIN_CLEAN_CLUSTERS,
	Checkpoint3Verdict,
	clopperPearsonUpperBound,
	evaluateCheckpoint3,
	evaluateCleanErrorBoundsByScript,
	evaluateHardNegativePanel,
	type Checkpoint3HardNegativeQuery,
	type Checkpoint3PairedQueryResult,
} from "#tools/eval-harness/correction/checkpoint3"
import { CorrectionCategory } from "#tools/eval-harness/correction/schema"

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
	})
})
