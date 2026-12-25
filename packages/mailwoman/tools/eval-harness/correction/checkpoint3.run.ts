// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reproducible Checkpoint 3 confirmation runner for baseline vs. learned evaluation.
 *
 * Refuses `confirm.jsonl` unless `--allow-confirm` is passed explicitly.
 * Wires `--span-embed-model`, `--rbq1-dir` / `--rabitq-dir` / `--rbq1`, and `--top-k`,
 * evaluates rows through `parallelMapWorkers` (or sequentially when `--workers 1`),
 * records single-process latency and RSS on a bounded stride sample (`--latency-slice`),
 * deduplicates clean clusters via `buildEntityClusters`, classifies exact-path rows
 * independently on the deterministic arm before learned routing, records git commit
 * and artifact SHA-256 digests, and exits non-zero on `fail` or `insufficient_evidence`.
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import {
	movePath,
	removePathIfPresent,
	stagingSiblingPath,
	writeLocalJSONFileAtomically,
	writeLocalJSONLFile,
} from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { gitHead } from "@mailwoman/core/repo/git"
import { integerArgument, parseArguments } from "@mailwoman/core/scripting/arguments"
import { availableParallelism } from "@mailwoman/core/utils/system"
import { prettyJSON } from "@mailwoman/core/values/json"
import { readRaBitQHeader } from "@mailwoman/neural/rabitq/format"
import { validateLearnedRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"
import { PathBuilder } from "path-ts"
import { JSONSpliterator, parallelMapWorkers } from "spliterator"

import type {
	CountryRBQ1DirectoryManifest,
	ScopedRBQ1CacheDiagnostics,
} from "#geocode/correction/learned-routing/scoped-index"
import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import {
	buildCleanClusterIDByCaseID,
	checkpoint3ExitCode,
	evaluateCheckpoint3,
} from "#tools/eval-harness/correction/checkpoint3"
import {
	aggregateCheckpoint3RowOutputs,
	COLD_LATENCY_SAMPLE_COUNT,
	DEFAULT_CHECKPOINT3_LATENCY_SLICE,
	DEFAULT_CHECKPOINT3_WORKER_MAX_LOADED_COUNTRIES,
	evaluateCheckpoint3Row,
	openCheckpoint3SpanRetriever,
	selectCheckpoint3LatencySlice,
	type Checkpoint3RowEvalOptions,
	type Checkpoint3RowOutput,
	type Checkpoint3WorkItem,
} from "#tools/eval-harness/correction/checkpoint3/row"
import type { Checkpoint3WorkerData } from "#tools/eval-harness/correction/checkpoint3/worker"
import { defaultCorrectionSplitDir } from "#tools/eval-harness/correction/freeze"
import {
	createAddressLayerReachabilityProber,
	loadHeadroomTruthSidecars,
} from "#tools/eval-harness/correction/headroom/sidecars"
import { assertNotConfirmSplitPath } from "#tools/eval-harness/correction/headroom/types"
import { type CorrectionEvalCase, CorrectionEvalCaseSchema } from "#tools/eval-harness/correction/schema"

const WORKER_URL = new URL(
	import.meta.url.endsWith(".ts") ? "./checkpoint3/worker.ts" : "./checkpoint3/worker.js",
	import.meta.url
)

const DEFAULT_CHECKPOINT3_WORKERS = Math.min(6, Math.max(1, availableParallelism() - 2))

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
		workers: {
			type: "string",
			default: String(DEFAULT_CHECKPOINT3_WORKERS),
			description: "Worker threads for parallel grading (1 runs sequentially in-process)",
		},
		"latency-slice": {
			type: "string",
			default: String(DEFAULT_CHECKPOINT3_LATENCY_SLICE),
			description: "Single-process row count for latency and RSS timing (0 skips timing)",
		},
		"diagnostics-out": {
			type: "string",
			description: "Optional JSONL path writing every learned FIX false positive and vetoed row",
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

const workers = integerArgument("workers", values.workers)

if (workers <= 0) {
	throw new Error(`--workers must be a positive integer; got ${workers}`)
}

const latencySlice = integerArgument("latency-slice", values["latency-slice"])

if (latencySlice < 0) {
	throw new Error(`--latency-slice must be a non-negative integer; got ${latencySlice}`)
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

let spanEmbedModelSHA256: string | null = null
let rabitqIndexSnapshot: string | null = null
let resolvedRetrieverVersion: string | null = values["retriever-version"] ?? rankerArtifact.provenance.retrieverVersion

if (neuralSpanRetrieval) {
	const modelPath = PathBuilder.from(values["span-embed-model"]!)

	spanEmbedModelSHA256 = await sha256File(modelPath)

	if (rbq1Dir != null) {
		const manifestPath = PathBuilder.from(rbq1Dir)("manifest.json")

		const [snapshotSHA, manifest] = await Promise.all([
			sha256File(manifestPath),
			readLocalJSONFile<CountryRBQ1DirectoryManifest>(manifestPath),
		])

		rabitqIndexSnapshot = snapshotSHA
		resolvedRetrieverVersion = values["retriever-version"] ?? manifest.encoderVersion
	} else if (rbq1File != null) {
		const filePath = PathBuilder.from(rbq1File)

		const [snapshotSHA, fileBytes] = await Promise.all([sha256File(filePath), readLocalBuffer(filePath)])
		const header = readRaBitQHeader(new Uint8Array(fileBytes))

		rabitqIndexSnapshot = snapshotSHA
		resolvedRetrieverVersion = values["retriever-version"] ?? header.encoderVersion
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

const workItems: Checkpoint3WorkItem[] = cases.map((evalCase, rowIndex) => ({
	rowIndex,
	evalCase,
	truth: sidecars.truthByCaseID.get(evalCase.caseID)!,
	cleanClusterID: cleanClusterByCaseID.get(evalCase.caseID) ?? null,
}))

const rowEvalOptions: Checkpoint3RowEvalOptions = {
	neuralSpanRetrieval,
	retrievalTopK,
	corruptionHeadRouting,
}

const rowOutputs: Checkpoint3RowOutput[] = []
const coldLatenciesMs: number[] = []
const warmLatenciesMs: number[] = []
let latencySliceSize = 0
let peakResidentRSSBytes = process.memoryUsage.rss()
let retrieverCacheDiagnostics: ScopedRBQ1CacheDiagnostics | null = null

if (workers === 1) {
	const openedRetriever = neuralSpanRetrieval
		? await openCheckpoint3SpanRetriever({
				spanEmbedModelPath: values["span-embed-model"]!,
				rbq1Dir,
				rbq1File,
				...(maxLoadedCountries != null ? { maxLoadedCountries } : {}),
			})
		: null

	try {
		await using session = await createGeocodeSession(
			createGeocodeSessionOptions({
				dataRoot,
				includeStandardized: true,
				resolverCache: true,
				autoDiscoverCorrectionArtifacts: false,
				learnedRanker: false,
				neuralSpanRetrieval: false,
				corruptionHeadRouting: false,
				learnedRankerArtifact: rankerArtifact,
				...(openedRetriever != null ? { spanEmbedRetriever: openedRetriever.retriever, retrievalTopK } : {}),
				onProgress: () => {},
			})
		)

		using reachabilityProber = createAddressLayerReachabilityProber(sidecars.lookupDBPathBySubdivision)

		const timedCount = latencySlice > 0 ? Math.min(workItems.length, latencySlice) : 0

		latencySliceSize = timedCount

		for (let i = 0; i < workItems.length; i++) {
			const rowOut = await evaluateCheckpoint3Row(session, reachabilityProber, workItems[i]!, rowEvalOptions)

			rowOutputs.push(rowOut)

			if (i < timedCount) {
				if (i < COLD_LATENCY_SAMPLE_COUNT) {
					coldLatenciesMs.push(rowOut.pairedResult.learned.latencyMs)
				} else {
					warmLatenciesMs.push(rowOut.pairedResult.learned.latencyMs)
				}
			}

			const rss = process.memoryUsage.rss()

			if (rss > peakResidentRSSBytes) {
				peakResidentRSSBytes = rss
			}
		}

		retrieverCacheDiagnostics = openedRetriever?.getDiagnostics?.() ?? null
	} finally {
		if (openedRetriever != null) {
			await openedRetriever.release()
		}
	}
} else {
	const workerData: Checkpoint3WorkerData = {
		dataRoot: dataRoot.toString(),
		rankerArtifact,
		lookupDBPathBySubdivision: sidecars.lookupDBPathBySubdivision,
		neuralSpanRetrieval,
		spanEmbedModelPath: neuralSpanRetrieval ? values["span-embed-model"]! : null,
		rbq1Dir: neuralSpanRetrieval ? rbq1Dir : null,
		rbq1File: neuralSpanRetrieval ? rbq1File : null,
		retrievalTopK,
		maxLoadedCountries: maxLoadedCountries ?? DEFAULT_CHECKPOINT3_WORKER_MAX_LOADED_COUNTRIES,
		corruptionHeadRouting,
	}

	console.error(
		`Running Checkpoint 3 grading over ${workItems.length} rows on ${workers} worker(s) ` +
			`(maxLoadedCountries=${workerData.maxLoadedCountries}, latencySlice=${latencySlice})…`
	)

	const evalStarted = performance.now()

	for await (const rowOut of parallelMapWorkers<Checkpoint3WorkItem, Checkpoint3RowOutput>(workItems, {
		worker: WORKER_URL,
		concurrency: workers,
		batchSize: 16,
		workerData,
	})) {
		rowOutputs.push(rowOut)

		if (rowOutputs.length % 1000 === 0 || rowOutputs.length === workItems.length) {
			const elapsedSec = (performance.now() - evalStarted) / 1000
			const qps = elapsedSec > 0 ? rowOutputs.length / elapsedSec : 0

			console.error(`  ${rowOutputs.length} / ${workItems.length} (${qps.toFixed(1)} qps)`)
		}
	}

	if (latencySlice > 0 && cases.length) {
		const sliceItems = selectCheckpoint3LatencySlice(workItems, latencySlice)

		latencySliceSize = sliceItems.length

		console.error(`Running single-process latency slice over ${sliceItems.length} stride-sampled rows…`)

		const openedRetriever = neuralSpanRetrieval
			? await openCheckpoint3SpanRetriever({
					spanEmbedModelPath: values["span-embed-model"]!,
					rbq1Dir,
					rbq1File,
					...(maxLoadedCountries != null ? { maxLoadedCountries } : {}),
				})
			: null

		try {
			await using session = await createGeocodeSession(
				createGeocodeSessionOptions({
					dataRoot,
					includeStandardized: true,
					resolverCache: true,
					autoDiscoverCorrectionArtifacts: false,
					learnedRanker: false,
					neuralSpanRetrieval: false,
					corruptionHeadRouting: false,
					learnedRankerArtifact: rankerArtifact,
					...(openedRetriever != null ? { spanEmbedRetriever: openedRetriever.retriever, retrievalTopK } : {}),
					onProgress: () => {},
				})
			)

			peakResidentRSSBytes = process.memoryUsage.rss()

			for (let i = 0; i < sliceItems.length; i++) {
				const work = sliceItems[i]!
				const tLearned = performance.now()

				await session.geocode(work.evalCase.input, {
					includeStandardized: true,
					excludeOSMSources: true,
					allowOSMStandardization: false,
					learnedRanker: true,
					neuralSpanRetrieval,
					corruptionHeadRouting,
					allowedScripts: null,
					...(neuralSpanRetrieval ? { retrievalTopK } : {}),
					...(work.truth.defaultCountry ? { defaultCountry: work.truth.defaultCountry } : {}),
					...(work.truth.locale ? { locale: work.truth.locale } : {}),
				})

				const learnedMs = performance.now() - tLearned

				if (i < COLD_LATENCY_SAMPLE_COUNT) {
					coldLatenciesMs.push(learnedMs)
				} else {
					warmLatenciesMs.push(learnedMs)
				}

				const rss = process.memoryUsage.rss()

				if (rss > peakResidentRSSBytes) {
					peakResidentRSSBytes = rss
				}
			}

			retrieverCacheDiagnostics = openedRetriever?.getDiagnostics?.() ?? null
		} finally {
			if (openedRetriever != null) {
				await openedRetriever.release()
			}
		}
	}
}

const aggregated = aggregateCheckpoint3RowOutputs(rowOutputs)

const receipt = evaluateCheckpoint3({
	pairedResults: aggregated.pairedResults,
	hardNegativeQueries: aggregated.hardNegativeQueries,
	exactPathQueriesChecked: aggregated.exactPathQueriesChecked,
	exactPathTelemetry: aggregated.exactPathTelemetry,
	quantization: null,
	fpFixDiagnostics: aggregated.fpFixDiagnostics,
	runtimeBench: {
		coldLatenciesMs,
		warmLatenciesMs,
		latencySliceSize,
		bytesTransferred: retrieverCacheDiagnostics?.totalLoadedBytes ?? 0,
		requestsCount: retrieverCacheDiagnostics?.cacheMisses ?? 0,
		fallbackInvocations: aggregated.fallbackInvocations,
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

if (values["diagnostics-out"] != null) {
	const diagnosticsPath = PathBuilder.from(values["diagnostics-out"])
	const stagingPath = stagingSiblingPath(diagnosticsPath)

	try {
		await writeLocalJSONLFile(aggregated.allDiagnosticRows, stagingPath)
		await movePath(stagingPath, diagnosticsPath)
	} catch (error) {
		await removePathIfPresent(stagingPath)
		throw error
	}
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
	console.log(
		`Learned FIX FP diagnostics: total=${aggregated.fpFixDiagnostics.length}, receipt=${receipt.fpFixDiagnostics.length}, ` +
			`latencySliceSize=${receipt.runtime.latencySliceSize}`
	)

	if (receipt.reasons.length) {
		for (const reason of receipt.reasons) {
			console.log(`  - ${reason}`)
		}
	}
}

process.exitCode = checkpoint3ExitCode(receipt.verdict)
