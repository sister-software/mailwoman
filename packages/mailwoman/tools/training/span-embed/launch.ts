// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Modal A100-40GB `--commercial` / `--open-source` launcher and artifact packer for `trainer train-embed`.
 *
 * Reuses `ModalBoundary`, `TrainerImageBuild`, and commercial grant checks from `launch/`.
 * Enforces from-scratch zero-ODbL validation, `--max-cost-usd`, `--dry-run`, and `MWN1` packing.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalBuffer, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { writeLocalFile } from "@mailwoman/core/fs/writers"
import { prettyJSON } from "@mailwoman/core/values/json"
import { isPresent } from "@mailwoman/core/values/objects"
import type { EntitlementAdmission } from "@mailwoman/license/product/entitlement"
import { isMWN1Bytes } from "@mailwoman/neural/mwn1/format"
import { convertSafetensorsToMWN1 } from "@mailwoman/neural/tools/mwn1/safetensors"
import { resolvePath, type PathBuilderLike } from "path-ts"

import type { ModalBoundary, SandboxResources, SandboxState, TrainerImageBuild } from "#tools/training/launch/boundary"
import { TrainerLicense } from "#tools/training/launch/image"
import { DuplicateLaunchError, runKeyOf, TrainingAuthorizationError } from "#tools/training/launch/launch"
import { SUPERVISOR_REFUSED_EXIT } from "#tools/training/launch/supervisor"
import type { SpanEmbedPairsManifest } from "#tools/training/span-embed/pairs"

/**
 * Default budget ceiling in USD for one `span-embed` Modal training launch.
 */
export const DEFAULT_SPAN_EMBED_MAX_COST_USD = 15

/**
 * Modal sandbox tag identifying a `span-embed` training run.
 */
export const SPAN_EMBED_RUN_TAG = "mailwoman-span-embed-run"

/**
 * Container staging directory where launch config files are written before training starts.
 */
export const SPAN_EMBED_INPUTS_DIR = "/tmp/mailwoman-span-embed-inputs"

/**
 * Hourly Modal compute rates documented in `packages/mailwoman/tools/training/AGENTS.md`
 * (GPU rate + 4 requested CPUs at `$0.142/CPU-hr` + 16 GiB RAM at `$0.024/GiB-hr`).
 */
const CPU_MEM_HOURLY_USD = 4 * 0.142 + 16 * 0.024

const GPU_HOURLY_USD: Readonly<Record<string, number>> = {
	"A100-40GB": 2.1,
	A100: 2.1,
	"A100-80GB": 2.5,
	H100: 3.95,
	A10: 1.1,
	L4: 0.8,
	cpu: 0,
}

/**
 * Conservative observed/bounded throughput in steps/s for ~6M-param `span-embed` bi-encoder training.
 */
const DEFAULT_STEPS_PER_SECOND: Readonly<Record<string, number>> = {
	"A100-40GB": 12,
	A100: 12,
	"A100-80GB": 12,
	H100: 18,
	A10: 7,
	L4: 5,
	cpu: 0.5,
}

/**
 * Raised when a `span-embed` launch's estimated Modal compute cost exceeds `--max-cost-usd`.
 */
export class SpanEmbedBudgetExceededError extends Error {
	readonly estimatedCostUSD: number
	readonly maxCostUSD: number

	constructor(estimatedCostUSD: number, maxCostUSD: number, device: string) {
		super(
			`estimated Modal cost $${estimatedCostUSD.toFixed(2)} on ${device} exceeds --max-cost-usd=$${maxCostUSD.toFixed(2)}; ` +
				"reduce max_steps or raise --max-cost-usd explicitly"
		)

		this.name = "SpanEmbedBudgetExceededError"
		this.estimatedCostUSD = estimatedCostUSD
		this.maxCostUSD = maxCostUSD
	}
}

/**
 * JSON configuration accepted by `trainer train-embed <config.json>`.
 */
