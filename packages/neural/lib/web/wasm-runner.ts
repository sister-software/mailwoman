// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   WebAssembly neural runner over `MWN1` packed int8 weights.
 *
 *   Implements the `NeuralRunner` surface (`inferByteStem`, `diagnostics`, `inputNames`, `release`)
 *   backed by `packages/neural/crates/neural-infer` so browsers and Cloudflare Workers execute
 *   byte-stem models inside the compact Rust `wasm32-simd128` module (`neural-infer-simd.wasm`).
 */

import type { NeuralRunner } from "#classifier"
import { BYTE_PAD_ID } from "#input/byte-units"
import { MWN1_CHANNEL_NAMES, MWN1Flag } from "#mwn1/format"
import {
	decodeInferOutput,
	DEFAULT_MAX_SEQ_LEN,
	NO_LOCALE_HINT,
	type InferByteStemFunction,
	type InferChannel,
	type InferFunction,
	type InferRunOpts,
	type OutputTensor,
} from "#onnx/feeds"
import { NO_OUTCOME_HINT } from "#outcome/table"
import {
	copyUnsharedBytes,
	NEURAL_WASM_ABI_VERSION,
	neuralWASM,
	NeuralWASMConfigField,
	NeuralWASMOutputMask,
	type CompiledNeuralWASMModule,
	type NeuralWASMExports,
} from "#wasm/abi"
import { defaultNeuralWASMSource } from "#wasm/source"

/**
 * Options for {@link WebNeuralWASMRunner}.
 */
export interface WebNeuralWASMRunnerOpts {
	/**
	 * Fixed input sequence length, or `null` for dynamic sequence length (default: `null`).
	 */
	fixedSeqLen?: number | null

	/**
	 * Maximum sequence length cap when `fixedSeqLen` is `null`.
	 *
	 * @defaultValue {@linkcode DEFAULT_MAX_SEQ_LEN}
	 */
	maxSequenceLength?: number

	/**
	 * Precompiled `WebAssembly.Module` (for example from a `workerd` `.wasm` import).
	 */
	wasmModule?: CompiledNeuralWASMModule

	/**
	 * Raw `neural-infer*.wasm` binary bytes or a promise resolving them.
	 */
	wasmBytes?: ArrayBuffer | ArrayBufferView | Promise<ArrayBuffer | ArrayBufferView | null>

	/**
	 * Optional URL to fetch `neural-infer*.wasm` from when neither `wasmModule` nor `wasmBytes` is supplied.
	 */
	wasmURL?: string

	/**
	 * Fetch implementation used by `fromURL` and `wasmURL`.
	 */
	fetchImpl?: typeof fetch
}

/**
 * Runtime diagnostics reported after `WebNeuralWASMRunner` initializes its WASM instance.
 */
export interface WebNeuralWASMRunnerDiagnostics {
	backend: "neural-wasm-simd" | "neural-wasm-scalar"
	modelBytes: number
	simd: boolean
	scratchBytes: number
	linearMemoryBytes: number
}

interface LoadedWASMState {
	readonly exports: NeuralWASMExports
	readonly inputNames: readonly string[]
	readonly flags: number
	readonly maxSeqLen: number
	readonly byteWindow: number
	readonly numLabels: number
	readonly numLocales: number
	readonly numAddressSystems: number
	readonly numOutcomes: number
	readonly numGrammarFamilies: number
	readonly maxSpan: number
	readonly spanTypes: number
	readonly channelDims: readonly number[]
}

const utf8Decoder = new TextDecoder()

function readWASMError(exports: NeuralWASMExports): string {
	const len = exports.mw_error_len()

	if (len <= 0) return `error code ${exports.mw_error_code()}`

	const ptr = exports.mw_error_ptr()

	return utf8Decoder.decode(new Uint8Array(exports.memory.buffer, ptr, len))
}

/**
 * Fetches binary asset bytes over HTTP, throwing when the response status isn't 2xx.
 */
export async function fetchBytes(url: string, fetchImpl: typeof fetch = fetch): Promise<Uint8Array<ArrayBuffer>> {
	const res = await fetchImpl(url)

	if (!res.ok) throw new Error(`fetch ${url} failed: ${res.status} ${res.statusText}`)

	return new Uint8Array(await res.arrayBuffer())
}

function buildInputNames(flags: number, channelDims: readonly number[]): readonly string[] {
	const names: string[] = ["byte_ids", "attention_mask"]

	for (let i = 0; i < MWN1_CHANNEL_NAMES.length; i++) {
		if ((channelDims[i] ?? 0) > 0) {
			const prefix = MWN1_CHANNEL_NAMES[i]!
			names.push(`${prefix}_features`, `${prefix}_confidence`)
		}
	}

	if ((flags & MWN1Flag.LocaleHint) !== 0) {
		names.push("locale_hint")
	}

	if ((flags & MWN1Flag.OutcomeHint) !== 0) {
		names.push("outcome_hint")
	}

	return Object.freeze(names)
}

