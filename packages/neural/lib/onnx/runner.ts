// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { memoizeResettable } from "@mailwoman/sdk/async/memoize"
import type ort from "onnxruntime-node"
import type { PathBuilderLike } from "path-ts"

import { INPUTS_EMBEDS, type EmbeddingTable } from "#embedding/rows"
import {
	decodeInferOutput,
	DEFAULT_MAX_SEQ_LEN,
	packByteStemFeed,
	packCharFeed,
	packLocaleHintFeed,
	packOutcomeHintFeed,
	packSoftChannelFeeds,
	packTokenFeed,
	type InferByteStemFunction,
	type InferCharsFunction,
	type InferFunction,
	type InferRunOpts,
	type OutputTensor,
} from "#onnx/feeds"

/**
 * Re-exports the evidence feature widths from the browser-safe gazetteer inference module.
 */
export { LOCALITY_SURFACE_FEATURE_DIM, STREET_TYPE_FEATURE_DIM } from "#channels/gazetteer-inference"

/**
 * Re-exports the character feed packer from the pure feed module shared with the browser runner.
 */
export { packCharFeed } from "#onnx/feeds"
/**
 * Re-exports the inference result type from the feed module shared with the browser runner.
 */
export type { InferResult } from "#onnx/feeds"

/**
 * Configures an {@link ONNXRunner}.
 *
 * The runner always appends a CPU fallback to the requested execution providers.
 */
export interface ONNXRunnerOpts {
	/**
	 * Whether `create()` loads the session immediately instead of on first inference.
	 *
	 * @defaultValue `false`
	 */
	warmup?: boolean

	/**
	 * The fixed input sequence length of the model, or `null` for dynamic sequence length
	 * (exact `[1, min(len, maxSequenceLength)]` with zero padding).
	 *
	 * Shorter inputs are padded with id 0 and masked out when a number is set.
	 * Longer inputs are truncated.
	 *
	 * @defaultValue {@linkcode DEFAULT_FIXED_SEQ_LEN}
	 */
	fixedSeqLen?: number | null

	/**
	 * Maximum sequence length cap when `fixedSeqLen` is `null`.
	 *
	 * @defaultValue {@linkcode DEFAULT_MAX_SEQ_LEN}
	 */
	maxSequenceLength?: number

	/**
	 * ONNX Runtime execution providers in priority order, such as `["cuda", "cpu"]`.
	 *
	 * The runner appends `cpu` when it is missing.
	 * GPU providers throw when they fail to initialize, so the runner then retries using only the CPU.
	 *
	 * @defaultValue `["cpu"]`
	 */
	executionProviders?: string[]

	/**
	 * The maximum intra-op thread count for one operator.
	 *
	 * When unset, ONNX Runtime uses every core.
	 * This oversubscribes the machine when several processes run at once.
	 */
	intraOpNumThreads?: number

	/**
	 * The token-embedding table of a split release.
	 *
	 * A split release's `encoder.onnx` declares `inputs_embeds`.
	 * An unsplit `model.onnx` reads `input_ids` and needs none.
	 */
	embeddings?: EmbeddingTable
}

/**
 * The default model sequence length in pieces.
 */
export const DEFAULT_FIXED_SEQ_LEN = 128

/**
 * The default ONNX Runtime intra-op thread count.
 * `MAILWOMAN_INTRA_OP_THREADS` overrides it per process.
 *
 * A multi-worker server should set the override to about the core count divided by the worker count.
 */
export const DEFAULT_INTRA_OP_THREADS = 2

let cachedONNXRuntime: Promise<typeof ort> | null = null

async function loadONNXRuntime(): Promise<typeof ort> {
	cachedONNXRuntime ??= import("onnxruntime-node")
		.then((mod) => (mod.default ?? mod) as typeof ort)
		.catch((error: unknown) => {
			cachedONNXRuntime = null

			throw new Error(
				"onnxruntime-node is an optional peer dependency required only for legacy char, SentencePiece, or fp32 ONNX models " +
					"and non-CPU execution providers. Install it with `npm install onnxruntime-node`.",
				{ cause: error }
			)
		})

	return cachedONNXRuntime
}

function outputTensor(tensor: ort.Tensor): OutputTensor {
	return { data: tensor.data as Float32Array, dims: tensor.dims }
}

/**
 * Selects the graph output names to request from ONNX Runtime, or `null` to run every output.
 */
