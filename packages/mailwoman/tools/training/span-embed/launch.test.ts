// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalFile, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { mulberry32 } from "@mailwoman/core/math/random"
import { workspacePath } from "@mailwoman/core/paths"
import { isProcessError, runFile } from "@mailwoman/core/scripting/process"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { readMWN1 } from "@mailwoman/neural/mwn1/corruption"
import { MWN1Flag } from "@mailwoman/neural/mwn1/format"
import { resolvePath } from "path-ts"
import { describe, expect, test } from "vitest"

import type { ModalBoundary, TrainingSandboxSpec } from "#tools/training/launch/boundary"
import { TrainerLicense } from "#tools/training/launch/image"
import { TrainingAuthorizationError } from "#tools/training/launch/launch"
import {
	DEFAULT_SPAN_EMBED_MAX_COST_USD,
	defaultSpanEmbedConfig,
	estimateSpanEmbedCostUSD,
	fetchAndPackSpanEmbedRun,
	SPAN_EMBED_SUPERVISOR_SCRIPT,
	SpanEmbedBudgetExceededError,
	type SpanEmbedLaunchDependencies,
	type SpanEmbedLaunchRecord,
	startSpanEmbedLaunch,
} from "#tools/training/span-embed/launch"

function encodeTinyEmbedSafetensors(): { configText: string; stBytes: Uint8Array } {
	const rand = mulberry32(99)
	const fill = (n: number) => Float32Array.from({ length: n }, () => (rand() - 0.5) * 0.2)
	const ones = (n: number) => new Float32Array(n).fill(1)
	const zeros = (n: number) => new Float32Array(n)
	const h = 16
	const inter = 32

	const entries: Array<{ name: string; shape: number[]; data: Float32Array }> = [
		{ name: "byte_stem.byte_embeddings.weight", shape: [257, 8], data: fill(257 * 8) },
		{ name: "byte_stem.convs.0.weight", shape: [8, 8, 1], data: fill(64) },
		{ name: "byte_stem.convs.0.bias", shape: [8], data: zeros(8) },
		{ name: "byte_stem.convs.1.weight", shape: [8, 8, 3], data: fill(192) },
		{ name: "byte_stem.convs.1.bias", shape: [8], data: zeros(8) },
		{ name: "byte_stem.proj.weight", shape: [h, 16], data: fill(h * 16) },
		{ name: "byte_stem.proj.bias", shape: [h], data: zeros(h) },
		{ name: "input_ln.weight", shape: [h], data: ones(h) },
		{ name: "input_ln.bias", shape: [h], data: zeros(h) },
		{ name: "blocks.0.ln1.weight", shape: [h], data: ones(h) },
		{ name: "blocks.0.ln1.bias", shape: [h], data: zeros(h) },
		{ name: "blocks.0.attn.in_proj_weight", shape: [3 * h, h], data: fill(3 * h * h) },
		{ name: "blocks.0.attn.in_proj_bias", shape: [3 * h], data: zeros(3 * h) },
		{ name: "blocks.0.attn.rel_pos_bias.weight", shape: [9, 2], data: fill(18) },
		{ name: "blocks.0.attn.out_proj.weight", shape: [h, h], data: fill(h * h) },
		{ name: "blocks.0.attn.out_proj.bias", shape: [h], data: zeros(h) },
		{ name: "blocks.0.ln2.weight", shape: [h], data: ones(h) },
		{ name: "blocks.0.ln2.bias", shape: [h], data: zeros(h) },
		{ name: "blocks.0.ff.0.weight", shape: [inter, h], data: fill(inter * h) },
		{ name: "blocks.0.ff.0.bias", shape: [inter], data: zeros(inter) },
		{ name: "blocks.0.ff.3.weight", shape: [h, inter], data: fill(h * inter) },
		{ name: "blocks.0.ff.3.bias", shape: [h], data: zeros(h) },
		{ name: "final_ln.weight", shape: [h], data: ones(h) },
		{ name: "final_ln.bias", shape: [h], data: zeros(h) },
		{ name: "embedding_proj.weight", shape: [8, h], data: fill(8 * h) },
		{ name: "embedding_proj.bias", shape: [8], data: zeros(8) },
	]

	const header: Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] }> = {}
	let offset = 0

	for (const e of entries) {
		header[e.name] = { dtype: "F32", shape: e.shape, data_offsets: [offset, offset + e.data.byteLength] }
		offset += e.data.byteLength
	}

	const headerBytes = new TextEncoder().encode(stringifyJSON(header))
	const out = new Uint8Array(8 + headerBytes.byteLength + offset)

	new DataView(out.buffer).setBigUint64(0, BigInt(headerBytes.byteLength), true)
	out.set(headerBytes, 8)

	let cursor = 8 + headerBytes.byteLength

	for (const e of entries) {
		out.set(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength), cursor)
		cursor += e.data.byteLength
	}

	const configText = stringifyJSON({
		hidden_size: h,
		num_hidden_layers: 1,
		num_attention_heads: 2,
		intermediate_size: inter,
		max_position_embeddings: 32,
		byte_window: 16,
		byte_kernel_sizes: [1, 3],
		use_rel_pos_bias: true,
		rel_pos_max_dist: 4,
		num_labels: 0,
		use_embedding_head: true,
		embedding_dim: 8,
		embedding_l2_norm: true,
	})

	return { configText, stBytes: out }
}