export interface SpanEmbedRunConfigJSON {
	readonly model: {
		readonly hidden_size: number
		readonly num_hidden_layers: number
		readonly num_attention_heads: number
		readonly intermediate_size: number
		readonly max_position_embeddings: number
		readonly hidden_dropout_prob: number
		readonly byte_embed_dim: number
		readonly byte_kernel_sizes: readonly number[]
		readonly byte_window: number
		readonly use_rel_pos_bias: boolean
		readonly rel_pos_max_dist: number
		readonly embedding_dim: number
		readonly embedding_l2_norm: boolean
		readonly matryoshka_dims: readonly number[]
	}
	readonly data: {
		readonly pairs_path: string
		readonly manifest_path?: string | null
		readonly max_seq_len: number
		readonly max_hard_negatives: number
	}
	readonly train: {
		readonly output_dir: string
		readonly max_steps: number
		readonly batch_size: number
		readonly learning_rate: number
		readonly warmup_steps: number
		readonly weight_decay: number
		readonly temperature: number
		readonly max_grad_norm: number
		readonly seed: number
		readonly save_every_steps: number
		readonly log_every_steps: number
		readonly bf16: boolean
		readonly init_from?: string | null
	}
}

/**
 * Default ~6M-parameter from-scratch `span-embed` training config template.
 */
export function defaultSpanEmbedConfig(opts: {
	readonly pairsPath: string
	readonly manifestPath?: string
	readonly outputDir: string
	readonly maxSteps?: number
	readonly batchSize?: number
	readonly bf16?: boolean
}): SpanEmbedRunConfigJSON {
	return {
		model: {
			hidden_size: 256,
			num_hidden_layers: 6,
			num_attention_heads: 4,
			intermediate_size: 1024,
			max_position_embeddings: 128,
			hidden_dropout_prob: 0.1,
			byte_embed_dim: 64,
			byte_kernel_sizes: [1, 3, 5],
			byte_window: 32,
			use_rel_pos_bias: true,
			rel_pos_max_dist: 32,
			embedding_dim: 128,
			embedding_l2_norm: true,
			matryoshka_dims: [64, 128],
		},
		data: {
			pairs_path: opts.pairsPath,
			...(opts.manifestPath ? { manifest_path: opts.manifestPath } : {}),
			max_seq_len: 64,
			max_hard_negatives: 4,
		},
		train: {
			output_dir: opts.outputDir,
			max_steps: opts.maxSteps ?? 20_000,
			batch_size: opts.batchSize ?? 128,
			learning_rate: 3e-4,
			warmup_steps: 1000,
			weight_decay: 0.01,
			temperature: 0.05,
			max_grad_norm: 1,
			seed: 42,
			save_every_steps: 2000,
			log_every_steps: 50,
			bf16: opts.bf16 ?? true,
		},
	}
}

/**
 * Estimated Modal compute time and dollar spend for one `span-embed` run.
 */
export interface SpanEmbedCostEstimate {
	readonly device: string
	readonly maxSteps: number
	readonly stepsPerSecond: number
	readonly hourlyRateUSD: number
	readonly estimatedSeconds: number
	readonly estimatedCostUSD: number
}

/**
 * Estimates wall-clock seconds and Modal USD cost (including 15% step headroom + 10 min startup/save).
 */
export function estimateSpanEmbedCostUSD(opts: {
	readonly device: string
	readonly maxSteps: number
	readonly stepsPerSecond?: number
}): SpanEmbedCostEstimate {
	const gpuHourly = GPU_HOURLY_USD[opts.device]

	if (gpuHourly == null) {
		throw new Error(`unknown Modal device ${opts.device}; supported devices: ${Object.keys(GPU_HOURLY_USD).join(", ")}`)
	}

	const stepsPerSecond = opts.stepsPerSecond ?? DEFAULT_STEPS_PER_SECOND[opts.device]!
	const hourlyRateUSD = gpuHourly + CPU_MEM_HOURLY_USD
	const startupSeconds = 600
	const trainSeconds = Math.ceil((opts.maxSteps / stepsPerSecond) * 1.15)
	const estimatedSeconds = trainSeconds + startupSeconds
	const estimatedCostUSD = (estimatedSeconds / 3600) * hourlyRateUSD

	return {
		device: opts.device,
		maxSteps: opts.maxSteps,
		stepsPerSecond,
		hourlyRateUSD,
		estimatedSeconds,
		estimatedCostUSD,
	}
}

