// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { mulberry32 } from "@mailwoman/core/math/random"
import { segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { CORRUPTION_CLASS_NAMES, CorruptionClass, isCorruptionErrorClass } from "@mailwoman/neural/mwn1/corruption"
import {
	MWN1DType,
	MWN1Flag,
	MWN1TensorID,
	packMWN1,
	typedArrayBytes,
	type MWN1Config,
	type MWN1TensorIDValue,
	type MWN1TensorPayload,
} from "@mailwoman/neural/mwn1/format"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { isProcessError, runFile } from "@mailwoman/platform-node/scripting/process"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"
import { describe, expect, test } from "vitest"

import { CorrectionCategory, type CorrectionEvalCase, FieldChangeKind } from "#tools/eval-harness/correction/schema"
import {
	labelTokensForCorruption,
	readBaseParserODbLLineage,
	trainFrozenBackboneCorruptionHead,
} from "#tools/training/span-embed/corruption-head"

function buildSyntheticParserMWN1(hidden = 32, seed = 606): Uint8Array<ArrayBuffer> {
	const numLayers = 1
	const numHeads = 2
	const intermediate = hidden * 2
	const byteEmbed = 16
	const convKernels = [1, 3]
	const convOut = [16, 16]
	const relPosMaxDist = 4
	const numLabels = 5

	const config: MWN1Config = {
		flags: MWN1Flag.RelPosBias,
		hiddenSize: hidden,
		numLayers,
		numHeads,
		intermediateSize: intermediate,
		maxSeqLen: 32,
		byteVocabSize: 257,
		byteEmbedDim: byteEmbed,
		byteWindow: 16,
		bytePadID: 256,
		byteConvKernels: convKernels,
		byteConvOutChannels: convOut,
		channelDims: [0, 0, 0, 0, 0, 0, 0],
		countryAmbiguousScale: 0.5,
		relPosMaxDist,
		grammarLayer: 0,
		smearStartLayer: numLayers,
		numGrammarFamilies: 0,
		smearRank: 0,
		numAddressSystems: 0,
		numLocales: 0,
		numOutcomes: 0,
		numOutcomeHints: 0,
		numLabels,
		spanDim: 0,
		maxSpan: 0,
		spanTypes: 0,
		layerNormEps: 1e-5,
	}

	const tensors: MWN1TensorPayload[] = []
	const nextRand = mulberry32(seed)
	const nextByte = () => Math.floor(nextRand() * 256)

	const pushI8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number, d2 = 0) => {
		const len = d0 * (d1 || 1) * (d2 || 1)
		const arr = new Uint8Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = ((nextByte() % 41) - 20) & 0xff
		}

		tensors.push({ id, index, dtype: MWN1DType.I8, scale: 0.01, zeroPoint: 0, dims: [d0, d1, d2], bytes: arr })
	}

	const pushU8 = (id: MWN1TensorIDValue, index: number, d0: number, d1: number) => {
		const arr = new Uint8Array(d0 * d1)

		for (let i = 0; i < arr.length; i++) {
			arr[i] = 100 + (nextByte() % 56)
		}

		tensors.push({ id, index, dtype: MWN1DType.U8, scale: 0.01, zeroPoint: 128, dims: [d0, d1, 0], bytes: arr })
	}

	const pushF32 = (id: MWN1TensorIDValue, index: number, len: number, fillValue: number | null = null) => {
		const arr = new Float32Array(len)

		for (let i = 0; i < len; i++) {
			arr[i] = fillValue ?? ((nextByte() % 21) - 10) * 0.01
		}

		tensors.push({
			id,
			index,
			dtype: MWN1DType.F32,
			scale: 1,
			zeroPoint: 0,
			dims: [len, 0, 0],
			bytes: typedArrayBytes(arr),
		})
	}

	pushU8(MWN1TensorID.ByteEmbeddingsWeight, 0, 257, byteEmbed)

	for (let i = 0; i < convKernels.length; i++) {
		pushI8(MWN1TensorID.ByteConvWeight, i, convOut[i]!, convKernels[i]!, byteEmbed)
		pushF32(MWN1TensorID.ByteConvBias, i, convOut[i]!)
	}

	pushI8(MWN1TensorID.ByteProjWeight, 0, hidden, 32)
	pushF32(MWN1TensorID.ByteProjBias, 0, hidden)
	pushF32(MWN1TensorID.InputLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.InputLnBias, 0, hidden, 0)
	pushF32(MWN1TensorID.BlockLn1Weight, 0, hidden, 1)
	pushF32(MWN1TensorID.BlockLn1Bias, 0, hidden, 0)
	pushI8(MWN1TensorID.BlockAttnInProjWeight, 0, 3 * hidden, hidden)
	pushF32(MWN1TensorID.BlockAttnInProjBias, 0, 3 * hidden)
	pushU8(MWN1TensorID.BlockAttnRelPosBias, 0, 2 * relPosMaxDist + 1, numHeads)
	pushI8(MWN1TensorID.BlockAttnOutProjWeight, 0, hidden, hidden)
	pushF32(MWN1TensorID.BlockAttnOutProjBias, 0, hidden)
	pushF32(MWN1TensorID.BlockLn2Weight, 0, hidden, 1)
	pushF32(MWN1TensorID.BlockLn2Bias, 0, hidden, 0)
	pushI8(MWN1TensorID.BlockFf0Weight, 0, intermediate, hidden)
	pushF32(MWN1TensorID.BlockFf0Bias, 0, intermediate)
	pushI8(MWN1TensorID.BlockFf3Weight, 0, hidden, intermediate)
	pushF32(MWN1TensorID.BlockFf3Bias, 0, hidden)
	pushF32(MWN1TensorID.FinalLnWeight, 0, hidden, 1)
	pushF32(MWN1TensorID.FinalLnBias, 0, hidden, 0)
	pushI8(MWN1TensorID.ClassifierWeight, 0, numLabels, hidden)
	pushF32(MWN1TensorID.ClassifierBias, 0, numLabels)

	return packMWN1(config, tensors)
}

