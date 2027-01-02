// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Frozen-backbone `CORRUPTION` head trainer and byte-preserving `MWN1` attacher.
 *
 * Trains a lightweight `512 x 12` direct or `512 x 64 -> 64 x 12` bottleneck head on frozen
 * `model.mwn1` hidden states over `train.jsonl` groups (excluding `dev`, `calibration`, `confirm`).
 * Stamps `model.mwn1`'s disclosed ODbL corpus lineage from `model-card.json`
 * and verifies bit-for-bit parser logits parity before and after attachment.
 */

import { mulberry32, shuffleWith } from "@mailwoman/core/math/random"
import { segmentByteUnits, type ByteUnit } from "@mailwoman/neural/input/byte-units"
import {
	attachCorruptionHeadToMWN1,
	attachIdentityHiddenProbe,
	CORRUPTION_CLASS_INDEX,
	CORRUPTION_CLASS_NAMES,
	CorruptionClass,
	readMWN1,
	type AttachedCorruptionHeadResult,
} from "@mailwoman/neural/mwn1/corruption"
import { WebNeuralWASMRunner, type WebNeuralWASMInstance } from "@mailwoman/neural/web/wasm-runner"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { isoSecondsUTC } from "@mailwoman/sdk/values/time"
import { resolvePath, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	CorrectionCategory,
	type CorrectionEvalCase,
	FieldChangeKind,
	foldCorrectionInputText,
} from "#tools/eval-harness/correction/schema"
import { isExcludedBySplitFilter, loadCorrectionSplitExclusionFilter } from "#tools/training/span-embed/pairs/policy"

/**
 * Disclosed base parser lineage read from `packages/neural-weights-en-us/model-card.json`.
 */
export interface BaseModelLineageDisclosure {
	readonly modelCardPath: string
	readonly modelVersion: string
	readonly corpusVersion: string
	readonly hasODbLTrainingSources: boolean
	readonly odblLicense: string | null
	readonly odblSourceCount: number
	readonly dataAccessOfferURL: string | null
	readonly disclosureNote: string
}

interface ModelCardSubsetJSON {
	readonly version?: string
	readonly training?: {
		readonly corpus_version?: string
		readonly data_access_offers?: ReadonlyArray<{
			readonly license?: string
			readonly sources?: readonly string[]
			readonly url?: string
		}>
	}
}

/**
 * Reads `model-card.json` and extracts the explicit ODbL-1.0 lineage disclosure for `model.mwn1`.
 */
export async function readBaseParserODbLLineage(modelCardPath: PathBuilderLike): Promise<BaseModelLineageDisclosure> {
	const card = await readLocalJSONFile<ModelCardSubsetJSON>(modelCardPath)
	const offers = card.training?.data_access_offers ?? []
	const odblOffer = offers.find((offer) => (offer.license ?? "").toUpperCase().includes("ODBL"))
	const odblSourceCount = odblOffer?.sources?.length ?? 0
	const hasODbLTrainingSources = odblOffer != null && odblSourceCount > 0
	const modelVersion = card.version ?? "unknown"
	const corpusVersion = card.training?.corpus_version ?? "unknown"

	return {
		modelCardPath: modelCardPath.toString(),
		modelVersion,
		corpusVersion,
		hasODbLTrainingSources,
		odblLicense: odblOffer?.license ?? null,
		odblSourceCount,
		dataAccessOfferURL: odblOffer?.url ?? null,
		disclosureNote: hasODbLTrainingSources
			? `Attached to frozen model.mwn1 (${modelVersion}, corpus ${corpusVersion}), whose parser training lineage includes ${odblSourceCount} ODbL-1.0 sources disclosed in model-card.json.`
			: `Attached to frozen model.mwn1 (${modelVersion}, corpus ${corpusVersion}) with no ODbL-1.0 training sources declared in model-card.json.`,
	}
}

const NON_LATIN_RE = /\p{L}/u
const LATIN_ONLY_RE = /^[\p{Script=Latin}\p{Nd}\p{P}\p{S}]+$/u

const ABBREVIATION_TOKENS = new Set([
	"st",
	"ave",
	"rd",
	"dr",
	"ln",
	"ct",
	"blvd",
	"pl",
	"trl",
	"pkwy",
	"hwy",
	"ste",
	"apt",
	"fl",
	"bldg",
	"ne",
	"nw",
	"se",
	"sw",
	"n",
	"s",
	"e",
	"w",
	"str",
	"ch",
	"av",
	"bd",
	"ул",
	"пр",
	"д",
	"кв",
])

