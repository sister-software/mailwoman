// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-ODbL span-to-record contrastive training pair builder for `span-embed.mwn1`.
 *
 * Builds multi-alias, cross-script, and confusable hard-negative pairs from WOF non-ODbL
 * alternate names, permissive national keyed layers, and zero-ODbL `train.jsonl` groups.
 * Refuses ODbL, share-alike, OSM, private, or BYOD inputs and enforces zero overlap
 * with `dev`, `calibration`, and `confirm` splits.
 */

import { mulberry32 } from "@mailwoman/core/math/random"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { isoSecondsUTC } from "@mailwoman/sdk/values/time"
import { resolvePath, type PathBuilderLike } from "path-ts"

import { foldCorrectionInputText } from "#tools/eval-harness/correction/schema"
import {
	extractCorrectionTrainPairs,
	extractKeyedLayerPairs,
	extractWOFNonODbLPairs,
	WOF_PERMISSIVE_LICENSE,
} from "#tools/training/span-embed/pairs/extract"
import {
	type AdmittedPairSourceSummary,
	assertAdmissibleZeroODbLSource,
	checkZeroODbLRowOrigin,
	type CorrectionSplitExclusionFilter,
	loadCorrectionSplitExclusionFilter,
	type RefusedPairSourceSummary,
	type SpanEmbedPairRecord,
	SpanPairKind,
} from "#tools/training/span-embed/pairs/policy"

/**
 * Schema version of the `span-embed` pair manifest.
 */
export const SPAN_EMBED_PAIRS_SCHEMA_VERSION = 1

/**
 * Complete manifest written alongside `pairs.jsonl` for `trainer train-embed` and `TRAINING.json`.
 */
export interface SpanEmbedPairsManifest {
	readonly schemaVersion: typeof SPAN_EMBED_PAIRS_SCHEMA_VERSION
	readonly createdAt: string
	readonly seed: number
	readonly lineage: "zero-odbl"
	readonly pairsFile: string
	readonly pairsSHA256: string
	readonly admittedSources: readonly AdmittedPairSourceSummary[]
	readonly refusedSources: readonly RefusedPairSourceSummary[]
	readonly splitIsolation: {
		readonly filesHashed: Readonly<Record<string, string>>
		readonly rowsScanned: Readonly<Record<string, number>>
		readonly excludedGroups: number
		readonly excludedFoldedTexts: number
		readonly excludedAddressKeys: number
		readonly droppedByExclusionCount: number
		readonly postEmissionOverlapCount: 0
	}
	readonly totals: {
		readonly pairs: number
		readonly hardNegatives: number
		readonly uniqueGroups: number
		readonly withCoordinates: number
		readonly byCountry: Readonly<Record<string, number>>
		readonly byScript: Readonly<Record<string, number>>
		readonly byKind: Readonly<Record<SpanPairKind, number>>
	}
}

/**
 * Input configuration for {@linkcode buildZeroODbLSpanPairs}.
 */
export interface BuildSpanPairsOptions {
	/**
	 * Directory containing `dev.jsonl`, `calibration.jsonl`, `confirm.jsonl`, and `train.jsonl`.
	 */
	readonly splitsDir: PathBuilderLike
	/**
	 * Path to WOF `candidate.db` for non-ODbL alternate names and exonyms (optional).
	 */
	readonly candidateDBPath?: PathBuilderLike | null
	/**
	 * Keyed national layer `lookup.db` paths (for example permissive `us`, `no`, `fr` layers).
	 */
	readonly keyedLayerPaths?: ReadonlyArray<{
		readonly country: string
		readonly lookupDBPath: PathBuilderLike
	}>
	/**
	 * Output path for `pairs.jsonl`.
	 */
	readonly outPairsPath: PathBuilderLike
	/**
	 * Output path for `MANIFEST.json`.
	 */
	readonly outManifestPath: PathBuilderLike
	/**
	 * Deterministic PRNG seed for sampling and hard-negative selection.
	 */
	readonly seed?: number
	/**
	 * Maximum pairs emitted from WOF alt names/exonyms.
	 */
	readonly maxWOFPairs?: number
	/**
	 * Maximum pairs emitted per keyed national layer.
	 */
	readonly maxPairsPerKeyedLayer?: number
	/**
	 * Maximum pairs emitted from `train.jsonl`.
	 */
	readonly maxCorrectionTrainPairs?: number
	/**
	 * Maximum hard negatives attached per pair.
	 */
	readonly maxHardNegatives?: number
	/**
	 * When `true`, skips `train.jsonl` even if present.
	 */
	readonly skipCorrectionTrain?: boolean
}

/**
 * Asserts zero overlap between emitted training pairs and the `dev`, `calibration`,
 * and `confirm` exclusion filter.
 */
export function assertZeroSpanPairOverlap(
	pairs: readonly SpanEmbedPairRecord[],
	filter: CorrectionSplitExclusionFilter
): void {
	for (const pair of pairs) {
		assertAdmissibleZeroODbLSource({ source: pair.source, license: pair.license })

		const groupOriginRefusal = checkZeroODbLRowOrigin({ entityGroupID: pair.groupID })

		if (groupOriginRefusal != null) {
			throw new Error(`zero-ODbL admission refused: ${groupOriginRefusal.reason}`)
		}

		if (filter.excludedGroups.has(pair.groupID)) {
			throw new Error(`split-isolation violation: emitted pair ${pair.pairID} groupID ${pair.groupID} is held out`)
		}

		for (const text of [pair.query, pair.positive, ...pair.negatives]) {
			const folded = foldCorrectionInputText(text)

			if (folded.length && filter.excludedFoldedTexts.has(folded)) {
				throw new Error(`split-isolation violation: emitted pair ${pair.pairID} text "${text}" overlaps held-out split`)
			}
		}
	}
}

