// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Benchmarks Node, WASM, and `workerd` latency (`< 15 ms` warm p95) and isolate memory (`< 128 MiB`).
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import { integerArgument, parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { createRaBitQRotation, type RaBitQExpectedBinding } from "@mailwoman/neural/rabitq"
import {
	LEARNED_RANKER_ARTIFACT_VERSION,
	LEARNED_RANKER_FEATURE_NAMES,
	LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
	validateLearnedRankerArtifact,
	type LearnedCandidateRankerArtifact,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { PathBuilder, resolvePath } from "path-ts"

import type { CountryRBQ1DirectoryManifest } from "#geocode/correction/learned-routing/scoped-index"
import {
	buildSyntheticBenchIndex,
	DEFAULT_RUNTIME_BENCH_WARM_ITERATIONS,
	runCorrectionRuntimeBenchmark,
	type PreparedRuntimeBenchFixture,
} from "#tools/eval-harness/correction/bench/runtime"

const { values } = parseArguments({
	options: {
		"data-root": { type: "string", description: "Override $MAILWOMAN_DATA_ROOT" },
		ranker: { type: "string", description: "Path to calibrated GBDT ranker JSON artifact" },
		model: { type: "string", description: "Optional path to span-embed.mwn1 for WASM embedding timing" },
		"index-dir": { type: "string", description: "Optional per-country RBQ1 directory" },
		country: { type: "string", default: "US", description: "Country RBQ1 file to benchmark when --index-dir is set" },
		"synthetic-records": {
			type: "string",
			default: "4000",
			description: "Record count for synthetic int8 index when --index-dir is omitted",
		},
		iterations: {
			type: "string",
			default: String(DEFAULT_RUNTIME_BENCH_WARM_ITERATIONS),
			description: "Warm iterations measured per runtime",
		},
		out: { type: "string", description: "Optional output path for JSON benchmark report" },
		json: { type: "boolean", description: "Print full benchmark report JSON to stdout" },
	},
})

const dataRoot = values["data-root"] != null ? PathBuilder.from(values["data-root"]) : dataRootPath()
const iterations = integerArgument("iterations", values.iterations)

let rankerArtifact: LearnedCandidateRankerArtifact

if (values.ranker != null) {
	rankerArtifact = validateLearnedRankerArtifact(await readLocalJSONFile<unknown>(resolvePath(values.ranker)))
} else {
	const defaultRankerPath = dataRoot("models", "correction-ranker-v3.json")

	rankerArtifact = (await pathExists(defaultRankerPath))
		? validateLearnedRankerArtifact(await readLocalJSONFile<unknown>(defaultRankerPath))
		: {
				version: LEARNED_RANKER_ARTIFACT_VERSION,
				featureSchemaVersion: LEARNED_RANKER_FEATURE_SCHEMA_VERSION,
				featureNames: [...LEARNED_RANKER_FEATURE_NAMES],
				model: { base: 0, lr: 1, trees: [{ f: 0, thr: 0.5, lo: { leaf: 1.5 }, hi: { leaf: -1.5 } }] },
				calibrator: { xs: [0, 0.5, 1], ys: [0, 0.6, 0.99] },
				fixThreshold: 0.9,
				confirmThreshold: 0.5,
				provenance: {
					trainedAt: new Date().toISOString(),
					trainSplitSHA256: "0".repeat(64),
					calibrationSplitSHA256: "0".repeat(64),
					trainQueryCount: 1,
					trainRowCount: 2,
					calibrationQueryCount: 1,
					retrieverVersion: null,
					quantizationMode: "none",
					zeroODbLAttested: true,
					excludedSources: ["openstreetmap"],
					calibrationECE: 0,
					calibrationBrier: 0,
					lockedPrecisionAtFixThreshold: 0.99,
					targetFixPrecision: 0.98,
				},
			}
}

let mwn1Bytes: Uint8Array | null = null

if (values.model != null) {
	mwn1Bytes = new Uint8Array(await readLocalBuffer(resolvePath(values.model)))
}

let indexBlob: Uint8Array
let sidecarBytes: Uint8Array | null = null
let expectedBinding: RaBitQExpectedBinding
let rotationSeed: string
let rotation: Awaited<ReturnType<typeof createRaBitQRotation>>
let queryVector: Float32Array

if (values["index-dir"] != null) {
	const indexDir = PathBuilder.from(resolvePath(values["index-dir"]).toString())
	const manifest = await readLocalJSONFile<CountryRBQ1DirectoryManifest>(indexDir("manifest.json"))
	const cc = values.country.trim().toUpperCase()
	const entry = manifest.entries[cc]

	if (!entry) {
		throw new Error(`Country RBQ1 entry "${cc}" not found in ${indexDir.toString()}`)
	}

	indexBlob = new Uint8Array(await readLocalBuffer(indexDir(entry.file)))

	if (entry.sidecarFile && (await pathExists(indexDir(entry.sidecarFile)))) {
		sidecarBytes = new Uint8Array(await readLocalBuffer(indexDir(entry.sidecarFile)))
	}

	rotationSeed = entry.rotationSeed
	rotation = await createRaBitQRotation(entry.dim, rotationSeed)

	expectedBinding = {
		encoderVersion: entry.encoderVersion,
		normalizerVersion: entry.normalizerVersion,
		rotationSeedHash: entry.rotationSeedHash,
		bitDepth: entry.bitDepth,
		sourceSnapshotHash: entry.sourceSnapshotHash,
		dim: entry.dim,
	}

	queryVector = new Float32Array(entry.dim)
	queryVector[0] = 1
} else {
	const synthetic = await buildSyntheticBenchIndex({
		dim: 128,
		recordCount: integerArgument("synthetic-records", values["synthetic-records"]),
		bitDepth: 8,
	})

	indexBlob = synthetic.indexBlob
	expectedBinding = synthetic.expectedBinding
	rotationSeed = synthetic.rotationSeed
	rotation = synthetic.rotation
	queryVector = synthetic.queryVector
}

const fixture: PreparedRuntimeBenchFixture = {
	rankerArtifact,
	queryContext: { text: "Redmund", countryScope: "US", script: "Latin", postcode: "98052" },
	candidates: [
		{
			id: "wof:101729803",
			name: "Redmond",
			placetype: "locality",
			countryCode: "US",
			baseScore: 5.2,
			embedCosine: 0.93,
		},
		{
			id: "wof:101729805",
			name: "Redondo",
			placetype: "locality",
			countryCode: "US",
			baseScore: 3.1,
			embedCosine: 0.62,
		},
	],
	indexBlob,
	sidecarBytes,
	expectedBinding,
	rotation,
	rotationSeed,
	queryVector,
	queryText: "15860 NE One Microwsoft Way Redmund WA",
	mwn1Bytes,
}

const report = await runCorrectionRuntimeBenchmark({
	fixture,
	warmIterations: iterations,
})

if (values.out != null) {
	await writeLocalJSONFileAtomically(report, resolvePath(values.out))
}

if (values.json === true) {
	console.log(prettyJSON(report, false, 2))
} else {
	console.log(
		`Benchmark scope: ${report.benchmarkScope} (remoteColdFetch=${report.measuresRemoteColdFetch}, endToEndGeocode=${report.measuresEndToEndGeocode}; sidecarBytes=${report.sidecarByteLength})`
	)

	for (const target of [report.node, report.wasm, report.workerd]) {
		console.log(
			`[${target.runtime}/${target.benchmarkScope}] cold=${target.coldMs.toFixed(2)}ms warm p50=${target.warmP50Ms.toFixed(2)}ms ` +
				`p95=${target.warmP95Ms.toFixed(2)}ms (budget <${target.latencyBudgetMs}ms) ` +
				`${target.memoryMeasurementKind}=${(target.memoryBytes / (1024 * 1024)).toFixed(2)} MiB (budget <${(target.memoryBudgetBytes / (1024 * 1024)).toFixed(0)} MiB) ` +
				`passed=${target.passed}`
		)
	}
}