/**
 * Bash supervisor executed inside the Modal sandbox for `trainer train-embed`.
 */
export const SPAN_EMBED_SUPERVISOR_SCRIPT = [
	"set -euo pipefail",
	'WAIT_S="${MW_INPUTS_WAIT_SECONDS:-300}"',
	"for ((i=0; i<WAIT_S; i++)); do",
	'  [ -f "$MW_INPUTS_DIR/ready" ] && break',
	"  sleep 1",
	"done",
	'if [ ! -f "$MW_INPUTS_DIR/ready" ]; then',
	'  echo "timed out waiting for launch inputs in $MW_INPUTS_DIR" >&2',
	`  exit ${SUPERVISOR_REFUSED_EXIT}`,
	"fi",
	'mkdir -p "$(dirname "$MW_CONFIG_PATH")"',
	'cp "$MW_INPUTS_DIR/config.json" "$MW_CONFIG_PATH"',
	'trainer device --device "$MW_EXPECT_DEVICE"',
	'if [ "${MW_LICENSE_BRANCH:-open-source}" = "commercial" ]; then',
	"  trainer authorize",
	"fi",
	'trainer train-embed "$MW_CONFIG_PATH" --device "$MW_EXPECT_DEVICE" --threads "$MW_THREADS" | while IFS= read -r line; do',
	'  printf "%s\\n" "$line"',
	'  case "$line" in',
	'    "[save] checkpoint"*) sync "$MW_VOLUME" || true ;;',
	"  esac",
	"done",
	'sync "$MW_VOLUME" || true',
].join("\n")

/**
 * Host record saved for every launched `span-embed` run.
 */
export interface SpanEmbedLaunchRecord {
	readonly runKey: string
	readonly device: string
	readonly license: TrainerLicense
	readonly trainingSecret: string | null
	readonly provenanceSecret: string | null
	readonly imageID: string
	readonly outputDir: string
	readonly configSHA256: string
	readonly estimatedCostUSD: number
	readonly maxCostUSD: number
	readonly resources: SandboxResources
	readonly sandboxes: readonly string[]
}

/**
 * Options controlling one `span-embed` Modal launch.
 */
export interface SpanEmbedLaunchOptions {
	readonly device: string
	readonly mount: string
	readonly threads: number
	readonly timeoutSeconds: number
	readonly maxCostUSD: number
	readonly dryRun: boolean
	readonly license: TrainerLicense
	readonly trainingSecret?: string
	readonly provenanceSecret?: string
	readonly pairsManifest?: SpanEmbedPairsManifest | null
}

/**
 * External dependencies injected into {@linkcode startSpanEmbedLaunch} for deterministic testing.
 */
export interface SpanEmbedLaunchDependencies {
	readonly boundary: ModalBoundary
	imageBuild(variant: "cpu" | "cu130", license: TrainerLicense): Promise<TrainerImageBuild>
	checkLocalGrant(): Promise<EntitlementAdmission | null>
	readRecord(runKey: string): Promise<SpanEmbedLaunchRecord | null>
	writeRecord(record: SpanEmbedLaunchRecord): Promise<void>
	log(line: string): void
}

/**
 * Validates zero-ODbL from-scratch invariants, commercial grant secrets, and budget ceiling,
 * then launches one detached Modal sandbox running `trainer train-embed` (or prints the dry run).
 */