const DIRECTIONAL_RE = /\b(?:n|s|e|w|ne|nw|se|sw|north|south|east|west)\b/iu
const SUFFIX_RE = /\b(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|way|blvd|boulevard|pl|place)\b/iu
const GELU_CUBIC_COEFF = 0.044715

function isAdjacentTransposition(a: string, b: string): boolean {
	const ca = [...a.toLowerCase()]
	const cb = [...b.toLowerCase()]

	if (ca.length !== cb.length || ca.length < 2) return false

	const diffs: number[] = []

	for (let i = 0; i < ca.length; i++) {
		if (ca[i] !== cb[i]) {
			diffs.push(i)
		}
	}

	return (
		diffs.length === 2 &&
		diffs[1] === diffs[0]! + 1 &&
		ca[diffs[0]!] === cb[diffs[1]!] &&
		ca[diffs[1]!] === cb[diffs[0]!]
	)
}

function editDistanceAtMostOne(a: string, b: string): boolean {
	const ca = [...a.toLowerCase()]
	const cb = [...b.toLowerCase()]

	if (Math.abs(ca.length - cb.length) > 1) return false

	let i = 0
	let j = 0
	let edits = 0

	while (i < ca.length && j < cb.length) {
		if (ca[i] === cb[j]) {
			i += 1
			j += 1
		} else {
			edits += 1

			if (edits > 1) return false

			if (ca.length > cb.length) {
				i += 1
			} else if (cb.length > ca.length) {
				j += 1
			} else {
				i += 1
				j += 1
			}
		}
	}

	if (i < ca.length || j < cb.length) {
		edits += 1
	}

	return edits === 1
}

/**
 * Assigns each segmented byte unit to one of the 12 explicit {@linkcode CORRUPTION_CLASS_NAMES}.
 *
 * Separates valid attributes (`clean`, `valid_non_latin`, `valid_exonym`, `valid_abbreviation`) from errors.
 */
export function labelTokensForCorruption(item: CorrectionEvalCase, units: readonly ByteUnit[]): CorruptionClass[] {
	const labels: CorruptionClass[] = units.map((unit) => {
		const lower = unit.text.toLowerCase()

		if (NON_LATIN_RE.test(unit.text) && !LATIN_ONLY_RE.test(unit.text)) {
			return CorruptionClass.ValidNonLatin
		}

		if (ABBREVIATION_TOKENS.has(lower)) {
			return CorruptionClass.ValidAbbreviation
		}

		return CorruptionClass.Clean
	})

	if (item.category === CorrectionCategory.Clean) {
		return labels
	}

	if (item.category === CorrectionCategory.Transliterated || item.category === CorrectionCategory.Colloquial) {
		for (let i = 0; i < units.length; i++) {
			if (labels[i] === CorruptionClass.Clean && /\p{L}/u.test(units[i]!.text)) {
				labels[i] = CorruptionClass.ValidExonym
			}
		}
	}

	if (item.category === CorrectionCategory.Ambiguous || item.expectAbstain) {
		for (let i = 0; i < units.length; i++) {
			if (labels[i] === CorruptionClass.Clean) {
				labels[i] = CorruptionClass.MalformedOrAmbiguous
			}
		}

		return labels
	}

	for (const change of item.acceptableFieldChanges) {
		if (change.kind === FieldChangeKind.Formatting || change.kind === FieldChangeKind.Abstain) {
			continue
		}

		if (change.kind === FieldChangeKind.Transliteration || change.kind === FieldChangeKind.AliasExpansion) {
			for (let i = 0; i < units.length; i++) {
				if (labels[i] === CorruptionClass.Clean && /\p{L}/u.test(units[i]!.text)) {
					labels[i] = CorruptionClass.ValidExonym
				}
			}

			continue
		}

		if (change.kind === FieldChangeKind.PostcodeRepair) {
			for (let i = 0; i < units.length; i++) {
				if (/^\d{4,6}$/u.test(units[i]!.text)) {
					labels[i] = CorruptionClass.WrongPostcode
				}
			}

			continue
		}

		if (change.kind === FieldChangeKind.LocalityRepair) {
			const fromFolded = change.from ? foldCorrectionInputText(change.from) : null

			for (let i = 0; i < units.length; i++) {
				const tokenFolded = foldCorrectionInputText(units[i]!.text)

				if (fromFolded ? fromFolded.includes(tokenFolded) : /\p{L}/u.test(units[i]!.text)) {
					labels[i] = CorruptionClass.AdjacentSuburb
				}
			}

			continue
		}

		if (change.kind === FieldChangeKind.CanonicalRewrite) {
			const from = change.from?.trim() ?? ""
			const to = change.to?.trim() ?? ""
			let targetClass: CorruptionClass = CorruptionClass.PhoneticOrOrthographic

			if (from && to) {
				if (isAdjacentTransposition(from, to)) {
					targetClass = CorruptionClass.Transposition
				} else if (editDistanceAtMostOne(from, to)) {
					targetClass = CorruptionClass.TypoEdit1
				} else if (!SUFFIX_RE.test(from) && SUFFIX_RE.test(to)) {
					targetClass = CorruptionClass.OmittedSuffix
				} else if (!DIRECTIONAL_RE.test(from) && DIRECTIONAL_RE.test(to)) {
					targetClass = CorruptionClass.OmittedDirectional
				}
			}

			const fromFolded = from ? foldCorrectionInputText(from) : null

			for (let i = 0; i < units.length; i++) {
				const tokenFolded = foldCorrectionInputText(units[i]!.text)

				if (fromFolded && tokenFolded.length && fromFolded.includes(tokenFolded)) {
					labels[i] = targetClass
				} else if (!fromFolded && /\p{L}/u.test(units[i]!.text) && labels[i] === CorruptionClass.Clean) {
					labels[i] = targetClass
				}
			}
		}
	}

	return labels
}

