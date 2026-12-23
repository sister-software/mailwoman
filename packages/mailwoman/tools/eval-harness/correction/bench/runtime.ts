// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Benchmarks calibrated GBDT ranking and per-country `RBQ1` retrieval across Node, WASM, and `workerd`.
 */

import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { median, percentile } from "@mailwoman/core/math/stats"
import { repoRootPath, workspacePath } from "@mailwoman/core/paths"
import { isoSecondsUTC } from "@mailwoman/core/utils"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { readMWN1 } from "@mailwoman/neural/mwn1/corruption"
import {
	buildRaBitQIndex,
	createRaBitQRotation,
	openRaBitQIndex,
	type RaBitQBitDepth,
	type RaBitQExpectedBinding,
	type RaBitQRotation,
} from "@mailwoman/neural/rabitq"
import { WebNeuralWASMRunner } from "@mailwoman/neural/web/wasm-runner"
import {
	rankCandidatesWithGBDT,
	type LearnedCandidateRankerArtifact,
	type RankerCandidateInput,
	type RankerQueryContext,
} from "@mailwoman/resolver/ranking/learned-ranker"
import { build } from "esbuild"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"

/**
 * Warm latency target (`< 15 ms` p95) for Node, WASM, and `workerd` correction benchmarks.
 */
export const RUNTIME_BENCH_WARM_P95_BUDGET_MS = 15

/**
 * Cloudflare Worker isolate resident memory ceiling (`128 MiB`).
 */
export const RUNTIME_BENCH_WORKERD_MEMORY_BUDGET_BYTES = 128 * 1024 * 1024

/**
 * Default warm iteration count executed per runtime target.
 */
export const DEFAULT_RUNTIME_BENCH_WARM_ITERATIONS = 50

/**
 * Default warmup request count discarded before measuring warm latencies.
 */
export const DEFAULT_RUNTIME_BENCH_WARMUP_ITERATIONS = 5

/**
 * Scope label distinguishing in-memory kernel microbenchmarks from end-to-end geocode runs.
 */
export type RuntimeBenchScope = "in_memory_kernel" | "end_to_end_geocode"

/**
 * One runtime target's latency, memory, and budget compliance measurement.
 */
export interface RuntimeBenchTargetResult {
	readonly runtime: "node" | "wasm" | "workerd"
	readonly benchmarkScope: RuntimeBenchScope
	readonly measuresRemoteColdFetch: boolean
	readonly measuresEndToEndGeocode: boolean
	readonly iterations: number
	readonly coldMs: number
	readonly warmP50Ms: number
	readonly warmP95Ms: number
	readonly warmMeanMs: number
	readonly memoryBytes: number
	readonly memoryMeasurementKind: "working_set_estimate" | "static_payload_estimate"
	readonly memoryBudgetBytes: number
	readonly latencyBudgetMs: number
	readonly passedLatencyBudget: boolean
	readonly passedMemoryBudget: boolean
	readonly passed: boolean
	readonly notes: readonly string[]
}

/**
 * Complete side-by-side Node, WASM, and `workerd` kernel benchmark report.
 *
 * Measures in-memory `RBQ1` search and GBDT ranking (plus WASM embedding on the `wasm` arm).
 * Excludes cold remote R2/HTTP fetch latency and full end-to-end geocode `warmP95Ms`,
 * which `checkpoint3.run.ts` measures separately over full addresses.
 */
export interface RuntimeBenchReport {
	readonly createdAt: string
	readonly benchmarkScope: "in_memory_kernel"
	readonly measuresRemoteColdFetch: false
	readonly measuresEndToEndGeocode: false
	readonly scopeDescription: string
	readonly indexRecordCount: number
	readonly indexByteLength: number
	readonly sidecarByteLength: number
	readonly indexBitDepth: RaBitQBitDepth
	readonly workerdBundleBytes: number
	readonly budgets: {
		readonly warmP95Ms: number
		readonly workerdMemoryBytes: number
	}
	readonly node: RuntimeBenchTargetResult
	readonly wasm: RuntimeBenchTargetResult
	readonly workerd: RuntimeBenchTargetResult
	readonly allPassed: boolean
}

