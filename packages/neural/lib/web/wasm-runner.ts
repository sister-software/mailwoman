// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * WebAssembly neural runner over `MWN1` packed int8 weights.
 *
 * Implements `NeuralRunner` (`inferByteStem`, `diagnostics`, `inputNames`, `release`).
 *
 * Also exposes sequence embedding (`embedByteStem`) over `neural-infer`.
 * Runs parser and retriever models inside `neural-infer-simd.wasm`.
 */

import type { NeuralRunner } from "#classifier"
import {
	BOUNDARY_PAD_ID,
	BYTE_PAD_ID,
	CASE_PAD_ID,
	CASE_SHAPE_ID,
	clampUTF8ByteLength,
	packBoundaryID,
	rawByteUnitBytes,
	type ByteUnit,
} from "#input/byte-units"
import { buildMWN1InputNames, MWN1_CHANNEL_NAMES, MWN1Flag, mwn1InputWidth, mwn1OutputWidth } from "#mwn1/format"
import {
	decodeInferOutput,
	DEFAULT_MAX_SEQ_LEN,
	NO_LOCALE_HINT,
	type InferByteStemFunction,
	type InferChannel,
	type InferEvidenceChannels,
	type InferFunction,
	type OutputTensor,
} from "#onnx/feeds"
import { NO_OUTCOME_HINT } from "#outcome/table"
import {
	copyUnsharedBytes,
	NEURAL_WASM_ABI_VERSION,
	neuralOutputMaskFromOpts,
	neuralWASM,
	NeuralWASMConfigField,
	NeuralWASMOutputMask,
	type CompiledNeuralWASMModule,
	type NeuralWASMExports,
} from "#wasm/abi"
import { defaultNeuralWASMSource } from "#wasm/source"

/**
 * Module-resolution options shared by {@link WebNeuralWASMInstance} and {@link WebNeuralWASMRunner}.
 *
 * @public
 */
export interface WebNeuralWASMModuleOpts {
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
 * Options for {@link WebNeuralWASMRunner}.
 */
export interface WebNeuralWASMRunnerOpts extends WebNeuralWASMModuleOpts {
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
	 * Optional shared {@link WebNeuralWASMInstance} that hosts multiple independent `MWN1`
	 * handles (for example, parser and retriever models) in one WebAssembly instance.
	 */
	wasmInstance?: WebNeuralWASMInstance
}

/**
 * Runtime diagnostics reported after `WebNeuralWASMRunner` initializes its WASM handle.
 */
export interface WebNeuralWASMRunnerDiagnostics {
	backend: "neural-wasm-simd" | "neural-wasm-scalar"
	handle?: number
	modelBytes: number
	simd: boolean
	scratchBytes: number
	linearMemoryBytes: number
}

interface LoadedWASMState {
	readonly exports: NeuralWASMExports
	readonly handle: number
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
	readonly embeddingDim: number
	readonly numCorruptionClasses: number
	readonly environmentDim: number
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

function isModule(value: CompiledNeuralWASMModule | Uint8Array<ArrayBuffer>): value is CompiledNeuralWASMModule {
	return !(value instanceof Uint8Array)
}

async function resolveWASMModule(opts: WebNeuralWASMModuleOpts): Promise<CompiledNeuralWASMModule> {
	if (opts.wasmModule) return opts.wasmModule

	if (opts.wasmBytes != null) {
		const resolved = await opts.wasmBytes

		if (resolved) return neuralWASM.compile(copyUnsharedBytes(resolved))
	}

	if (opts.wasmURL) {
		return neuralWASM.compile(await fetchBytes(opts.wasmURL, opts.fetchImpl))
	}

	const source = defaultNeuralWASMSource()

	return isModule(source) ? source : neuralWASM.compile(source)
}

async function instantiateNeuralWASM(opts: WebNeuralWASMModuleOpts): Promise<NeuralWASMExports> {
	const module = await resolveWASMModule(opts)
	const { exports } = await neuralWASM.instantiate(module, {})
	const abiVersion = exports.mw_abi_version()

	if (abiVersion !== NEURAL_WASM_ABI_VERSION) {
		throw new Error(`neural-infer WASM ABI version ${abiVersion} does not match expected ${NEURAL_WASM_ABI_VERSION}`)
	}

	return exports
}

/**
 * Shared instantiated `neural-infer` WebAssembly runtime.
 *
 * Hosts multiple independent `MWN1` engine handles simultaneously inside one linear memory.
 *
 * @public
 */
export class WebNeuralWASMInstance {
	readonly #exports: NeuralWASMExports
	readonly #handles = new Set<number>()
	#disposed = false