/**
 * Options for {@linkcode trainFrozenBackboneCorruptionHead}.
 */
export interface TrainCorruptionHeadOptions {
	readonly baseMWN1Bytes: Uint8Array
	readonly modelCardPath: PathBuilderLike
	readonly splitsDir: PathBuilderLike
	readonly bottleneckDim?: number
	readonly maxCases?: number
	readonly epochs?: number
	readonly learningRate?: number
	readonly weightDecay?: number
	readonly seed?: number
	readonly wasmInstance?: WebNeuralWASMInstance
	readonly wasmBytes?: Uint8Array
}

/**
 * Trained frozen-backbone `CORRUPTION` head weights, attached `MWN1` binary, and lineage receipt.
 */
export interface TrainedCorruptionHeadResult {
	readonly attached: AttachedCorruptionHeadResult
	readonly baseModelLineage: BaseModelLineageDisclosure
	readonly baseModelSHA256: string
	readonly attachedModelSHA256: string
	readonly parserParityVerified: boolean
	readonly maxParserLogitDiff: number
	readonly classes: readonly CorruptionClass[]
	readonly hiddenSize: number
	readonly bottleneckDim: number
	readonly headWeight: Float32Array
	readonly headBias: Float32Array
	readonly bottleneckWeight?: Float32Array
	readonly bottleneckBias?: Float32Array
	readonly metrics: {
		readonly createdAt: string
		readonly trainCasesUsed: number
		readonly trainTokensUsed: number
		readonly droppedByExclusionCount: number
		readonly classTokenCounts: Readonly<Record<CorruptionClass, number>>
		readonly epochs: number
		readonly initialLoss: number
		readonly finalLoss: number
	}
}

interface HiddenTokenSample {
	readonly h: Float32Array
	readonly label: number
}

function gelu(x: number): number {
	return 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + GELU_CUBIC_COEFF * x * x * x)))
}

function geluGrad(x: number): number {
	const c = Math.sqrt(2 / Math.PI)
	const inner = c * (x + GELU_CUBIC_COEFF * x * x * x)
	const th = Math.tanh(inner)
	const sech2 = 1 - th * th

	return 0.5 * (1 + th) + 0.5 * x * sech2 * c * (1 + 3 * GELU_CUBIC_COEFF * x * x)
}

function softmaxCrossEntropy(logits: Float32Array, target: number, probsOut: Float32Array): number {
	let maxLogit = Number.NEGATIVE_INFINITY

	for (const value of logits) {
		if (value > maxLogit) {
			maxLogit = value
		}
	}

	let sumExp = 0

	for (let c = 0; c < logits.length; c++) {
		const e = Math.exp(logits[c]! - maxLogit)

		probsOut[c] = e
		sumExp += e
	}

	const inv = 1 / sumExp

	for (let c = 0; c < logits.length; c++) {
		probsOut[c]! *= inv
	}

	return -Math.log(Math.max(probsOut[target]!, 1e-12))
}