/**
 * Prepared `RBQ1` index and query fixtures shared across Node, WASM, and `workerd`.
 */
export interface PreparedRuntimeBenchFixture {
	readonly rankerArtifact: LearnedCandidateRankerArtifact
	readonly queryContext: RankerQueryContext
	readonly candidates: readonly RankerCandidateInput[]
	readonly indexBlob: Uint8Array
	readonly sidecarBytes?: Uint8Array | null
	readonly expectedBinding: RaBitQExpectedBinding
	readonly rotation: RaBitQRotation
	readonly rotationSeed: string
	readonly queryVector: Float32Array
	readonly queryText: string
	readonly mwn1Bytes?: Uint8Array | null
	readonly wasmBytes?: Uint8Array | null
	readonly topK?: number
}

/**
 * Options for {@link runCorrectionRuntimeBenchmark}.
 */
export interface RunCorrectionRuntimeBenchmarkOptions {
	readonly fixture: PreparedRuntimeBenchFixture
	readonly warmIterations?: number
	readonly warmupIterations?: number
	readonly warmP95BudgetMs?: number
	readonly workerdMemoryBudgetBytes?: number
}

function summarizeTarget(params: {
	readonly runtime: "node" | "wasm" | "workerd"
	readonly coldMs: number
	readonly warmLatenciesMs: readonly number[]
	readonly memoryBytes: number
	readonly memoryMeasurementKind: "working_set_estimate" | "static_payload_estimate"
	readonly memoryBudgetBytes: number
	readonly latencyBudgetMs: number
	readonly notes?: readonly string[]
}): RuntimeBenchTargetResult {
	const warmP50Ms = median(params.warmLatenciesMs) ?? 0
	const warmP95Ms = percentile(params.warmLatenciesMs, 95) ?? 0

	const warmMeanMs = params.warmLatenciesMs.length
		? params.warmLatenciesMs.reduce((acc, v) => acc + v, 0) / params.warmLatenciesMs.length
		: 0

	const passedLatencyBudget = warmP95Ms < params.latencyBudgetMs
	const passedMemoryBudget = params.memoryBytes < params.memoryBudgetBytes

	return {
		runtime: params.runtime,
		benchmarkScope: "in_memory_kernel",
		measuresRemoteColdFetch: false,
		measuresEndToEndGeocode: false,
		iterations: params.warmLatenciesMs.length,
		coldMs: Number(params.coldMs.toFixed(4)),
		warmP50Ms: Number(warmP50Ms.toFixed(4)),
		warmP95Ms: Number(warmP95Ms.toFixed(4)),
		warmMeanMs: Number(warmMeanMs.toFixed(4)),
		memoryBytes: params.memoryBytes,
		memoryMeasurementKind: params.memoryMeasurementKind,
		memoryBudgetBytes: params.memoryBudgetBytes,
		latencyBudgetMs: params.latencyBudgetMs,
		passedLatencyBudget,
		passedMemoryBudget,
		passed: passedLatencyBudget && passedMemoryBudget,
		notes: params.notes ?? [],
	}
}

/**
 * Builds a synthetic `int8` `RBQ1` index of `recordCount` records for benchmark harnesses.
 */
