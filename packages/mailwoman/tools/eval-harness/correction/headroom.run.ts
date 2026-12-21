// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Runs the Stage 6A deterministic baseline and headroom audit on `dev.jsonl`.
 *
 * Refuses `confirm.jsonl` by default so confirmation stays untouched until Checkpoint 3.
 *
 * Usage:
 *   node packages/mailwoman/tools/eval-harness/correction/headroom.run.ts \
 *     [--input <dev.jsonl>] [--out <receipt.json>] [--workers 8] [--limit <n>] \
 *     [--no-compare-permissive] [--coordinate-tolerance-m 100] [--json]
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists, tryRealPath } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { gitHead } from "@mailwoman/core/repo/git"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { dirname, PathBuilder } from "path-ts"
import { JSONSpliterator, parallelMapWorkers } from "spliterator"

import { type CorrectionSplitManifest, defaultCorrectionSplitDir } from "#tools/eval-harness/correction/freeze"
import { loadHeadroomTruthSidecars } from "#tools/eval-harness/correction/headroom/sidecars"
import { summarizeHeadroomAudit } from "#tools/eval-harness/correction/headroom/summary"
import {
	assertNotConfirmSplitPath,
	DEFAULT_COORDINATE_TOLERANCE_M,
	HEADROOM_AUDIT_SCHEMA_VERSION,
	type HeadroomAuditReceipt,
	type HeadroomCaseClassification,
} from "#tools/eval-harness/correction/headroom/types"
import type { HeadroomWorkerData, HeadroomWorkItem } from "#tools/eval-harness/correction/headroom/worker"
import { type CorrectionEvalCase, CorrectionEvalCaseSchema } from "#tools/eval-harness/correction/schema"

const WORKER_URL = new URL(
	import.meta.url.endsWith(".ts") ? "./headroom/worker.ts" : "./headroom/worker.js",
	import.meta.url
)

const { values } = parseArguments({
	options: {
		input: {
			type: "string",
			description: "Evaluation JSONL path (defaults to $MAILWOMAN_DATA_ROOT/eval/correction-splits/v1/dev.jsonl)",
		},
		"allow-confirm": {
			type: "boolean",
			description: "Explicitly unlock reading confirm.jsonl (never pass during Stage 6A)",
		},
		"data-root": {
			type: "string",
			description: "Override $MAILWOMAN_DATA_ROOT for databases and sidecar ground truth",
		},
		out: {
			type: "string",
			description: "Path to write the full Stage 6A JSON receipt",
		},
		workers: {
			type: "string",
			default: "8",
			description: "Worker threads running warm GeocodeSession instances",
		},
		limit: {
			type: "string",
			description: "Optional cap on number of rows evaluated (for smoke probes)",
		},
		"compare-permissive": {
			type: "boolean",
			default: true,
			description: "Compare zero-ODbL no-share-alike against permissive OSM policy on misses and messy rows",
		},
		"no-compare-permissive": {
			type: "boolean",
			description: "Skip permissive policy comparison pass",
		},
		"coordinate-tolerance-m": {
			type: "string",
			default: String(DEFAULT_COORDINATE_TOLERANCE_M),
			description: "Street-level coordinate pass tolerance in meters (default 100)",
		},
		json: {
			type: "boolean",
			description: "Print the full receipt JSON to stdout",
		},
	},
})

const dataRoot = values["data-root"] != null ? PathBuilder.from(values["data-root"]) : dataRootPath()

const inputPath =
	values.input != null ? PathBuilder.from(values.input) : defaultCorrectionSplitDir(dataRoot)("dev.jsonl")

assertNotConfirmSplitPath(inputPath, { allowConfirm: values["allow-confirm"] === true })

if (!(await pathExists(inputPath))) {
	throw new Error(`Headroom audit input file does not exist: ${inputPath.toString()}`)
}

const workers = Math.max(1, Number(values.workers))
const limit = values.limit != null ? Math.max(1, Number(values.limit)) : null
const comparePermissive = values["no-compare-permissive"] === true ? false : values["compare-permissive"] !== false
const coordinateToleranceM = Number(values["coordinate-tolerance-m"])

const wallStarted = performance.now()
const rawRows = await Array.fromAsync(JSONSpliterator.fromAsync<unknown>(inputPath))
const parsedCases: CorrectionEvalCase[] = rawRows.map((row) => CorrectionEvalCaseSchema.parse(row))
const cases = limit != null ? parsedCases.slice(0, limit) : parsedCases

const inputSHA256 = await sha256File(inputPath)
const manifestPath = PathBuilder.from(dirname(inputPath.toString()))("MANIFEST.json")
let splitManifestPath: string | null = null
let splitManifestSHA256: string | null = null
let datasetID: string | null = null
let datasetVersion: string | null = null

if (await pathExists(manifestPath)) {
	splitManifestPath = manifestPath.toString()
	splitManifestSHA256 = await sha256File(manifestPath)
	const manifest = await readLocalJSONFile<CorrectionSplitManifest>(manifestPath)

	datasetID = manifest.datasetID
	datasetVersion = manifest.version
}

console.error(`Loading sidecar ground truth for ${cases.length} cases from ${inputPath.toString()}…`)

const sidecars = await loadHeadroomTruthSidecars(cases, {
	dataRoot,
	coordinateToleranceM,
})

