// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import * as ort from "onnxruntime-web/wasm"

import type { NeuralRunner } from "#classifier"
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
	type OutputTensor,
} from "#onnx/feeds"

/**
 * Options for {@link WebONNXRunner}.
 */
export interface WebONNXRunnerOpts {
	/**
	 * The fixed input sequence length of the model, or `null` for dynamic sequence length.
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
	 * The URL prefix from which onnxruntime-web loads its `.wasm` files, such as a self-hosted copy.
	 *
	 * When unset, onnxruntime-web uses its default location.
	 */
	wasmPathsRoot?: string

	/**
	 * The token-embedding table of a split release.
	 *
	 * A split release's `encoder.onnx` declares `inputs_embeds`.
	 * An unsplit `model.onnx` reads `input_ids` and needs none.
	 */
	embeddings?: EmbeddingTable

	/**
	 * The onnxruntime-web `.wasm` binary, fetched by the caller.
	 *
	 * Without it, onnxruntime-web requests the binary when the session is created.
	 * A host that downloads it beside the model takes it off the critical path.
	 *
	 * When the promise resolves `null` or rejects, onnxruntime-web fetches it.
	 */
	wasmBinary?: Promise<Uint8Array | null>
}

/**
 * The default length to which the web runner pads every token feed.
 */
export const DEFAULT_FIXED_SEQ_LEN = 128

/**
 * Fetches a URL into bytes and throws on any non-OK status.
 *
 * It uses the platform `fetch` so that `APIClient` and axios stay out of the browser bundle.
 */
export async function fetchBytes(url: string, fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
	const res = await fetchImpl(url)

	if (!res.ok) throw new Error(`fetch ${url} failed: ${res.status} ${res.statusText}`)

	return new Uint8Array(await res.arrayBuffer())
}

function configureWASMPaths(root: string | null): void {
	if (!root) return

	ort.env.wasm.wasmPaths = root
}

function outputTensor(tensor: ort.Tensor): OutputTensor {
	return { data: tensor.data as Float32Array, dims: tensor.dims }
}

/**
 * The execution backend of the web runner's session and the size of the loaded model in bytes.
 */
export interface WebONNXRunnerDiagnostics {
	backend: "wasm"
	modelBytes: number
}

/**
 * Runs the model in browsers with `onnxruntime-web`'s WASM backend.
 *
 * The session is created on the first inference. {@link WebONNXRunner.diagnostics} stays `null` until then.
 */
export class WebONNXRunner implements NeuralRunner {
	public readonly fixedSeqLen: number | null
	public readonly maxSequenceLength: number
	public diagnostics: WebONNXRunnerDiagnostics | null = null
	#session: ort.InferenceSession | null = null
	#loadPromise: Promise<ort.InferenceSession> | null = null
	#generation = 0
	/**
	 * Inferences in flight, counted from their start.
	 * `release()` waits for the count to reach zero.
	 */
	#active = 0
	#idle: PromiseWithResolvers<void> | null = null

	#modelBytes: Uint8Array | null

	readonly #modelByteLength: number
	readonly #embeddings: EmbeddingTable | null
	#wasmBinary: Promise<Uint8Array | null> | null

	private constructor(modelBytes: Uint8Array, opts: WebONNXRunnerOpts) {
		this.#modelBytes = modelBytes
		this.#modelByteLength = modelBytes.byteLength
		this.#embeddings = opts.embeddings ?? null
		this.#wasmBinary = opts.wasmBinary ?? null
		this.fixedSeqLen = opts.fixedSeqLen === undefined ? DEFAULT_FIXED_SEQ_LEN : opts.fixedSeqLen
		this.maxSequenceLength = opts.maxSequenceLength ?? DEFAULT_MAX_SEQ_LEN
	}

	/**
	 * Creates a runner from model bytes that have already been fetched.
	 */
	static async fromBytes(modelBytes: Uint8Array, opts: WebONNXRunnerOpts = {}): Promise<WebONNXRunner> {
		configureWASMPaths(opts.wasmPathsRoot ?? null)

		// onnxruntime-web starts its own thread workers on a cross-origin isolated page,
		// from a bundled script that reads `document`.
		// One thread is what every page that isn't isolated runs.
		ort.env.wasm.numThreads = 1
		const runner = new WebONNXRunner(modelBytes, opts)

		return runner
	}

	/**
	 * Fetches the model from a URL and creates a runner from its bytes.
	 */
	static async fromURL(modelURL: string, opts: WebONNXRunnerOpts = {}): Promise<WebONNXRunner> {
		return WebONNXRunner.fromBytes(await fetchBytes(modelURL), opts)
	}