function isModule(value: CompiledNeuralWASMModule | Uint8Array<ArrayBuffer>): value is CompiledNeuralWASMModule {
	return !(value instanceof Uint8Array)
}

function outputMaskFromOpts(runOpts?: InferRunOpts): number {
	if (!runOpts) return NeuralWASMOutputMask.All

	return (
		NeuralWASMOutputMask.Locale +
		(runOpts.includeAddressSystemLogits !== false ? NeuralWASMOutputMask.AddressSystem : 0) +
		(runOpts.includeOutcomeLogits !== false ? NeuralWASMOutputMask.Outcome : 0) +
		(runOpts.includeGrammarLogits !== false ? NeuralWASMOutputMask.Grammar : 0) +
		(runOpts.includeSpanScores !== false ? NeuralWASMOutputMask.Span : 0)
	)
}

/**
 * Runs packed `MWN1` byte-stem models via the custom Rust `wasm32-simd128` kernel.
 *
 * Weights are staged once in linear memory with zero extra copy.
 * Inferences reuse one pre-allocated scratchpad.
 */
export class WebNeuralWASMRunner implements NeuralRunner {
	public readonly fixedSeqLen: number | null
	public readonly maxSequenceLength: number
	public diagnostics: WebNeuralWASMRunnerDiagnostics | null = null

	#state: LoadedWASMState | null = null
	#loadPromise: Promise<LoadedWASMState> | null = null
	#generation = 0
	#active = 0
	#idle: PromiseWithResolvers<void> | null = null

	#modelBytes: Uint8Array | null
	readonly #modelByteLength: number
	readonly #opts: WebNeuralWASMRunnerOpts

	private constructor(modelBytes: Uint8Array, opts: WebNeuralWASMRunnerOpts) {
		this.#modelBytes = modelBytes
		this.#modelByteLength = modelBytes.byteLength
		this.#opts = opts
		this.fixedSeqLen = opts.fixedSeqLen === undefined ? null : opts.fixedSeqLen
		this.maxSequenceLength = opts.maxSequenceLength ?? DEFAULT_MAX_SEQ_LEN
	}

	/**
	 * Creates a runner from packed `MWN1` model bytes already in memory.
	 */
	static async fromBytes(modelBytes: Uint8Array, opts: WebNeuralWASMRunnerOpts = {}): Promise<WebNeuralWASMRunner> {
		return new WebNeuralWASMRunner(modelBytes, opts)
	}

	/**
	 * Fetches a packed `MWN1` model from a URL and creates a runner from its bytes.
	 */
	static async fromURL(modelURL: string, opts: WebNeuralWASMRunnerOpts = {}): Promise<WebNeuralWASMRunner> {
		return WebNeuralWASMRunner.fromBytes(await fetchBytes(modelURL, opts.fetchImpl), opts)
	}

	/**
	 * Declared graph input names derived from the loaded `MWN1` header, or `null` before initialization.
	 */
	get inputNames(): readonly string[] | null {
		return this.#state?.inputNames ?? null
	}