const resolvedCandidatePath = sidecars.candidateDBPath != null ? await tryRealPath(sidecars.candidateDBPath) : null

const workItems: HeadroomWorkItem[] = cases.map((evalCase) => ({
	evalCase,
	truth: sidecars.truthByCaseID.get(evalCase.caseID)!,
}))

const workerData: HeadroomWorkerData = {
	dataRoot: dataRoot.toString(),
	candidateDBPath: sidecars.candidateDBPath,
	lookupDBPathBySubdivision: sidecars.lookupDBPathBySubdivision,
	comparePermissive,
	coordinateToleranceM,
}

console.error(
	`Running Stage 6A headroom audit over ${workItems.length} rows on ${workers} worker(s) (comparePermissive=${comparePermissive})…`
)

const byCaseID = new Map<string, HeadroomCaseClassification>()
const evalStarted = performance.now()

for await (const classified of parallelMapWorkers<HeadroomWorkItem, HeadroomCaseClassification>(workItems, {
	worker: WORKER_URL,
	concurrency: workers,
	batchSize: 16,
	workerData,
})) {
	byCaseID.set(classified.caseID, classified)

	if (byCaseID.size % 1000 === 0 || byCaseID.size === workItems.length) {
		const elapsedSec = (performance.now() - evalStarted) / 1000
		const qps = elapsedSec > 0 ? byCaseID.size / elapsedSec : 0

		console.error(`  ${byCaseID.size} / ${workItems.length} (${qps.toFixed(1)} qps)`)
	}
}

const orderedClassifications = cases.map((item) => {
	const entry = byCaseID.get(item.caseID)

	if (!entry) throw new Error(`Missing classification result for caseID "${item.caseID}"`)

	return entry
})

const summary = summarizeHeadroomAudit(orderedClassifications)
const wallSeconds = (performance.now() - wallStarted) / 1000
const queriesPerSecond = wallSeconds > 0 ? orderedClassifications.length / wallSeconds : 0

const receipt: HeadroomAuditReceipt = {
	provenance: {
		schemaVersion: HEADROOM_AUDIT_SCHEMA_VERSION,
		issue: "#4079",
		stage: "Stage 6A — Freeze Deterministic Baseline & Measure Headroom",
		ranAt: new Date().toISOString(),
		commit: (await gitHead()) ?? "unknown",
		inputPath: inputPath.toString(),
		inputSHA256,
		splitManifestPath,
		splitManifestSHA256,
		datasetID,
		datasetVersion,
		candidateDB: {
			path: sidecars.candidateDBPath ?? "absent",
			resolvedPath: resolvedCandidatePath,
			version: sidecars.candidateDBVersion,
			keyFolds: sidecars.candidateDBKeyFolds,
		},
		addressLayers: {
			indexPath: dataRoot("db", "addresses", "index.json").toString(),
			updatedAt: sidecars.addressIndexUpdatedAt,
			countries: sidecars.addressIndexCountries,
		},
		policy: {
			primary: "no-share-alike",
			excludeOSMSources: true,
			allowOSMStandardization: false,
			mlCorrectionEnabled: false,
			comparePermissive,
			coordinateToleranceM,
		},
		workers,
		wallSeconds: Number(wallSeconds.toFixed(2)),
		queriesPerSecond: Number(queriesPerSecond.toFixed(2)),
	},
	summary,
}

if (values.out != null) {
	const outPath = PathBuilder.from(values.out)

	await writeLocalJSONFileAtomically(receipt, outPath)

	console.error(`Wrote Stage 6A headroom audit receipt to ${outPath.toString()}`)
}

if (values.json === true) {
	console.log(prettyJSON(receipt, false, 2))
} else {
	const pct = (value: number | null) => (value == null ? "n/a" : `${(value * 100).toFixed(2)}%`)
	const ov = summary.overall

	console.log(
		`Stage 6A Headroom Audit: ${ov.totalQueries} total, ${ov.eligibleQueries} eligible, ${ov.routedQueries} routed (${wallSeconds.toFixed(1)}s, ${queriesPerSecond.toFixed(1)} qps)`
	)

	console.log(
		`Outcomes: pass=${ov.counts.pass} wrong_scope=${ov.counts.wrong_scope} missing_record=${ov.counts.missing_record} ` +
			`missing_top_k_candidate=${ov.counts.missing_top_k_candidate} ranking_error=${ov.counts.ranking_error} ` +
			`abstention=${ov.counts.abstention} incorrect_field_projection=${ov.counts.incorrect_field_projection}`
	)

	console.log(
		`Recall (eligible N=${ov.recall.overEligible.denominator}): R@1=${pct(ov.recall.overEligible.recallAt1)} ` +
			`R@K=${pct(ov.recall.overEligible.recallAtK)} headroom=${pct(ov.recall.overEligible.headroom)} (${ov.recall.overEligible.headroomCount})`
	)

	console.log(
		`Recall (routed   N=${ov.recall.overRouted.denominator}): R@1=${pct(ov.recall.overRouted.recallAt1)} ` +
			`R@K=${pct(ov.recall.overRouted.recallAtK)} headroom=${pct(ov.recall.overRouted.headroom)} (${ov.recall.overRouted.headroomCount})`
	)
}
