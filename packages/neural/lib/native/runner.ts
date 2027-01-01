// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Native Node neural runner over packed `MWN1` byte-stem weights.
 *
 * Wraps the `neural-infer-node` N-API addon so inferences execute on libuv worker threads
 * with runtime CPU SIMD dispatch while sharing one immutable `ParsedModel` across calls.
 * Falls back automatically to `WebNeuralWASMRunner` when no native binary is available.
 */

import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import { memoizeResettable } from "@mailwoman/sdk/async/memoize"
import { dirname, type PathBuilderLike, resolvePath } from "path-ts"

import type { NeuralRunner } from "#classifier"
import {
	BOUNDARY_PAD_ID,
	BYTE_PAD_ID,
	CASE_PAD_ID,
	CASE_SHAPE_ID,
	clampUTF8ByteLength,
	packBoundaryID,
	rawByteUnitBytes,
} from "#input/byte-units"
import { convertONNXToMWN1, isQuantizedByteStemONNX } from "#mwn1/convert"
import {
	buildMWN1InputNames,
	isMWN1Bytes,
	MWN1_CHANNEL_NAMES,
	MWN1Flag,
	mwn1InputWidth,
	mwn1OutputWidth,
	type MWN1HeaderSummary,
} from "#mwn1/format"
import { tryLoadNativeNeuralAddon, type NativeAddonChannelInput, type NativeNeuralAddon } from "#native/addon"
import {
	decodeInferOutput,
	DEFAULT_MAX_SEQ_LEN,
	NO_LOCALE_HINT,
	type InferByteStemFunction,
	type InferChannel,
	type InferFunction,
	type OutputTensor,
} from "#onnx/feeds"
import { NO_OUTCOME_HINT } from "#outcome/table"
import { neuralOutputMaskFromOpts, NeuralWASMOutputMask } from "#wasm/abi"
import { WebNeuralWASMRunner } from "#web/wasm-runner"

/**
 * Options for {@link NativeNeuralRunner}.
 */
export interface NativeNeuralRunnerOpts {
	/**
	 * Fixed input sequence length, or `null` for dynamic sequence length.
	 *
	 * @defaultValue `null`
	 */
	fixedSeqLen?: number | null

	/**
	 * Maximum sequence length cap when `fixedSeqLen` is `null`.
	 *
	 * @defaultValue {@linkcode DEFAULT_MAX_SEQ_LEN}
	 */
	maxSequenceLength?: number

	/**
	 * When `true`, loads weights and initializes the native engine during `create` or `fromBytes`.
	 */
	warmup?: boolean

	/**
	 * Optional addon loader override used by tests to exercise the WASM fallback path.
	 */
	loadAddon?: () => Promise<NativeNeuralAddon | null>
}

/**
 * Runtime diagnostics reported after {@link NativeNeuralRunner} initializes.
 */
export interface NativeNeuralRunnerDiagnostics {
	backend: string
	modelBytes: number
	scratchBytes: number
	convertedFromONNX: boolean
}

type LoadedState =
	| {
			readonly kind: "native"
			readonly addon: NativeNeuralAddon
			readonly handle: number
			readonly inputNames: readonly string[]
			readonly summary: MWN1HeaderSummary
			readonly maxSeqLen: number
			readonly byteWindow: number
			readonly maxSpan: number
			readonly hasCaseEmbeddings: boolean
			readonly hasBoundaryEmbeddings: boolean
	  }
	| {
			readonly kind: "wasm-fallback"
			readonly runner: WebNeuralWASMRunner
			readonly inputNames: readonly string[]
	  }

/**
 * Reads a `model.mwn1` or byte-stem `model.onnx` file once.
 *
 * Reports whether the loaded bytes can execute natively through {@link NativeNeuralRunner}.
 * Reads a fresh sibling `model.mwn1` directly when `modelPath` points to `.onnx`.
 */
