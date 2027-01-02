// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Converts a `safetensors` byte-stem training checkpoint (`config.json` + `model.safetensors`)
 *   directly into the flat, 16-byte-aligned `MWN1` container.
 */

import { parseJSONStrict } from "@mailwoman/sdk/values/json"

import { DEFAULT_BYTE_WINDOW } from "#input/byte-units"
import {
	MWN1_CHANNEL_NAMES,
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	quantizePerTensor,
	typedArrayBytes,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "#mwn1/format"

interface SafetensorEntry {
	dtype: string
	shape: number[]
	data_offsets: [number, number]
}

interface CheckpointConfigJSON {
	hidden_size: number
	num_hidden_layers: number
	num_attention_heads: number
	intermediate_size: number
	max_position_embeddings?: number
	byte_window?: number
	byte_kernel_sizes?: number[]
	use_rel_pos_bias?: boolean
	rel_pos_max_dist?: number
	use_grammar_smear?: boolean
	grammar_layer?: number
	smear_start_layer?: number
	num_grammar_families?: number
	smear_rank?: number
	grammar_system_to_family?: number[]
	use_locale_conditioning?: boolean
	use_address_system_head?: boolean
	use_locale_hint?: boolean
	use_outcome_head?: boolean
	use_outcome_attn_pool?: boolean
	use_outcome_hint?: boolean
	use_span_scorer?: boolean
	max_span?: number
	country_ambiguous_scale?: number
	num_labels?: number
	use_embedding_head?: boolean
	embedding_dim?: number
	embedding_l2_norm?: boolean
	use_corruption_head?: boolean
	num_corruption_classes?: number
	corruption_bottleneck_dim?: number
	use_case_boundary_markers?: boolean
	use_environment_head?: boolean
	environment_dim?: number
}

const utf8Decoder = new TextDecoder()

function permuteConvWeights(src: Uint8Array, outCh: number, inCh: number, k: number): Uint8Array {
	const out = new Uint8Array(outCh * k * inCh)

	for (let o = 0; o < outCh; o++) {
		for (let c = 0; c < inCh; c++) {
			for (let j = 0; j < k; j++) {
				out[(o * k + j) * inCh + c] = src[(o * inCh + c) * k + j]!
			}
		}
	}

	return out
}

interface SafetensorsReader {
	has(name: string): boolean
	readF32(name: string): { data: Float32Array; shape: number[] }
}

function openSafetensors(bytes: Uint8Array): SafetensorsReader {
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const headerLen = Number(dv.getBigUint64(0, true))
	const headerText = utf8Decoder.decode(bytes.subarray(8, 8 + headerLen))
	const rawHeader = parseJSONStrict<Record<string, SafetensorEntry | Record<string, string>>>(headerText)
	const header: Record<string, SafetensorEntry> = {}

	for (const [k, v] of Object.entries(rawHeader)) {
		if (k !== "__metadata__") {
			header[k] = v as SafetensorEntry
		}
	}

	const dataStart = 8 + headerLen

	return {
		has: (name) => Object.hasOwn(header, name),
		readF32(name) {
			const entry = header[name]

			if (!entry) throw new Error(`missing safetensors weight ${name}`)
			const [start, end] = entry.data_offsets
			const slice = bytes.subarray(dataStart + start, dataStart + end)

			if (entry.dtype === "F32") {
				const count = slice.byteLength / 4
				const out = new Float32Array(count)
				const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength)

				for (let i = 0; i < count; i++) {
					out[i] = view.getFloat32(i * 4, true)
				}

				return { data: out, shape: entry.shape }
			}

			if (entry.dtype === "BF16") {
				const count = slice.byteLength / 2
				const out = new Float32Array(count)
				const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength)
				const tmp = new ArrayBuffer(4)
				const u32 = new Uint32Array(tmp)
				const f32 = new Float32Array(tmp)

				for (let i = 0; i < count; i++) {
					u32[0] = view.getUint16(i * 2, true) << 16
					out[i] = f32[0]!
				}

				return { data: out, shape: entry.shape }
			}

			throw new Error(`unsupported safetensors dtype ${entry.dtype} for ${name}`)
		},
	}
}

