// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * C-ABI interface and runtime `WebAssembly` bindings for `neural-infer`.
 *
 * Declares the required `WebAssembly` members directly for Node type checking.
 */

import type { InferRunOpts } from "#onnx/feeds"

/**
 * C-ABI version checked against `neural_infer::ABI_VERSION` at module instantiation.
 */
export const NEURAL_WASM_ABI_VERSION = 4

/**
 * Output selection bitflags passed to `mw_infer` and `mw_infer_for`, matching `neural_infer::output_mask`.
 */
export const NeuralWASMOutputMask = {
	Locale: 1 << 0,
	AddressSystem: 1 << 1,
	Outcome: 1 << 2,
	Grammar: 1 << 3,
	Span: 1 << 4,
	Corruption: 1 << 5,
	Embedding: 1 << 6,
	Environment: 1 << 7,
	All: (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4) | (1 << 5) | (1 << 6) | (1 << 7),
} as const

/**
 * Config field indices passed to `mw_config_u32` and `mw_config_u32_for`.
 */
export const NeuralWASMConfigField = {
	Flags: 0,
	HiddenSize: 1,
	NumLayers: 2,
	MaxSeqLen: 3,
	ByteWindow: 4,
	BytePadID: 5,
	NumLabels: 6,
	NumLocales: 7,
	NumAddressSystems: 8,
	NumOutcomes: 9,
	NumGrammarFamilies: 10,
	MaxSpan: 11,
	SpanTypes: 12,
	ChannelDimBase: 13,
	EmbeddingDim: 20,
	NumCorruptionClasses: 21,
	CorruptionBottleneckDim: 22,
	EnvironmentDim: 23,
} as const

/**
 * Opaque compiled WebAssembly module, matching the value a Workers `.wasm` import supplies.
 */
export interface CompiledNeuralWASMModule {
	readonly [Symbol.toStringTag]: string
}

/**
 * Linear-memory and exported C-ABI functions of `neural-infer.wasm`.
 */
export interface NeuralWASMExports {
	readonly memory: { readonly buffer: ArrayBuffer }
	mw_abi_version(): number
	mw_simd(): number
	mw_error_code(): number
	mw_error_ptr(): number
	mw_error_len(): number
	mw_alloc_handle(): number
	mw_drop_handle(handle: number): number
	mw_stage_weights_for(handle: number, byteLen: number): number
	mw_commit_weights_for(handle: number): number
	mw_config_u32_for(handle: number, field: number): number
	mw_scratch_bytes_for(handle: number): number
	mw_byte_ids_ptr_for(handle: number): number
	mw_case_ids_ptr_for(handle: number): number
	mw_boundary_ids_ptr_for(handle: number): number
	mw_attn_mask_ptr_for(handle: number): number
	mw_channel_features_ptr_for(handle: number, channel: number): number
	mw_channel_confidence_ptr_for(handle: number, channel: number): number
	mw_infer_for(
		handle: number,
		seqLen: number,
		channelMask: number,
		localeHint: number,
		outcomeHint: number,
		outputMask: number
	): number
	mw_embed_for(handle: number, seqLen: number, channelMask: number, localeHint: number, outcomeHint: number): number
	mw_logits_ptr_for(handle: number): number
	mw_locale_logits_ptr_for(handle: number): number
	mw_address_system_logits_ptr_for(handle: number): number
	mw_outcome_logits_ptr_for(handle: number): number
	mw_grammar_logits_ptr_for(handle: number): number
	mw_span_scores_ptr_for(handle: number): number
	mw_embedding_ptr_for(handle: number): number
	mw_embedding_dim_for(handle: number): number
	mw_corruption_logits_ptr_for(handle: number): number
	mw_environment_preds_ptr_for(handle: number): number
	mw_stage_weights(byteLen: number): number
	mw_commit_weights(): number
	mw_release(): void
	mw_config_u32(field: number): number
	mw_scratch_bytes(): number
	mw_byte_ids_ptr(): number
	mw_case_ids_ptr(): number
	mw_boundary_ids_ptr(): number
	mw_attn_mask_ptr(): number
	mw_channel_features_ptr(channel: number): number
	mw_channel_confidence_ptr(channel: number): number
	mw_infer(seqLen: number, channelMask: number, localeHint: number, outcomeHint: number, outputMask: number): number
	mw_embed(seqLen: number, channelMask: number, localeHint: number, outcomeHint: number): number
	mw_logits_ptr(): number
	mw_locale_logits_ptr(): number
	mw_address_system_logits_ptr(): number
	mw_outcome_logits_ptr(): number
	mw_grammar_logits_ptr(): number
	mw_span_scores_ptr(): number
	mw_embedding_ptr(): number
	mw_embedding_dim(): number
	mw_corruption_logits_ptr(): number
	mw_environment_preds_ptr(): number
}

interface NeuralWebAssemblyAPI {
	Module: new (bytes: Uint8Array<ArrayBuffer>) => CompiledNeuralWASMModule
	Instance: new (module: CompiledNeuralWASMModule, imports: object) => { readonly exports: NeuralWASMExports }
	validate(bytes: Uint8Array<ArrayBuffer>): boolean
	compile(bytes: Uint8Array<ArrayBuffer>): Promise<CompiledNeuralWASMModule>
	instantiate(module: CompiledNeuralWASMModule, imports: object): Promise<{ readonly exports: NeuralWASMExports }>
}

/**
 * Runtime `WebAssembly` global typed to the exports of `neural-infer`.
 */
export const neuralWASM: NeuralWebAssemblyAPI = Reflect.get(globalThis, "WebAssembly")

/**
 * Minimal WebAssembly module containing one `v128.const` instruction.
 *
 * `WebAssembly.validate` succeeds on hosts with `simd128` support and fails otherwise.
 */
const SIMD128_PROBE = new Uint8Array([
	0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
])

/**
 * Returns `"simd"` when the host validates `wasm32-simd128` instructions, else `"scalar"`.
 */
export function preferredNeuralWASMVariant(): "simd" | "scalar" {
	return neuralWASM.validate(SIMD128_PROBE) ? "simd" : "scalar"
}

/**
 * Builds the `neural-infer` output-selection bitmask from per-call runner options.
 */
export function neuralOutputMaskFromOpts(runOpts?: InferRunOpts): number {
	if (!runOpts) return NeuralWASMOutputMask.All

	return (
		NeuralWASMOutputMask.Locale +
		(runOpts.includeAddressSystemLogits !== false ? NeuralWASMOutputMask.AddressSystem : 0) +
		(runOpts.includeOutcomeLogits !== false ? NeuralWASMOutputMask.Outcome : 0) +
		(runOpts.includeGrammarLogits !== false ? NeuralWASMOutputMask.Grammar : 0) +
		(runOpts.includeSpanScores !== false ? NeuralWASMOutputMask.Span : 0) +
		(runOpts.includeCorruptionLogits !== false ? NeuralWASMOutputMask.Corruption : 0) +
		(runOpts.includeEmbedding !== false ? NeuralWASMOutputMask.Embedding : 0) +
		(runOpts.includeEnvironmentPreds !== false ? NeuralWASMOutputMask.Environment : 0)
	)
}

/**
 * Copies bytes from any `ArrayBuffer` or view into an unshared `Uint8Array<ArrayBuffer>`.
 */
export function copyUnsharedBytes(input: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> {
	const view =
		input instanceof ArrayBuffer
			? new Uint8Array(input)
			: new Uint8Array(input.buffer, input.byteOffset, input.byteLength)

	return view.slice()
}