	private constructor(exports: NeuralWASMExports) {
		this.#exports = exports
	}

	/**
	 * Compiles and instantiates one `neural-infer` WebAssembly module.
	 */
	static async create(opts: WebNeuralWASMModuleOpts = {}): Promise<WebNeuralWASMInstance> {
		return new WebNeuralWASMInstance(await instantiateNeuralWASM(opts))
	}

	/**
	 * Raw C-ABI exports of this WebAssembly instance.
	 */
	get exports(): NeuralWASMExports {
		if (this.#disposed) throw new Error("WebNeuralWASMInstance has been disposed")

		return this.#exports
	}

	/**
	 * Whether this instance runs the `wasm32-simd128` binary.
	 */
	get simd(): boolean {
		return this.#exports.mw_simd() === 1
	}

	/**
	 * Current linear memory size in bytes.
	 */
	get linearMemoryBytes(): number {
		return this.#exports.memory.buffer.byteLength
	}

	/**
	 * Allocates a tracked engine handle inside this instance.
	 */
	allocateHandle(): number {
		if (this.#disposed) throw new Error("WebNeuralWASMInstance has been disposed")

		const handle = this.#exports.mw_alloc_handle()

		this.#handles.add(handle)

		return handle
	}

	/**
	 * Drops a previously allocated engine handle, leaving sibling handles intact.
	 */
	dropHandle(handle: number): void {
		if (!this.#handles.delete(handle)) return

		this.#exports.mw_drop_handle(handle)
	}

	/**
	 * Releases every handle allocated through this instance.
	 */
	[Symbol.dispose](): void {
		if (this.#disposed) return

		this.#disposed = true

		for (const handle of this.#handles) {
			this.#exports.mw_drop_handle(handle)
		}

		this.#handles.clear()
	}
}

/**
 * Runs packed `MWN1` byte-stem models via the custom Rust `wasm32-simd128` kernel.
 *
 * Weights are staged once in linear memory with zero extra copy.
 * Each runner owns an isolated handle and pre-allocated scratchpad so parser and retriever
 * models can stay resident side by side inside one shared {@link WebNeuralWASMInstance}.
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

	/**
	 * Returns the trailing dimension of a graph input tensor, loading the WASM handle if needed.
	 */
	async inputWidth(name: string): Promise<number | null> {
		const state = await this.#ensureLoaded()

		return mwn1InputWidth(state.channelDims, state.byteWindow, name)
	}

	/**
	 * Returns the trailing dimension of a graph output tensor, loading the WASM handle if needed.
	 */
	async outputWidth(name: string): Promise<number | null> {
		const state = await this.#ensureLoaded()

		return mwn1OutputWidth(state, name)
	}

	#dropHandle(exports: NeuralWASMExports, handle: number): void {
		if (this.#opts.wasmInstance) {
			this.#opts.wasmInstance.dropHandle(handle)
		} else {
			exports.mw_drop_handle(handle)
		}
	}

	async #ensureLoaded(): Promise<LoadedWASMState> {
		if (this.#state) return this.#state

		if (!this.#loadPromise) {
			const generation = this.#generation

			this.#loadPromise = (async () => {
				const modelBytes = this.#modelBytes

				if (!modelBytes) throw new Error("the neural WASM runner has been released")

				const shared = this.#opts.wasmInstance
				const exports = shared ? shared.exports : await instantiateNeuralWASM(this.#opts)
				const handle = shared ? shared.allocateHandle() : exports.mw_alloc_handle()

				const stagePtr = exports.mw_stage_weights_for(handle, modelBytes.byteLength)

				if (!stagePtr) {
					this.#dropHandle(exports, handle)

					throw new Error(`failed to stage MWN1 weights: ${readWASMError(exports)}`)
				}

				new Uint8Array(exports.memory.buffer, stagePtr, modelBytes.byteLength).set(modelBytes)

				if (exports.mw_commit_weights_for(handle) !== 0) {
					const errMsg = readWASMError(exports)

					this.#dropHandle(exports, handle)

					throw new Error(`failed to load MWN1 model: ${errMsg}`)
				}

				const flags = exports.mw_config_u32_for(handle, NeuralWASMConfigField.Flags)
				const channelDims: number[] = []

				for (let i = 0; i < MWN1_CHANNEL_NAMES.length; i++) {
					channelDims.push(exports.mw_config_u32_for(handle, NeuralWASMConfigField.ChannelDimBase + i))
				}

				const state: LoadedWASMState = {
					exports,
					handle,
					inputNames: buildMWN1InputNames(flags, channelDims),
					flags,
					maxSeqLen: exports.mw_config_u32_for(handle, NeuralWASMConfigField.MaxSeqLen),
					byteWindow: exports.mw_config_u32_for(handle, NeuralWASMConfigField.ByteWindow),
					numLabels: exports.mw_config_u32_for(handle, NeuralWASMConfigField.NumLabels),
					numLocales: exports.mw_config_u32_for(handle, NeuralWASMConfigField.NumLocales),
					numAddressSystems: exports.mw_config_u32_for(handle, NeuralWASMConfigField.NumAddressSystems),
					numOutcomes: exports.mw_config_u32_for(handle, NeuralWASMConfigField.NumOutcomes),
					numGrammarFamilies: exports.mw_config_u32_for(handle, NeuralWASMConfigField.NumGrammarFamilies),
					maxSpan: exports.mw_config_u32_for(handle, NeuralWASMConfigField.MaxSpan),
					spanTypes: exports.mw_config_u32_for(handle, NeuralWASMConfigField.SpanTypes),
					embeddingDim: exports.mw_config_u32_for(handle, NeuralWASMConfigField.EmbeddingDim),
					numCorruptionClasses: exports.mw_config_u32_for(handle, NeuralWASMConfigField.NumCorruptionClasses),
					environmentDim: exports.mw_config_u32_for(handle, NeuralWASMConfigField.EnvironmentDim),
					channelDims,
				}

				if (generation !== this.#generation) {
					this.#dropHandle(exports, handle)

					return state
				}

				const simd = exports.mw_simd() === 1

				this.#state = state
				this.#modelBytes = null

				this.diagnostics = {
					backend: simd ? "neural-wasm-simd" : "neural-wasm-scalar",
					handle,
					modelBytes: this.#modelByteLength,
					simd,
					scratchBytes: exports.mw_scratch_bytes_for(handle),
					linearMemoryBytes: exports.memory.buffer.byteLength,
				}

				return state
			})()
		}

		return this.#loadPromise
	}

	/**
	 * Frees only this runner's weights and scratchpad inside the WASM instance after in-flight calls finish.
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

			this.#dropHandle(loaded.exports, loaded.handle)
		} catch {}
	}

	/**
	 * Token-id inference isn't supported by the byte-stem MWN1 kernel.
	 */
	infer: InferFunction = async () => {
		throw new Error("WebNeuralWASMRunner only executes byte-stem MWN1 models; call inferByteStem")
	}

	#stageInputs(
		state: LoadedWASMState,
		units: readonly ByteUnit[],
		byteWindow: number,
		anchor?: InferChannel | null,
		gazetteer?: InferChannel | null,
		country?: InferChannel | null,
		evidence?: InferEvidenceChannels
	): { seqLen: number; tensorSeqLen: number; channelMask: number } {
		const { exports, handle } = state

		if (byteWindow !== state.byteWindow) {
			throw new Error(`byteWindow ${byteWindow} does not match loaded MWN1 byte_window ${state.byteWindow}`)
		}

		const seqCap = Math.min(this.maxSequenceLength, state.maxSeqLen)

		const seqLen = this.fixedSeqLen != null ? Math.min(units.length, this.fixedSeqLen) : Math.min(units.length, seqCap)

		const tensorSeqLen = this.fixedSeqLen ?? Math.max(1, seqLen)

		// Stage `byte_ids` and `attention_mask` directly into this handle's pre-allocated linear memory.
		const bytePtr = exports.mw_byte_ids_ptr_for(handle)
		const maskPtr = exports.mw_attn_mask_ptr_for(handle)
		const byteDst = new Uint16Array(exports.memory.buffer, bytePtr, tensorSeqLen * byteWindow)

		byteDst.fill(BYTE_PAD_ID)

		// Only models declaring `CaseEmbeddings` fold UTF-8 bytes to lowercase, matching `ONNXRunner`.
		const useLowercaseBytes = (state.flags & MWN1Flag.CaseEmbeddings) !== 0

		for (let u = 0; u < seqLen; u++) {
			const unit = units[u]!
			const bytes = useLowercaseBytes ? unit.bytes : rawByteUnitBytes(unit)
			const width = clampUTF8ByteLength(bytes, byteWindow)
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

		if ((state.flags & MWN1Flag.CaseEmbeddings) !== 0) {
			const casePtr = exports.mw_case_ids_ptr_for(handle)

			if (casePtr) {
				const caseDst = new Uint8Array(exports.memory.buffer, casePtr, tensorSeqLen)

				caseDst.fill(CASE_PAD_ID)

				for (let u = 0; u < seqLen; u++) {
					caseDst[u] = CASE_SHAPE_ID[units[u]!.caseShape]
				}
			}
		}

		if ((state.flags & MWN1Flag.BoundaryEmbeddings) !== 0) {
			const boundaryPtr = exports.mw_boundary_ids_ptr_for(handle)

			if (boundaryPtr) {
				const boundaryDst = new Uint8Array(exports.memory.buffer, boundaryPtr, tensorSeqLen)

				boundaryDst.fill(BOUNDARY_PAD_ID)

				for (let u = 0; u < seqLen; u++) {
					const unit = units[u]!

					boundaryDst[u] = packBoundaryID(unit.leftBoundary, unit.rightBoundary)
				}
			}
		}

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

			for (let i = 0; i < seqLen; i++) {
				const row = ch.features[i]

				if (row && row.length !== dim) {
					throw new Error(
						`Channel "${MWN1_CHANNEL_NAMES[c]}_features" feature width mismatch at position ${i}: supplied ${row.length}, model expects ${dim}`
					)
				}
			}

			let hasActive = false

			for (let i = 0; i < seqLen; i++) {
				if ((ch.confidence[i] ?? 0) !== 0) {
					hasActive = true

					break
				}
			}

			if (!hasActive) continue

			const fPtr = exports.mw_channel_features_ptr_for(handle, c)
			const cPtr = exports.mw_channel_confidence_ptr_for(handle, c)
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

		return { seqLen, tensorSeqLen, channelMask }
	}

	/**
	 * Runs one unified byte-stem forward pass in this handle's pre-allocated WASM scratchpad.
	 */
	inferByteStem: InferByteStemFunction = (units, byteWindow, anchor, gazetteer, country, evidence, runOpts) =>
		this.#inflight(async () => {
			const state = await this.#ensureLoaded()
			const { exports, handle } = state

			if (state.numLabels === 0) {
				throw new Error("loaded MWN1 model has no BIO classifier head; call embedByteStem for encoder-only models")
			}

			const { seqLen, tensorSeqLen, channelMask } = this.#stageInputs(
				state,
				units,
				byteWindow,
				anchor,
				gazetteer,
				country,
				evidence
			)