export async function buildSyntheticBenchIndex(opts: {
	readonly dim: number
	readonly recordCount: number
	readonly bitDepth?: RaBitQBitDepth
	readonly rotationSeed?: string
}): Promise<{
	readonly indexBlob: Uint8Array
	readonly expectedBinding: RaBitQExpectedBinding
	readonly rotation: RaBitQRotation
	readonly rotationSeed: string
	readonly queryVector: Float32Array
}> {
	const bitDepth: RaBitQBitDepth = opts.bitDepth ?? 8
	const rotationSeed = opts.rotationSeed ?? "runtime-bench-index-v1"
	const rotation = await createRaBitQRotation(opts.dim, rotationSeed)
	const recordIDs = new Uint32Array(opts.recordCount)
	const vectors: Float32Array[] = []

	for (let i = 0; i < opts.recordCount; i++) {
		recordIDs[i] = i + 1
		const vec = new Float32Array(opts.dim)
		let normSq = 0

		for (let d = 0; d < opts.dim; d++) {
			const val = Math.sin((i + 1) * 0.31 + (d + 1) * 0.17)

			vec[d] = val
			normSq += val * val
		}

		const inv = normSq > 0 ? 1 / Math.sqrt(normSq) : 1

		for (let d = 0; d < opts.dim; d++) {
			vec[d] = vec[d]! * inv
		}

		vectors.push(vec)
	}

	const encoderVersion = "span-embed-bench-v1"
	const normalizerVersion = "byte-units-v1"
	const sourceSnapshotHash = `bench-${opts.recordCount}-${opts.dim}`

	const indexBlob = buildRaBitQIndex({
		recordIDs,
		vectors,
		rotation,
		bitDepth,
		encoderVersion,
		normalizerVersion,
		sourceSnapshotHash,
	})

	const expectedBinding: RaBitQExpectedBinding = {
		encoderVersion,
		normalizerVersion,
		rotationSeedHash: rotation.seedHash,
		bitDepth,
		sourceSnapshotHash,
		dim: opts.dim,
	}

	return {
		indexBlob,
		expectedBinding,
		rotation,
		rotationSeed,
		queryVector: vectors[0]!,
	}
}

/**
 * Benchmarks `RBQ1` `int8` index search and GBDT candidate ranking directly in Node.
 */
export function runNodeRuntimeBench(opts: RunCorrectionRuntimeBenchmarkOptions): RuntimeBenchTargetResult {
	const { fixture } = opts
	const warmIterations = opts.warmIterations ?? DEFAULT_RUNTIME_BENCH_WARM_ITERATIONS
	const warmupIterations = opts.warmupIterations ?? DEFAULT_RUNTIME_BENCH_WARMUP_ITERATIONS
	const latencyBudgetMs = opts.warmP95BudgetMs ?? RUNTIME_BENCH_WARM_P95_BUDGET_MS
	const memoryBudgetBytes = opts.workerdMemoryBudgetBytes ?? RUNTIME_BENCH_WORKERD_MEMORY_BUDGET_BYTES
	const topK = fixture.topK ?? 8

	const tCold = performance.now()
	const opened = openRaBitQIndex(fixture.indexBlob, fixture.expectedBinding, fixture.rotation)
	const coldHits = opened.search(fixture.queryVector, topK)

	rankCandidatesWithGBDT(fixture.rankerArtifact, fixture.queryContext, fixture.candidates)
	const coldMs = performance.now() - tCold

	for (let i = 0; i < warmupIterations; i++) {
		opened.search(fixture.queryVector, topK)
		rankCandidatesWithGBDT(fixture.rankerArtifact, fixture.queryContext, fixture.candidates)
	}

	const warmLatenciesMs: number[] = []

	for (let i = 0; i < warmIterations; i++) {
		const t0 = performance.now()

		opened.search(fixture.queryVector, topK)
		rankCandidatesWithGBDT(fixture.rankerArtifact, fixture.queryContext, fixture.candidates)
		warmLatenciesMs.push(performance.now() - t0)
	}

	const sidecarBytesLen = fixture.sidecarBytes?.byteLength ?? 0

	const workingSetBytes =
		fixture.indexBlob.byteLength + sidecarBytesLen + Buffer.byteLength(stringifyJSON(fixture.rankerArtifact), "utf8")

	return summarizeTarget({
		runtime: "node",
		coldMs,
		warmLatenciesMs,
		memoryBytes: workingSetBytes,
		memoryMeasurementKind: "working_set_estimate",
		memoryBudgetBytes,
		latencyBudgetMs,
		notes: [
			`topK=${coldHits.length}`,
			`sidecarBytes=${sidecarBytesLen}`,
			`processRSSBytes=${process.memoryUsage.rss()}`,
			"in-memory RBQ1 + GBDT kernel only (excludes remote fetch and end-to-end geocode)",
		],
	})
}

/**
 * Benchmarks `WebNeuralWASMRunner` (`span-embed.mwn1` on `neural-infer-simd.wasm`),
 * `RBQ1` index search, and GBDT candidate ranking in the WASM kernel.
 */