export async function readByteStemModelBytes(
	modelPath: PathBuilderLike
): Promise<{ bytes: Uint8Array; nativeCompatible: boolean }> {
	const rawPath = String(modelPath)

	if (rawPath.endsWith(".onnx")) {
		const siblingMWN1 = resolvePath(dirname(modelPath), "model.mwn1")
		const [onnxStat, mwn1Stat] = await Promise.all([tryStat(modelPath), tryStat(siblingMWN1)])

		if (mwn1Stat && (!onnxStat || mwn1Stat.mtimeMs >= onnxStat.mtimeMs)) {
			const siblingBytes = new Uint8Array(await readLocalBuffer(siblingMWN1))

			if (isMWN1Bytes(siblingBytes)) {
				return { bytes: siblingBytes, nativeCompatible: true }
			}
		}
	}

	const bytes = new Uint8Array(await readLocalBuffer(modelPath))

	return {
		bytes,
		nativeCompatible: isMWN1Bytes(bytes) || isQuantizedByteStemONNX(bytes),
	}
}

async function resolveMWN1BytesFromPath(
	modelPath: PathBuilderLike,
	maxSeqLen: number
): Promise<{ bytes: Uint8Array; convertedFromONNX: boolean }> {
	const { bytes } = await readByteStemModelBytes(modelPath)

	return resolveMWN1BytesFromBuffer(bytes, maxSeqLen)
}

function resolveMWN1BytesFromBuffer(
	modelBytes: Uint8Array,
	maxSeqLen: number
): { bytes: Uint8Array; convertedFromONNX: boolean } {
	if (isMWN1Bytes(modelBytes)) {
		return { bytes: modelBytes, convertedFromONNX: false }
	}

	return {
		bytes: convertONNXToMWN1(modelBytes, { maxSeqLen }),
		convertedFromONNX: true,
	}
}

/**
 * Executes packed `MWN1` or byte-stem `model.onnx` models natively in Node.
 *
 * Runs forward passes through `neural-infer-node` on libuv worker threads.
 */
export class NativeNeuralRunner implements NeuralRunner {
	public readonly fixedSeqLen: number | null
	public readonly maxSequenceLength: number
	public diagnostics: NativeNeuralRunnerDiagnostics | null = null

	readonly #modelPath: PathBuilderLike | null
	#modelBytes: Uint8Array | null
	readonly #loadAddon: () => Promise<NativeNeuralAddon | null>