function createStubDeps(
	records: Map<string, SpanEmbedLaunchRecord>,
	startedSpecs: TrainingSandboxSpec[]
): SpanEmbedLaunchDependencies {
	const boundary: ModalBoundary = {
		ensureTrainerImage: async (b) => `img-${b.name}`,
		start: async (spec) => {
			startedSpecs.push(spec)

			return { id: "sb-test-1", tags: spec.tags, exitCode: null }
		},
		list: async () => [],
		get: async (id) => ({ id, tags: {}, exitCode: 0 }),
		logs: async () => "",
		terminate: async () => {},
		runToCompletion: async () => ({ exitCode: 0, output: "" }),
		fetchDirectory: async (_remoteDir, localDir) => {
			const { configText, stBytes } = encodeTinyEmbedSafetensors()

			await writeLocalTextFile(configText, resolvePath(localDir, "final", "config.json"))
			await writeLocalFile(stBytes, resolvePath(localDir, "final", "model.safetensors"))

			return ["final/config.json", "final/model.safetensors"]
		},
	}

	return {
		boundary,
		imageBuild: async (variant, license) => ({
			name: `mailwoman-trainer-${license}-${variant}-test`,
			baseImage: "debian:bookworm-slim",
			baseCommands: [],
			buildScript: "",
			bundle: new Uint8Array(),
		}),
		checkLocalGrant: async () => null,
		readRecord: async (k) => records.get(k) ?? null,
		writeRecord: async (r) => {
			records.set(r.runKey, r)
		},
		log: () => {},
	}
}

