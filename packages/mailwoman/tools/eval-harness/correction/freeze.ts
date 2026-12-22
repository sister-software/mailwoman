// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Freezes grouped multilingual correction evaluation splits with checksums and an audit receipt.
 *
 * Also reloads a frozen directory to verify checksums, zero overlap, and per-script power.
 */

import { sha256File, sha256Hex } from "@mailwoman/core/crypto/hash"
import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { canonicalJSON, stringifyJSON } from "@mailwoman/core/values/json"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import { type AtlasVerificationSummary, verifyAtlasSearchability } from "#tools/eval-harness/correction/atlas"
import {
	assertZeroCorrectionOverlap,
	auditCleanScriptPower,
	auditCorrectionSplitOverlap,
	auditHardNegativePower,
	type CleanScriptPowerAuditResult,
	DEFAULT_CLEAN_CONFIDENCE,
	DEFAULT_CLEAN_MAX_ERROR_RATE,
	type HardNegativeSplitAuditResult,
	type OverlapAuditResult,
} from "#tools/eval-harness/correction/audit"
import {
	DEFAULT_SPLIT_RATIOS,
	type ExcludedSyntheticStressCollision,
	groupAndSplitCorrectionCases,
	type SplitRatios,
} from "#tools/eval-harness/correction/grouping"
import {
	ALL_CORRECTION_SPLITS,
	type AtlasSearchableStatus,
	CORRECTION_SPLIT_SCHEMA_VERSION,
	type CorrectionCategory,
	type CorrectionEvalCase,
	CorrectionEvalCaseSchema,
	type CorrectionSplit,
	REAL_CORRECTION_SPLITS,
	type RealCorrectionSplit,
	type TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"
import type { LoadedSourceSummary } from "#tools/eval-harness/correction/sources/repo"

/**
 * Default split version directory under `$MAILWOMAN_DATA_ROOT/eval/correction-splits/`.
 */
export const DEFAULT_CORRECTION_SPLIT_VERSION = "v2"

/**
 * Default seed used when freezing correction evaluation splits.
 */
export const DEFAULT_CORRECTION_FREEZE_SEED = "correction-splits-v2-2026-12-22"

/**
 * Default output directory under `$MAILWOMAN_DATA_ROOT`.
 */
export function defaultCorrectionSplitDir(
	dataRoot?: PathBuilderLike,
	version: string = DEFAULT_CORRECTION_SPLIT_VERSION
): PathBuilder {
	if (dataRoot != null) {
		return PathBuilder.from(dataRoot)("eval", "correction-splits", version)
	}

	return dataRootPath("eval", "correction-splits", version)
}

/**
 * Metadata for one frozen JSONL split file.
 */
export interface FrozenSplitFileEntry {
	split: CorrectionSplit
	filename: string
	rows: number
	clusters: number
	sha256: string
}

/**
 * Breakdown counts written into the frozen manifest for reproducibility and reporting.
 */
export interface CorrectionSplitSummaryCounts {
	totalCases: number
	realCases: number
	syntheticStressCases: number
	bySplit: Record<CorrectionSplit, number>
	byCategory: Record<CorrectionCategory, number>
	byScript: Record<string, number>
	bySource: Record<string, number>
	byAtlasSearchable: Record<AtlasSearchableStatus, number>
	byTrainingExposure: Record<TrainingExposureStatus, number>
	bySplitAndCategory: Record<CorrectionSplit, Record<string, number>>
	bySplitAndScript: Record<CorrectionSplit, Record<string, number>>
}

/**
 * Frozen correction evaluation split manifest (`MANIFEST.json`).
 */
export interface CorrectionSplitManifest {
	schemaVersion: typeof CORRECTION_SPLIT_SCHEMA_VERSION
	datasetID: string
	version: string
	createdAt: string
	seed: string
	ratios: SplitRatios
	groupingPolicy: string
	sources: LoadedSourceSummary[]
	atlasVerification: AtlasVerificationSummary | null
	excludedSyntheticStressCollisions: ExcludedSyntheticStressCollision[]
	counts: CorrectionSplitSummaryCounts
	files: Record<CorrectionSplit, FrozenSplitFileEntry>
	auditReceiptFile: {
		filename: string
		sha256: string
	}
}

/**
 * Frozen audit receipt (`AUDIT_RECEIPT.json`).
 */
export interface CorrectionSplitAuditReceipt {
	schemaVersion: typeof CORRECTION_SPLIT_SCHEMA_VERSION
	datasetID: string
	version: string
	createdAt: string
	overlapAudit: OverlapAuditResult
	cleanScriptPowerAudit: CleanScriptPowerAuditResult
	hardNegativeAudit: HardNegativeSplitAuditResult
}

/**
 * Return value of {@linkcode freezeCorrectionSplits}.
 */
export interface FreezeCorrectionSplitsResult {
	outDir: PathBuilder
	manifest: CorrectionSplitManifest
	receipt: CorrectionSplitAuditReceipt
	splits: Record<CorrectionSplit, CorrectionEvalCase[]>
}

/**
 * Return value of {@linkcode verifyFrozenCorrectionSplits}.
 */
export interface VerifyFrozenCorrectionSplitsResult {
	dir: PathBuilder
	manifest: CorrectionSplitManifest
	overlapAudit: OverlapAuditResult
	cleanScriptPowerAudit: CleanScriptPowerAuditResult
	hardNegativeAudit: HardNegativeSplitAuditResult
	checksumsVerified: number
}

const GROUPING_POLICY_DESCRIPTION =
	"Real cases are merged into connected components by canonical entityGroupID, linkedAliasGroupIDs, " +
	"folded input text (foldKeyText / foldNFKCWhitespace), and canonical addressKey before splitting into " +
	"train, dev, calibration, and confirm. Synthetic stress cases are quarantined in synthetic_stress and " +
	"excluded when colliding with any real cluster."

function serializeCasesJSONL(cases: readonly CorrectionEvalCase[]): string {
	if (!cases.length) return ""

	return `${cases.map((item) => stringifyJSON(item)).join("\n")}\n`
}

function increment(record: Record<string, number>, key: string): void {
	record[key] = (record[key] ?? 0) + 1
}

function sortedCounts(record: Record<string, number>): Record<string, number> {
	const result: Record<string, number> = {}

	for (const key of Object.keys(record).toSorted()) {
		result[key] = record[key]!
	}

	return result
}

function computeSummaryCounts(
	splits: Record<CorrectionSplit, readonly CorrectionEvalCase[]>
): CorrectionSplitSummaryCounts {
	const bySplit: Record<CorrectionSplit, number> = {
		train: 0,
		dev: 0,
		calibration: 0,
		confirm: 0,
		synthetic_stress: 0,
	}

	const byCategory: Record<CorrectionCategory, number> = {
		clean: 0,
		colloquial: 0,
		transliterated: 0,
		mixed_error: 0,
		ambiguous: 0,
		absent_from_register: 0,
		synthetic_stress: 0,
	}

	const byScript: Record<string, number> = {}
	const bySource: Record<string, number> = {}

	const byAtlasSearchable: Record<AtlasSearchableStatus, number> = {
		searchable: 0,
		absent: 0,
		unverified: 0,
	}

	const byTrainingExposure: Record<TrainingExposureStatus, number> = {
		unseen: 0,
		seen_in_published: 0,
		known_overlap: 0,
		unknown: 0,
	}

	const bySplitAndCategory: Record<CorrectionSplit, Record<string, number>> = {
		train: {},
		dev: {},
		calibration: {},
		confirm: {},
		synthetic_stress: {},
	}

	const bySplitAndScript: Record<CorrectionSplit, Record<string, number>> = {
		train: {},
		dev: {},
		calibration: {},
		confirm: {},
		synthetic_stress: {},
	}

	let totalCases = 0
	let realCases = 0

	for (const split of ALL_CORRECTION_SPLITS) {
		const items = splits[split]

		bySplit[split] = items.length
		totalCases += items.length

		if (split !== "synthetic_stress") {
			realCases += items.length
		}

		for (const item of items) {
			byCategory[item.category] += 1
			byAtlasSearchable[item.atlas_searchable] += 1
			byTrainingExposure[item.trainingExposure] += 1
			increment(byScript, item.script)
			increment(bySource, item.source)
			increment(bySplitAndCategory[split], item.category)
			increment(bySplitAndScript[split], item.script)
		}

		bySplitAndCategory[split] = sortedCounts(bySplitAndCategory[split])
		bySplitAndScript[split] = sortedCounts(bySplitAndScript[split])
	}

	return {
		totalCases,
		realCases,
		syntheticStressCases: bySplit.synthetic_stress,
		bySplit,
		byCategory,
		byScript: sortedCounts(byScript),
		bySource: sortedCounts(bySource),
		byAtlasSearchable,
		byTrainingExposure,
		bySplitAndCategory,
		bySplitAndScript,
	}
}

/**
 * Computes the deterministic 16-hex-character version digest for a correction split freeze.
 */
export function computeCorrectionSplitVersion(input: {
	datasetID: string
	seed: string
	ratios: SplitRatios
	fileDigests: Record<CorrectionSplit, string>
}): string {
	return sha256Hex(
		canonicalJSON({
			schemaVersion: CORRECTION_SPLIT_SCHEMA_VERSION,
			datasetID: input.datasetID,
			seed: input.seed,
			ratios: input.ratios,
			fileDigests: input.fileDigests,
		})
	).slice(0, 16)
}

/**
 * Validates cases, checks atlas searchability when enabled, groups by entity and alias,
 * splits deterministically, and audits zero overlap and per-script statistical power.
 *
 * Writes frozen JSONL splits, `MANIFEST.json`, `AUDIT_RECEIPT.json`, and `CHECKSUMS.sha256`.
 */
export async function freezeCorrectionSplits(input: {
	cases: readonly CorrectionEvalCase[]
	sources?: readonly LoadedSourceSummary[]
	outDir: PathBuilderLike
	datasetID?: string
	seed?: string
	ratios?: SplitRatios
	createdAt?: string
	verifyAtlas?: boolean
	dataRoot?: PathBuilderLike
	candidateDBPath?: PathBuilderLike | null
	maxCleanErrorRate?: number
	cleanConfidence?: number
	targetScripts?: readonly string[]
}): Promise<FreezeCorrectionSplitsResult> {
	const datasetID = input.datasetID ?? "correction-splits-v2"
	const seed = input.seed ?? DEFAULT_CORRECTION_FREEZE_SEED
	const ratios = input.ratios ?? DEFAULT_SPLIT_RATIOS
	const createdAt = input.createdAt ?? new Date().toISOString()
	const outDir = PathBuilder.from(input.outDir)

	const validated: CorrectionEvalCase[] = []
	const seenIDs = new Set<string>()

	for (const item of input.cases) {
		const parsed = CorrectionEvalCaseSchema.parse(item)

		if (seenIDs.has(parsed.caseID)) {
			throw new Error(`duplicate correction evaluation caseID "${parsed.caseID}"`)
		}

		seenIDs.add(parsed.caseID)
		validated.push(parsed)
	}

	let casesForSplit = validated
	let atlasVerification: AtlasVerificationSummary | null = null

	if (input.verifyAtlas !== false) {
		const checked = await verifyAtlasSearchability(validated, {
			...(input.dataRoot != null ? { dataRoot: input.dataRoot } : {}),
			...(input.candidateDBPath !== undefined ? { candidateDBPath: input.candidateDBPath } : {}),
		})

		casesForSplit = checked.cases
		atlasVerification = checked.summary
	}

	const grouped = groupAndSplitCorrectionCases(casesForSplit, { seed, ratios })
	const overlapAudit = auditCorrectionSplitOverlap(grouped.splits)

	assertZeroCorrectionOverlap(overlapAudit)

	const cleanScriptPowerAudit = auditCleanScriptPower(grouped.splits, {
		maxErrorRate: input.maxCleanErrorRate ?? DEFAULT_CLEAN_MAX_ERROR_RATE,
		confidence: input.cleanConfidence ?? DEFAULT_CLEAN_CONFIDENCE,
		...(input.targetScripts != null ? { targetScripts: input.targetScripts } : {}),
	})

	const hardNegativeAudit = auditHardNegativePower(grouped.splits)

	await makeDirectories(outDir)

	const fileDigests = {} as Record<CorrectionSplit, string>
	const files = {} as Record<CorrectionSplit, FrozenSplitFileEntry>
	const checksumLines: string[] = []

	for (const split of ALL_CORRECTION_SPLITS) {
		const filename = `${split}.jsonl`
		const text = serializeCasesJSONL(grouped.splits[split])
		const digest = sha256Hex(text)

		await writeLocalTextFile(text, outDir(filename))

		fileDigests[split] = digest

		const clusters =
			split === "synthetic_stress"
				? grouped.splits.synthetic_stress.length
				: grouped.clustersBySplit[split as RealCorrectionSplit].length

		files[split] = {
			split,
			filename,
			rows: grouped.splits[split].length,
			clusters,
			sha256: digest,
		}

		checksumLines.push(`${digest}  ${filename}`)
	}

	const version = computeCorrectionSplitVersion({
		datasetID,
		seed,
		ratios,
		fileDigests,
	})

	const receipt: CorrectionSplitAuditReceipt = {
		schemaVersion: CORRECTION_SPLIT_SCHEMA_VERSION,
		datasetID,
		version,
		createdAt,
		overlapAudit,
		cleanScriptPowerAudit,
		hardNegativeAudit,
	}

	const receiptFilename = "AUDIT_RECEIPT.json"
	const receiptPath = outDir(receiptFilename)

	await writeLocalJSONFileAtomically(receipt, receiptPath)

	const receiptSHA256 = await sha256File(receiptPath)

	checksumLines.push(`${receiptSHA256}  ${receiptFilename}`)

	const manifest: CorrectionSplitManifest = {
		schemaVersion: CORRECTION_SPLIT_SCHEMA_VERSION,
		datasetID,
		version,
		createdAt,
		seed,
		ratios,
		groupingPolicy: GROUPING_POLICY_DESCRIPTION,
		sources: [...(input.sources ?? [])],
		atlasVerification,
		excludedSyntheticStressCollisions: grouped.excludedSyntheticStressCollisions,
		counts: computeSummaryCounts(grouped.splits),
		files,
		auditReceiptFile: {
			filename: receiptFilename,
			sha256: receiptSHA256,
		},
	}

	const manifestFilename = "MANIFEST.json"
	const manifestPath = outDir(manifestFilename)

	await writeLocalJSONFileAtomically(manifest, manifestPath)

	const manifestSHA256 = await sha256File(manifestPath)

	checksumLines.push(`${manifestSHA256}  ${manifestFilename}`)

	await writeLocalTextFile(`${checksumLines.join("\n")}\n`, outDir("CHECKSUMS.sha256"))

	return {
		outDir,
		manifest,
		receipt,
		splits: grouped.splits,
	}
}

/**
 * Reloads a frozen correction split directory and verifies every SHA-256 checksum
 * and the manifest version digest.
 *
 * Re-audits zero cross-split overlap and per-script clean-case statistical power.
 *
 * @throws On missing files, checksum mismatches, version mismatches, or any split overlap.
 */
export async function verifyFrozenCorrectionSplits(
	dirPath: PathBuilderLike,
	options: {
		maxCleanErrorRate?: number
		cleanConfidence?: number
		targetScripts?: readonly string[]
	} = {}
): Promise<VerifyFrozenCorrectionSplitsResult> {
	const dir = PathBuilder.from(dirPath)
	const manifestPath = dir("MANIFEST.json")

	if (!(await pathExists(manifestPath))) {
		throw new Error(`frozen correction split manifest is missing at ${manifestPath.toString()}`)
	}

	const manifest = await readLocalJSONFile<CorrectionSplitManifest>(manifestPath)

	if (manifest.schemaVersion !== CORRECTION_SPLIT_SCHEMA_VERSION) {
		throw new Error(
			`${manifestPath.toString()} has schemaVersion ${String(manifest.schemaVersion)}, expected ${CORRECTION_SPLIT_SCHEMA_VERSION}`
		)
	}

	const splits: Record<CorrectionSplit, CorrectionEvalCase[]> = {
		train: [],
		dev: [],
		calibration: [],
		confirm: [],
		synthetic_stress: [],
	}

	const fileDigests = {} as Record<CorrectionSplit, string>
	let checksumsVerified = 0

	for (const split of ALL_CORRECTION_SPLITS) {
		const entry = manifest.files[split]

		if (entry == null) {
			throw new Error(`${manifestPath.toString()} is missing file metadata for split "${split}"`)
		}

		const splitPath = dir(entry.filename)

		if (!(await pathExists(splitPath))) {
			throw new Error(`frozen split file ${splitPath.toString()} is missing`)
		}

		const actualSHA = await sha256File(splitPath)

		if (actualSHA !== entry.sha256) {
			throw new Error(`${splitPath.toString()} has sha256 ${actualSHA}; manifest records ${entry.sha256}`)
		}

		checksumsVerified += 1
		fileDigests[split] = actualSHA

		const text = await readLocalTextFile(splitPath)

		const rows = !text.trim().length ? [] : await Array.fromAsync(JSONSpliterator.fromAsync<unknown>(splitPath))

		if (rows.length !== entry.rows) {
			throw new Error(`${splitPath.toString()} holds ${rows.length} rows; manifest records ${entry.rows}`)
		}

		splits[split] = rows.map((row) => CorrectionEvalCaseSchema.parse(row))
	}

	const recomputedVersion = computeCorrectionSplitVersion({
		datasetID: manifest.datasetID,
		seed: manifest.seed,
		ratios: manifest.ratios,
		fileDigests,
	})

	if (recomputedVersion !== manifest.version) {
		throw new Error(
			`${manifestPath.toString()} records version ${manifest.version}; recomputed version is ${recomputedVersion}`
		)
	}

	const receiptPath = dir(manifest.auditReceiptFile.filename)

	if (!(await pathExists(receiptPath))) {
		throw new Error(`audit receipt ${receiptPath.toString()} is missing`)
	}

	const actualReceiptSHA = await sha256File(receiptPath)

	if (actualReceiptSHA !== manifest.auditReceiptFile.sha256) {
		throw new Error(
			`${receiptPath.toString()} has sha256 ${actualReceiptSHA}; manifest records ${manifest.auditReceiptFile.sha256}`
		)
	}

	checksumsVerified += 1

	const overlapAudit = auditCorrectionSplitOverlap(splits)

	assertZeroCorrectionOverlap(overlapAudit)

	const cleanScriptPowerAudit = auditCleanScriptPower(splits, {
		maxErrorRate: options.maxCleanErrorRate ?? DEFAULT_CLEAN_MAX_ERROR_RATE,
		confidence: options.cleanConfidence ?? DEFAULT_CLEAN_CONFIDENCE,
		...(options.targetScripts != null ? { targetScripts: options.targetScripts } : {}),
	})

	const hardNegativeAudit = auditHardNegativePower(splits)

	// Sanity-check that every real split count matches the manifest counts.
	for (const split of REAL_CORRECTION_SPLITS) {
		if (splits[split].length !== manifest.counts.bySplit[split]) {
			throw new Error(
				`split ${split} row count ${splits[split].length} disagrees with manifest counts ${manifest.counts.bySplit[split]}`
			)
		}
	}

	return {
		dir,
		manifest,
		overlapAudit,
		cleanScriptPowerAudit,
		hardNegativeAudit,
		checksumsVerified,
	}
}