/**
 * Builds zero-ODbL span-to-record training pairs, enforces split isolation,
 * and writes `pairs.jsonl` and `MANIFEST.json`.
 */
export async function buildZeroODbLSpanPairs(options: BuildSpanPairsOptions): Promise<SpanEmbedPairsManifest> {
	const seed = options.seed ?? 42
	const rand = mulberry32(seed)
	const maxHardNegatives = options.maxHardNegatives ?? 4
	const filter = await loadCorrectionSplitExclusionFilter(options.splitsDir)

	const allPairs: SpanEmbedPairRecord[] = []
	const admittedSources: AdmittedPairSourceSummary[] = []
	const refusedSources: RefusedPairSourceSummary[] = []
	let droppedByExclusionCount = 0

	if (options.candidateDBPath != null) {
		const wof = await extractWOFNonODbLPairs({
			candidateDBPath: options.candidateDBPath,
			filter,
			maxPairs: options.maxWOFPairs ?? 50_000,
			maxHardNegatives,
			rand,
		})

		allPairs.push(...wof.pairs)
		droppedByExclusionCount += wof.droppedByExclusion

		if (wof.pairs.length) {
			admittedSources.push({
				source: "wof-permissive",
				license: WOF_PERMISSIVE_LICENSE,
				tier: "shipped",
				kind: SpanPairKind.WOFAlias,
				pairCount: wof.pairs.length,
				negativeCount: wof.pairs.reduce((acc, p) => acc + p.negatives.length, 0),
				drawsWeight: 1,
			})
		}
	}

	for (const layer of options.keyedLayerPaths ?? []) {
		const res = await extractKeyedLayerPairs({
			country: layer.country,
			lookupDBPath: layer.lookupDBPath,
			filter,
			maxPairs: options.maxPairsPerKeyedLayer ?? 25_000,
			maxHardNegatives,
			rand,
		})

		allPairs.push(...res.pairs)
		droppedByExclusionCount += res.droppedByExclusion

		if (res.admittedSource) {
			admittedSources.push(res.admittedSource)
		}

		if (res.refusedSource) {
			refusedSources.push(res.refusedSource)
		}
	}

	if (!options.skipCorrectionTrain) {
		const trainPath = resolvePath(options.splitsDir, "train.jsonl")

		const corr = await extractCorrectionTrainPairs({
			trainPath,
			filter,
			maxPairs: options.maxCorrectionTrainPairs ?? 25_000,
			maxHardNegatives,
			rand,
		})

		allPairs.push(...corr.pairs)
		droppedByExclusionCount += corr.droppedByExclusion
		refusedSources.push(...corr.refusedSources)

		for (const [source, counts] of corr.admittedBySource.entries()) {
			admittedSources.push({
				source,
				license: "CC0-1.0",
				tier: "shipped",
				kind: SpanPairKind.CorrectionTrain,
				pairCount: counts.pairs,
				negativeCount: counts.negatives,
				drawsWeight: 1,
			})
		}
	}

	// Post-emission guard: assert zero overlap with dev, calibration, and confirm.
	assertZeroSpanPairOverlap(allPairs, filter)

	const lines = allPairs.map((record) => stringifyJSON(record))
	const body = lines.length ? `${lines.join("\n")}\n` : ""

	await writeLocalTextFile(body, options.outPairsPath)
	const pairsSHA256 = sha256Hex(body)

	const byCountry: Record<string, number> = {}
	const byScript: Record<string, number> = {}

	const byKind: Record<SpanPairKind, number> = {
		wof_alias: 0,
		keyed_register: 0,
		correction_train: 0,
	}

	const uniqueGroups = new Set<string>()
	let hardNegatives = 0
	let withCoordinates = 0

	for (const pair of allPairs) {
		uniqueGroups.add(pair.groupID)
		hardNegatives += pair.negatives.length

		if (
			typeof pair.lat === "number" &&
			typeof pair.lon === "number" &&
			Number.isFinite(pair.lat) &&
			Number.isFinite(pair.lon)
		) {
			withCoordinates += 1
		}

		byCountry[pair.country] = (byCountry[pair.country] ?? 0) + 1
		byScript[pair.script] = (byScript[pair.script] ?? 0) + 1
		byKind[pair.kind] += 1
	}

	const manifest: SpanEmbedPairsManifest = {
		schemaVersion: SPAN_EMBED_PAIRS_SCHEMA_VERSION,
		createdAt: isoSecondsUTC(),
		seed,
		lineage: "zero-odbl",
		pairsFile: options.outPairsPath.toString(),
		pairsSHA256,
		admittedSources,
		refusedSources,
		splitIsolation: {
			filesHashed: filter.filesHashed,
			rowsScanned: filter.rowsScanned,
			excludedGroups: filter.excludedGroups.size,
			excludedFoldedTexts: filter.excludedFoldedTexts.size,
			excludedAddressKeys: filter.excludedAddressKeys.size,
			droppedByExclusionCount,
			postEmissionOverlapCount: 0,
		},
		totals: {
			pairs: allPairs.length,
			hardNegatives,
			uniqueGroups: uniqueGroups.size,
			withCoordinates,
			byCountry,
			byScript,
			byKind,
		},
	}

	await writeLocalJSONFile(manifest, options.outManifestPath)

	return manifest
}