export async function startSpanEmbedLaunch(
	config: SpanEmbedRunConfigJSON,
	options: SpanEmbedLaunchOptions,
	deps: SpanEmbedLaunchDependencies
): Promise<SpanEmbedLaunchRecord> {
	if (config.train.init_from?.trim().length) {
		throw new Error("span-embed must train strictly from scratch on zero-ODbL pairs; train.init_from is forbidden")
	}

	if (options.pairsManifest != null) {
		if (options.pairsManifest.lineage !== "zero-odbl") {
			throw new Error(`pairs manifest lineage must be "zero-odbl", got ${options.pairsManifest.lineage}`)
		}

		if (options.pairsManifest.splitIsolation.postEmissionOverlapCount !== 0) {
			throw new Error(
				`pairs manifest reports ${options.pairsManifest.splitIsolation.postEmissionOverlapCount} split overlaps`
			)
		}

		if (options.pairsManifest.totals.pairs <= 0) {
			throw new Error("pairs manifest contains zero training pairs")
		}
	}

	if (options.license === TrainerLicense.Commercial) {
		if (!options.trainingSecret) {
			throw new TrainingAuthorizationError(
				"a commercial span-embed launch needs MAILWOMAN_MODAL_TRAINING_SECRET (holding MAILWOMAN_TRAINING_GRANT)"
			)
		}

		if (!options.provenanceSecret) {
			throw new TrainingAuthorizationError(
				"a commercial span-embed launch needs MAILWOMAN_MODAL_PROVENANCE_SECRET (holding MAILWOMAN_PROVENANCE_SIGNING_KEY and MAILWOMAN_PROVENANCE_SIGNING_KID)"
			)
		}

		const localAdmission = await deps.checkLocalGrant()

		if (localAdmission && !localAdmission.admitted) {
			throw new TrainingAuthorizationError(
				`host MAILWOMAN_TRAINING_GRANT refused (${localAdmission.refusal}): ${localAdmission.reason}`
			)
		}
	}

	const estimate = estimateSpanEmbedCostUSD({
		device: options.device,
		maxSteps: config.train.max_steps,
	})

	if (estimate.estimatedCostUSD > options.maxCostUSD) {
		throw new SpanEmbedBudgetExceededError(estimate.estimatedCostUSD, options.maxCostUSD, options.device)
	}

	const runKey = runKeyOf(config.train.output_dir)
	const running = await deps.boundary.list({ [SPAN_EMBED_RUN_TAG]: runKey })

	if (running.length) {
		throw new DuplicateLaunchError(runKey, running[0]!.id)
	}

	const variant = options.device === "cpu" ? "cpu" : "cu130"
	const build = await deps.imageBuild(variant, options.license)
	const configJSON = prettyJSON(config)
	const configSHA256 = sha256Hex(configJSON)

	const resources: SandboxResources = {
		...(options.device === "cpu" ? {} : { gpu: options.device }),
		cpu: 4,
		memoryMiB: 16_384,
		timeoutMs: options.timeoutSeconds * 1000,
	}

	if (options.dryRun) {
		deps.log(
			`[dry-run] span-embed runKey=${runKey} device=${options.device} license=${options.license} ` +
				`image=${build.name} steps=${config.train.max_steps} est=$${estimate.estimatedCostUSD.toFixed(2)} ` +
				`(ceiling $${options.maxCostUSD.toFixed(2)})`
		)

		return {
			runKey,
			device: options.device,
			license: options.license,
			trainingSecret: options.license === TrainerLicense.Commercial ? (options.trainingSecret ?? null) : null,
			provenanceSecret: options.license === TrainerLicense.Commercial ? (options.provenanceSecret ?? null) : null,
			imageID: `dry-run:${build.name}`,
			outputDir: config.train.output_dir,
			configSHA256,
			estimatedCostUSD: estimate.estimatedCostUSD,
			maxCostUSD: options.maxCostUSD,
			resources,
			sandboxes: [],
		}
	}

	const imageID = await deps.boundary.ensureTrainerImage(build)
	const stagedConfigPath = `${options.mount.replace(/\/+$/, "")}/launch/span-embed-${configSHA256.slice(0, 16)}/config.json`

	const secretNames =
		options.license === TrainerLicense.Commercial
			? [options.trainingSecret, options.provenanceSecret].filter(isPresent)
			: []

	const started: SandboxState = await deps.boundary.start({
		name: `mw-span-embed-${runKey}`,
		imageID,
		command: ["bash", "-c", SPAN_EMBED_SUPERVISOR_SCRIPT],
		env: {
			MW_VOLUME: options.mount,
			MW_INPUTS_DIR: SPAN_EMBED_INPUTS_DIR,
			MW_INPUTS_WAIT_SECONDS: "300",
			MW_CONFIG_PATH: stagedConfigPath,
			MW_EXPECT_DEVICE: options.device === "cpu" ? "cpu" : "cuda",
			MW_THREADS: String(options.threads > 0 ? options.threads : 4),
			MW_LICENSE_BRANCH: options.license,
			MAILWOMAN_TRAINER_IMAGE: build.name,
		},
		files: [
			{ path: `${SPAN_EMBED_INPUTS_DIR}/config.json`, contents: new TextEncoder().encode(configJSON) },
			{ path: `${SPAN_EMBED_INPUTS_DIR}/ready`, contents: new Uint8Array([10]) },
		],
		tags: { [SPAN_EMBED_RUN_TAG]: runKey, "mailwoman-kind": "span-embed" },
		secretNames,
		...resources,
	})

	const prev = await deps.readRecord(runKey)

	const record: SpanEmbedLaunchRecord = {
		runKey,
		device: options.device,
		license: options.license,
		trainingSecret: options.license === TrainerLicense.Commercial ? (options.trainingSecret ?? null) : null,
		provenanceSecret: options.license === TrainerLicense.Commercial ? (options.provenanceSecret ?? null) : null,
		imageID,
		outputDir: config.train.output_dir,
		configSHA256,
		estimatedCostUSD: estimate.estimatedCostUSD,
		maxCostUSD: options.maxCostUSD,
		resources,
		sandboxes: [...(prev?.sandboxes ?? []), started.id],
	}

	await deps.writeRecord(record)

	deps.log(
		`started span-embed sandbox ${started.id} (runKey=${runKey}, device=${options.device}, est=$${estimate.estimatedCostUSD.toFixed(2)})`
	)

	return record
}