	async #resolveModule(): Promise<CompiledNeuralWASMModule> {
		if (this.#opts.wasmModule) return this.#opts.wasmModule

		if (this.#opts.wasmBytes != null) {
			const resolved = await this.#opts.wasmBytes

			if (resolved) return neuralWASM.compile(copyUnsharedBytes(resolved))
		}

		if (this.#opts.wasmURL) {
			return neuralWASM.compile(await fetchBytes(this.#opts.wasmURL, this.#opts.fetchImpl))
		}

		const source = defaultNeuralWASMSource()

		return isModule(source) ? source : neuralWASM.compile(source)
	}

	async #ensureLoaded(): Promise<LoadedWASMState> {
		if (this.#state) return this.#state

		if (!this.#loadPromise) {
			const generation = this.#generation

			this.#loadPromise = (async () => {
				const modelBytes = this.#modelBytes

				if (!modelBytes) throw new Error("the neural WASM runner has been released")

				const module = await this.#resolveModule()
				const { exports } = await neuralWASM.instantiate(module, {})
				const abiVersion = exports.mw_abi_version()

				if (abiVersion !== NEURAL_WASM_ABI_VERSION) {
					throw new Error(
						`neural-infer WASM ABI version ${abiVersion} does not match expected ${NEURAL_WASM_ABI_VERSION}`
					)
				}

				const stagePtr = exports.mw_stage_weights(modelBytes.byteLength)

				new Uint8Array(exports.memory.buffer, stagePtr, modelBytes.byteLength).set(modelBytes)

				if (exports.mw_commit_weights() !== 0) {
					throw new Error(`failed to load MWN1 model: ${readWASMError(exports)}`)
				}

				const flags = exports.mw_config_u32(NeuralWASMConfigField.Flags)
				const channelDims: number[] = []

				for (let i = 0; i < MWN1_CHANNEL_NAMES.length; i++) {
					channelDims.push(exports.mw_config_u32(NeuralWASMConfigField.ChannelDimBase + i))
				}

				const state: LoadedWASMState = {
					exports,
					inputNames: buildInputNames(flags, channelDims),
					flags,
					maxSeqLen: exports.mw_config_u32(NeuralWASMConfigField.MaxSeqLen),
					byteWindow: exports.mw_config_u32(NeuralWASMConfigField.ByteWindow),
					numLabels: exports.mw_config_u32(NeuralWASMConfigField.NumLabels),
					numLocales: exports.mw_config_u32(NeuralWASMConfigField.NumLocales),
					numAddressSystems: exports.mw_config_u32(NeuralWASMConfigField.NumAddressSystems),
					numOutcomes: exports.mw_config_u32(NeuralWASMConfigField.NumOutcomes),
					numGrammarFamilies: exports.mw_config_u32(NeuralWASMConfigField.NumGrammarFamilies),
					maxSpan: exports.mw_config_u32(NeuralWASMConfigField.MaxSpan),
					spanTypes: exports.mw_config_u32(NeuralWASMConfigField.SpanTypes),
					channelDims,
				}

				if (generation !== this.#generation) {
					exports.mw_release()

					return state
				}

				const simd = exports.mw_simd() === 1

				this.#state = state
				this.#modelBytes = null

				this.diagnostics = {
					backend: simd ? "neural-wasm-simd" : "neural-wasm-scalar",
					modelBytes: this.#modelByteLength,
					simd,
					scratchBytes: exports.mw_scratch_bytes(),
					linearMemoryBytes: exports.memory.buffer.byteLength,
				}

				return state
			})()
		}

		return this.#loadPromise
	}

	/**
	 * Frees the loaded weights and scratchpad inside the WASM instance after in-flight calls finish.
	 */
	async release(): Promise<void> {
		this.#modelBytes = null

		this.#generation++

		const pending = this.#loadPromise

		this.#loadPromise = null
		this.#state = null

		if (!pending) return

		try {
			const loaded = await pending

			if (this.#active) {
				this.#idle ??= Promise.withResolvers<void>()
				await this.#idle.promise
			}

			loaded.exports.mw_release()
		} catch {}
	}

	/**
	 * Token-id inference isn't supported by the byte-stem MWN1 kernel.
	 */
	infer: InferFunction = async () => {
		throw new Error("WebNeuralWASMRunner only executes byte-stem MWN1 models; call inferByteStem")
	}

	/**
	 * Runs one unified byte-stem forward pass in the pre-allocated WASM scratchpad.
	 */
	inferByteStem: InferByteStemFunction = (units, byteWindow, anchor, gazetteer, country, evidence, runOpts) =>
		this.#inflight(async () => {
			const state = await this.#ensureLoaded()
			const { exports } = state

			if (byteWindow !== state.byteWindow) {
				throw new Error(`byteWindow ${byteWindow} does not match loaded MWN1 byte_window ${state.byteWindow}`)
			}

			const seqCap = Math.min(this.maxSequenceLength, state.maxSeqLen)

			const seqLen =
				this.fixedSeqLen != null ? Math.min(units.length, this.fixedSeqLen) : Math.min(units.length, seqCap)

			const tensorSeqLen = this.fixedSeqLen ?? Math.max(1, seqLen)

			// Stage `byte_ids` and `attention_mask` directly into pre-allocated linear memory.
			const bytePtr = exports.mw_byte_ids_ptr()
			const maskPtr = exports.mw_attn_mask_ptr()
			const byteDst = new Uint16Array(exports.memory.buffer, bytePtr, tensorSeqLen * byteWindow)

			byteDst.fill(BYTE_PAD_ID)

			for (let u = 0; u < seqLen; u++) {
				const bytes = units[u]!.bytes
				const width = Math.min(bytes.length, byteWindow)
				const base = u * byteWindow

				for (let b = 0; b < width; b++) {
					byteDst[base + b] = bytes[b]!
				}
			}

			const maskDst = new Uint8Array(exports.memory.buffer, maskPtr, tensorSeqLen)

			maskDst.fill(1, 0, seqLen)