	async #ensureSession(): Promise<ort.InferenceSession> {
		if (this.#session) return this.#session

		if (!this.#loadPromise) {
			const generation = this.#generation

			// A release() during the load increments the generation and frees this session,
			// so a stale load mustn't store it.
			const adopt = (session: ort.InferenceSession) => {
				if (generation !== this.#generation) return session

				this.#session = session
				this.diagnostics = { backend: "wasm", modelBytes: this.#modelByteLength }
				this.#modelBytes = null

				return session
			}

			this.#loadPromise = (async () => {
				const modelBytes = this.#modelBytes

				if (!modelBytes) throw new Error("the ONNX runner has been released")

				// onnxruntime-web reads the binary once, when its first session initializes the runtime.
				const pendingWASM = this.#wasmBinary

				this.#wasmBinary = null

				if (pendingWASM && !ort.env.wasm.wasmBinary) {
					try {
						const wasmBinary = await pendingWASM

						if (wasmBinary) {
							ort.env.wasm.wasmBinary = wasmBinary
						}
					} catch {
						// onnxruntime-web fetches the binary from its own location.
					}
				}

				const session = await ort.InferenceSession.create(modelBytes, {
					executionProviders: ["wasm"],
					graphOptimizationLevel: "all",
				})

				// Release the raw WASM buffer once the runtime has compiled its module so GC can reclaim it.
				if (ort.env.wasm.wasmBinary != null) {
					ort.env.wasm.wasmBinary = undefined
				}

				return adopt(session)
			})()
		}

		return this.#loadPromise
	}

	/**
	 * Frees the session's native memory in the WASM heap.
	 * Garbage collection never reclaims that memory.
	 *
	 * It may be called more than once.
	 * When a load is in progress, it waits for the session.
	 *
	 * It then waits for every inference that started before it, and releases the
	 * session once none is still running on it.
	 */
	async release(): Promise<void> {
		this.#modelBytes = null
		this.#wasmBinary = null

		this.#generation++

		const pending = this.#loadPromise

		this.#loadPromise = null
		this.#session = null

		if (!pending) return

		try {
			const session = await pending

			if (this.#active) {
				this.#idle ??= Promise.withResolvers<void>()
				await this.#idle.promise
			}

			await session.release()
		} catch {}
	}

	/**
	 * The loaded graph's declared input names, or `null` before the first inference creates the session.
	 *
	 * Callers use them to warn when a model trained with soft-feature channels runs without them.
	 */
	get inputNames(): readonly string[] | null {
		return this.#session?.inputNames ?? null
	}

	/**
	 * Runs a character-input graph on one padded encoding, like `ONNXRunner.inferChars`.
	 */
	inferChars: InferCharsFunction = (charIDs, attentionMask) =>
		this.#inflight(async () => {
			const session = await this.#ensureSession()
			const packed = packCharFeed(charIDs, attentionMask)

			const output = await session.run({
				char_ids: new ort.Tensor("int64", packed.charIDs.data, packed.charIDs.dims),
				attention_mask: new ort.Tensor("int64", packed.attentionMask.data, packed.attentionMask.dims),
			})