function makeEvalCase(partial: Partial<CorrectionEvalCase> & { caseID: string; input: string }): CorrectionEvalCase {
	return {
		source: "synthetic-train",
		country: "US",
		script: "Latin",
		category: CorrectionCategory.Clean,
		entityGroupID: partial.caseID,
		linkedAliasGroupIDs: [],
		acceptableRecordIDs: [],
		expectAbstain: false,
		acceptableFieldChanges: [],
		expectedComponents: null,
		addressKey: null,
		atlas_searchable: "unverified",
		atlasEvidence: null,
		trainingExposure: "unseen",
		trainingExposureEvidence: null,
		notes: null,
		...partial,
	}
}

describe("frozen-backbone CORRUPTION head trainer", () => {
	test("discloses model.mwn1 ODbL-1.0 corpus lineage from packages/neural-weights-en-us/model-card.json", async () => {
		const cardPath = workspacePath("neural-weights-en-us", "model-card.json")
		const lineage = await readBaseParserODbLLineage(cardPath)

		expect(lineage.hasODbLTrainingSources).toBe(true)
		expect(lineage.odblLicense).toBe("ODbL-1.0")
		expect(lineage.odblSourceCount).toBeGreaterThanOrEqual(100)
		expect(lineage.dataAccessOfferURL).toContain("mailwoman-osm-training-extract")
		expect(lineage.disclosureNote).toContain("ODbL-1.0")
	})

	test("never labels valid cross-script names or abbreviations as corruption errors", () => {
		const nonLatin = makeEvalCase({
			caseID: "ru:1",
			input: "Москва ул Тверская 12",
			country: "RU",
			script: "Cyrillic",
			category: CorrectionCategory.Clean,
		})

		const ruLabels = labelTokensForCorruption(nonLatin, segmentByteUnits(nonLatin.input))

		expect(ruLabels.every((cls) => !isCorruptionErrorClass(cls))).toBe(true)
		expect(ruLabels).toContain(CorruptionClass.ValidNonLatin)

		const typo = makeEvalCase({
			caseID: "us:typo",
			input: "15860 NE One Microwsoft Way Redmund WA 98052",
			category: CorrectionCategory.MixedError,
			acceptableFieldChanges: [
				{ field: "street", from: "Microwsoft", to: "Microsoft", kind: FieldChangeKind.CanonicalRewrite },
				{ field: "locality", from: "Redmund", to: "Redmond", kind: FieldChangeKind.LocalityRepair },
			],
		})

		const typoLabels = labelTokensForCorruption(typo, segmentByteUnits(typo.input))

		expect(typoLabels).toContain(CorruptionClass.ValidAbbreviation)
		expect(typoLabels).toContain(CorruptionClass.TypoEdit1)
		expect(typoLabels).toContain(CorruptionClass.AdjacentSuburb)
	})

	test("trains frozen-backbone head on train.jsonl, stamps ODbL disclosure, and verifies bit-for-bit parser parity", async () => {
		await using scratch = await temporaryDirectory("corruption-head-")
		const splitsDir = scratch.path("splits").toString()
		const wasmBytes = await readLocalBuffer(workspacePath("neural", "wasm", "neural-infer-simd.wasm"))
		const cardPath = workspacePath("neural-weights-en-us", "model-card.json")

		const trainRows = [
			makeEvalCase({ caseID: "tr:1", input: "123 Main St Seattle WA 98101", category: CorrectionCategory.Clean }),
			makeEvalCase({
				caseID: "tr:2",
				input: "Москва Тверская 12",
				country: "RU",
				script: "Cyrillic",
				category: CorrectionCategory.Clean,
			}),
			makeEvalCase({
				caseID: "tr:3",
				input: "10115 München",
				country: "DE",
				category: CorrectionCategory.MixedError,
				acceptableFieldChanges: [
					{ field: "postcode", from: "10115", to: "80331", kind: FieldChangeKind.PostcodeRepair },
				],
			}),
			makeEvalCase({
				caseID: "tr:4",
				input: "15860 One Microwsoft Way Redmund WA",
				category: CorrectionCategory.MixedError,
				acceptableFieldChanges: [
					{ field: "street", from: "Microwsoft", to: "Microsoft", kind: FieldChangeKind.CanonicalRewrite },
					{ field: "locality", from: "Redmund", to: "Redmond", kind: FieldChangeKind.LocalityRepair },
				],
			}),
		]

		await writeLocalTextFile(
			trainRows.map((r) => stringifyJSON(r)).join("\n") + "\n",
			resolvePath(splitsDir, "train.jsonl")
		)

		await writeLocalTextFile("", resolvePath(splitsDir, "dev.jsonl"))
		await writeLocalTextFile("", resolvePath(splitsDir, "calibration.jsonl"))
		await writeLocalTextFile("", resolvePath(splitsDir, "confirm.jsonl"))

		const base = buildSyntheticParserMWN1(32, 606)

		const result = await trainFrozenBackboneCorruptionHead({
			baseMWN1Bytes: base,
			modelCardPath: cardPath,
			splitsDir,
			bottleneckDim: 0,
			epochs: 12,
			learningRate: 0.1,
			seed: 42,
			wasmBytes,
		})

		expect(result.parserParityVerified).toBe(true)
		expect(result.maxParserLogitDiff).toBe(0)
		expect(result.classes).toEqual(CORRUPTION_CLASS_NAMES)
		expect(result.baseModelLineage.hasODbLTrainingSources).toBe(true)
		expect(result.metrics.finalLoss).toBeLessThan(result.metrics.initialLoss)
		expect(result.attached.weightBytes).toBe(32 * 12)
		expect(result.attached.biasBytes).toBe(12 * 4)
		expect(result.attached.directoryBytes).toBe(96)
	})

	test("train-corruption-head.run.ts parses integer CLI flags in (name, value) order", async () => {
		await using scratch = await temporaryDirectory("corruption-head-cli-")
		const splitsDir = scratch.path("splits").toString()
		const basePath = scratch.path("base.mwn1").toString()
		const outPath = scratch.path("out.mwn1").toString()
		const metaPath = scratch.path("meta.json").toString()

		const script = workspacePath(
			"mailwoman",
			"tools",
			"training",
			"span-embed",
			"train-corruption-head.run.ts"
		).toString()

		await writeLocalFile(buildSyntheticParserMWN1(32, 606), basePath)

		const trainRows = [
			makeEvalCase({ caseID: "tr:1", input: "123 Main St Seattle WA 98101", category: CorrectionCategory.Clean }),
			makeEvalCase({ caseID: "tr:2", input: "456 Oak Ave Redmond WA 98052", category: CorrectionCategory.Clean }),
		]

		await writeLocalTextFile(
			`${trainRows.map((r) => stringifyJSON(r)).join("\n")}\n`,
			resolvePath(splitsDir, "train.jsonl")
		)

		await writeLocalTextFile("", resolvePath(splitsDir, "dev.jsonl"))
		await writeLocalTextFile("", resolvePath(splitsDir, "calibration.jsonl"))
		await writeLocalTextFile("", resolvePath(splitsDir, "confirm.jsonl"))

		await runFile(process.execPath, [
			script,
			"--base-mwn1",
			basePath,
			"--out-mwn1",
			outPath,
			"--out-meta",
			metaPath,
			"--splits-dir",
			splitsDir,
			"--bottleneck-dim",
			"0",
			"--epochs",
			"2",
			"--max-cases",
			"2",
			"--seed",
			"7",
		])

		const meta = await readLocalJSONFile<{ bottleneckDim: number; metrics: { epochs: number } }>(metaPath)

		expect(meta.bottleneckDim).toBe(0)
		expect(meta.metrics.epochs).toBe(2)

		const badError = await runFile(process.execPath, [
			script,
			"--base-mwn1",
			basePath,
			"--out-mwn1",
			outPath,
			"--splits-dir",
			splitsDir,
			"--epochs",
			"nope",
		]).then(
			() => null,
			(error: unknown) => error
		)

		expect(isProcessError(badError)).toBe(true)
		expect(isProcessError(badError) ? badError.stderr : "").toContain("--epochs must be an integer, got nope")
	})
})