			const localeHint = evidence?.localeHint ?? NO_LOCALE_HINT
			const outcomeHint = evidence?.outcomeHint ?? NO_OUTCOME_HINT
			const outputMask = neuralOutputMaskFromOpts(runOpts)

			if (exports.mw_infer_for(handle, tensorSeqLen, channelMask, localeHint, outcomeHint, outputMask) !== 0) {
				throw new Error(`neural-infer WASM forward failed: ${readWASMError(exports)}`)
			}

			const buf = exports.memory.buffer

			const readTensor = (ptr: number, count: number, dims: readonly number[]): OutputTensor => ({
				data: new Float32Array(buf, ptr, count).slice(),
				dims,
			})

			const logits = readTensor(exports.mw_logits_ptr_for(handle), tensorSeqLen * state.numLabels, [
				1,
				tensorSeqLen,
				state.numLabels,
			])

			const localePtr = exports.mw_locale_logits_ptr_for(handle)

			const localeLogits =
				(outputMask & NeuralWASMOutputMask.Locale) !== 0 && localePtr && state.numLocales > 0
					? readTensor(localePtr, state.numLocales, [1, state.numLocales])
					: undefined

			const addrSysPtr = exports.mw_address_system_logits_ptr_for(handle)

			const addressSystemLogits =
				(outputMask & NeuralWASMOutputMask.AddressSystem) !== 0 && addrSysPtr && state.numAddressSystems > 0
					? readTensor(addrSysPtr, state.numAddressSystems, [1, state.numAddressSystems])
					: undefined