function selectOutputFetches(outputNames: readonly string[], runOpts?: InferRunOpts): string[] | null {
	if (!runOpts) return null

	const skipSpan = runOpts.includeSpanScores === false
	const skipAddrSys = runOpts.includeAddressSystemLogits === false
	const skipOutcome = runOpts.includeOutcomeLogits === false
	const skipGrammar = runOpts.includeGrammarLogits === false
	const skipEnv = runOpts.includeEnvironmentPreds === false

	if (!skipSpan && !skipAddrSys && !skipOutcome && !skipGrammar && !skipEnv) return null

	const fetches = outputNames.filter((name) => {
		if (skipSpan && name === "span_scores") return false

		if (skipAddrSys && name === "address_system_logits") return false

		if (skipOutcome && name === "outcome_logits") return false

		if (skipGrammar && name === "grammar_logits") return false

		if (skipEnv && name === "environment_preds") return false

		return true
	})

	return fetches.length === outputNames.length ? null : fetches
}

/**
 * Runs a token-input or character-input ONNX model in Node.
 *
 * The session loads lazily from a path or from bytes.
 * The runner falls back to the CPU provider when the requested providers fail to initialize.
 */
export class ONNXRunner {
	private session: ort.InferenceSession | null = null
	public readonly fixedSeqLen: number | null
	public readonly maxSequenceLength: number

	/**
	 * Reads the model and creates its session once, shared by concurrent inferences.
	 *
	 * A failed read or session creation is retried by the next inference.
	 */
	private readonly loadSession = memoizeResettable(async (): Promise<ort.InferenceSession> => {
		const bytes = this.modelBytes ?? new Uint8Array(await readLocalBuffer(this.modelPath))
		this.session = await this.createSession(bytes)

		return this.session
	})

	private readonly executionProviders: string[]
	private readonly intraOpNumThreads: number | undefined
	private readonly modelPath: PathBuilderLike
	private readonly modelBytes: Uint8Array | null
	private readonly embeddings: EmbeddingTable | null

	private constructor(modelPath: PathBuilderLike, modelBytes: Uint8Array | null, opts: ONNXRunnerOpts) {
		this.modelPath = modelPath
		this.modelBytes = modelBytes
		this.embeddings = opts.embeddings ?? null
		this.fixedSeqLen = opts.fixedSeqLen === undefined ? DEFAULT_FIXED_SEQ_LEN : opts.fixedSeqLen
		this.maxSequenceLength = opts.maxSequenceLength ?? DEFAULT_MAX_SEQ_LEN
		const requested = opts.executionProviders ?? ["cpu"]

		this.executionProviders = requested.includes("cpu") ? requested : [...requested, "cpu"]
		this.intraOpNumThreads = opts.intraOpNumThreads
	}

	/**
	 * Creates a runner for the model at `modelPath`, reading it on first inference unless `warmup` is set.
	 */
	static async create(modelPath: PathBuilderLike, opts: ONNXRunnerOpts = {}): Promise<ONNXRunner> {
		const runner = new ONNXRunner(modelPath, null, opts)

		if (opts.warmup) {
			await runner.ensureSession()
		}

		return runner
	}

	/**
	 * Creates a runner from model bytes that have already been read.
	 */
	static async fromBytes(modelBytes: Uint8Array, opts: ONNXRunnerOpts = {}): Promise<ONNXRunner> {
		const runner = new ONNXRunner("(bytes)", modelBytes, opts)

		if (opts.warmup) {
			await runner.ensureSession()
		}

		return runner
	}

	private async ensureSession(): Promise<ort.InferenceSession> {
		if (this.session) return this.session

		return this.loadSession()
	}

	/**
	 * Creates the session on the configured providers and retries using only the
	 * CPU if they fail to initialize.
	 */
	private async createSession(bytes: Uint8Array): Promise<ort.InferenceSession> {
		const runtime = await loadONNXRuntime()

		try {
			return await runtime.InferenceSession.create(bytes, {
				executionProviders: this.executionProviders,
				graphOptimizationLevel: "all",
				...(this.intraOpNumThreads ? { intraOpNumThreads: this.intraOpNumThreads } : {}),
			})
		} catch (error) {
			if (this.executionProviders.length === 1 && this.executionProviders[0] === "cpu") throw error

			console.warn(
				`[ONNXRunner] execution providers [${this.executionProviders.join(", ")}] failed to initialize ` +
					// oxlint-disable-next-line mailwoman/prefer-spliterator -- In-memory error message. only its first line is logged.
					`(${(error as Error).message.split("\n")[0]}); falling back to CPU.`
			)

			return runtime.InferenceSession.create(bytes, {
				executionProviders: ["cpu"],
				graphOptimizationLevel: "all",
				...(this.intraOpNumThreads ? { intraOpNumThreads: this.intraOpNumThreads } : {}),
			})
		}
	}