function buildSafetensorsConfig(cfg: CheckpointConfigJSON, reader: SafetensorsReader): MWN1Config {
	const byteEmb = reader.readF32("byte_stem.byte_embeddings.weight")
	const [byteVocabSize, byteEmbedDim] = byteEmb.shape
	const byteConvKernels = cfg.byte_kernel_sizes ?? [1, 3, 5]
	const byteConvOutChannels = byteConvKernels.map((_, i) => reader.readF32(`byte_stem.convs.${i}.weight`).shape[0]!)

	const channelDims = MWN1_CHANNEL_NAMES.map((prefix) =>
		reader.has(`${prefix}_projection.weight`) ? reader.readF32(`${prefix}_projection.weight`).shape[1]! : 0
	) as [number, number, number, number, number, number, number]

	const hasRelPos = cfg.use_rel_pos_bias === true || reader.has("blocks.0.attn.rel_pos_bias.weight")

	const relPosMaxDist = hasRelPos
		? (cfg.rel_pos_max_dist ?? Math.floor((reader.readF32("blocks.0.attn.rel_pos_bias.weight").shape[0]! - 1) / 2))
		: 0

	const hasGrammarSmear = cfg.use_grammar_smear === true || reader.has("grammar_head.weight")
	const numGrammarFamilies = hasGrammarSmear ? reader.readF32("grammar_head.weight").shape[0]! : 0
	const grammarLayer = hasGrammarSmear ? (cfg.grammar_layer ?? 2) : 0
	const smearStartLayer = hasGrammarSmear ? (cfg.smear_start_layer ?? grammarLayer) : cfg.num_hidden_layers
	const smearRank = hasGrammarSmear ? (cfg.smear_rank ?? 12) : 0

	const hasLocaleHead = cfg.use_locale_conditioning === true || reader.has("locale_head.weight")
	const hasAddressSystem = cfg.use_address_system_head === true || reader.has("address_system_head.weight")
	const hasOutcomeHead = cfg.use_outcome_head === true || reader.has("outcome_head.weight")

	const hasOutcomeAttnPool =
		hasOutcomeHead && (cfg.use_outcome_attn_pool === true || reader.has("outcome_attn_query.weight"))

	const hasLocaleHint = cfg.use_locale_hint === true || reader.has("locale_hint_embedding.weight")
	const hasOutcomeHint = cfg.use_outcome_hint === true || reader.has("outcome_hint_embedding.weight")
	const hasSpanScorer = cfg.use_span_scorer === true || reader.has("span_scorer.start_proj.weight")
	const hasCaseEmbeddings = cfg.use_case_boundary_markers === true || reader.has("byte_stem.case_embeddings.weight")

	const hasBoundaryEmbeddings =
		cfg.use_case_boundary_markers === true || reader.has("byte_stem.boundary_embeddings.weight")

	const hasEnvironmentHead = cfg.use_environment_head === true || reader.has("environment_head.weight")

	const hasClassifier = reader.has("classifier.weight")
	const numLabels = hasClassifier ? reader.readF32("classifier.weight").shape[0]! : (cfg.num_labels ?? 0)

	if (numLabels > 0 && !hasClassifier) {
		throw new Error(`checkpoint config declares num_labels=${numLabels} without classifier.weight`)
	}

	const hasEmbeddingProj = reader.has("embedding_proj.weight")
	const hasEmbeddingHead = cfg.use_embedding_head === true || hasEmbeddingProj || numLabels === 0
	const hasEmbeddingL2Norm = hasEmbeddingHead && cfg.embedding_l2_norm !== false

	const embeddingDim = hasEmbeddingProj
		? reader.readF32("embedding_proj.weight").shape[0]!
		: hasEmbeddingHead
			? (cfg.embedding_dim ?? cfg.hidden_size)
			: 0

	const hasCorruptionHead = cfg.use_corruption_head === true || reader.has("corruption_head.weight")
	const numCorruptionClasses = hasCorruptionHead ? reader.readF32("corruption_head.weight").shape[0]! : 0

	const corruptionBottleneckDim =
		hasCorruptionHead && reader.has("corruption_bottleneck.weight")
			? reader.readF32("corruption_bottleneck.weight").shape[0]!
			: 0

	const numAddressSystems = hasAddressSystem
		? reader.readF32("address_system_head.weight").shape[0]!
		: hasLocaleHint
			? reader.readF32("locale_hint_embedding.weight").shape[0]! - 1
			: 0

	const flags =
		(hasRelPos ? MWN1Flag.RelPosBias : 0) |
		(hasGrammarSmear ? MWN1Flag.GrammarSmear : 0) |
		(hasLocaleHead ? MWN1Flag.LocaleHead : 0) |
		(hasAddressSystem ? MWN1Flag.AddressSystemHead : 0) |
		(hasOutcomeHead ? MWN1Flag.OutcomeHead : 0) |
		(hasOutcomeAttnPool ? MWN1Flag.OutcomeAttnPool : 0) |
		(hasLocaleHint ? MWN1Flag.LocaleHint : 0) |
		(hasOutcomeHint ? MWN1Flag.OutcomeHint : 0) |
		(hasSpanScorer ? MWN1Flag.SpanScorer : 0) |
		(hasEmbeddingHead ? MWN1Flag.EmbeddingHead : 0) |
		(hasEmbeddingL2Norm ? MWN1Flag.EmbeddingL2Norm : 0) |
		(hasCorruptionHead ? MWN1Flag.CorruptionHead : 0) |
		(hasCaseEmbeddings ? MWN1Flag.CaseEmbeddings : 0) |
		(hasBoundaryEmbeddings ? MWN1Flag.BoundaryEmbeddings : 0) |
		(hasEnvironmentHead ? MWN1Flag.EnvironmentHead : 0)

	return {
		flags,
		hiddenSize: cfg.hidden_size,
		numLayers: cfg.num_hidden_layers,
		numHeads: cfg.num_attention_heads,
		intermediateSize: cfg.intermediate_size,
		maxSeqLen: cfg.max_position_embeddings ?? 128,
		byteVocabSize: byteVocabSize!,
		byteEmbedDim: byteEmbedDim!,
		byteWindow: cfg.byte_window ?? DEFAULT_BYTE_WINDOW,
		bytePadID: 256,
		byteConvKernels,
		byteConvOutChannels,
		channelDims,
		countryAmbiguousScale: cfg.country_ambiguous_scale ?? 1,
		relPosMaxDist,
		grammarLayer,
		smearStartLayer,
		numGrammarFamilies,
		smearRank,
		numAddressSystems,
		numLocales: hasLocaleHead ? reader.readF32("locale_head.weight").shape[0]! : 0,
		numOutcomes: hasOutcomeHead ? reader.readF32("outcome_head.weight").shape[0]! : 0,
		numOutcomeHints: hasOutcomeHint ? reader.readF32("outcome_hint_embedding.weight").shape[0]! - 1 : 0,
		numLabels,
		spanDim: hasSpanScorer ? reader.readF32("span_scorer.start_proj.weight").shape[0]! : 0,
		maxSpan: hasSpanScorer ? (cfg.max_span ?? 8) : 0,
		spanTypes: hasSpanScorer ? reader.readF32("span_scorer.type_out.weight").shape[0]! : 0,
		layerNormEps: 1e-5,
		embeddingDim,
		numCorruptionClasses,
		corruptionBottleneckDim,
	}
}