			const outcomePtr = exports.mw_outcome_logits_ptr_for(handle)

			const outcomeLogits =
				(outputMask & NeuralWASMOutputMask.Outcome) !== 0 && outcomePtr && state.numOutcomes > 0
					? readTensor(outcomePtr, state.numOutcomes, [1, state.numOutcomes])
					: undefined

			const grammarPtr = exports.mw_grammar_logits_ptr_for(handle)

			const grammarLogits =
				(outputMask & NeuralWASMOutputMask.Grammar) !== 0 && grammarPtr && state.numGrammarFamilies > 0
					? readTensor(grammarPtr, state.numGrammarFamilies, [1, state.numGrammarFamilies])
					: undefined

			const spanPtr = exports.mw_span_scores_ptr_for(handle)

			const spanScores =
				(outputMask & NeuralWASMOutputMask.Span) !== 0 && spanPtr && state.maxSpan > 0 && state.spanTypes > 0
					? readTensor(spanPtr, tensorSeqLen * state.maxSpan * state.spanTypes, [
							1,
							tensorSeqLen,
							state.maxSpan,
							state.spanTypes,
						])
					: undefined

			const corruptionPtr = exports.mw_corruption_logits_ptr_for(handle)

			const corruptionLogits =
				(outputMask & NeuralWASMOutputMask.Corruption) !== 0 && corruptionPtr && state.numCorruptionClasses > 0
					? readTensor(corruptionPtr, tensorSeqLen * state.numCorruptionClasses, [
							1,
							tensorSeqLen,
							state.numCorruptionClasses,
						])
					: undefined

