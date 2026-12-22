// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Programmatic token-diff error supervision and exclusion-audited writer for training
 * the frozen-backbone `CORRUPTION` head strictly on `train.jsonl` clusters.
 */

import { sha256File, sha256Hex } from "@mailwoman/core/crypto/hash"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { CORRUPTION_CLASSES, type CorruptionClass, isCorruptionErrorClass } from "@mailwoman/neural/mwn1/corruption"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	type CorruptionSupervisionRecord,
	type ErrorSupervisionExclusionFilter,
	isExcludedFromSupervision,
} from "#tools/eval-harness/correction/error/supervision/generators"
import { foldCorrectionInputText } from "#tools/eval-harness/correction/schema"

export {
	alignCorruptionTokenLabels,
	type AlignCorruptionInput,
	type AlignedCorruptionResult,
	type AlignedCorruptionToken,
} from "#tools/eval-harness/correction/error/supervision/align"

export {
	DEFAULT_GEMINI_CORRUPTION_MODEL,
	generateDeterministicCorruptions,
	generateGeminiCorruptions,
	isExcludedFromSupervision,
	type CorruptionSupervisionRecord,
	type ErrorSupervisionExclusionFilter,
} from "#tools/eval-harness/correction/error/supervision/generators"

/**
 * Schema version written to error-supervision manifests.
 */
export const CORRUPTION_SUPERVISION_SCHEMA_VERSION = 1

/**
 * Summary manifest written beside `train-errors.jsonl`.
 */
export interface CorruptionSupervisionManifest {
	readonly schemaVersion: typeof CORRUPTION_SUPERVISION_SCHEMA_VERSION
	readonly createdAt: string
	readonly splitsDir: string
	readonly trainSplitSHA256: string
	readonly exclusionSplitSHA256: Readonly<Record<string, string>>
	readonly outputFile: string
	readonly outputSHA256: string
	readonly totalRecords: number
	readonly errorRecords: number
	readonly cleanControlRecords: number
	readonly geminiRecords: number
	readonly droppedByExclusionCount: number
	readonly verifiedZeroOverlapWithHeldout: true
	readonly totalTokens: number
	readonly errorTokens: number
	readonly classTokenCounts: Readonly<Record<CorruptionClass, number>>
	readonly recordsByPerturbation: Readonly<Record<string, number>>
}

interface ExclusionKeyRow {
	entityGroupID?: string
	linkedAliasGroupIDs?: readonly string[]
	input?: string
	addressKey?: string | null
}

/**
 * Loads `dev.jsonl`, `calibration.jsonl`, and `confirm.jsonl` solely as an exclusion key set.
 *
 * Reads only group IDs, folded input text, and address keys without inspecting targets.
 */
export async function loadErrorSupervisionExclusionFilter(
	splitsDir: PathBuilderLike
): Promise<ErrorSupervisionExclusionFilter> {
	const dir = PathBuilder.from(splitsDir)
	const excludedGroups = new Set<string>()
	const excludedFoldedTexts = new Set<string>()
	const excludedAddressKeys = new Set<string>()
	const splitSHA256: Record<string, string> = {}
	const rowsScanned: Record<string, number> = {}

	for (const split of ["dev", "calibration", "confirm"] as const) {
		const filePath = dir(`${split}.jsonl`)

		if (!(await pathExists(filePath))) {
			throw new Error(`mandatory held-out exclusion split missing: ${filePath.toString()}`)
		}

		splitSHA256[split] = await sha256File(filePath)
		let count = 0

		for await (const row of JSONSpliterator.fromAsync<ExclusionKeyRow>(filePath)) {
			count += 1

			if (row.entityGroupID) {
				excludedGroups.add(row.entityGroupID)
			}

			if (row.linkedAliasGroupIDs) {
				for (const alias of row.linkedAliasGroupIDs) {
					if (alias) {
						excludedGroups.add(alias)
					}
				}
			}

			if (row.input) {
				const folded = foldCorrectionInputText(row.input)

				if (folded.length) {
					excludedFoldedTexts.add(folded)
				}
			}

			if (row.addressKey) {
				excludedAddressKeys.add(row.addressKey)
			}
		}

		rowsScanned[split] = count
	}

	return {
		excludedGroups,
		excludedFoldedTexts,
		excludedAddressKeys,
		splitSHA256,
		rowsScanned,
	}
}