async function extractFrozenHiddenSamples(opts: {
	readonly baseMWN1Bytes: Uint8Array
	readonly byteWindow: number
	readonly trainCases: readonly CorrectionEvalCase[]
	readonly wasmInstance?: WebNeuralWASMInstance
	readonly wasmBytes?: Uint8Array
}): Promise<{
	readonly samples: HiddenTokenSample[]
	readonly classTokenCounts: Record<CorruptionClass, number>
}> {
	const probeMWN1 = attachIdentityHiddenProbe(opts.baseMWN1Bytes)

	const probeRunner = await WebNeuralWASMRunner.fromBytes(probeMWN1, {
		...(opts.wasmInstance ? { wasmInstance: opts.wasmInstance } : {}),
		...(opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : {}),
	})

	const samples: HiddenTokenSample[] = []

	const classTokenCounts = Object.fromEntries(CORRUPTION_CLASS_NAMES.map((c) => [c, 0])) as Record<
		CorruptionClass,
		number
	>

	try {
		for (const item of opts.trainCases) {
			const units = segmentByteUnits(item.input)

			if (!units.length) continue

			const out = await probeRunner.inferByteStem(units, opts.byteWindow, null, null, null, undefined, {
				includeAddressSystemLogits: false,
				includeOutcomeLogits: false,
				includeGrammarLogits: false,
				includeSpanScores: false,
				includeCorruptionLogits: true,
				includeEmbedding: false,
			})

			const hiddenRows = out.corruptionLogits

			if (!hiddenRows) continue

			const labels = labelTokensForCorruption(item, units.slice(0, hiddenRows.length))

			for (let t = 0; t < hiddenRows.length; t++) {
				const cls = labels[t]!
				const idx = CORRUPTION_CLASS_INDEX[cls]

				classTokenCounts[cls] += 1
				samples.push({ h: Float32Array.from(hiddenRows[t]!), label: idx })
			}
		}
	} finally {
		await probeRunner.release()
	}

	return { samples, classTokenCounts }
}