	readonly #loadState = memoizeResettable(async (): Promise<LoadedState> => {
		const resolved =
			this.#modelBytes != null
				? resolveMWN1BytesFromBuffer(this.#modelBytes, this.maxSequenceLength)
				: await resolveMWN1BytesFromPath(this.#modelPath!, this.maxSequenceLength)

		// Release any pre-supplied raw bytes once copied into the native engine or WASM fallback.
		this.#modelBytes = null

		const loadWASMFallback = async (): Promise<LoadedState> => {
			const fallback = await WebNeuralWASMRunner.fromBytes(resolved.bytes, {
				fixedSeqLen: this.fixedSeqLen,
				maxSequenceLength: this.maxSequenceLength,
			})

			// Force initialization so `inputNames` and `diagnostics` are populated consistently.
			await fallback.outputWidth("logits")

			this.diagnostics = {
				backend: fallback.diagnostics?.backend ?? "neural-wasm-fallback",
				modelBytes: resolved.bytes.byteLength,
				scratchBytes: fallback.diagnostics?.scratchBytes ?? 0,
				convertedFromONNX: resolved.convertedFromONNX,
			}

			return {
				kind: "wasm-fallback",
				runner: fallback,
				inputNames: fallback.inputNames ?? [],
			}
		}

		const addon = await this.#loadAddon()

		if (!addon) {
			return loadWASMFallback()
		}

		const nodeBuf = Buffer.from(resolved.bytes.buffer, resolved.bytes.byteOffset, resolved.bytes.byteLength)
		const meta = addon.createEngine(nodeBuf)

		// Pre-rebuild `.node` binaries omit v14 metadata and ignore `case_ids` and `boundary_ids`.
		// Route v14 models to the ABI v4 WASM runner until platform `.node` binaries are rebuilt.
		const needsV14ABI =
			(meta.flags & (MWN1Flag.CaseEmbeddings | MWN1Flag.BoundaryEmbeddings | MWN1Flag.EnvironmentHead)) !== 0

		const addonSupportsV14ABI =
			typeof meta.environmentDim === "number" &&
			typeof meta.hasCaseEmbeddings === "boolean" &&
			typeof meta.hasBoundaryEmbeddings === "boolean"

		if (needsV14ABI && !addonSupportsV14ABI) {
			addon.releaseEngine(meta.handle)

			return loadWASMFallback()
		}

		const channelDims = meta.channelDims

		const summary: MWN1HeaderSummary = {
			flags: meta.flags,
			numLabels: meta.numLabels,
			numLocales: meta.numLocales,
			numAddressSystems: meta.numAddressSystems,
			numOutcomes: meta.numOutcomes,
			numGrammarFamilies: meta.numGrammarFamilies,
			spanTypes: meta.spanTypes,
			...(meta.embeddingDim != null ? { embeddingDim: meta.embeddingDim } : {}),
			...(meta.numCorruptionClasses != null ? { numCorruptionClasses: meta.numCorruptionClasses } : {}),
			...(meta.environmentDim != null ? { environmentDim: meta.environmentDim } : {}),
			channelDims,
		}

		this.diagnostics = {
			backend: meta.backend,
			modelBytes: resolved.bytes.byteLength,
			scratchBytes: meta.scratchBytes,
			convertedFromONNX: resolved.convertedFromONNX,
		}

		return {
			kind: "native",
			addon,
			handle: meta.handle,
			inputNames: buildMWN1InputNames(meta.flags, channelDims),
			summary,
			maxSeqLen: meta.maxSeqLen,
			byteWindow: meta.byteWindow,
			maxSpan: meta.maxSpan,
			hasCaseEmbeddings: Boolean(meta.hasCaseEmbeddings),
			hasBoundaryEmbeddings: Boolean(meta.hasBoundaryEmbeddings),
		}
	})

	private constructor(modelPath: PathBuilderLike | null, modelBytes: Uint8Array | null, opts: NativeNeuralRunnerOpts) {
		this.#modelPath = modelPath
		this.#modelBytes = modelBytes
		this.fixedSeqLen = opts.fixedSeqLen === undefined ? null : opts.fixedSeqLen
		this.maxSequenceLength = opts.maxSequenceLength ?? DEFAULT_MAX_SEQ_LEN
		this.#loadAddon = opts.loadAddon ?? tryLoadNativeNeuralAddon
	}

	/**
	 * Creates a runner for the `model.mwn1` or byte-stem `model.onnx` at `modelPath`.
	 */
	static async create(modelPath: PathBuilderLike, opts: NativeNeuralRunnerOpts = {}): Promise<NativeNeuralRunner> {
		const runner = new NativeNeuralRunner(modelPath, null, opts)

		if (opts.warmup) {
			await runner.#loadState()
		}

		return runner
	}

	/**
	 * Creates a runner from packed `MWN1` bytes or byte-stem `model.onnx` bytes already in memory.
	 */
	static async fromBytes(modelBytes: Uint8Array, opts: NativeNeuralRunnerOpts = {}): Promise<NativeNeuralRunner> {
		const runner = new NativeNeuralRunner(null, modelBytes, opts)

		if (opts.warmup) {
			await runner.#loadState()
		}

		return runner
	}

	/**
	 * Token-id inference isn't supported by the byte-stem `MWN1` kernel.
	 */
	infer: InferFunction = async () => {
		throw new Error("NativeNeuralRunner only executes byte-stem MWN1 models; call inferByteStem")
	}