interface TensorCollector {
	pushF32(id: MWN1TensorIDValue, index: number, name: string): void
	pushLinearI8(id: MWN1TensorIDValue, index: number, name: string): void
	pushTableU8(id: MWN1TensorIDValue, index: number, name: string): void
	pushRaw(entry: MWN1TensorPayload): void
}

function appendSafetensorsBlocks(config: MWN1Config, reader: SafetensorsReader, out: TensorCollector): void {
	const hasRelPos = (config.flags & MWN1Flag.RelPosBias) !== 0
	const hasGrammarSmear = (config.flags & MWN1Flag.GrammarSmear) !== 0

	for (let l = 0; l < config.numLayers; l++) {
		out.pushF32(MWN1TensorID.BlockLn1Weight, l, `blocks.${l}.ln1.weight`)
		out.pushF32(MWN1TensorID.BlockLn1Bias, l, `blocks.${l}.ln1.bias`)
		out.pushLinearI8(MWN1TensorID.BlockAttnInProjWeight, l, `blocks.${l}.attn.in_proj_weight`)
		out.pushF32(MWN1TensorID.BlockAttnInProjBias, l, `blocks.${l}.attn.in_proj_bias`)

		if (hasRelPos) {
			out.pushTableU8(MWN1TensorID.BlockAttnRelPosBias, l, `blocks.${l}.attn.rel_pos_bias.weight`)
		}

		out.pushLinearI8(MWN1TensorID.BlockAttnOutProjWeight, l, `blocks.${l}.attn.out_proj.weight`)
		out.pushF32(MWN1TensorID.BlockAttnOutProjBias, l, `blocks.${l}.attn.out_proj.bias`)
		out.pushF32(MWN1TensorID.BlockLn2Weight, l, `blocks.${l}.ln2.weight`)
		out.pushF32(MWN1TensorID.BlockLn2Bias, l, `blocks.${l}.ln2.bias`)
		out.pushLinearI8(MWN1TensorID.BlockFf0Weight, l, `blocks.${l}.ff.0.weight`)
		out.pushF32(MWN1TensorID.BlockFf0Bias, l, `blocks.${l}.ff.0.bias`)
		out.pushLinearI8(MWN1TensorID.BlockFf3Weight, l, `blocks.${l}.ff.3.weight`)
		out.pushF32(MWN1TensorID.BlockFf3Bias, l, `blocks.${l}.ff.3.bias`)

		if (hasGrammarSmear && l >= config.smearStartLayer) {
			out.pushLinearI8(MWN1TensorID.SmearFilmWeight, l, `smear.${l}.film.weight`)
			out.pushF32(MWN1TensorID.SmearFilmBias, l, `smear.${l}.film.bias`)

			const down = reader.readF32(`smear.${l}.lora_down`)
			const downQ = quantizePerTensor(down.data, "int8-symmetric")

			out.pushRaw({
				id: MWN1TensorID.SmearLoraDown,
				index: l,
				dtype: MWN1DType.I8,
				scale: downQ.scale,
				zeroPoint: downQ.zeroPoint,
				dims: [down.shape[0]!, down.shape[1]!, 0],
				bytes: downQ.values,
			})

			const up = reader.readF32(`smear.${l}.lora_up`)
			const upQ = quantizePerTensor(up.data, "int8-symmetric")

			out.pushRaw({
				id: MWN1TensorID.SmearLoraUp,
				index: l,
				dtype: MWN1DType.I8,
				scale: upQ.scale,
				zeroPoint: upQ.zeroPoint,
				dims: [up.shape[0]!, up.shape[1]!, 0],
				bytes: upQ.values,
			})
		}
	}
}