function fitCorruptionHeadWeights(opts: {
	readonly samples: readonly HiddenTokenSample[]
	readonly hidden: number
	readonly numClasses: number
	readonly bottleneckDim: number
	readonly epochs: number
	readonly lr: number
	readonly wd: number
	readonly seed: number
}): {
	readonly headWeight: Float32Array
	readonly headBias: Float32Array
	readonly bottleneckWeight?: Float32Array
	readonly bottleneckBias?: Float32Array
	readonly initialLoss: number
	readonly finalLoss: number
} {
	const { samples, hidden, numClasses, bottleneckDim, epochs, lr, wd, seed } = opts
	const rand = mulberry32(seed)

	const initWeight = (rows: number, cols: number): Float32Array => {
		const scale = Math.sqrt(2 / (rows + cols))
		const arr = new Float32Array(rows * cols)

		for (let i = 0; i < arr.length; i++) {
			arr[i] = (rand() * 2 - 1) * scale
		}

		return arr
	}

	const bottleneckWeight = bottleneckDim > 0 ? initWeight(bottleneckDim, hidden) : undefined
	const bottleneckBias = bottleneckDim > 0 ? new Float32Array(bottleneckDim) : undefined
	const headWeight = bottleneckDim > 0 ? initWeight(numClasses, bottleneckDim) : initWeight(numClasses, hidden)
	const headBias = new Float32Array(numClasses)

	const logits = new Float32Array(numClasses)
	const probs = new Float32Array(numClasses)
	const preAct = bottleneckDim > 0 ? new Float32Array(bottleneckDim) : null
	const act = bottleneckDim > 0 ? new Float32Array(bottleneckDim) : null
	const dAct = bottleneckDim > 0 ? new Float32Array(bottleneckDim) : null
	const indices = Array.from({ length: samples.length }, (_, i) => i)
	const epochLosses: number[] = []

	for (let epoch = 0; epoch < epochs; epoch++) {
		shuffleWith(indices, rand)
		let epochLoss = 0

		for (const sampleIdx of indices) {
			const { h, label } = samples[sampleIdx]!

			if (bottleneckDim > 0 && bottleneckWeight && bottleneckBias && preAct && act && dAct) {
				for (let b = 0; b < bottleneckDim; b++) {
					let sum = bottleneckBias[b]!
					const row = b * hidden

					for (let j = 0; j < hidden; j++) {
						sum += bottleneckWeight[row + j]! * h[j]!
					}

					preAct[b] = sum
					act[b] = gelu(sum)
				}

				for (let c = 0; c < numClasses; c++) {
					let sum = headBias[c]!
					const row = c * bottleneckDim

					for (let b = 0; b < bottleneckDim; b++) {
						sum += headWeight[row + b]! * act[b]!
					}

					logits[c] = sum
				}

				epochLoss += softmaxCrossEntropy(logits, label, probs)
				dAct.fill(0)

				for (let c = 0; c < numClasses; c++) {
					const grad = probs[c]! - (c === label ? 1 : 0)
					const row = c * bottleneckDim

					headBias[c]! -= lr * grad

					for (let b = 0; b < bottleneckDim; b++) {
						const w = headWeight[row + b]!

						dAct[b]! += grad * w
						headWeight[row + b] = w - lr * (grad * act[b]! + wd * w)
					}
				}

				for (let b = 0; b < bottleneckDim; b++) {
					const gradB = dAct[b]! * geluGrad(preAct[b]!)
					const row = b * hidden

					bottleneckBias[b]! -= lr * gradB

					for (let j = 0; j < hidden; j++) {
						const w = bottleneckWeight[row + j]!

						bottleneckWeight[row + j] = w - lr * (gradB * h[j]! + wd * w)
					}
				}
			} else {
				for (let c = 0; c < numClasses; c++) {
					let sum = headBias[c]!
					const row = c * hidden

					for (let j = 0; j < hidden; j++) {
						sum += headWeight[row + j]! * h[j]!
					}

					logits[c] = sum
				}

				epochLoss += softmaxCrossEntropy(logits, label, probs)

				for (let c = 0; c < numClasses; c++) {
					const grad = probs[c]! - (c === label ? 1 : 0)
					const row = c * hidden

					headBias[c]! -= lr * grad

					for (let j = 0; j < hidden; j++) {
						const w = headWeight[row + j]!

						headWeight[row + j] = w - lr * (grad * h[j]! + wd * w)
					}
				}
			}
		}

		epochLosses.push(epochLoss / samples.length)
	}

	return {
		headWeight,
		headBias,
		...(bottleneckWeight ? { bottleneckWeight } : {}),
		...(bottleneckBias ? { bottleneckBias } : {}),
		initialLoss: epochLosses[0] ?? 0,
		finalLoss: epochLosses.at(-1) ?? 0,
	}
}

async function verifyParserLogitsParity(opts: {
	readonly baseMWN1Bytes: Uint8Array
	readonly attachedMWN1Bytes: Uint8Array
	readonly byteWindow: number
	readonly sampleCases: readonly CorrectionEvalCase[]
	readonly wasmInstance?: WebNeuralWASMInstance
	readonly wasmBytes?: Uint8Array
}): Promise<number> {
	const baseRunner = await WebNeuralWASMRunner.fromBytes(opts.baseMWN1Bytes, {
		...(opts.wasmInstance ? { wasmInstance: opts.wasmInstance } : {}),
		...(opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : {}),
	})

	const attachedRunner = await WebNeuralWASMRunner.fromBytes(opts.attachedMWN1Bytes, {
		...(opts.wasmInstance ? { wasmInstance: opts.wasmInstance } : {}),
		...(opts.wasmBytes ? { wasmBytes: opts.wasmBytes } : {}),
	})

	let maxDiff = 0

	try {
		for (const item of opts.sampleCases) {
			const units = segmentByteUnits(item.input)

			if (!units.length) continue

			const baseOut = await baseRunner.inferByteStem(units, opts.byteWindow)
			const attOut = await attachedRunner.inferByteStem(units, opts.byteWindow)

			for (let t = 0; t < baseOut.logits.length; t++) {
				const bRow = baseOut.logits[t]!
				const aRow = attOut.logits[t]!

				for (let c = 0; c < bRow.length; c++) {
					const diff = Math.abs(bRow[c]! - aRow[c]!)

					if (diff > maxDiff) {
						maxDiff = diff
					}
				}
			}
		}
	} finally {
		await Promise.all([baseRunner.release(), attachedRunner.release()])
	}

	return maxDiff
}

/**
 * Trains a frozen-backbone `CORRUPTION` head on `model.mwn1` hidden states over `train.jsonl`.
 *
 * Attaches the head onto a copy of `model.mwn1` and verifies bit-for-bit parser logits parity.
 */