/**
 * Asserts zero overlap between emitted supervision records and the held-out exclusion filter.
 *
 * @throws When any emitted record collides with `dev`, `calibration`, or `confirm`.
 */
export function assertZeroSupervisionOverlap(
	records: readonly CorruptionSupervisionRecord[],
	filter: ErrorSupervisionExclusionFilter
): void {
	for (const rec of records) {
		if (
			isExcludedFromSupervision(filter, {
				entityGroupID: rec.entityGroupID,
				linkedAliasGroupIDs: rec.linkedAliasGroupIDs,
				addressKey: rec.addressKey,
				texts: [rec.cleanAddress, rec.corruptedAddress],
			})
		) {
			throw new Error(
				`error supervision leakage detected for record ${rec.recordID} (source=${rec.sourceCaseID}, group=${rec.entityGroupID})`
			)
		}
	}
}

/**
 * Writes `train-errors.jsonl` and `MANIFEST.json` after verifying zero overlap against held-out splits.
 */
export async function writeCorruptionSupervisionDataset(input: {
	records: readonly CorruptionSupervisionRecord[]
	outDir: PathBuilderLike
	splitsDir: PathBuilderLike
	trainSplitSHA256: string
	exclusionFilter: ErrorSupervisionExclusionFilter
	droppedByExclusionCount: number
	filename?: string
	createdAt?: string
}): Promise<{
	outFile: PathBuilder
	manifestFile: PathBuilder
	manifest: CorruptionSupervisionManifest
}> {
	assertZeroSupervisionOverlap(input.records, input.exclusionFilter)

	const outDir = PathBuilder.from(input.outDir)
	const filename = input.filename ?? "train-errors.jsonl"
	const outFile = outDir(filename)
	const manifestFile = outDir("MANIFEST.json")

	await makeDirectories(outDir)

	const jsonlText = input.records.length ? `${input.records.map((rec) => stringifyJSON(rec)).join("\n")}\n` : ""

	await writeLocalTextFile(jsonlText, outFile)

	const outputSHA256 = sha256Hex(jsonlText)

	const classTokenCounts = Object.fromEntries(CORRUPTION_CLASSES.map((c) => [c, 0])) as Record<CorruptionClass, number>
	const recordsByPerturbation: Record<string, number> = {}
	let totalTokens = 0
	let errorTokens = 0
	let errorRecords = 0
	let cleanControlRecords = 0
	let geminiRecords = 0

	for (const rec of input.records) {
		recordsByPerturbation[rec.perturbationKind] = (recordsByPerturbation[rec.perturbationKind] ?? 0) + 1

		if (rec.hasError) {
			errorRecords += 1
		} else {
			cleanControlRecords += 1
		}

		if (rec.generator === "gemini") {
			geminiRecords += 1
		}

		for (const label of rec.labels) {
			classTokenCounts[label] += 1
			totalTokens += 1

			if (isCorruptionErrorClass(label)) {
				errorTokens += 1
			}
		}
	}

	const manifest: CorruptionSupervisionManifest = {
		schemaVersion: CORRUPTION_SUPERVISION_SCHEMA_VERSION,
		createdAt: input.createdAt ?? new Date().toISOString(),
		splitsDir: PathBuilder.from(input.splitsDir).toString(),
		trainSplitSHA256: input.trainSplitSHA256,
		exclusionSplitSHA256: input.exclusionFilter.splitSHA256,
		outputFile: filename,
		outputSHA256,
		totalRecords: input.records.length,
		errorRecords,
		cleanControlRecords,
		geminiRecords,
		droppedByExclusionCount: input.droppedByExclusionCount,
		verifiedZeroOverlapWithHeldout: true,
		totalTokens,
		errorTokens,
		classTokenCounts,
		recordsByPerturbation,
	}

	await writeLocalJSONFileAtomically(manifest, manifestFile)

	return { outFile, manifestFile, manifest }
}