	/**
	 * Runs one token-id sequence, padded or truncated to `fixedSeqLen`,
	 * and trims the output to the real length.
	 *
	 * A soft-feature channel is fed only when the graph declares it.
	 * A declared channel that the caller omits is zero-filled.
	 */
	infer: InferFunction = async (tokenIDs, anchor, gazetteer, country, evidence, runOpts) => {
		const [session, runtime] = await Promise.all([this.ensureSession(), loadONNXRuntime()])

		const { inputIDs, attentionMask, seqLen, tensorSeqLen } = packTokenFeed(
			tokenIDs,
			this.fixedSeqLen,
			this.maxSequenceLength
		)

		const feeds: Record<string, ort.Tensor> = {
			attention_mask: new runtime.Tensor("int64", attentionMask.data, attentionMask.dims),
		}

		if (session.inputNames.includes(INPUTS_EMBEDS)) {
			if (!this.embeddings) {
				throw new Error(`this graph declares ${INPUTS_EMBEDS}; pass the release's embedding table as \`embeddings\``)
			}

			const embeds = await this.embeddings.embed(tokenIDs, tensorSeqLen)

			feeds[INPUTS_EMBEDS] = new runtime.Tensor("float32", embeds.data, embeds.dims)
		} else {
			feeds["input_ids"] = new runtime.Tensor("int64", inputIDs.data, inputIDs.dims)
		}

		const packed = packSoftChannelFeeds(
			session.inputNames,
			tensorSeqLen,
			seqLen,
			anchor,
			gazetteer,
			country,
			evidence,
			sessionInputTrailingDims(session)
		)

		for (const [name, feed] of packed) {
			feeds[name] = new runtime.Tensor("float32", feed.data, feed.dims)
		}

		const hint = packLocaleHintFeed(session.inputNames, evidence?.localeHint)

		if (hint) {
			feeds["locale_hint"] = new runtime.Tensor("int64", hint.data, hint.dims)
		}

		const outcomeHint = packOutcomeHintFeed(session.inputNames, evidence?.outcomeHint)

		if (outcomeHint) {
			feeds["outcome_hint"] = new runtime.Tensor("int64", outcomeHint.data, outcomeHint.dims)
		}

		const fetches = selectOutputFetches(session.outputNames, runOpts)
		const output = fetches ? await session.run(feeds, fetches) : await session.run(feeds)

		return decodeInferOutput(
			{
				...(output.logits ? { logits: outputTensor(output.logits) } : {}),
				...(output.locale_logits ? { localeLogits: outputTensor(output.locale_logits) } : {}),
				...(output.span_scores ? { spanScores: outputTensor(output.span_scores) } : {}),
				...(output.address_system_logits ? { addressSystemLogits: outputTensor(output.address_system_logits) } : {}),
				...(output.outcome_logits ? { outcomeLogits: outputTensor(output.outcome_logits) } : {}),
				...(output.grammar_logits ? { grammarLogits: outputTensor(output.grammar_logits) } : {}),
				...(output.environment_preds ? { environmentPreds: outputTensor(output.environment_preds) } : {}),
			},
			seqLen
		)
	}