function appendSafetensorsHeads(
	config: MWN1Config,
	cfg: CheckpointConfigJSON,
	reader: SafetensorsReader,
	out: TensorCollector
): void {
	if ((config.flags & MWN1Flag.GrammarSmear) !== 0) {
		out.pushLinearI8(MWN1TensorID.GrammarHeadWeight, 0, "grammar_head.weight")
		out.pushF32(MWN1TensorID.GrammarHeadBias, 0, "grammar_head.bias")
		out.pushTableU8(MWN1TensorID.GrammarHintPrior, 0, "grammar_hint_prior.weight")

		const rawLut = cfg.grammar_system_to_family ?? []

		if (rawLut.length) {
			const lut = rawLut.slice()

			while (lut.length < config.numAddressSystems) {
				lut.push(config.numGrammarFamilies)
			}

			if (lut.length === config.numAddressSystems) {
				lut.push(config.numGrammarFamilies)
			}

			const lutI32 = Int32Array.from(lut)

			out.pushRaw({
				id: MWN1TensorID.SystemToGrammarFamily,
				index: 0,
				dtype: MWN1DType.I32,
				scale: 1,
				zeroPoint: 0,
				dims: [lutI32.length, 0, 0],
				bytes: typedArrayBytes(lutI32),
			})
		}
	}

	out.pushF32(MWN1TensorID.FinalLnWeight, 0, "final_ln.weight")
	out.pushF32(MWN1TensorID.FinalLnBias, 0, "final_ln.bias")

	if ((config.flags & MWN1Flag.AddressSystemHead) !== 0) {
		out.pushLinearI8(MWN1TensorID.AddressSystemHeadWeight, 0, "address_system_head.weight")
		out.pushF32(MWN1TensorID.AddressSystemHeadBias, 0, "address_system_head.bias")
	}

	if ((config.flags & MWN1Flag.OutcomeAttnPool) !== 0) {
		out.pushLinearI8(MWN1TensorID.OutcomeAttnQueryWeight, 0, "outcome_attn_query.weight")
		out.pushF32(MWN1TensorID.OutcomeAttnQueryBias, 0, "outcome_attn_query.bias")
	}

	if ((config.flags & MWN1Flag.OutcomeHead) !== 0) {
		out.pushLinearI8(MWN1TensorID.OutcomeHeadWeight, 0, "outcome_head.weight")
		out.pushF32(MWN1TensorID.OutcomeHeadBias, 0, "outcome_head.bias")
	}

	if ((config.flags & MWN1Flag.EnvironmentHead) !== 0) {
		out.pushLinearI8(MWN1TensorID.EnvironmentHeadWeight, 0, "environment_head.weight")
		out.pushF32(MWN1TensorID.EnvironmentHeadBias, 0, "environment_head.bias")
	}

	if ((config.flags & MWN1Flag.LocaleHead) !== 0) {
		out.pushLinearI8(MWN1TensorID.LocaleHeadWeight, 0, "locale_head.weight")
		out.pushF32(MWN1TensorID.LocaleHeadBias, 0, "locale_head.bias")
		out.pushLinearI8(MWN1TensorID.LocaleFilmWeight, 0, "locale_film.weight")
		out.pushF32(MWN1TensorID.LocaleFilmBias, 0, "locale_film.bias")
	}

	if (config.numLabels > 0) {
		out.pushLinearI8(MWN1TensorID.ClassifierWeight, 0, "classifier.weight")
		out.pushF32(MWN1TensorID.ClassifierBias, 0, "classifier.bias")
	}

	if ((config.flags & MWN1Flag.SpanScorer) !== 0) {
		out.pushLinearI8(MWN1TensorID.SpanStartProjWeight, 0, "span_scorer.start_proj.weight")
		out.pushF32(MWN1TensorID.SpanStartProjBias, 0, "span_scorer.start_proj.bias")
		out.pushLinearI8(MWN1TensorID.SpanEndProjWeight, 0, "span_scorer.end_proj.weight")
		out.pushF32(MWN1TensorID.SpanEndProjBias, 0, "span_scorer.end_proj.bias")
		out.pushLinearI8(MWN1TensorID.SpanTypeOutWeight, 0, "span_scorer.type_out.weight")
		out.pushF32(MWN1TensorID.SpanTypeOutBias, 0, "span_scorer.type_out.bias")
	}

	if ((config.flags & MWN1Flag.EmbeddingHead) !== 0 && reader.has("embedding_proj.weight")) {
		out.pushLinearI8(MWN1TensorID.EmbeddingProjWeight, 0, "embedding_proj.weight")
		out.pushF32(MWN1TensorID.EmbeddingProjBias, 0, "embedding_proj.bias")
	}

	if ((config.flags & MWN1Flag.CorruptionHead) !== 0) {
		if ((config.corruptionBottleneckDim ?? 0) > 0) {
			out.pushLinearI8(MWN1TensorID.CorruptionBottleneckWeight, 0, "corruption_bottleneck.weight")
			out.pushF32(MWN1TensorID.CorruptionBottleneckBias, 0, "corruption_bottleneck.bias")
		}

		out.pushLinearI8(MWN1TensorID.CorruptionHeadWeight, 0, "corruption_head.weight")
		out.pushF32(MWN1TensorID.CorruptionHeadBias, 0, "corruption_head.bias")
	}
}