			return decodeInferOutput(
				{
					...(output.logits ? { logits: outputTensor(output.logits) } : {}),
					...(output.locale_logits ? { localeLogits: outputTensor(output.locale_logits) } : {}),
				},
				packed.seqLen
			)
		})

	/**
	 * Runs one token-id sequence like `ONNXRunner.infer`.
	 *
	 * A soft-feature channel is fed only when the graph declares it.
	 * A declared channel that the caller omits is zero-filled, so the session never rejects a missing input.
	 */
	infer: InferFunction = (tokenIDs, anchor, gazetteer, country, evidence) =>
		this.#inflight(async () => {
			const session = await this.#ensureSession()

			const { inputIDs, attentionMask, seqLen, tensorSeqLen } = packTokenFeed(
				tokenIDs,
				this.fixedSeqLen,
				this.maxSequenceLength
			)

			const feeds: Record<string, ort.Tensor> = {
				attention_mask: new ort.Tensor("int64", attentionMask.data, attentionMask.dims),
			}

			if (session.inputNames.includes(INPUTS_EMBEDS)) {
				if (!this.#embeddings) {
					throw new Error(`this graph declares ${INPUTS_EMBEDS}; pass the release's embedding table as \`embeddings\``)
				}

				const embeds = await this.#embeddings.embed(tokenIDs, tensorSeqLen)

				feeds[INPUTS_EMBEDS] = new ort.Tensor("float32", embeds.data, embeds.dims)
			} else {
				feeds["input_ids"] = new ort.Tensor("int64", inputIDs.data, inputIDs.dims)
			}

			const packed = packSoftChannelFeeds(
				session.inputNames,
				tensorSeqLen,
				seqLen,
				anchor,
				gazetteer,
				country,
				evidence
			)

			for (const [name, feed] of packed) {
				feeds[name] = new ort.Tensor("float32", feed.data, feed.dims)
			}

			const hint = packLocaleHintFeed(session.inputNames, evidence?.localeHint)

			if (hint) {
				feeds["locale_hint"] = new ort.Tensor("int64", hint.data, hint.dims)
			}

			const outcomeHint = packOutcomeHintFeed(session.inputNames, evidence?.outcomeHint)

			if (outcomeHint) {
				feeds["outcome_hint"] = new ort.Tensor("int64", outcomeHint.data, outcomeHint.dims)
			}

			const output = await session.run(feeds)
			const logits = output["logits"]
			const localeLogits = output["locale_logits"]
			const spanScores = output["span_scores"]
			const addressSystemLogits = output["address_system_logits"]
			const outcomeLogits = output["outcome_logits"]
			const grammarLogits = output["grammar_logits"]

			return decodeInferOutput(
				{
					...(logits ? { logits: outputTensor(logits) } : {}),
					...(localeLogits ? { localeLogits: outputTensor(localeLogits) } : {}),
					...(spanScores ? { spanScores: outputTensor(spanScores) } : {}),
					...(addressSystemLogits ? { addressSystemLogits: outputTensor(addressSystemLogits) } : {}),
					...(outcomeLogits ? { outcomeLogits: outputTensor(outcomeLogits) } : {}),
					...(grammarLogits ? { grammarLogits: outputTensor(grammarLogits) } : {}),
				},
				seqLen
			)
		})

	/**
	 * Runs a unified v9 byte-stem graph (`byte_ids: Int64[1, S, byteWindow]`) in the browser.
	 */
	inferByteStem: InferByteStemFunction = (units, byteWindow, anchor, gazetteer, country, evidence) =>
		this.#inflight(async () => {
			const session = await this.#ensureSession()

			const { byteIDs, attentionMask, seqLen, tensorSeqLen } = packByteStemFeed(
				units,
				this.fixedSeqLen,
				byteWindow,
				this.maxSequenceLength
			)

			const feeds: Record<string, ort.Tensor> = {
				byte_ids: new ort.Tensor("int64", byteIDs.data, byteIDs.dims),
				attention_mask: new ort.Tensor("int64", attentionMask.data, attentionMask.dims),
			}

			const packed = packSoftChannelFeeds(
				session.inputNames,
				tensorSeqLen,
				seqLen,
				anchor,
				gazetteer,
				country,
				evidence
			)

			for (const [name, feed] of packed) {
				feeds[name] = new ort.Tensor("float32", feed.data, feed.dims)
			}

			const hint = packLocaleHintFeed(session.inputNames, evidence?.localeHint)

			if (hint) {
				feeds["locale_hint"] = new ort.Tensor("int64", hint.data, hint.dims)
			}

			const outcomeHint = packOutcomeHintFeed(session.inputNames, evidence?.outcomeHint)

			if (outcomeHint) {
				feeds["outcome_hint"] = new ort.Tensor("int64", outcomeHint.data, outcomeHint.dims)
			}

			const output = await session.run(feeds)
			const logits = output["logits"]
			const localeLogits = output["locale_logits"]
			const spanScores = output["span_scores"]
			const addressSystemLogits = output["address_system_logits"]
			const outcomeLogits = output["outcome_logits"]
			const grammarLogits = output["grammar_logits"]

			return decodeInferOutput(
				{
					...(logits ? { logits: outputTensor(logits) } : {}),
					...(localeLogits ? { localeLogits: outputTensor(localeLogits) } : {}),
					...(spanScores ? { spanScores: outputTensor(spanScores) } : {}),
					...(addressSystemLogits ? { addressSystemLogits: outputTensor(addressSystemLogits) } : {}),
					...(outcomeLogits ? { outcomeLogits: outputTensor(outcomeLogits) } : {}),
					...(grammarLogits ? { grammarLogits: outputTensor(grammarLogits) } : {}),
				},
				seqLen
			)
		})

	/**
	 * Counts `work` among the inferences in flight from its start, before it reaches the session,
	 * so a `release()` frees the session only once every inference that started before it has finished.
	 */
	async #inflight<T>(work: () => Promise<T>): Promise<T> {
		this.#active++

		try {
			return await work()
		} finally {
			this.#active--

			if (!this.#active) {
				this.#idle?.resolve()
				this.#idle = null
			}
		}
	}
}