			if (seqLen < tensorSeqLen) {
				maskDst.fill(0, seqLen)
			}

			// Stage only active soft channels directly into linear memory.
			// Omitted or all-zero-confidence channels stay bit-0 in `channelMask`.
			const suppliedChannels: ReadonlyArray<InferChannel | null | undefined> = [
				anchor,
				gazetteer,
				country,
				evidence?.streetType,
				evidence?.localitySurface,
				evidence?.codeUnit,
				evidence?.route,
			]

			let channelMask = 0

			for (let c = 0; c < MWN1_CHANNEL_NAMES.length; c++) {
				const dim = state.channelDims[c] ?? 0
				const ch = suppliedChannels[c]

				if (dim === 0 || ch == null) continue

				let hasActive = false

				for (let i = 0; i < seqLen; i++) {
					if ((ch.confidence[i] ?? 0) !== 0) {
						hasActive = true

						break
					}
				}

				if (!hasActive) continue

				const fPtr = exports.mw_channel_features_ptr(c)
				const cPtr = exports.mw_channel_confidence_ptr(c)
				const featDst = new Float32Array(exports.memory.buffer, fPtr, tensorSeqLen * dim)
				const confDst = new Float32Array(exports.memory.buffer, cPtr, tensorSeqLen)

				featDst.fill(0)
				confDst.fill(0)

				for (let i = 0; i < seqLen; i++) {
					confDst[i] = ch.confidence[i] ?? 0
					const row = ch.features[i]

					if (row) {
						const base = i * dim

						for (let d = 0; d < dim; d++) {
							featDst[base + d] = row[d] ?? 0
						}
					}
				}

				channelMask |= 1 << c
			}

			const localeHint = evidence?.localeHint ?? NO_LOCALE_HINT
			const outcomeHint = evidence?.outcomeHint ?? NO_OUTCOME_HINT
			const outputMask = outputMaskFromOpts(runOpts)

			if (exports.mw_infer(tensorSeqLen, channelMask, localeHint, outcomeHint, outputMask) !== 0) {
				throw new Error(`neural-infer WASM forward failed: ${readWASMError(exports)}`)
			}

			const buf = exports.memory.buffer

			const readTensor = (ptr: number, count: number, dims: readonly number[]): OutputTensor => ({
				data: new Float32Array(buf, ptr, count).slice(),
				dims,
			})

			const logits = readTensor(exports.mw_logits_ptr(), tensorSeqLen * state.numLabels, [
				1,
				tensorSeqLen,
				state.numLabels,
			])

			const localePtr = exports.mw_locale_logits_ptr()

			const localeLogits =
				(outputMask & NeuralWASMOutputMask.Locale) !== 0 && localePtr && state.numLocales > 0
					? readTensor(localePtr, state.numLocales, [1, state.numLocales])
					: undefined

			const addrSysPtr = exports.mw_address_system_logits_ptr()

			const addressSystemLogits =
				(outputMask & NeuralWASMOutputMask.AddressSystem) !== 0 && addrSysPtr && state.numAddressSystems > 0
					? readTensor(addrSysPtr, state.numAddressSystems, [1, state.numAddressSystems])
					: undefined

			const outcomePtr = exports.mw_outcome_logits_ptr()

			const outcomeLogits =
				(outputMask & NeuralWASMOutputMask.Outcome) !== 0 && outcomePtr && state.numOutcomes > 0
					? readTensor(outcomePtr, state.numOutcomes, [1, state.numOutcomes])
					: undefined

			const grammarPtr = exports.mw_grammar_logits_ptr()

			const grammarLogits =
				(outputMask & NeuralWASMOutputMask.Grammar) !== 0 && grammarPtr && state.numGrammarFamilies > 0
					? readTensor(grammarPtr, state.numGrammarFamilies, [1, state.numGrammarFamilies])
					: undefined

			const spanPtr = exports.mw_span_scores_ptr()

			const spanScores =
				(outputMask & NeuralWASMOutputMask.Span) !== 0 && spanPtr && state.maxSpan > 0 && state.spanTypes > 0
					? readTensor(spanPtr, tensorSeqLen * state.maxSpan * state.spanTypes, [
							1,
							tensorSeqLen,
							state.maxSpan,
							state.spanTypes,
						])
					: undefined

			return decodeInferOutput(
				{
					logits,
					...(localeLogits ? { localeLogits } : {}),
					...(spanScores ? { spanScores } : {}),
					...(addressSystemLogits ? { addressSystemLogits } : {}),
					...(outcomeLogits ? { outcomeLogits } : {}),
					...(grammarLogits ? { grammarLogits } : {}),
				},
				seqLen
			)
		})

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