/**
 * Result of fetching a completed `span-embed` run and packing its final checkpoint to `span-embed.mwn1`.
 */
export interface FetchedSpanEmbedArtifact {
	readonly runKey: string
	readonly fetchedFiles: readonly string[]
	readonly mwn1Path: string
	readonly byteLength: number
	readonly sha256: string
}

/**
 * Fetches a `span-embed` run's output directory from the Modal volume and packs
 * `<outDir>/final/{config.json,model.safetensors}` into `<outDir>/span-embed.mwn1`.
 */
export async function fetchAndPackSpanEmbedRun(
	runKey: string,
	outDir: PathBuilderLike,
	deps: Pick<SpanEmbedLaunchDependencies, "boundary" | "readRecord" | "log">
): Promise<FetchedSpanEmbedArtifact> {
	const record = await deps.readRecord(runKey)

	if (!record) {
		throw new Error(`no span-embed launch record found for run key ${runKey}`)
	}

	const fetchedFiles = await deps.boundary.fetchDirectory(record.outputDir, outDir.toString())
	const finalDir = resolvePath(outDir, "final")
	const configText = await readLocalTextFile(resolvePath(finalDir, "config.json"))
	const stBytes = new Uint8Array(await readLocalBuffer(resolvePath(finalDir, "model.safetensors")))
	const packed = convertSafetensorsToMWN1(configText, stBytes)

	if (!isMWN1Bytes(packed)) {
		throw new Error("packed span-embed output failed MWN1 header check")
	}

	const mwn1Path = resolvePath(outDir, "span-embed.mwn1").toString()

	await writeLocalFile(packed, mwn1Path)
	const sha256 = sha256Hex(packed)

	deps.log(`packed ${mwn1Path}: ${packed.byteLength} bytes (sha256 ${sha256})`)

	return {
		runKey,
		fetchedFiles,
		mwn1Path,
		byteLength: packed.byteLength,
		sha256,
	}
}