			const embeddingPtr = exports.mw_embedding_ptr_for(handle)

			const embedding =
				(outputMask & NeuralWASMOutputMask.Embedding) !== 0 && embeddingPtr && state.embeddingDim > 0
					? readTensor(embeddingPtr, state.embeddingDim, [1, state.embeddingDim])
					: undefined

			const envPtr = exports.mw_environment_preds_ptr_for(handle)

			const environmentPreds =
				(outputMask & NeuralWASMOutputMask.Environment) !== 0 && envPtr && state.environmentDim > 0
					? readTensor(envPtr, state.environmentDim, [1, state.environmentDim])
					: undefined

			return decodeInferOutput(
				{
					logits,
					...(localeLogits ? { localeLogits } : {}),
					...(spanScores ? { spanScores } : {}),
					...(addressSystemLogits ? { addressSystemLogits } : {}),
					...(outcomeLogits ? { outcomeLogits } : {}),
					...(grammarLogits ? { grammarLogits } : {}),
					...(corruptionLogits ? { corruptionLogits } : {}),
					...(embedding ? { embedding } : {}),
					...(environmentPreds ? { environmentPreds } : {}),
				},
				seqLen
			)
		})

	/**
	 * Runs a pooled/projected sequence embedding pass (`mw_embed_for`) for an encoder-only
	 * `MWN1` model (`span-embed.mwn1`) or any model declaring `MWN1Flag.EmbeddingHead`.
	 *
	 * @public
	 */
	embedByteStem(
		units: readonly ByteUnit[],
		byteWindow: number,
		anchor?: InferChannel | null,
		gazetteer?: InferChannel | null,
		country?: InferChannel | null,
		evidence?: InferEvidenceChannels
	): Promise<Float32Array<ArrayBuffer>> {
		return this.#inflight(async () => {
			const state = await this.#ensureLoaded()
			const { exports, handle } = state

			if (state.embeddingDim === 0) {
				throw new Error("loaded MWN1 model does not declare an embedding output")
			}

			const { tensorSeqLen, channelMask } = this.#stageInputs(
				state,
				units,
				byteWindow,
				anchor,
				gazetteer,
				country,
				evidence
			)

			const localeHint = evidence?.localeHint ?? NO_LOCALE_HINT
			const outcomeHint = evidence?.outcomeHint ?? NO_OUTCOME_HINT

			if (exports.mw_embed_for(handle, tensorSeqLen, channelMask, localeHint, outcomeHint) !== 0) {
				throw new Error(`neural-infer WASM embed failed: ${readWASMError(exports)}`)
			}

			const ptr = exports.mw_embedding_ptr_for(handle)
			const dim = exports.mw_embedding_dim_for(handle)

			if (!ptr || dim === 0) {
				throw new Error("neural-infer WASM embed returned an empty embedding buffer")
			}

			return new Float32Array(exports.memory.buffer, ptr, dim).slice()
		})
	}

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