	/**
	 * Runs a unified v9 byte-stem graph (`byte_ids: Int64[1, S, byteWindow]`) alongside
	 * any declared soft-feature channels and hint inputs.
	 */
	inferByteStem: InferByteStemFunction = async (units, byteWindow, anchor, gazetteer, country, evidence, runOpts) => {
		const [session, runtime] = await Promise.all([this.ensureSession(), loadONNXRuntime()])

		const hasCaseIDs = session.inputNames.includes("case_ids")

		const { byteIDs, caseIDs, boundaryIDs, attentionMask, seqLen, tensorSeqLen } = packByteStemFeed(
			units,
			this.fixedSeqLen,
			byteWindow,
			this.maxSequenceLength,
			!hasCaseIDs
		)

		const feeds: Record<string, ort.Tensor> = {
			byte_ids: new runtime.Tensor("int64", byteIDs.data, byteIDs.dims),
			attention_mask: new runtime.Tensor("int64", attentionMask.data, attentionMask.dims),
		}

		if (hasCaseIDs) {
			feeds["case_ids"] = new runtime.Tensor("int64", caseIDs.data, caseIDs.dims)
		}

		if (session.inputNames.includes("boundary_ids")) {
			feeds["boundary_ids"] = new runtime.Tensor("int64", boundaryIDs.data, boundaryIDs.dims)
		}

		const packed = packSoftChannelFeeds(
			session.inputNames,
			tensorSeqLen,
			seqLen,
			anchor,
			gazetteer,
			country,
			evidence,
			sessionInputTrailingDims(session)
		)

		for (const [name, feed] of packed) {
			feeds[name] = new runtime.Tensor("float32", feed.data, feed.dims)
		}

		const hint = packLocaleHintFeed(session.inputNames, evidence?.localeHint)

		if (hint) {
			feeds["locale_hint"] = new runtime.Tensor("int64", hint.data, hint.dims)
		}

		const outcomeHint = packOutcomeHintFeed(session.inputNames, evidence?.outcomeHint)

		if (outcomeHint) {
			feeds["outcome_hint"] = new runtime.Tensor("int64", outcomeHint.data, outcomeHint.dims)
		}

		const fetches = selectOutputFetches(session.outputNames, runOpts)
		const output = fetches ? await session.run(feeds, fetches) : await session.run(feeds)

		return decodeInferOutput(
			{
				...(output.logits ? { logits: outputTensor(output.logits) } : {}),
				...(output.locale_logits ? { localeLogits: outputTensor(output.locale_logits) } : {}),
				...(output.span_scores ? { spanScores: outputTensor(output.span_scores) } : {}),
				...(output.address_system_logits ? { addressSystemLogits: outputTensor(output.address_system_logits) } : {}),
				...(output.outcome_logits ? { outcomeLogits: outputTensor(output.outcome_logits) } : {}),
				...(output.grammar_logits ? { grammarLogits: outputTensor(output.grammar_logits) } : {}),
				...(output.environment_preds ? { environmentPreds: outputTensor(output.environment_preds) } : {}),
			},
			seqLen
		)
	}

	/**
	 * Runs a character-input graph on one padded encoding and trims the output to the real unit count.
	 *
	 * The character path takes no soft-feature channels.
	 */
	inferChars: InferCharsFunction = async (charIDs, attentionMask) => {
		const [session, runtime] = await Promise.all([this.ensureSession(), loadONNXRuntime()])
		const packed = packCharFeed(charIDs, attentionMask)

		const output = await session.run({
			char_ids: new runtime.Tensor("int64", packed.charIDs.data, packed.charIDs.dims),
			attention_mask: new runtime.Tensor("int64", packed.attentionMask.data, packed.attentionMask.dims),
		})

		return decodeInferOutput(
			{
				...(output.logits ? { logits: outputTensor(output.logits) } : {}),
				...(output.locale_logits ? { localeLogits: outputTensor(output.locale_logits) } : {}),
			},
			packed.seqLen
		)
	}

	/**
	 * Returns the graph's declared input names, loading the session if needed.
	 *
	 * Callers infer the required soft-feature channels from these names
	 * when the model card has no `requires` block.
	 */
	async inputNames(): Promise<readonly string[]> {
		const session = await this.ensureSession()

		return session.inputNames
	}

	/**
	 * Returns the last dimension of a graph input, loading the session if needed.
	 *
	 * It returns `null` when the graph has no such input or declares that dimension symbolically.
	 */
	async inputWidth(name: string): Promise<number | null> {
		const session = await this.ensureSession()

		return sessionInputTrailingDims(session)[name] ?? null
	}

	/**
	 * Returns the last dimension of a graph output, loading the session if needed.
	 *
	 * It returns `null` when the graph has no such output or declares that dimension symbolically.
	 */
	async outputWidth(name: string): Promise<number | null> {
		const session = await this.ensureSession()
		const meta = session.outputMetadata.find((m) => m.name === name)

		if (!meta?.isTensor) return null

		const last = meta.shape.at(-1)

		return typeof last === "number" ? last : null
	}
}

function sessionInputTrailingDims(session: ort.InferenceSession): Record<string, number> {
	const dims: Record<string, number> = {}

	for (const meta of session.inputMetadata) {
		if (!meta.isTensor) continue

		const last = meta.shape.at(-1)

		if (typeof last === "number") {
			dims[meta.name] = last
		}
	}

	return dims
}