describe("span-embed Modal launcher", () => {
	test("enforces commercial secret requirements, from-scratch guard, and --max-cost-usd ceiling", async () => {
		const records = new Map<string, SpanEmbedLaunchRecord>()
		const started: TrainingSandboxSpec[] = []
		const deps = createStubDeps(records, started)

		const cfg = defaultSpanEmbedConfig({
			pairsPath: "/mnt/data/span-embed/pairs.jsonl",
			outputDir: "/mnt/data/span-embed/run-1",
			maxSteps: 20_000,
		})

		// Commercial without secrets refuses before Modal calls.
		await expect(
			startSpanEmbedLaunch(
				cfg,
				{
					device: "A100-40GB",
					mount: "/mnt/data",
					threads: 4,
					timeoutSeconds: 14_400,
					maxCostUSD: DEFAULT_SPAN_EMBED_MAX_COST_USD,
					dryRun: true,
					license: TrainerLicense.Commercial,
				},
				deps
			)
		).rejects.toThrow(TrainingAuthorizationError)

		// Budget ceiling refusal.
		const est = estimateSpanEmbedCostUSD({ device: "A100-40GB", maxSteps: 20_000 })
		expect(est.estimatedCostUSD).toBeGreaterThan(0)
		expect(est.estimatedCostUSD).toBeLessThan(DEFAULT_SPAN_EMBED_MAX_COST_USD)

		await expect(
			startSpanEmbedLaunch(
				cfg,
				{
					device: "A100-40GB",
					mount: "/mnt/data",
					threads: 4,
					timeoutSeconds: 14_400,
					maxCostUSD: 0.5,
					dryRun: true,
					license: TrainerLicense.Commercial,
					trainingSecret: "mailwoman-training-grant",
					provenanceSecret: "mailwoman-provenance",
				},
				deps
			)
		).rejects.toThrow(SpanEmbedBudgetExceededError)

		// init_from is forbidden for zero-ODbL from-scratch span-embed.
		await expect(
			startSpanEmbedLaunch(
				{ ...cfg, train: { ...cfg.train, init_from: "/mnt/data/model-v13" } },
				{
					device: "A100-40GB",
					mount: "/mnt/data",
					threads: 4,
					timeoutSeconds: 14_400,
					maxCostUSD: 15,
					dryRun: true,
					license: TrainerLicense.OpenSource,
				},
				deps
			)
		).rejects.toThrow(/from scratch/)

		expect(started).toHaveLength(0)
	})

	test("dry-run makes zero Modal starts; start + fetch packs encoder-only span-embed.mwn1", async () => {
		const records = new Map<string, SpanEmbedLaunchRecord>()
		const started: TrainingSandboxSpec[] = []
		const deps = createStubDeps(records, started)

		const cfg = defaultSpanEmbedConfig({
			pairsPath: "/mnt/data/span-embed/pairs.jsonl",
			outputDir: "/mnt/data/span-embed/run-2",
			maxSteps: 10_000,
		})

		const dry = await startSpanEmbedLaunch(
			cfg,
			{
				device: "A100-40GB",
				mount: "/mnt/data",
				threads: 4,
				timeoutSeconds: 14_400,
				maxCostUSD: 15,
				dryRun: true,
				license: TrainerLicense.Commercial,
				trainingSecret: "mailwoman-training-grant",
				provenanceSecret: "mailwoman-provenance",
			},
			deps
		)

		expect(dry.imageID).toMatch(/^dry-run:/)
		expect(started).toHaveLength(0)

		const live = await startSpanEmbedLaunch(
			cfg,
			{
				device: "A100-40GB",
				mount: "/mnt/data",
				threads: 4,
				timeoutSeconds: 14_400,
				maxCostUSD: 15,
				dryRun: false,
				license: TrainerLicense.Commercial,
				trainingSecret: "mailwoman-training-grant",
				provenanceSecret: "mailwoman-provenance",
			},
			deps
		)

		expect(live.sandboxes).toEqual(["sb-test-1"])
		expect(started).toHaveLength(1)
		expect(started[0]!.secretNames).toEqual(["mailwoman-training-grant", "mailwoman-provenance"])
		expect(started[0]!.command[2]).toBe(SPAN_EMBED_SUPERVISOR_SCRIPT)

		await using scratch = await temporaryDirectory("span-embed-fetch-")
		const artifact = await fetchAndPackSpanEmbedRun(live.runKey, scratch.path("out"), deps)

		expect(artifact.byteLength).toBeGreaterThan(0)
		expect(artifact.sha256).toMatch(/^[0-9a-f]{64}$/)

		const mwn1Bytes = await import("@mailwoman/core/fs/readers").then((m) => m.readLocalBuffer(artifact.mwn1Path))
		const parsed = readMWN1(mwn1Bytes)

		expect(parsed.config.numLabels).toBe(0)
		expect(parsed.config.embeddingDim).toBe(8)
		expect(parsed.config.flags & MWN1Flag.EmbeddingHead).toBe(MWN1Flag.EmbeddingHead)
		expect(parsed.config.flags & MWN1Flag.EmbeddingL2Norm).toBe(MWN1Flag.EmbeddingL2Norm)
	})

	test("launch.run.ts parses integer CLI flags in (name, value) order", async () => {
		await using scratch = await temporaryDirectory("span-embed-launch-cli-")
		const configPath = scratch.path("config.json").toString()
		const dataRoot = scratch.path("data-root").toString()
		const script = workspacePath("mailwoman", "tools", "training", "span-embed", "launch.run.ts").toString()

		const cfg = defaultSpanEmbedConfig({
			pairsPath: "/mnt/data/span-embed/pairs.jsonl",
			outputDir: "/mnt/data/span-embed/cli-test",
			maxSteps: 1000,
		})

		await writeLocalJSONFile(cfg, configPath)

		const env = {
			MAILWOMAN_DATA_ROOT: dataRoot,
			PATH: "/usr/bin:/bin",
		}

		const { stdout } = await runFile(
			process.execPath,
			[
				script,
				"start",
				"--config",
				configPath,
				"--open-source",
				"--dry-run",
				"--threads",
				"2",
				"--timeout-seconds",
				"3600",
			],
			{ env }
		)

		expect(stdout).toContain("run key:")

		const badError = await runFile(
			process.execPath,
			[script, "start", "--config", configPath, "--open-source", "--dry-run", "--threads", "nope"],
			{ env }
		).then(
			() => null,
			(error: unknown) => error
		)

		expect(isProcessError(badError)).toBe(true)
		expect(isProcessError(badError) ? badError.stderr : "").toContain("--threads must be an integer, got nope")
	})
})