export async function trainFrozenBackboneCorruptionHead(
	options: TrainCorruptionHeadOptions
): Promise<TrainedCorruptionHeadResult> {
	const parsed = readMWN1(options.baseMWN1Bytes)
	const hidden = parsed.config.hiddenSize
	const byteWindow = parsed.config.byteWindow
	const numClasses = CORRUPTION_CLASS_NAMES.length
	const bottleneckDim = options.bottleneckDim ?? 0
	const epochs = options.epochs ?? 8
	const lr = options.learningRate ?? 0.05
	const wd = options.weightDecay ?? 1e-4
	const seed = options.seed ?? 42
	const maxCases = options.maxCases ?? 2000

	const [baseModelLineage, filter] = await Promise.all([
		readBaseParserODbLLineage(options.modelCardPath),
		loadCorrectionSplitExclusionFilter(options.splitsDir),
	])

	const trainCases: CorrectionEvalCase[] = []
	let droppedByExclusionCount = 0
	const trainPath = resolvePath(options.splitsDir, "train.jsonl")

	for await (const item of JSONSpliterator.fromAsync<CorrectionEvalCase>(trainPath.toString())) {
		if (trainCases.length >= maxCases) break

		if (
			isExcludedBySplitFilter(filter, {
				groupID: item.entityGroupID,
				texts: [item.input],
				addressKey: item.addressKey,
			})
		) {
			droppedByExclusionCount += 1

			continue
		}

		trainCases.push(item)
	}

	if (!trainCases.length) {
		throw new Error(`no eligible training cases found in ${trainPath}`)
	}

	const { samples, classTokenCounts } = await extractFrozenHiddenSamples({
		baseMWN1Bytes: options.baseMWN1Bytes,
		byteWindow,
		trainCases,
		...(options.wasmInstance ? { wasmInstance: options.wasmInstance } : {}),
		...(options.wasmBytes ? { wasmBytes: options.wasmBytes } : {}),
	})

	if (!samples.length) {
		throw new Error("extracted zero token hidden states from frozen model.mwn1")
	}

	const fitted = fitCorruptionHeadWeights({
		samples,
		hidden,
		numClasses,
		bottleneckDim,
		epochs,
		lr,
		wd,
		seed,
	})

	const attached = attachCorruptionHeadToMWN1(options.baseMWN1Bytes, {
		numClasses,
		bottleneckDim,
		...(fitted.bottleneckWeight ? { bottleneckWeight: fitted.bottleneckWeight } : {}),
		...(fitted.bottleneckBias ? { bottleneckBias: fitted.bottleneckBias } : {}),
		headWeight: fitted.headWeight,
		headBias: fitted.headBias,
	})

	const maxParserLogitDiff = await verifyParserLogitsParity({
		baseMWN1Bytes: options.baseMWN1Bytes,
		attachedMWN1Bytes: attached.bytes,
		byteWindow,
		sampleCases: trainCases.slice(0, Math.min(5, trainCases.length)),
		...(options.wasmInstance ? { wasmInstance: options.wasmInstance } : {}),
		...(options.wasmBytes ? { wasmBytes: options.wasmBytes } : {}),
	})

	if (maxParserLogitDiff !== 0) {
		throw new Error(`parser parity check failed after attaching CORRUPTION head: max logit diff ${maxParserLogitDiff}`)
	}

	return {
		attached,
		baseModelLineage,
		baseModelSHA256: sha256Hex(options.baseMWN1Bytes),
		attachedModelSHA256: sha256Hex(attached.bytes),
		parserParityVerified: true,
		maxParserLogitDiff,
		classes: CORRUPTION_CLASS_NAMES,
		hiddenSize: hidden,
		bottleneckDim,
		headWeight: fitted.headWeight,
		headBias: fitted.headBias,
		...(fitted.bottleneckWeight ? { bottleneckWeight: fitted.bottleneckWeight } : {}),
		...(fitted.bottleneckBias ? { bottleneckBias: fitted.bottleneckBias } : {}),
		metrics: {
			createdAt: isoSecondsUTC(),
			trainCasesUsed: trainCases.length,
			trainTokensUsed: samples.length,
			droppedByExclusionCount,
			classTokenCounts,
			epochs,
			initialLoss: fitted.initialLoss,
			finalLoss: fitted.finalLoss,
		},
	}
}