	/**
	 * Runs one unified byte-stem forward pass on the libuv worker threadpool.
	 */
	inferByteStem: InferByteStemFunction = async (units, byteWindow, anchor, gazetteer, country, evidence, runOpts) => {
		const state = await this.#loadState()

		if (state.kind === "wasm-fallback") {
			return state.runner.inferByteStem(units, byteWindow, anchor, gazetteer, country, evidence, runOpts)
		}

		if (byteWindow !== state.byteWindow) {
			throw new Error(`byteWindow ${byteWindow} does not match loaded MWN1 byte_window ${state.byteWindow}`)
		}

		const seqCap = Math.min(this.maxSequenceLength, state.maxSeqLen)

		const seqLen = this.fixedSeqLen != null ? Math.min(units.length, this.fixedSeqLen) : Math.min(units.length, seqCap)

		const tensorSeqLen = this.fixedSeqLen ?? Math.max(1, seqLen)

		const useLowercaseBytes = (state.summary.flags & MWN1Flag.CaseEmbeddings) !== 0

		const byteIDs = new Uint16Array(tensorSeqLen * byteWindow)
		byteIDs.fill(BYTE_PAD_ID)

		for (let u = 0; u < seqLen; u++) {
			const unit = units[u]!
			const bytes = useLowercaseBytes ? unit.bytes : rawByteUnitBytes(unit)
			const width = clampUTF8ByteLength(bytes, byteWindow)
			const base = u * byteWindow

			for (let b = 0; b < width; b++) {
				byteIDs[base + b] = bytes[b]!
			}
		}

		const attnMask = new Uint8Array(tensorSeqLen)
		attnMask.fill(1, 0, seqLen)

		let caseIDs: Uint8Array | undefined

		if (state.hasCaseEmbeddings) {
			caseIDs = new Uint8Array(tensorSeqLen)
			caseIDs.fill(CASE_PAD_ID)

			for (let u = 0; u < seqLen; u++) {
				caseIDs[u] = CASE_SHAPE_ID[units[u]!.caseShape]
			}
		}

		let boundaryIDs: Uint8Array | undefined

		if (state.hasBoundaryEmbeddings) {
			boundaryIDs = new Uint8Array(tensorSeqLen)
			boundaryIDs.fill(BOUNDARY_PAD_ID)

			for (let u = 0; u < seqLen; u++) {
				const unit = units[u]!

				boundaryIDs[u] = packBoundaryID(unit.leftBoundary, unit.rightBoundary)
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

		const activeChannels: NativeAddonChannelInput[] = []

		for (let c = 0; c < MWN1_CHANNEL_NAMES.length; c++) {
			const dim = state.summary.channelDims[c] ?? 0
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

			const features = new Float32Array(tensorSeqLen * dim)
			const confidence = new Float32Array(tensorSeqLen)

			for (let i = 0; i < seqLen; i++) {
				confidence[i] = ch.confidence[i] ?? 0
				const row = ch.features[i]

				if (row) {
					const base = i * dim

					for (let d = 0; d < dim; d++) {
						features[base + d] = row[d] ?? 0
					}
				}
			}

			activeChannels.push({ index: c, features, confidence })
		}

		const localeHint = evidence?.localeHint ?? NO_LOCALE_HINT
		const outcomeHint = evidence?.outcomeHint ?? NO_OUTCOME_HINT
		const outputMask = neuralOutputMaskFromOpts(runOpts)

		const raw =
			caseIDs != null || boundaryIDs != null
				? await state.addon.inferAsync(
						state.handle,
						byteIDs,
						attnMask,
						tensorSeqLen,
						activeChannels,
						localeHint,
						outcomeHint,
						outputMask,
						caseIDs,
						boundaryIDs
					)
				: await state.addon.inferAsync(
						state.handle,
						byteIDs,
						attnMask,
						tensorSeqLen,
						activeChannels,
						localeHint,
						outcomeHint,
						outputMask
					)

		const logits: OutputTensor = {
			data: raw.logits,
			dims: [1, tensorSeqLen, state.summary.numLabels],
		}

		const localeLogits: OutputTensor | undefined =
			(outputMask & NeuralWASMOutputMask.Locale) !== 0 && raw.localeLogits
				? { data: raw.localeLogits, dims: [1, state.summary.numLocales] }
				: undefined

		const addressSystemLogits: OutputTensor | undefined =
			(outputMask & NeuralWASMOutputMask.AddressSystem) !== 0 && raw.addressSystemLogits
				? { data: raw.addressSystemLogits, dims: [1, state.summary.numAddressSystems] }
				: undefined

		const outcomeLogits: OutputTensor | undefined =
			(outputMask & NeuralWASMOutputMask.Outcome) !== 0 && raw.outcomeLogits
				? { data: raw.outcomeLogits, dims: [1, state.summary.numOutcomes] }
				: undefined

		const grammarLogits: OutputTensor | undefined =
			(outputMask & NeuralWASMOutputMask.Grammar) !== 0 && raw.grammarLogits
				? { data: raw.grammarLogits, dims: [1, state.summary.numGrammarFamilies] }
				: undefined

		const spanScores: OutputTensor | undefined =
			(outputMask & NeuralWASMOutputMask.Span) !== 0 && raw.spanScores
				? { data: raw.spanScores, dims: [1, tensorSeqLen, state.maxSpan, state.summary.spanTypes] }
				: undefined

		const corruptionClasses = state.summary.numCorruptionClasses ?? 0

		const corruptionLogits: OutputTensor | undefined =
			(outputMask & NeuralWASMOutputMask.Corruption) !== 0 && raw.corruptionLogits && corruptionClasses > 0
				? { data: raw.corruptionLogits, dims: [1, tensorSeqLen, corruptionClasses] }
				: undefined

		const embedding: OutputTensor | undefined =
			(outputMask & NeuralWASMOutputMask.Embedding) !== 0 && raw.embedding
				? { data: raw.embedding, dims: [1, raw.embedding.length] }
				: undefined

		const environmentPreds: OutputTensor | undefined =
			(outputMask & NeuralWASMOutputMask.Environment) !== 0 && raw.environmentPreds
				? { data: raw.environmentPreds, dims: [1, raw.environmentPreds.length] }
				: undefined

		return decodeInferOutput(
			{
				logits,
				...(localeLogits ? { localeLogits } : {}),
				...(addressSystemLogits ? { addressSystemLogits } : {}),
				...(outcomeLogits ? { outcomeLogits } : {}),
				...(grammarLogits ? { grammarLogits } : {}),
				...(spanScores ? { spanScores } : {}),
				...(corruptionLogits ? { corruptionLogits } : {}),
				...(embedding ? { embedding } : {}),
				...(environmentPreds ? { environmentPreds } : {}),
			},
			seqLen
		)
	}

	/**
	 * Returns the graph's declared input names, loading the engine if needed.
	 */
	async inputNames(): Promise<readonly string[]> {
		const state = await this.#loadState()

		return state.inputNames
	}

	/**
	 * Returns the trailing dimension of a graph input tensor, loading the engine if needed.
	 */
	async inputWidth(name: string): Promise<number | null> {
		const state = await this.#loadState()

		if (state.kind === "wasm-fallback") {
			return state.runner.inputWidth(name)
		}

		return mwn1InputWidth(state.summary.channelDims, state.byteWindow, name)
	}

	/**
	 * Returns the trailing dimension of a graph output tensor, loading the engine if needed.
	 */
	async outputWidth(name: string): Promise<number | null> {
		const state = await this.#loadState()

		if (state.kind === "wasm-fallback") {
			return state.runner.outputWidth(name)
		}

		return mwn1OutputWidth(state.summary, name)
	}

	/**
	 * Releases the native engine handle or WASM fallback instance and clears diagnostics.
	 */
	async release(): Promise<void> {
		const state = this.diagnostics ? await this.#loadState().catch(() => null) : null

		if (state?.kind === "native") {
			state.addon.releaseEngine(state.handle)
		} else if (state?.kind === "wasm-fallback") {
			await state.runner.release()
		}

		this.diagnostics = null
	}
}
