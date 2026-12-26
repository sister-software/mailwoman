// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Trains the calibrated GBDT candidate ranker on `train.jsonl` and calibrates on `calibration.jsonl`.
 *
 * Evaluates on `dev.jsonl` and writes `$MAILWOMAN_DATA_ROOT/models/correction-ranker-v1.json`.
 * Refuses `confirm.jsonl` unconditionally.
 */

import { sha256File, sha256Hex } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists, statPath } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { readRaBitQHeader } from "@mailwoman/neural/rabitq/format"
import {
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4,
	type LearnedRankerFeatureSchemaVersion,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { PathBuilder } from "path-ts"
import { JSONSpliterator, parallelMapWorkers } from "spliterator"

import type { CountryRBQ1DirectoryManifest } from "#geocode/correction/learned-routing/scoped-index"
import { defaultCorrectionSplitDir } from "#tools/eval-harness/correction/freeze"
import { loadHeadroomTruthSidecars } from "#tools/eval-harness/correction/headroom/sidecars"
import { assertNotConfirmSplitPath } from "#tools/eval-harness/correction/headroom/types"
import {
	filterWOFAliasIndexForCase,
	preloadWOFAliasVerificationIndex,
	type WOFAliasVerificationIndex,
} from "#tools/eval-harness/correction/ranker/alias-index"
import type { RankerExtractWorkItem } from "#tools/eval-harness/correction/ranker/extract"
import {
	isRankerTrainingExampleEligible,
	RankerQueryWeighting,
	type CandidateListExample,
} from "#tools/eval-harness/correction/ranker/features"
import { auditGoldLabelDiff } from "#tools/eval-harness/correction/ranker/gold-grading"
import {
	compareQueryWeightingModes,
	DEFAULT_RANKER_GBT_OPTS,
	evaluateRankerOnExamples,
	filterZeroODbLRankerSplit,
	trainAndCalibrateRanker,
	type ZeroODbLSplitFilterReport,
} from "#tools/eval-harness/correction/ranker/train"
import type { RankerExtractWorkerData } from "#tools/eval-harness/correction/ranker/worker"
import { type CorrectionEvalCase, CorrectionEvalCaseSchema } from "#tools/eval-harness/correction/schema"

const WORKER_URL = new URL(import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js", import.meta.url)

const { values } = parseArguments({
	options: {
		"data-root": { type: "string", description: "Override $MAILWOMAN_DATA_ROOT" },
		train: { type: "string", description: "Path to train.jsonl" },
		calibration: { type: "string", description: "Path to calibration.jsonl" },
		dev: { type: "string", description: "Path to dev.jsonl" },
		out: { type: "string", description: "Required output path for the trained ranker JSON artifact" },
		receipt: { type: "string", description: "Output path for training/calibration/dev receipt JSON" },
		workers: { type: "string", default: "12", description: "Worker threads for candidate extraction" },
		rounds: { type: "string", default: String(DEFAULT_RANKER_GBT_OPTS.rounds), description: "GBDT boosting rounds" },
		depth: { type: "string", default: String(DEFAULT_RANKER_GBT_OPTS.depth), description: "GBDT tree depth" },
		"train-limit": { type: "string", description: "Optional cap on train rows" },
		"cal-limit": { type: "string", description: "Optional cap on calibration rows" },
		"dev-limit": { type: "string", description: "Optional cap on dev rows" },
		"neural-span-retrieval": {
			type: "boolean",
			description: "Enable identical RBQ1 span retrieval across train, calibration, and dev",
		},
		"span-embed-model": { type: "string", description: "Path to span-embed.mwn1 when RBQ1 retrieval is enabled" },
		"rbq1-dir": {
			type: "string",
			description: "Path to per-country <cc>.rbq1 directory (preferred serving layout)",
		},
		"rabitq-dir": {
			type: "string",
			description: "Alias for --rbq1-dir (per-country RBQ1 directory)",
		},
		rbq1: {
			type: "string",
			description: "Path to a single-file RBQ1 index blob",
		},
		"top-k": { type: "string", default: "8", description: "Top-K retrieved candidates per query" },
		"schema-version": {
			type: "string",
			default: String(LEARNED_RANKER_FEATURE_SCHEMA_VERSION),
			description: "Feature schema version to train (1, 2, 3, 4, or 5)",
		},
		"query-weighting": {
			type: "string",
			default: RankerQueryWeighting.Row,
			description: "Training sample weighting mode: equal (equal total weight per query) or row (row-weighted)",
		},
		"compare-query-weighting": {
			type: "boolean",
			description: "Run and record side-by-side equal vs. row query-weighting comparison in the receipt",
		},
	},
})

const dataRoot = values["data-root"] != null ? PathBuilder.from(values["data-root"]) : dataRootPath()
const splitDir = defaultCorrectionSplitDir(dataRoot)
const trainPath = values.train != null ? PathBuilder.from(values.train) : splitDir("train.jsonl")
const calPath = values.calibration != null ? PathBuilder.from(values.calibration) : splitDir("calibration.jsonl")
const devPath = values.dev != null ? PathBuilder.from(values.dev) : splitDir("dev.jsonl")

if (values.out == null || !values.out.trim()) {
	throw new Error(
		"missing required --out <path> (pass an explicit ranker artifact path to avoid overwriting existing models)"
	)
}

const outPath = PathBuilder.from(values.out)

const receiptPath =
	values.receipt != null ? PathBuilder.from(values.receipt) : dataRoot("audits", "stage6b-gbdt-ranker-dev-receipt.json")

assertNotConfirmSplitPath(trainPath)
assertNotConfirmSplitPath(calPath)
assertNotConfirmSplitPath(devPath)

const workers = Math.max(1, Number(values.workers))
const rounds = Math.max(1, Number(values.rounds))
const depth = Math.max(1, Number(values.depth))
const rbq1Dir = values["rbq1-dir"] ?? values["rabitq-dir"] ?? null
const rbq1File = values.rbq1 ?? null
const useNeuralSpanRetrieval = values["neural-span-retrieval"] === true || rbq1Dir != null || rbq1File != null
const retrievalTopK = Math.max(1, Number(values["top-k"]))

const rawSchemaVersion = Number(values["schema-version"])

if (
	rawSchemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V1 &&
	rawSchemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V2 &&
	rawSchemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V3 &&
	rawSchemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION_V4 &&
	rawSchemaVersion !== LEARNED_RANKER_FEATURE_SCHEMA_VERSION
) {
	throw new Error(`Unsupported --schema-version ${String(values["schema-version"])}; expected 1, 2, 3, 4, or 5`)
}

const featureSchemaVersion: LearnedRankerFeatureSchemaVersion = rawSchemaVersion

const rawQueryWeighting = values["query-weighting"]

if (rawQueryWeighting !== RankerQueryWeighting.Equal && rawQueryWeighting !== RankerQueryWeighting.Row) {
	throw new Error(`Unsupported --query-weighting ${String(rawQueryWeighting)}; expected equal or row`)
}

const queryWeighting: RankerQueryWeighting = rawQueryWeighting
const compareQueryWeighting = values["compare-query-weighting"] === true

if (rbq1Dir != null && rbq1File != null) {
	throw new Error("Pass either --rbq1-dir (or --rabitq-dir) or --rbq1, not both")
}

let retrieverVersion: string | null = null
let retrieverZeroODbLVerified: boolean | undefined
let quantizationMode: "none" | "rbq1-1bit" | "rbq1-2bit" | "rbq1-4bit" | "rbq1-8bit" = "none"

if (useNeuralSpanRetrieval) {
	if (!values["span-embed-model"] || (!rbq1Dir && !rbq1File)) {
		throw new Error("RBQ1 retrieval requires --span-embed-model and either --rbq1-dir or --rbq1")
	}

	if (rbq1Dir) {
		const manifest = await readLocalJSONFile<CountryRBQ1DirectoryManifest>(PathBuilder.from(rbq1Dir)("manifest.json"))

		if (manifest.schemaVersion >= 2 && manifest.zeroODbLVerified !== true) {
			throw new Error(`RBQ1 directory manifest at ${rbq1Dir} does not verify zeroODbLVerified === true`)
		}

		retrieverVersion = manifest.encoderVersion
		retrieverZeroODbLVerified = manifest.zeroODbLVerified === true
		quantizationMode = `rbq1-${manifest.bitDepth}bit`
	} else if (rbq1File) {
		const bytes = new Uint8Array(await readLocalBuffer(PathBuilder.from(rbq1File)))
		const header = readRaBitQHeader(bytes)
		const singleManifestPath = PathBuilder.from(`${rbq1File}.manifest.json`)

		if (await pathExists(singleManifestPath)) {
			const singleManifest = await readLocalJSONFile<{ readonly zeroODbLVerified?: boolean }>(singleManifestPath)

			if (singleManifest.zeroODbLVerified === false) {
				throw new Error(`RBQ1 manifest at ${singleManifestPath.toString()} reports zeroODbLVerified === false`)
			}

			retrieverZeroODbLVerified = singleManifest.zeroODbLVerified === true
		}

		retrieverVersion = header.encoderVersion
		quantizationMode = `rbq1-${header.bitDepth}bit`
	}
}

// One shared worker configuration guarantees identical retrieval features across train, calibration, and dev.
const sharedWorkerData: RankerExtractWorkerData = {
	dataRoot: dataRoot.toString(),
	useNeuralSpanRetrieval,
	spanEmbedModelPath: useNeuralSpanRetrieval ? (values["span-embed-model"] ?? null) : null,
	rabitqDir: useNeuralSpanRetrieval ? rbq1Dir : null,
	rabitqFile: useNeuralSpanRetrieval ? rbq1File : null,
	retrievalTopK,
}

async function extractSplitExamples(
	label: string,
	path: PathBuilder,
	limitStr: string | undefined,
	options: { readonly filterZeroODbL: boolean }
): Promise<{
	examples: CandidateListExample[]
	sha256: string
	zeroODbLFilter: ZeroODbLSplitFilterReport
	zeroODbLCaseIDs: ReadonlySet<string>
}> {
	const sha256 = await sha256File(path)
	const raw = await Array.fromAsync(JSONSpliterator.fromAsync<unknown>(path))
	const parsed: CorrectionEvalCase[] = raw.map((row) => CorrectionEvalCaseSchema.parse(row))
	const filtered = filterZeroODbLRankerSplit(parsed)
	const zeroODbLCaseIDs = new Set(filtered.kept.map((row) => row.caseID))
	const eligiblePool = options.filterZeroODbL ? filtered.kept : parsed
	const limit = limitStr != null ? Math.max(1, Number(limitStr)) : null
	const cases = limit != null ? eligiblePool.slice(0, limit) : eligiblePool

	if (options.filterZeroODbL) {
		console.error(
			`[${label}] Zero-ODbL split filter kept ${filtered.report.keptCount}/${filtered.report.inputCount} rows ` +
				`(dropped ${filtered.report.droppedCount}; extracted ${cases.length})`
		)
	}

	console.error(
		`[${label}] Loading sidecars for ${cases.length} cases from ${path.toString()} (useNeuralSpanRetrieval=${useNeuralSpanRetrieval})…`
	)

	const sidecars = await loadHeadroomTruthSidecars(cases, { dataRoot })

	const aliasIndex: WOFAliasVerificationIndex | null = sidecars.candidateDBPath
		? await preloadWOFAliasVerificationIndex(sidecars.candidateDBPath, cases)
		: null

	const workItems: RankerExtractWorkItem[] = cases.map((evalCase) => ({
		evalCase,
		truth: sidecars.truthByCaseID.get(evalCase.caseID)!,
		aliasVerificationIndex: filterWOFAliasIndexForCase(aliasIndex, evalCase),
	}))

	const byID = new Map<string, CandidateListExample>()
	const started = performance.now()

	for await (const example of parallelMapWorkers<RankerExtractWorkItem, CandidateListExample>(workItems, {
		worker: WORKER_URL,
		concurrency: workers,
		batchSize: 16,
		workerData: sharedWorkerData,
	})) {
		byID.set(example.caseID, example)

		if (byID.size % 2000 === 0 || byID.size === workItems.length) {
			const elapsed = (performance.now() - started) / 1000
			const qps = elapsed > 0 ? byID.size / elapsed : 0

			console.error(`  [${label}] ${byID.size} / ${workItems.length} (${qps.toFixed(1)} qps)`)
		}
	}

	return {
		examples: cases.map((c) => byID.get(c.caseID)!),
		sha256,
		zeroODbLFilter: filtered.report,
		zeroODbLCaseIDs,
	}
}

const [trainSplit, calSplit, devSplit] = [
	await extractSplitExamples("train", trainPath, values["train-limit"], { filterZeroODbL: true }),
	await extractSplitExamples("calibration", calPath, values["cal-limit"], { filterZeroODbL: true }),
	await extractSplitExamples("dev", devPath, values["dev-limit"], { filterZeroODbL: false }),
]

const trainEligibleCount = trainSplit.examples.filter(isRankerTrainingExampleEligible).length
const calEligibleCount = calSplit.examples.filter(isRankerTrainingExampleEligible).length
const devEligibleCount = devSplit.examples.filter(isRankerTrainingExampleEligible).length
const trainEmptyCount = trainSplit.examples.filter((ex) => !ex.candidates.length).length
const calEmptyCount = calSplit.examples.filter((ex) => !ex.candidates.length).length
const devEmptyCount = devSplit.examples.filter((ex) => !ex.candidates.length).length

console.error(
	`Training GBDT ranker (schema=v${featureSchemaVersion}, weighting=${queryWeighting}, rounds=${rounds}, depth=${depth}) ` +
		`on ${trainEligibleCount}/${trainSplit.examples.length} eligible train queries ` +
		`(cal=${calEligibleCount}/${calSplit.examples.length}, dev=${devEligibleCount}/${devSplit.examples.length})…`
)

const trainOptions = {
	gbtOpts: { ...DEFAULT_RANKER_GBT_OPTS, rounds, depth },
	trainSplitSHA256: trainSplit.sha256,
	calibrationSplitSHA256: calSplit.sha256,
	useNeuralSpanRetrieval,
	retrieverVersion,
	...(retrieverZeroODbLVerified != null ? { retrieverZeroODbLVerified } : {}),
	quantizationMode,
	featureSchemaVersion,
} as const

const { artifact, calibrationReport, trainStats } = trainAndCalibrateRanker(trainSplit.examples, calSplit.examples, {
	...trainOptions,
	queryWeighting,
})

const queryWeightingComparison = compareQueryWeighting
	? compareQueryWeightingModes(trainSplit.examples, calSplit.examples, devSplit.examples, trainOptions)
	: null

const compactJSON = stringifyJSON(artifact)
const artifactCompactJSONBytes = Buffer.byteLength(compactJSON, "utf8")
const artifactCompactJSONSHA256 = sha256Hex(compactJSON)

await writeLocalJSONFileAtomically(artifact, outPath)

const artifactPrettyJSONBytes = (await statPath(outPath)).size
const artifactPrettyJSONSHA256 = await sha256File(outPath)

console.error(
	`Wrote calibrated GBDT ranker artifact to ${outPath.toString()} ` +
		`(pretty-JSON=${artifactPrettyJSONBytes} bytes sha256=${artifactPrettyJSONSHA256}; ` +
		`compact-JSON=${artifactCompactJSONBytes} bytes sha256=${artifactCompactJSONSHA256})`
)

const devEval = evaluateRankerOnExamples(artifact, devSplit.examples)

const devEvalZeroODbL = evaluateRankerOnExamples(
	artifact,
	devSplit.examples.filter((example) => devSplit.zeroODbLCaseIDs.has(example.caseID))
)

const receipt = {
	artifactPath: outPath.toString(),
	artifactBytes: artifactCompactJSONBytes,
	artifactPrettyJSONBytes,
	artifactPrettyJSONSHA256,
	artifactCompactJSONBytes,
	artifactCompactJSONSHA256,
	featureSchemaVersion: artifact.featureSchemaVersion,
	useNeuralSpanRetrieval,
	retrieverVersion,
	quantizationMode,
	zeroODbLFilteredTrainRows: trainSplit.zeroODbLFilter.droppedCount,
	zeroODbLFilteredCalibrationRows: calSplit.zeroODbLFilter.droppedCount,
	zeroODbLSplitFiltering: {
		train: trainSplit.zeroODbLFilter,
		calibration: calSplit.zeroODbLFilter,
		dev: devSplit.zeroODbLFilter,
	},
	scopeFiltering: {
		trainExtracted: trainSplit.examples.length,
		trainEligible: trainEligibleCount,
		trainEmptyCandidateSkipped: trainEmptyCount,
		calibrationExtracted: calSplit.examples.length,
		calibrationEligible: calEligibleCount,
		calibrationEmptyCandidateSkipped: calEmptyCount,
		devExtracted: devSplit.examples.length,
		devEligible: devEligibleCount,
		devEmptyCandidateSkipped: devEmptyCount,
	},
	goldLabelDiff: {
		train: auditGoldLabelDiff(trainSplit.examples),
		calibration: auditGoldLabelDiff(calSplit.examples),
		dev: auditGoldLabelDiff(devSplit.examples),
	},
	gbtOpts: { ...DEFAULT_RANKER_GBT_OPTS, rounds, depth },
	queryWeighting,
	trainStats,
	calibration: {
		queryCount: calibrationReport.calibrationQueryCount,
		fitFoldQueryCount: calibrationReport.fitFoldQueryCount,
		selectFoldQueryCount: calibrationReport.selectFoldQueryCount,
		fitFoldClusterCount: calibrationReport.fitFoldClusterCount,
		selectFoldClusterCount: calibrationReport.selectFoldClusterCount,
		allowFix: calibrationReport.allowFix,
		fixThreshold: calibrationReport.fixThreshold,
		confirmThreshold: calibrationReport.confirmThreshold,
		minDistinguishabilityMargin: calibrationReport.minDistinguishabilityMargin,
		minFixSupportCount: calibrationReport.minFixSupportCount,
		targetFixPrecision: calibrationReport.targetFixPrecision,
		achievedFixPrecision: calibrationReport.achievedFixPrecision,
		fixSupportCount: calibrationReport.fixSupportCount,
		confirmOnlyCount: calibrationReport.confirmOnlyCount,
		confirmOnlyCorrectCount: calibrationReport.confirmOnlyCorrectCount,
		confirmOnlyPrecision: calibrationReport.confirmOnlyPrecision,
		confirmOnlyCoverage: calibrationReport.confirmOnlyCoverage,
		rawECE: calibrationReport.rawECE,
		calibratedECE: calibrationReport.calibratedECE,
		rawBrier: calibrationReport.rawBrier,
		calibratedBrier: calibrationReport.calibratedBrier,
		precisionCoverageCurve: calibrationReport.precisionCoverageCurve,
		perScript: calibrationReport.perScript,
	},
	devEval,
	devEvalZeroODbL,
	...(queryWeightingComparison != null ? { queryWeightingComparison } : {}),
}

await writeLocalJSONFileAtomically(receipt, receiptPath)

console.error(`Wrote ranker training/calibration/dev receipt to ${receiptPath.toString()}`)

const pct = (v: number | null) => (v == null ? "n/a" : `${(v * 100).toFixed(2)}%`)

console.log(
	`Artifact: ${outPath.toString()} (pretty-JSON=${artifactPrettyJSONBytes} bytes sha256=${artifactPrettyJSONSHA256}; ` +
		`compact-JSON=${artifactCompactJSONBytes} bytes sha256=${artifactCompactJSONSHA256})`
)
console.log(
	`Zero-ODbL Filter: train dropped ${trainSplit.zeroODbLFilter.droppedCount}/${trainSplit.zeroODbLFilter.inputCount}, ` +
		`calibration dropped ${calSplit.zeroODbLFilter.droppedCount}/${calSplit.zeroODbLFilter.inputCount}`
)
console.log(
	`Calibration (N=${calibrationReport.calibrationQueryCount}, fit=${calibrationReport.fitFoldQueryCount}, select=${calibrationReport.selectFoldQueryCount}): ` +
		`ECE ${calibrationReport.rawECE.toFixed(4)} -> ${calibrationReport.calibratedECE.toFixed(4)}, ` +
		`Brier ${calibrationReport.rawBrier.toFixed(4)} -> ${calibrationReport.calibratedBrier.toFixed(4)}, ` +
		`allowFix=${calibrationReport.allowFix}, ` +
		`fixThreshold=${calibrationReport.fixThreshold ?? "disabled"} (prec=${pct(calibrationReport.achievedFixPrecision)}, support=${calibrationReport.fixSupportCount}), ` +
		`confirmThreshold=${calibrationReport.confirmThreshold} (confirmOnlyPrec=${pct(calibrationReport.confirmOnlyPrecision)})`
)
console.log(
	`Dev Eval (full, N=${devEval.totalQueries}): ` +
		`det R@1=${pct(devEval.deterministicRecallAt1)}, ` +
		`GBDT R@1=${pct(devEval.learnedRecallAt1Unconstrained)}, ` +
		`R@K ceiling=${pct(devEval.topKRecallCeiling)}, ` +
		`FIX=${devEval.fixCount} (prec=${pct(devEval.fixPrecision)}, cov=${pct(devEval.fixCoverage)}), ` +
		`CONFIRM=${devEval.confirmCount} (prec=${pct(devEval.confirmPrecision)}), ` +
		`ABSTAIN=${devEval.abstainCount}, ` +
		`missingGoldAbstain=${pct(devEval.missingGoldAbstentionRate)}`
)
console.log(
	`Dev Eval (zero-ODbL, N=${devEvalZeroODbL.totalQueries}): ` +
		`det R@1=${pct(devEvalZeroODbL.deterministicRecallAt1)}, ` +
		`GBDT R@1=${pct(devEvalZeroODbL.learnedRecallAt1Unconstrained)}, ` +
		`R@K ceiling=${pct(devEvalZeroODbL.topKRecallCeiling)}, ` +
		`FIX=${devEvalZeroODbL.fixCount} (prec=${pct(devEvalZeroODbL.fixPrecision)}, cov=${pct(devEvalZeroODbL.fixCoverage)}), ` +
		`CONFIRM=${devEvalZeroODbL.confirmCount} (prec=${pct(devEvalZeroODbL.confirmPrecision)}), ` +
		`ABSTAIN=${devEvalZeroODbL.abstainCount}, ` +
		`missingGoldAbstain=${pct(devEvalZeroODbL.missingGoldAbstentionRate)}`
)