export async function runWASMRuntimeBench(
	opts: RunCorrectionRuntimeBenchmarkOptions
): Promise<RuntimeBenchTargetResult> {
	const { fixture } = opts
	const warmIterations = opts.warmIterations ?? DEFAULT_RUNTIME_BENCH_WARM_ITERATIONS
	const warmupIterations = opts.warmupIterations ?? DEFAULT_RUNTIME_BENCH_WARMUP_ITERATIONS
	const latencyBudgetMs = opts.warmP95BudgetMs ?? RUNTIME_BENCH_WARM_P95_BUDGET_MS
	const memoryBudgetBytes = opts.workerdMemoryBudgetBytes ?? RUNTIME_BENCH_WORKERD_MEMORY_BUDGET_BYTES
	const topK = fixture.topK ?? 8

	if (!fixture.mwn1Bytes) {
		const nodeOnly = runNodeRuntimeBench(opts)

		return {
			...nodeOnly,
			runtime: "wasm",
			notes: [...nodeOnly.notes, "span-embed.mwn1 omitted; measured RBQ1 + GBDT kernel only"],
		}
	}

	const wasmBytes =
		fixture.wasmBytes ??
		new Uint8Array(await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm")))

	const parsed = readMWN1(fixture.mwn1Bytes)
	const byteWindow = parsed.config.byteWindow
	const units = segmentByteUnits(fixture.queryText)
	const opened = openRaBitQIndex(fixture.indexBlob, fixture.expectedBinding, fixture.rotation)

	const tCold = performance.now()
	const runner = await WebNeuralWASMRunner.fromBytes(fixture.mwn1Bytes, { wasmBytes })

	try {
		const coldVec = await runner.embedByteStem(units, byteWindow)
		const searchVec = coldVec.length === fixture.expectedBinding.dim ? coldVec : fixture.queryVector

		opened.search(searchVec, topK)
		rankCandidatesWithGBDT(fixture.rankerArtifact, fixture.queryContext, fixture.candidates)
		const coldMs = performance.now() - tCold

		for (let i = 0; i < warmupIterations; i++) {
			const v = await runner.embedByteStem(units, byteWindow)

			opened.search(v.length === fixture.expectedBinding.dim ? v : fixture.queryVector, topK)
			rankCandidatesWithGBDT(fixture.rankerArtifact, fixture.queryContext, fixture.candidates)
		}

		const warmLatenciesMs: number[] = []

		for (let i = 0; i < warmIterations; i++) {
			const t0 = performance.now()
			const v = await runner.embedByteStem(units, byteWindow)

			opened.search(v.length === fixture.expectedBinding.dim ? v : fixture.queryVector, topK)
			rankCandidatesWithGBDT(fixture.rankerArtifact, fixture.queryContext, fixture.candidates)
			warmLatenciesMs.push(performance.now() - t0)
		}

		const sidecarBytesLen = fixture.sidecarBytes?.byteLength ?? 0

		const artifactFootprintBytes =
			fixture.mwn1Bytes.byteLength +
			wasmBytes.byteLength +
			fixture.indexBlob.byteLength +
			sidecarBytesLen +
			Buffer.byteLength(stringifyJSON(fixture.rankerArtifact), "utf8")

		return summarizeTarget({
			runtime: "wasm",
			coldMs,
			warmLatenciesMs,
			memoryBytes: artifactFootprintBytes,
			memoryMeasurementKind: "working_set_estimate",
			memoryBudgetBytes,
			latencyBudgetMs,
			notes: [
				`mwn1Bytes=${fixture.mwn1Bytes.byteLength}`,
				`wasmBytes=${wasmBytes.byteLength}`,
				`indexBytes=${fixture.indexBlob.byteLength}`,
				`sidecarBytes=${sidecarBytesLen}`,
				"in-memory WASM embed + RBQ1 + GBDT kernel only (excludes remote fetch and end-to-end geocode)",
			],
		})
	} finally {
		await runner.release()
	}
}

/**
 * Bundles `@mailwoman/neural/rabitq` and `@mailwoman/resolver/ranking/learned-ranker` for `workerd`
 * and benchmarks cold and warm isolate requests inside a live Miniflare `workerd` runtime.
 */
export async function runWorkerdRuntimeBench(
	opts: RunCorrectionRuntimeBenchmarkOptions
): Promise<{ readonly result: RuntimeBenchTargetResult; readonly bundleBytes: number }> {
	const { fixture } = opts
	const warmIterations = opts.warmIterations ?? DEFAULT_RUNTIME_BENCH_WARM_ITERATIONS
	const warmupIterations = opts.warmupIterations ?? DEFAULT_RUNTIME_BENCH_WARMUP_ITERATIONS
	const latencyBudgetMs = opts.warmP95BudgetMs ?? RUNTIME_BENCH_WARM_P95_BUDGET_MS
	const memoryBudgetBytes = opts.workerdMemoryBudgetBytes ?? RUNTIME_BENCH_WORKERD_MEMORY_BUDGET_BYTES
	const topK = fixture.topK ?? 8

	const workerSource = `
import { createRaBitQRotation, openRaBitQIndex } from "@mailwoman/neural/rabitq"
import { rankCandidatesWithGBDT, validateLearnedRankerArtifact } from "@mailwoman/resolver/ranking/learned-ranker"

let cached = null

async function ensureLoaded(env) {
	if (cached) return cached
	const artifact = validateLearnedRankerArtifact(JSON.parse(env.RANKER_JSON))
	const queryContext = JSON.parse(env.QUERY_CTX_JSON)
	const candidates = JSON.parse(env.CANDIDATES_JSON)
	const expectedBinding = JSON.parse(env.EXPECTED_BINDING_JSON)
	const queryVector = new Float32Array(JSON.parse(env.QUERY_VECTOR_JSON))
	const indexBin = atob(env.INDEX_BASE64)
	const indexBytes = new Uint8Array(indexBin.length)
	for (let i = 0; i < indexBin.length; i++) indexBytes[i] = indexBin.charCodeAt(i)
	const rotation = await createRaBitQRotation(expectedBinding.dim, env.ROTATION_SEED)
	const index = openRaBitQIndex(indexBytes, expectedBinding, rotation)
	const topK = Number(env.TOP_K) || 8
	cached = { artifact, queryContext, candidates, index, queryVector, topK, indexBytesLength: indexBytes.byteLength }
	return cached
}

export default {
	async fetch(_request, env) {
		const t0 = performance.now()
		const state = await ensureLoaded(env)
		const hits = state.index.search(state.queryVector, state.topK)
		const ranked = rankCandidatesWithGBDT(state.artifact, state.queryContext, state.candidates)
		const elapsedMs = performance.now() - t0
		return Response.json({
			elapsedMs,
			action: ranked.action,
			hitsCount: hits.length,
			indexBytesLength: state.indexBytesLength,
		})
	},
}
`

	const bundled = await build({
		stdin: {
			contents: workerSource,
			resolveDir: repoRootPath().toString(),
			sourcefile: "workerd-correction-bench-worker.ts",
			loader: "ts",
		},
		bundle: true,
		format: "esm",
		platform: "browser",
		conditions: ["workerd", "worker", "browser"],
		write: false,
		logLevel: "silent",
	})

	if (bundled.errors.length || !bundled.outputFiles.length) {
		throw new Error(`esbuild failed for workerd benchmark bundle: ${bundled.errors.map((e) => e.text).join("; ")}`)
	}

	const scriptText = bundled.outputFiles[0]!.text
	const bundleBytes = bundled.outputFiles[0]!.contents.byteLength
	const rankerJSON = stringifyJSON(fixture.rankerArtifact)
	const indexBase64 = Buffer.from(fixture.indexBlob).toString("base64")

	const mf = new Miniflare(
		convertV4MiniflareOptions({
			modules: [{ type: "ESModule", path: "worker.mjs", contents: scriptText }],
			compatibilityDate: "2026-01-01",
			bindings: {
				RANKER_JSON: rankerJSON,
				QUERY_CTX_JSON: stringifyJSON(fixture.queryContext),
				CANDIDATES_JSON: stringifyJSON(fixture.candidates),
				EXPECTED_BINDING_JSON: stringifyJSON(fixture.expectedBinding),
				QUERY_VECTOR_JSON: stringifyJSON(Array.from(fixture.queryVector)),
				INDEX_BASE64: indexBase64,
				ROTATION_SEED: fixture.rotationSeed,
				TOP_K: String(topK),
			},
		})
	)

	try {
		const tCold = performance.now()
		const coldRes = await mf.dispatchFetch("http://bench.local/run")

		if (!coldRes.ok) {
			throw new Error(`workerd benchmark cold request failed: HTTP ${coldRes.status}`)
		}

		await coldRes.json()
		const coldMs = performance.now() - tCold

		for (let i = 0; i < warmupIterations; i++) {
			const res = await mf.dispatchFetch("http://bench.local/run")

			await res.json()
		}

		const warmLatenciesMs: number[] = []

		for (let i = 0; i < warmIterations; i++) {
			const t0 = performance.now()
			const res = await mf.dispatchFetch("http://bench.local/run")

			if (!res.ok) {
				throw new Error(`workerd benchmark warm request ${i} failed: HTTP ${res.status}`)
			}

			await res.json()
			warmLatenciesMs.push(performance.now() - t0)
		}

		const sidecarBytesLen = fixture.sidecarBytes?.byteLength ?? 0

		// Estimate static isolate payload (bundled worker + ranker JSON + binary index + decoded base64 + sidecar).
		const isolatePayloadBytes =
			bundleBytes + Buffer.byteLength(rankerJSON, "utf8") + fixture.indexBlob.byteLength * 2 + sidecarBytesLen

		return {
			bundleBytes,
			result: summarizeTarget({
				runtime: "workerd",
				coldMs,
				warmLatenciesMs,
				memoryBytes: isolatePayloadBytes,
				memoryMeasurementKind: "static_payload_estimate",
				memoryBudgetBytes,
				latencyBudgetMs,
				notes: [
					`bundleBytes=${bundleBytes}`,
					`indexBytes=${fixture.indexBlob.byteLength}`,
					`sidecarBytes=${sidecarBytesLen}`,
					"in-memory base64 workerd kernel only (excludes cold R2/HTTP fetch, isolate peak heap, and end-to-end geocode)",
				],
			}),
		}
	} finally {
		await mf.dispose()
	}
}

/**
 * Runs Node, WASM, and `workerd` (Miniflare) benchmarks side by side and evaluates all budgets.
 */
export async function runCorrectionRuntimeBenchmark(
	opts: RunCorrectionRuntimeBenchmarkOptions
): Promise<RuntimeBenchReport> {
	const warmP95BudgetMs = opts.warmP95BudgetMs ?? RUNTIME_BENCH_WARM_P95_BUDGET_MS
	const workerdMemoryBudgetBytes = opts.workerdMemoryBudgetBytes ?? RUNTIME_BENCH_WORKERD_MEMORY_BUDGET_BYTES

	const node = runNodeRuntimeBench(opts)
	const wasm = await runWASMRuntimeBench(opts)
	const { result: workerd, bundleBytes: workerdBundleBytes } = await runWorkerdRuntimeBench(opts)

	return {
		createdAt: isoSecondsUTC(),
		benchmarkScope: "in_memory_kernel",
		measuresRemoteColdFetch: false,
		measuresEndToEndGeocode: false,
		scopeDescription:
			"In-memory RBQ1 + GBDT kernel microbenchmark (base64 binding in workerd); excludes cold remote R2/HTTP fetch latency and full end-to-end geocode warmP95Ms measured by checkpoint3.run.ts.",
		indexRecordCount: openRaBitQIndex(opts.fixture.indexBlob, opts.fixture.expectedBinding, opts.fixture.rotation)
			.header.recordCount,
		indexByteLength: opts.fixture.indexBlob.byteLength,
		sidecarByteLength: opts.fixture.sidecarBytes?.byteLength ?? 0,
		indexBitDepth: opts.fixture.expectedBinding.bitDepth,
		workerdBundleBytes,
		budgets: {
			warmP95Ms: warmP95BudgetMs,
			workerdMemoryBytes: workerdMemoryBudgetBytes,
		},
		node,
		wasm,
		workerd,
		allPassed: node.passed && wasm.passed && workerd.passed,
	}
}
