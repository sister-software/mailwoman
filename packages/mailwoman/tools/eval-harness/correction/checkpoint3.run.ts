// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reproducible Checkpoint 3 confirmation runner for baseline vs. learned evaluation.
 *
 * Refuses `confirm.jsonl` unless `--allow-confirm` is passed explicitly.
 * Wires `--span-embed-model`, `--rbq1-dir` / `--rabitq-dir` / `--rbq1`, and `--top-k`,
 * deduplicates clean clusters via `buildEntityClusters`, classifies exact-path rows
 * independently on the deterministic arm before learned routing, records git commit
 * and artifact SHA-256 digests, and exits non-zero on `fail` or `insufficient_evidence`.
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { gitHead } from "@mailwoman/core/repo/git"
import { integerArgument, parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { validateLearnedRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"
import { PathBuilder } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	createLearnedRoutingTelemetry,
	isExactDeterministicMatch,
	type LearnedRoutingTelemetry,
	type LearnedSpanRetriever,
} from "#geocode/correction/learned-routing"
import type { ScopedRBQ1CacheDiagnostics } from "#geocode/correction/learned-routing/scoped-index"
import { regionSubdivisionOfTree } from "#geocode/layers/regions"
import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import {
	buildCleanClusterIDByCaseID,
	checkpoint3ExitCode,
	classifyCheckpoint3FixKind,
	evaluateCheckpoint3,
	isCheckpoint3FixEligible,
	normalizeCheckpoint3Action,
	type Checkpoint3HardNegativeQuery,
	type Checkpoint3PairedQueryResult,
} from "#tools/eval-harness/correction/checkpoint3"
import { defaultCorrectionSplitDir } from "#tools/eval-harness/correction/freeze"
import { classifyHeadroomCase } from "#tools/eval-harness/correction/headroom"
import {
	createAddressLayerReachabilityProber,
	loadHeadroomTruthSidecars,
} from "#tools/eval-harness/correction/headroom/sidecars"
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
import { openCountryRBQ1Directory, openSingleFileRBQ1Index } from "#tools/training/span-embed/rabitq-index/readers"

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
		"neural-span-retrieval": {
			type: "boolean",
			description: "Enable RBQ1 span retrieval on the learned arm (auto-enabled when --rbq1-dir or --rbq1 is set)",
		},
		"span-embed-model": {
			type: "string",
			description: "Path to span-embed.mwn1 when RBQ1 retrieval is enabled",
		},
		"rbq1-dir": {
			type: "string",
			description: "Path to per-country <cc>.rbq1 + <cc>.meta.rbm1 directory",
		},
		"rabitq-dir": {
			type: "string",
			description: "Alias for --rbq1-dir (per-country RBQ1 directory)",
		},
		rbq1: {
			type: "string",
			description: "Path to a single-file RBQ1 blob",
		},
		"top-k": {
			type: "string",
			default: "8",
			description: "Top-K retrieved candidates requested per non-exact query",
		},
		"max-loaded-countries": {
			type: "string",
			description: "Optional LRU country cache bound for ScopedRBQ1IndexMap",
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
		"routing-policy-version": {
			type: "string",
			default: "stage6b-opt-in-v2",
			description: "Routing policy version stamped into the Checkpoint 3 artifact tuple",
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

if (values.ranker == null || !values.ranker.trim()) {
	throw new Error("missing required --ranker <path> (pass an explicit calibrated GBDT ranker JSON artifact)")
}

const rankerPath = PathBuilder.from(values.ranker)

if (!(await pathExists(rankerPath))) {
	throw new Error(`Calibrated GBDT ranker artifact not found at ${rankerPath.toString()}`)
}

const rbq1Dir = values["rbq1-dir"] ?? values["rabitq-dir"] ?? null
const rbq1File = values.rbq1 ?? null
const neuralSpanRetrieval = values["neural-span-retrieval"] === true || rbq1Dir != null || rbq1File != null
const retrievalTopK = integerArgument("top-k", values["top-k"])

if (retrievalTopK <= 0) {
	throw new Error(`--top-k must be a positive integer; got ${retrievalTopK}`)
}

if (rbq1Dir != null && rbq1File != null) {
	throw new Error("Pass either --rbq1-dir (or --rabitq-dir) or --rbq1, not both")
}

if (neuralSpanRetrieval && (!values["span-embed-model"] || (!rbq1Dir && !rbq1File))) {
	throw new Error("RBQ1 retrieval requires --span-embed-model and either --rbq1-dir/--rabitq-dir or --rbq1")
}

const maxLoadedCountries =
	values["max-loaded-countries"] != null
		? integerArgument("max-loaded-countries", values["max-loaded-countries"])
		: undefined

const rankerArtifact = validateLearnedRankerArtifact(await readLocalJSONFile<unknown>(rankerPath))
const [rankerArtifactSHA256, inputSplitSHA256] = await Promise.all([sha256File(rankerPath), sha256File(inputPath)])

const gitCommitSHA = await gitHead(repoRootPath()).catch(() => null)

let spanEmbedRetriever: LearnedSpanRetriever | null = null
let releaseRetriever: (() => Promise<void>) | null = null
let getRetrieverDiagnostics: (() => ScopedRBQ1CacheDiagnostics) | null = null
let spanEmbedModelSHA256: string | null = null
let rabitqIndexSnapshot: string | null = null
let resolvedRetrieverVersion: string | null = values["retriever-version"] ?? rankerArtifact.provenance.retrieverVersion

if (neuralSpanRetrieval) {
	const modelPath = PathBuilder.from(values["span-embed-model"]!)
	const [mwn1Bytes, modelSHA] = await Promise.all([readLocalBuffer(modelPath), sha256File(modelPath)])

	spanEmbedModelSHA256 = modelSHA

	if (rbq1Dir != null) {
		const dirPath = PathBuilder.from(rbq1Dir)

		rabitqIndexSnapshot = await sha256File(dirPath("manifest.json"))

		const opened = await openCountryRBQ1Directory({
			dirPath,
			mwn1Bytes: new Uint8Array(mwn1Bytes),
			...(maxLoadedCountries != null ? { maxLoadedCountries } : {}),
		})

		spanEmbedRetriever = opened.retriever
		releaseRetriever = opened.release
		getRetrieverDiagnostics = () => opened.retriever.diagnostics()
		resolvedRetrieverVersion = values["retriever-version"] ?? opened.manifest.encoderVersion
	} else if (rbq1File != null) {
		const filePath = PathBuilder.from(rbq1File)

		rabitqIndexSnapshot = await sha256File(filePath)

		const opened = await openSingleFileRBQ1Index({
			filePath,
			mwn1Bytes: new Uint8Array(mwn1Bytes),
		})

		spanEmbedRetriever = opened.retriever
		releaseRetriever = opened.release
		resolvedRetrieverVersion = values["retriever-version"] ?? opened.header.encoderVersion
	}
}

const corruptionHeadRouting = values["corruption-head-routing"] === true

const rawRows = await Array.fromAsync(JSONSpliterator.fromAsync<unknown>(inputPath))
const parsedCases: CorrectionEvalCase[] = rawRows.map((row) => CorrectionEvalCaseSchema.parse(row))
const limit = values.limit != null ? Math.max(1, integerArgument("limit", values.limit)) : null
const cases = limit != null ? parsedCases.slice(0, limit) : parsedCases
const sidecars = await loadHeadroomTruthSidecars(cases, { dataRoot })

// Compute connected-component clean cluster IDs matching AUDIT_RECEIPT.json `devIndependentCleanGroups`.
const cleanClusterByCaseID = buildCleanClusterIDByCaseID(cases)

/**
 * Number of initial queries recorded as cold-start latency samples before steady-state warm timing.
 */
const COLD_LATENCY_SAMPLE_COUNT = 16

try {
	await using session = await createGeocodeSession(
		createGeocodeSessionOptions({
			dataRoot,
			includeStandardized: true,
			resolverCache: true,
			learnedRankerArtifact: rankerArtifact,
			...(spanEmbedRetriever != null ? { spanEmbedRetriever, retrievalTopK } : {}),
			onProgress: () => {},
		})
	)

	using reachabilityProber = createAddressLayerReachabilityProber(sidecars.lookupDBPathBySubdivision)

	const pairedResults: Checkpoint3PairedQueryResult[] = []
	const hardNegativeQueries: Checkpoint3HardNegativeQuery[] = []
	const coldLatenciesMs: number[] = []
	const warmLatenciesMs: number[] = []
	let peakResidentRSSBytes = process.memoryUsage.rss()
	let fallbackInvocations = 0
	let exactPathQueriesChecked = 0
	const exactPathTelemetry: LearnedRoutingTelemetry = createLearnedRoutingTelemetry()

	for (let i = 0; i < cases.length; i++) {
		const item = cases[i]!
		const baseTruth = sidecars.truthByCaseID.get(item.caseID)!
		const truth = { ...baseTruth }

		const tDet = performance.now()

		const detRun = await session.geocode(item.input, {
			includeStandardized: true,
			excludeOSMSources: true,
			allowOSMStandardization: false,
			learnedRanker: false,
			neuralSpanRetrieval: false,
			corruptionHeadRouting: false,
			...(truth.defaultCountry ? { defaultCountry: truth.defaultCountry } : {}),
			...(truth.locale ? { locale: truth.locale } : {}),
		})

		const detMs = performance.now() - tDet
		const detObs = observeGeocodeResult(detRun.result, detMs)

		if (truth.nearbyAddressRecordFound == null && truth.allowedAddressLayerInstalled) {
			truth.nearbyAddressRecordFound = reachabilityProber.probeCase(item, truth, {
				treeSubdivision: regionSubdivisionOfTree(detRun.tree),
				observedRegion: detObs.region,
				observedPostcode: detObs.postcode,
				observedHierarchy: detObs.hierarchy,
			})
		}

		const detClass = classifyHeadroomCase(item, detObs, truth, { enforceNoShareAlike: true })

		// Classify exact-path requests on the deterministic arm with the resolved tree.
		// This keeps metadata checks aligned with the tree `finalizeLearned` inspects.
		const isDeterministicExact = isExactDeterministicMatch(detRun.result, detRun.resolvedTree)

		const rowTelemetry: LearnedRoutingTelemetry = createLearnedRoutingTelemetry()
		const tLearned = performance.now()

		const learnedRun = await session.geocode(item.input, {
			includeStandardized: true,
			excludeOSMSources: true,
			allowOSMStandardization: false,
			learnedRanker: true,
			neuralSpanRetrieval,
			corruptionHeadRouting,
			...(neuralSpanRetrieval ? { retrievalTopK } : {}),
			learnedRoutingTelemetry: rowTelemetry,
			...(truth.defaultCountry ? { defaultCountry: truth.defaultCountry } : {}),
			...(truth.locale ? { locale: truth.locale } : {}),
		})

		const learnedMs = performance.now() - tLearned
		const learnedObs = observeGeocodeResult(learnedRun.result, learnedMs)
		const learnedClass = classifyHeadroomCase(item, learnedObs, truth, { enforceNoShareAlike: true })

		if (i < COLD_LATENCY_SAMPLE_COUNT) {
			coldLatenciesMs.push(learnedMs)
		} else {
			warmLatenciesMs.push(learnedMs)
		}

		const detAction = normalizeCheckpoint3Action(detObs.standardized?.action)
		const learnedAction = normalizeCheckpoint3Action(learnedObs.standardized?.action)

		// Read explicit ranker-caused veto records from telemetry and result diagnostics
		// rather than inferring causation from action differences between arms.
		const explicitVetoReason =
			rowTelemetry.rankerVetoReason ??
			learnedRun.result.diagnostics?.ranker_veto?.reason ??
			(learnedRun.result.standardized?.issues.some((issue) => issue.code === "low_distinguishability_margin")
				? "low_distinguishability_margin"
				: learnedRun.result.standardized?.issues.some((issue) => issue.code === "vetoed_by_ranker")
					? "vetoed_by_ranker"
					: null)

		const rankerVetoed =
			rowTelemetry.hardInvariantBlocks > 0 ||
			rowTelemetry.rankerVetoed === true ||
			learnedRun.result.diagnostics?.ranker_veto?.vetoed === true ||
			explicitVetoReason != null

		const rowVetoCalls = rowTelemetry.rankerVetoCalls ?? 0

		if (isDeterministicExact) {
			exactPathQueriesChecked += 1
			exactPathTelemetry.gbdtRankerCalls += rowTelemetry.gbdtRankerCalls
			exactPathTelemetry.spanEmbedCalls += rowTelemetry.spanEmbedCalls
			exactPathTelemetry.rabitqBlobReads += rowTelemetry.rabitqBlobReads
			exactPathTelemetry.detailDBReads += rowTelemetry.detailDBReads

			exactPathTelemetry.constrainedDecodeCalls =
				(exactPathTelemetry.constrainedDecodeCalls ?? 0) + (rowTelemetry.constrainedDecodeCalls ?? 0)

			exactPathTelemetry.rankerVetoCalls = (exactPathTelemetry.rankerVetoCalls ?? 0) + rowVetoCalls
		}

		const invokedFallback =
			rowTelemetry.gbdtRankerCalls > 0 ||
			rowTelemetry.spanEmbedCalls > 0 ||
			(rowTelemetry.constrainedDecodeCalls ?? 0) > 0

		if (invokedFallback) {
			fallbackInvocations += 1
		}

		const needsCorrection =
			item.category === CorrectionCategory.MixedError ||
			item.category === CorrectionCategory.Colloquial ||
			item.category === CorrectionCategory.Transliterated ||
			item.acceptableFieldChanges.length > 0

		const isFixEligible = isCheckpoint3FixEligible(item, truth)
		const detFixKind = classifyCheckpoint3FixKind(detAction, detObs.standardized?.corrections)
		const learnedFixKind = classifyCheckpoint3FixKind(learnedAction, learnedObs.standardized?.corrections)

		const vetoReason = rowTelemetry.hardInvariantBlocks > 0 ? "hard_invariant_block" : explicitVetoReason

		const cleanClusterID = cleanClusterByCaseID.get(item.caseID)

		pairedResults.push({
			caseID: item.caseID,
			entityGroupID: item.entityGroupID,
			...(cleanClusterID != null ? { clusterID: cleanClusterID } : {}),
			script: item.script,
			category: item.category,
			needsCorrection,
			isFixEligible,
			deterministic: {
				action: detAction,
				correct: detAction !== "UNGRADED" && detClass.outcome === HeadroomOutcome.Pass,
				cleanErroneousSemanticFix: detClass.cleanSemanticFix,
				fixKind: detFixKind,
				latencyMs: detMs,
				budgetTruncated: detRun.budgetTruncated,
				workBudgetUsage: detRun.workBudgetUsage,
			},
			learned: {
				action: learnedAction,
				correct: learnedAction !== "UNGRADED" && learnedClass.outcome === HeadroomOutcome.Pass,
				cleanErroneousSemanticFix: learnedClass.cleanSemanticFix,
				fixKind: learnedFixKind,
				invokedFallback,
				latencyMs: learnedMs,
				rankerVetoed,
				vetoReason,
				hardInvariantBlocks: rowTelemetry.hardInvariantBlocks,
				budgetTruncated: learnedRun.budgetTruncated,
				workBudgetUsage: learnedRun.workBudgetUsage,
			},
		})

		if (item.expectAbstain || item.category === CorrectionCategory.AbsentFromRegister) {
			hardNegativeQueries.push({
				queryID: item.caseID,
				script: item.script,
				isHardNegative: true,
				isFixEligible: false,
				action: learnedAction,
				correct: learnedAction !== "UNGRADED" && learnedClass.outcome === HeadroomOutcome.Pass,
			})
		} else if (needsCorrection) {
			hardNegativeQueries.push({
				queryID: item.caseID,
				script: item.script,
				isHardNegative: false,
				isFixEligible,
				action: learnedAction,
				correct: learnedAction !== "UNGRADED" && learnedClass.outcome === HeadroomOutcome.Pass,
			})
		}

		const rss = process.memoryUsage.rss()

		if (rss > peakResidentRSSBytes) {
			peakResidentRSSBytes = rss
		}
	}

	const retrieverCacheDiagnostics = getRetrieverDiagnostics?.() ?? null

	const receipt = evaluateCheckpoint3({
		pairedResults,
		hardNegativeQueries,
		exactPathQueriesChecked,
		exactPathTelemetry,
		quantization: null,
		runtimeBench: {
			coldLatenciesMs,
			warmLatenciesMs,
			bytesTransferred: retrieverCacheDiagnostics?.totalLoadedBytes ?? 0,
			requestsCount: retrieverCacheDiagnostics?.cacheMisses ?? 0,
			fallbackInvocations,
			totalQueries: cases.length,
			peakResidentRSSBytes,
		},
		retrieverCacheDiagnostics,
		corruptionHeadRoutingExecuted: corruptionHeadRouting,
		artifactTuple: {
			gitCommitSHA,
			inputSplitSHA256,
			parserVersion: values["parser-version"],
			corruptionHeadVersion: corruptionHeadRouting ? (values["corruption-head-version"] ?? null) : null,
			retrieverVersion: resolvedRetrieverVersion,
			spanEmbedModelSHA256,
			rabitqIndexSnapshot,
			retrievalTopK: neuralSpanRetrieval ? retrievalTopK : null,
			neuralSpanRetrievalExecuted: neuralSpanRetrieval,
			rankerArtifactSHA256,
			routingPolicyVersion: values["routing-policy-version"],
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
				`enrichment=${receipt.learned.enrichmentFixCorrectCount}/${receipt.learned.enrichmentFixCount}, ` +
				`ungraded=${receipt.learned.ungradedCount}`
		)
		console.log(
			`WorkBudget truncations: det=${receipt.workBudgetSummary.deterministicTruncatedCount}/${receipt.workBudgetSummary.totalQueries}, ` +
				`learned=${receipt.workBudgetSummary.learnedTruncatedCount}/${receipt.workBudgetSummary.totalQueries}`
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

	process.exitCode = checkpoint3ExitCode(receipt.verdict)
} finally {
	if (releaseRetriever) {
		await releaseRetriever()
	}
}