/**
 * Converts a `safetensors` checkpoint (`config.json` + `model.safetensors`) directly into `MWN1` bytes
 * with the same symmetric int8 weight / asymmetric uint8 table quantization as `trainer-export`.
 */
export function convertSafetensorsToMWN1(
	configJSONText: string,
	safetensorsBytes: Uint8Array
): Uint8Array<ArrayBuffer> {
	const cfg = parseJSONStrict<CheckpointConfigJSON>(configJSONText)
	const reader = openSafetensors(safetensorsBytes)
	const config = buildSafetensorsConfig(cfg, reader)
	const tensors: MWN1TensorPayload[] = []

	const out: TensorCollector = {
		pushF32(id, index, name) {
			const { data } = reader.readF32(name)

			tensors.push({
				id,
				index,
				dtype: MWN1DType.F32,
				scale: 1,
				zeroPoint: 0,
				dims: [data.length, 0, 0],
				bytes: typedArrayBytes(data),
			})
		},
		pushLinearI8(id, index, name) {
			const { data, shape } = reader.readF32(name)
			const q = quantizePerTensor(data, "int8-symmetric")

			tensors.push({
				id,
				index,
				dtype: MWN1DType.I8,
				scale: q.scale,
				zeroPoint: q.zeroPoint,
				dims: [shape[0]!, shape[1]!, 0],
				bytes: q.values,
			})
		},
		pushTableU8(id, index, name) {
			const { data, shape } = reader.readF32(name)
			const q = quantizePerTensor(data, "uint8-asymmetric")

			tensors.push({
				id,
				index,
				dtype: MWN1DType.U8,
				scale: q.scale,
				zeroPoint: q.zeroPoint,
				dims: [shape[0]!, shape[1]!, 0],
				bytes: q.values,
			})
		},
		pushRaw(entry) {
			tensors.push(entry)
		},
	}

	out.pushTableU8(MWN1TensorID.ByteEmbeddingsWeight, 0, "byte_stem.byte_embeddings.weight")

	for (let i = 0; i < config.byteConvKernels.length; i++) {
		const { data, shape } = reader.readF32(`byte_stem.convs.${i}.weight`)
		const [outCh, inCh, k] = shape
		const q = quantizePerTensor(data, "int8-symmetric")

		out.pushRaw({
			id: MWN1TensorID.ByteConvWeight,
			index: i,
			dtype: MWN1DType.I8,
			scale: q.scale,
			zeroPoint: q.zeroPoint,
			dims: [outCh!, k!, inCh!],
			bytes: permuteConvWeights(q.values, outCh!, inCh!, k!),
		})

		out.pushF32(MWN1TensorID.ByteConvBias, i, `byte_stem.convs.${i}.bias`)
	}

	out.pushLinearI8(MWN1TensorID.ByteProjWeight, 0, "byte_stem.proj.weight")
	out.pushF32(MWN1TensorID.ByteProjBias, 0, "byte_stem.proj.bias")

	if ((config.flags & MWN1Flag.CaseEmbeddings) !== 0) {
		out.pushTableU8(MWN1TensorID.CaseEmbeddingsWeight, 0, "byte_stem.case_embeddings.weight")
	}

	if ((config.flags & MWN1Flag.BoundaryEmbeddings) !== 0) {
		out.pushTableU8(MWN1TensorID.BoundaryEmbeddingsWeight, 0, "byte_stem.boundary_embeddings.weight")
	}

	for (let c = 0; c < MWN1_CHANNEL_NAMES.length; c++) {
		if (!config.channelDims[c]) continue
		const prefix = MWN1_CHANNEL_NAMES[c]!

		out.pushLinearI8(MWN1TensorID.ChannelProjWeight, c, `${prefix}_projection.weight`)
		out.pushF32(MWN1TensorID.ChannelProjBias, c, `${prefix}_projection.bias`)
		out.pushF32(MWN1TensorID.ChannelCue, c, `${prefix}_token_embedding`)
	}

	out.pushF32(MWN1TensorID.InputLnWeight, 0, "input_ln.weight")
	out.pushF32(MWN1TensorID.InputLnBias, 0, "input_ln.bias")

	if ((config.flags & MWN1Flag.LocaleHint) !== 0) {
		out.pushTableU8(MWN1TensorID.LocaleHintEmbedding, 0, "locale_hint_embedding.weight")
	}

	if ((config.flags & MWN1Flag.OutcomeHint) !== 0) {
		out.pushTableU8(MWN1TensorID.OutcomeHintEmbedding, 0, "outcome_hint_embedding.weight")
	}

	appendSafetensorsBlocks(config, reader, out)
	appendSafetensorsHeads(config, cfg, reader, out)

	return packMWN1(config, tensors)
}
