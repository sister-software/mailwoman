// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Single-use Checkpoint 3 confirmation runner for baseline vs. learned evaluation.
 *
 * Refuses `confirm.jsonl` unless `--allow-confirm` is passed explicitly.
 *
 * Usage:
 *   node packages/mailwoman/tools/eval-harness/correction/checkpoint3.run.ts \
 *     --input /mnt/mw/eval/correction-splits/v1/confirm.jsonl --allow-confirm \
 *     --ranker /mnt/mw/models/correction-ranker-v1.json \
 *     --out /mnt/mw/audits/checkpoint3-confirmation-receipt.json
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { validateLearnedRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"
import { PathBuilder } from "path-ts"
import { JSONSpliterator } from "spliterator"

import type { LearnedRoutingTelemetry } from "#geocode/correction/learned-routing"
import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import {
	type Checkpoint3ArmAction,
	type Checkpoint3HardNegativeQuery,
	type Checkpoint3PairedQueryResult,
	classifyCheckpoint3FixKind,
	evaluateCheckpoint3,
	isCheckpoint3FixEligible,
} from "#tools/eval-harness/correction/checkpoint3"
import { defaultCorrectionSplitDir } from "#tools/eval-harness/correction/freeze"
import { classifyHeadroomCase } from "#tools/eval-harness/correction/headroom"
import { loadHeadroomTruthSidecars } from "#tools/eval-harness/correction/headroom/sidecars"
import {
	assertNotConfirmSplitPath,
	HeadroomOutcome,
	observeGeocodeResult,
} from "#tools/eval-harness/correction/headroom/types"
import {
	CorrectionCategory,
	type CorrectionEvalCase,
	CorrectionEvalCaseSchema,
} from "#tools/eval-harness/correction/schema"

const { values } = parseArguments({
	options: {
		input: {
			type: "string",
			description: "Evaluation split JSONL path (defaults to dev.jsonl; confirm.jsonl requires --allow-confirm)",
		},
		"allow-confirm": {
			type: "boolean",
			description: "Explicitly unlock reading single-use confirm.jsonl for final Checkpoint 3 grading",
		},
		"data-root": {
			type: "string",
			description: "Override $MAILWOMAN_DATA_ROOT",
		},
		ranker: {
			type: "string",
			description: "Path to calibrated GBDT ranker artifact JSON",
		},
		"parser-version": {
			type: "string",
			default: "v13.1.0",
			description: "Exact parser artifact version recorded in the Checkpoint 3 tuple",
		},
		"retriever-version": {
			type: "string",
			description: "Exact span-embed.mwn1 retriever version recorded in the Checkpoint 3 tuple",
		},
		"corruption-head-routing": {
			type: "boolean",
			description: "Enable opt-in CORRUPTION head routing during learned evaluation (defaults to false)",
		},
		"corruption-head-version": {
			type: "string",
			description: "Exact CORRUPTION head artifact version (recorded only when --corruption-head-routing executes)",
		},
		out: {
			type: "string",
			description: "Path to write the Checkpoint 3 JSON receipt",
		},
		limit: {
			type: "string",
			description: "Optional row cap for smoke runs on dev.jsonl",
		},
		json: {
			type: "boolean",
			description: "Print full Checkpoint 3 receipt JSON to stdout",
		},
	},
})

const dataRoot = values["data-root"] != null ? PathBuilder.from(values["data-root"]) : dataRootPath()

const inputPath =
	values.input != null ? PathBuilder.from(values.input) : defaultCorrectionSplitDir(dataRoot)("dev.jsonl")

assertNotConfirmSplitPath(inputPath, { allowConfirm: values["allow-confirm"] === true })

if (!(await pathExists(inputPath))) {
	throw new Error(`Checkpoint 3 input split does not exist: ${inputPath.toString()}`)
}

const rankerPath =
	values.ranker != null ? PathBuilder.from(values.ranker) : dataRoot("models", "correction-ranker-v1.json")

if (!(await pathExists(rankerPath))) {
	throw new Error(`Calibrated GBDT ranker artifact not found at ${rankerPath.toString()}`)
}

const rankerArtifact = validateLearnedRankerArtifact(await readLocalJSONFile<unknown>(rankerPath))
const rankerArtifactSHA256 = await sha256File(rankerPath)

const corruptionHeadRouting = values["corruption-head-routing"] === true

const rawRows = await Array.fromAsync(JSONSpliterator.fromAsync<unknown>(inputPath))
const parsedCases: CorrectionEvalCase[] = rawRows.map((row) => CorrectionEvalCaseSchema.parse(row))
const limit = values.limit != null ? Math.max(1, Number(values.limit)) : null
const cases = limit != null ? parsedCases.slice(0, limit) : parsedCases
const sidecars = await loadHeadroomTruthSidecars(cases, { dataRoot })

function normalizeAction(action: string | null | undefined): Checkpoint3ArmAction {
	if (action === "FIX" || action === "CONFIRM" || action === "ACCEPT" || action === "ABSTAIN") {
		return action
	}

	return "ABSTAIN"
}

await using session = await createGeocodeSession(
	createGeocodeSessionOptions({
		dataRoot,
		includeStandardized: true,
		resolverCache: true,
		learnedRankerArtifact: rankerArtifact,
		onProgress: () => {},
	})
)

/**
 * Number of initial queries recorded as cold-start latency samples before steady-state warm timing.
 */
const COLD_LATENCY_SAMPLE_COUNT = 16

const pairedResults: Checkpoint3PairedQueryResult[] = []
const hardNegativeQueries: Checkpoint3HardNegativeQuery[] = []
const coldLatenciesMs: number[] = []
const warmLatenciesMs: number[] = []
let peakResidentRSSBytes = process.memoryUsage.rss()
let fallbackInvocations = 0
let exactPathQueriesChecked = 0

const exactPathTelemetry: LearnedRoutingTelemetry = {
	exactPathShortCircuited: false,
	gbdtRankerCalls: 0,
	spanEmbedCalls: 0,
	rabitqBlobReads: 0,
	detailDBReads: 0,
	degradedFromRaBitQError: false,
	privacyBypassedSharedCache: false,
	hardInvariantBlocks: 0,
}

for (let i = 0; i < cases.length; i++) {
	const item = cases[i]!
	const truth = sidecars.truthByCaseID.get(item.caseID)!

	const tDet = performance.now()

	const detRun = await session.geocode(item.input, {
		includeStandardized: true,
		excludeOSMSources: true,
		allowOSMStandardization: false,
		learnedRanker: false,
		...(truth.defaultCountry ? { defaultCountry: truth.defaultCountry } : {}),
	})

	const detMs = performance.now() - tDet
	const detObs = observeGeocodeResult(detRun.result, detMs)
	const detClass = classifyHeadroomCase(item, detObs, truth, { enforceNoShareAlike: true })

	const rowTelemetry: LearnedRoutingTelemetry = {
		exactPathShortCircuited: false,
		gbdtRankerCalls: 0,
		spanEmbedCalls: 0,
		rabitqBlobReads: 0,
		detailDBReads: 0,
		degradedFromRaBitQError: false,
		privacyBypassedSharedCache: false,
		hardInvariantBlocks: 0,
	}

	const tLearned = performance.now()

	const learnedRun = await session.geocode(item.input, {
		includeStandardized: true,
		excludeOSMSources: true,
		allowOSMStandardization: false,
		learnedRanker: true,
		corruptionHeadRouting,
		learnedRoutingTelemetry: rowTelemetry,
		...(truth.defaultCountry ? { defaultCountry: truth.defaultCountry } : {}),
	})

	const learnedMs = performance.now() - tLearned
	const learnedObs = observeGeocodeResult(learnedRun.result, learnedMs)
	const learnedClass = classifyHeadroomCase(item, learnedObs, truth, { enforceNoShareAlike: true })

	if (i < COLD_LATENCY_SAMPLE_COUNT) {
		coldLatenciesMs.push(learnedMs)
	} else {
		warmLatenciesMs.push(learnedMs)
	}

	if (rowTelemetry.exactPathShortCircuited) {
		exactPathQueriesChecked += 1
		exactPathTelemetry.gbdtRankerCalls += rowTelemetry.gbdtRankerCalls
		exactPathTelemetry.spanEmbedCalls += rowTelemetry.spanEmbedCalls
		exactPathTelemetry.rabitqBlobReads += rowTelemetry.rabitqBlobReads
		exactPathTelemetry.detailDBReads += rowTelemetry.detailDBReads
	}

	const invokedFallback = rowTelemetry.gbdtRankerCalls > 0 || rowTelemetry.spanEmbedCalls > 0

	if (invokedFallback) {
		fallbackInvocations += 1
	}

	const needsCorrection =
		item.category === CorrectionCategory.MixedError ||
		item.category === CorrectionCategory.Colloquial ||
		item.category === CorrectionCategory.Transliterated ||
		item.acceptableFieldChanges.length > 0

	const isFixEligible = isCheckpoint3FixEligible(item, truth)
	const detAction = normalizeAction(detObs.standardized?.action)
	const learnedAction = normalizeAction(learnedObs.standardized?.action)
	const detFixKind = classifyCheckpoint3FixKind(detAction, detObs.standardized?.corrections)
	const learnedFixKind = classifyCheckpoint3FixKind(learnedAction, learnedObs.standardized?.corrections)

	const rankerVetoed =
		rowTelemetry.hardInvariantBlocks > 0 ||
		(detAction === "FIX" && (learnedAction === "ABSTAIN" || learnedAction === "CONFIRM" || learnedAction === "ACCEPT"))

	const vetoReason =
		rowTelemetry.hardInvariantBlocks > 0
			? "hard_invariant_block"
			: detAction === "FIX" && learnedAction !== "FIX"
				? `downgraded_fix_to_${learnedAction.toLowerCase()}`
				: null

	pairedResults.push({
		caseID: item.caseID,
		entityGroupID: item.entityGroupID,
		script: item.script,
		category: item.category,
		needsCorrection,
		isFixEligible,
		deterministic: {
			action: detAction,
			correct: detClass.outcome === HeadroomOutcome.Pass,
			cleanErroneousSemanticFix: detClass.cleanSemanticFix,
			fixKind: detFixKind,
			latencyMs: detMs,
		},
		learned: {
			action: learnedAction,
			correct: learnedClass.outcome === HeadroomOutcome.Pass,
			cleanErroneousSemanticFix: learnedClass.cleanSemanticFix,
			fixKind: learnedFixKind,
			invokedFallback,
			latencyMs: learnedMs,
			rankerVetoed,
			vetoReason,
			hardInvariantBlocks: rowTelemetry.hardInvariantBlocks,
		},
	})

	if (item.expectAbstain || item.category === CorrectionCategory.AbsentFromRegister) {
		hardNegativeQueries.push({
			queryID: item.caseID,
			script: item.script,
			isHardNegative: true,
			isFixEligible: false,
			action: learnedAction,
			correct: learnedClass.outcome === HeadroomOutcome.Pass,
		})
	} else if (needsCorrection) {
		hardNegativeQueries.push({
			queryID: item.caseID,
			script: item.script,
			isHardNegative: false,
			isFixEligible,
			action: learnedAction,
			correct: learnedClass.outcome === HeadroomOutcome.Pass,
		})
	}

	const rss = process.memoryUsage.rss()

	if (rss > peakResidentRSSBytes) {
		peakResidentRSSBytes = rss
	}
}

const receipt = evaluateCheckpoint3({
	pairedResults,
	hardNegativeQueries,
	exactPathQueriesChecked,
	exactPathTelemetry,
	quantization: null,
	runtimeBench: {
		coldLatenciesMs,
		warmLatenciesMs,
		bytesTransferred: 0,
		requestsCount: 0,
		fallbackInvocations,
		totalQueries: cases.length,
		peakResidentRSSBytes,
	},
	corruptionHeadRoutingExecuted: corruptionHeadRouting,
	artifactTuple: {
		parserVersion: values["parser-version"],
		corruptionHeadVersion: corruptionHeadRouting ? (values["corruption-head-version"] ?? null) : null,
		retrieverVersion: values["retriever-version"] ?? rankerArtifact.provenance.retrieverVersion,
		rabitqIndexSnapshot: null,
		rankerArtifactSHA256,
		routingPolicyVersion: "stage6b-opt-in-v1",
	},
})

if (values.out != null) {
	await writeLocalJSONFileAtomically(receipt, PathBuilder.from(values.out))
}

if (values.json === true) {
	console.log(prettyJSON(receipt, false, 2))
} else {
	console.log(`Checkpoint 3 verdict: ${receipt.verdict}`)
	console.log(`Promoted scripts: ${receipt.promotedScripts.join(", ") || "none"}`)
	console.log(`Held scripts: ${receipt.heldScripts.join(", ") || "none"}`)
	console.log(`Insufficient-evidence scripts: ${receipt.insufficientEvidenceScripts.join(", ") || "none"}`)
	console.log(
		`Learned FIX breakdown: total=${receipt.learned.fixCorrectCount}/${receipt.learned.fixCount}, ` +
			`semantic=${receipt.learned.semanticFixCorrectCount}/${receipt.learned.semanticFixCount}, ` +
			`enrichment=${receipt.learned.enrichmentFixCorrectCount}/${receipt.learned.enrichmentFixCount}`
	)
	console.log(
		`Ranker vetoes: total=${receipt.rankerVetoSummary.totalVetoedQueries}, hard_invariant_blocks=${receipt.rankerVetoSummary.hardInvariantBlocks}`
	)

	if (receipt.reasons.length) {
		for (const reason of receipt.reasons) {
			console.log(`  - ${reason}`)
		}
	}
}
