// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Freezes `correction-splits/v2.1` while keeping `v2` immutable and isolating `confirm`.
 *
 * Pins every `v2` cluster and clusters `v2` with new `v2.1` candidates via `grouping.ts`.
 * Quarantines `confirm` collisions via SHA-256 digests without logging any `confirm` text.
 */

import { sha256File, sha256Hex } from "@mailwoman/core/crypto/hash"
import { readLocalJSONFile, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	type AdjudicationAgreementReport,
	AdjudicationStatus,
	loadAndValidateAdjudicationFile,
	type ValidatedAdjudicationRow,
	validateAdjudicationRows,
} from "#tools/eval-harness/correction/adjudicate/agreement"
import {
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
	computeCorrectionSplitVersion,
	type CorrectionSplitAuditReceipt,
	type CorrectionSplitManifest,
	type CorrectionSplitSummaryCounts,
	type FrozenSplitFileEntry,
} from "#tools/eval-harness/correction/freeze"
import {
	buildEntityClusters,
	DEFAULT_SPLIT_RATIOS,
	type ExcludedSyntheticStressCollision,
	groupAndSplitCorrectionCases,
	type SplitRatios,
} from "#tools/eval-harness/correction/grouping"
import { checkZeroODbLRankerSplitRow } from "#tools/eval-harness/correction/ranker/train"
import {
	ALL_CORRECTION_SPLITS,
	type AtlasSearchableStatus,
	CORRECTION_SPLIT_SCHEMA_VERSION,
	CorrectionCategory,
	type CorrectionEvalCase,
	CorrectionEvalCaseSchema,
	type CorrectionSplit,
	FieldChangeKind,
	foldCorrectionInputText,
	type RealCorrectionSplit,
	type TrainingExposureStatus,
} from "#tools/eval-harness/correction/schema"
import type { LoadedSourceSummary } from "#tools/eval-harness/correction/sources/repo"

/**
 * Default deterministic split allocation seed for `correction-splits/v2.1`.
 */
export const DEFAULT_V21_FREEZE_SEED = "correction-splits-v2.1-2026-12-23"

/**
 * Quarantine record for one new `v2.1` candidate that collided with `v2/confirm.jsonl`.
 *
 * Stores only SHA-256 digests so zero `confirm` text, case IDs, or address keys are ever emitted.
 */
export interface QuarantinedConfirmCollision {
	readonly caseID: string
	readonly source: string
	readonly reason: "confirm_group" | "confirm_folded_text" | "confirm_address_key" | "confirm_cluster_merge"
	readonly keyDigest: string
}

/**
 * Frozen `v2` baseline reference recorded inside the `v2.1` manifest and audit receipt.
 */
export interface BaselineV2Reference {
	readonly dir: string
	readonly version: string
	readonly manifestSHA256: string
	readonly confirmSHA256: string
}

/**
 * Manifest for `v2.1` extending {@link CorrectionSplitManifest} with adjudication and quarantine metadata.
 */
export interface CorrectionSplitV21Manifest extends CorrectionSplitManifest {
	readonly baselineV2: BaselineV2Reference
	readonly adjudicationReport: AdjudicationAgreementReport
	readonly quarantinedConfirmCollisions: readonly QuarantinedConfirmCollision[]
	readonly quarantinedUnknownCaseIDs: readonly string[]
	readonly operatorSignOff: string | null
}

/**
 * Audit receipt for `v2.1` extending {@link CorrectionSplitAuditReceipt} with adjudication counts.
 */
export interface CorrectionSplitV21AuditReceipt extends CorrectionSplitAuditReceipt {
	readonly baselineV2: BaselineV2Reference
	readonly adjudicationReport: AdjudicationAgreementReport
	readonly quarantinedConfirmCollisionCount: number
	readonly quarantinedUnknownCaseIDs: readonly string[]
	readonly operatorSignOff: string | null
}

/**
 * Options accepted by {@link freezeV21CorrectionSplits}.
 */
export interface FreezeV21CorrectionSplitsOptions {
	readonly v2Dir: PathBuilderLike
	readonly outDir: PathBuilderLike
	readonly adjudicationPath?: PathBuilderLike | null
	readonly adjudicationRows?: readonly Record<string, unknown>[] | null
	readonly expectedAdjudicationCaseIDs?: ReadonlySet<string>
	readonly newCandidates?: readonly CorrectionEvalCase[]
	readonly sources?: readonly LoadedSourceSummary[]
	readonly datasetID?: string
	readonly seed?: string
	readonly ratios?: SplitRatios
	readonly createdAt?: string
	readonly operatorSignOff?: string | null
	readonly maxCleanErrorRate?: number
	readonly cleanConfidence?: number
	readonly targetScripts?: readonly string[]
}

/**
 * Return value of {@link freezeV21CorrectionSplits}.
 */
export interface FreezeV21CorrectionSplitsResult {
	readonly outDir: PathBuilder
	readonly manifest: CorrectionSplitV21Manifest
	readonly receipt: CorrectionSplitV21AuditReceipt
	readonly splits: Record<CorrectionSplit, CorrectionEvalCase[]>
	readonly quarantinedConfirmCollisions: readonly QuarantinedConfirmCollision[]
	readonly quarantinedUnknownCaseIDs: readonly string[]
}

const V21_GROUPING_POLICY_DESCRIPTION =
	"Existing v2 clusters stay pinned to their v2 splits (confirm > calibration > dev > train). " +
	"Connected-component clustering (buildEntityClusters) runs over v2 plus new zero-ODbL v2.1 candidates; " +
	"any candidate colliding directly or transitively with v2/confirm.jsonl is quarantined via SHA-256 key digests " +
	"and excluded from train, calibration, dev, and confirm. Synthetic stress collisions are excluded."

const FORBIDDEN_EVIDENCE_ODBL_RE =
	/(?:^|[^a-z0-9])(?:openstreetmap|odbl|overture-divisions|overture-postal|\bosm\b)(?:$|[^a-z0-9])/iu

function serializeCasesJSONL(cases: readonly CorrectionEvalCase[]): string {
	if (!cases.length) return ""

	return `${cases.map((item) => stringifyJSON(item)).join("\n")}\n`
}

function incrementCount(record: Record<string, number>, key: string): void {
	record[key] = (record[key] ?? 0) + 1
}

function sortCountRecord(record: Record<string, number>): Record<string, number> {
	const result: Record<string, number> = {}

	for (const key of Object.keys(record).toSorted()) {
		result[key] = record[key]!
	}

	return result
}

function computeV21SummaryCounts(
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
			incrementCount(byScript, item.script)
			incrementCount(bySource, item.source)
			incrementCount(bySplitAndCategory[split], item.category)
			incrementCount(bySplitAndScript[split], item.script)
		}

		bySplitAndCategory[split] = sortCountRecord(bySplitAndCategory[split])
		bySplitAndScript[split] = sortCountRecord(bySplitAndScript[split])
	}

	return {
		totalCases,
		realCases,
		syntheticStressCases: bySplit.synthetic_stress,
		bySplit,
		byCategory,
		byScript: sortCountRecord(byScript),
		bySource: sortCountRecord(bySource),
		byAtlasSearchable,
		byTrainingExposure,
		bySplitAndCategory,
		bySplitAndScript,
	}
}

async function readSplitJSONL(filePath: PathBuilder): Promise<CorrectionEvalCase[]> {
	if (!(await pathExists(filePath))) return []

	const text = await readLocalTextFile(filePath)

	if (!text.trim().length) return []

	const rows = await Array.fromAsync(JSONSpliterator.fromAsync<unknown>(filePath))

	return rows.map((row) => CorrectionEvalCaseSchema.parse(row))
}

function assertNewCandidatesZeroODbL(candidates: readonly CorrectionEvalCase[]): void {
	const refusals: string[] = []

	for (const item of candidates) {
		const rowRefusal = checkZeroODbLRankerSplitRow(item)

		if (rowRefusal != null) {
			refusals.push(`${item.caseID} (${rowRefusal})`)

			continue
		}

		if (item.atlasEvidence != null && FORBIDDEN_EVIDENCE_ODBL_RE.test(item.atlasEvidence)) {
			refusals.push(`${item.caseID} (odbl_atlas_evidence)`)
		}
	}

	if (refusals.length) {
		const preview = refusals.slice(0, 8).join(", ")

		throw new Error(
			`refused to freeze v2.1: ${refusals.length} new candidate(s) failed zero-ODbL provenance verification: ${preview}`
		)
	}
}

interface ConfirmDigestIndex {
	readonly groupDigests: Set<string>
	readonly foldedTextDigests: Set<string>
	readonly addressKeyDigests: Set<string>
	readonly confirmCaseIDs: Set<string>
}

function buildConfirmDigestIndex(confirmCases: readonly CorrectionEvalCase[]): ConfirmDigestIndex {
	const groupDigests = new Set<string>()
	const foldedTextDigests = new Set<string>()
	const addressKeyDigests = new Set<string>()
	const confirmCaseIDs = new Set<string>()

	for (const item of confirmCases) {
		confirmCaseIDs.add(item.caseID)
		groupDigests.add(sha256Hex(`g:${item.entityGroupID}`))

		for (const aliasID of item.linkedAliasGroupIDs) {
			groupDigests.add(sha256Hex(`g:${aliasID}`))
		}

		const folded = foldCorrectionInputText(item.input)

		if (folded.length) {
			foldedTextDigests.add(sha256Hex(`t:${folded}`))
		}

		if (item.addressKey != null) {
			addressKeyDigests.add(sha256Hex(`a:${item.addressKey}`))
		}
	}

	return { groupDigests, foldedTextDigests, addressKeyDigests, confirmCaseIDs }
}

function checkDirectConfirmCollision(
	item: CorrectionEvalCase,
	confirmIndex: ConfirmDigestIndex
): QuarantinedConfirmCollision | null {
	const entityDigest = sha256Hex(`g:${item.entityGroupID}`)

	if (confirmIndex.groupDigests.has(entityDigest)) {
		return {
			caseID: item.caseID,
			source: item.source,
			reason: "confirm_group",
			keyDigest: entityDigest,
		}
	}

	for (const aliasID of item.linkedAliasGroupIDs) {
		const aliasDigest = sha256Hex(`g:${aliasID}`)

		if (confirmIndex.groupDigests.has(aliasDigest)) {
			return {
				caseID: item.caseID,
				source: item.source,
				reason: "confirm_group",
				keyDigest: aliasDigest,
			}
		}
	}

	const folded = foldCorrectionInputText(item.input)

	if (folded.length) {
		const textDigest = sha256Hex(`t:${folded}`)

		if (confirmIndex.foldedTextDigests.has(textDigest)) {
			return {
				caseID: item.caseID,
				source: item.source,
				reason: "confirm_folded_text",
				keyDigest: textDigest,
			}
		}
	}

	if (item.addressKey != null) {
		const addressDigest = sha256Hex(`a:${item.addressKey}`)

		if (confirmIndex.addressKeyDigests.has(addressDigest)) {
			return {
				caseID: item.caseID,
				source: item.source,
				reason: "confirm_address_key",
				keyDigest: addressDigest,
			}
		}
	}

	return null
}

function fieldChangeKindForConsensus(field: string): FieldChangeKind {
	if (field === "postcode") return FieldChangeKind.PostcodeRepair

	if (field === "locality" || field === "dependent_locality") return FieldChangeKind.LocalityRepair

	return FieldChangeKind.CanonicalRewrite
}

function applyConsensusToDevRow(
	row: CorrectionEvalCase,
	adjudication: ValidatedAdjudicationRow,
	quarantinedUnknownCaseIDs: string[]
): CorrectionEvalCase {
	const consensus = adjudication.consensus
	const noteTag = `v21_consensus=${consensus.adjudicationStatus}:${consensus.permittedAction}; source=${consensus.registerSourceDate}`
	const nextNotes = row.notes ? `${row.notes} | ${noteTag}` : noteTag

	const nextRecordIDs =
		consensus.acceptableRecordID.length && !row.acceptableRecordIDs.includes(consensus.acceptableRecordID)
			? [...row.acceptableRecordIDs, consensus.acceptableRecordID]
			: row.acceptableRecordIDs

	if (consensus.adjudicationStatus === AdjudicationStatus.Unknown) {
		quarantinedUnknownCaseIDs.push(row.caseID)

		return {
			...row,
			acceptableFieldChanges: [],
			acceptableRecordIDs: nextRecordIDs,
			notes: nextNotes,
		}
	}

	if (
		consensus.adjudicationStatus === AdjudicationStatus.Clean ||
		consensus.adjudicationStatus === AdjudicationStatus.Formatting
	) {
		return {
			...row,
			category: CorrectionCategory.Clean,
			expectAbstain: false,
			acceptableFieldChanges: [],
			acceptableRecordIDs: nextRecordIDs,
			notes: nextNotes,
		}
	}

	if (consensus.adjudicationStatus === AdjudicationStatus.Ambiguity) {
		return {
			...row,
			category: CorrectionCategory.Ambiguous,
			expectAbstain: false,
			acceptableFieldChanges: [],
			acceptableRecordIDs: nextRecordIDs,
			notes: nextNotes,
		}
	}

	if (consensus.adjudicationStatus === AdjudicationStatus.Conflict) {
		return {
			...row,
			category: CorrectionCategory.AbsentFromRegister,
			expectAbstain: true,
			acceptableFieldChanges: [{ field: "record", from: row.input, to: null, kind: FieldChangeKind.Abstain }],
			acceptableRecordIDs: nextRecordIDs,
			notes: nextNotes,
		}
	}

	// VerifiedRepair: preserve repair category and record consensus target field change.
	const primaryField = consensus.field[0] ?? "locality"

	const repairCategory =
		row.category === CorrectionCategory.Colloquial || row.category === CorrectionCategory.Transliterated
			? row.category
			: CorrectionCategory.MixedError

	return {
		...row,
		category: repairCategory,
		expectAbstain: false,
		acceptableFieldChanges: [
			{
				field: primaryField,
				from: consensus.originalValue.length ? consensus.originalValue : null,
				to: consensus.targetValue,
				kind: fieldChangeKindForConsensus(primaryField),
			},
		],
		acceptableRecordIDs: nextRecordIDs,
		notes: nextNotes,
	}
}

function assertZeroOverlapWithoutConfirmLeak(audit: OverlapAuditResult): void {
	if (audit.passed) return

	const problems: string[] = []

	if (!audit.syntheticStressIsolationPassed) {
		problems.push(`${audit.syntheticStressViolations.length} synthetic_stress isolation violation(s)`)
	}

	for (const [kind, count] of Object.entries(audit.collisionsByKind)) {
		if (count > 0) {
			problems.push(`${count} ${kind} collision(s)`)
		}
	}

	// Never print raw confirm inputs or caseIDs in failure messages.
	const pairSummary = Object.entries(audit.collisionsBySplitPair)
		.toSorted(([left], [right]) => left.localeCompare(right))
		.map(([pair, counts]) => `${pair}(g=${counts.group},t=${counts.folded_text},a=${counts.address_key})`)
		.join(", ")

	throw new Error(
		`refused to emit v2.1/MANIFEST.json: overlap audit failed (${problems.join(", ")}${pairSummary ? `; pairs: ${pairSummary}` : ""})`
	)
}

/**
 * Freezes `v2.1` splits from an immutable `v2` baseline, consensus adjudication, and zero-ODbL candidates.
 *
 * Quarantines every direct or transitive `v2/confirm.jsonl` collision via `grouping.ts`.
 * Refuses to emit `v2.1/MANIFEST.json` unless consensus adjudication and zero-overlap checks pass.
 */
export async function freezeV21CorrectionSplits(
	options: FreezeV21CorrectionSplitsOptions
): Promise<FreezeV21CorrectionSplitsResult> {
	const v2Dir = PathBuilder.from(options.v2Dir)
	const outDir = PathBuilder.from(options.outDir)

	if (v2Dir.toString() === outDir.toString()) {
		throw new Error(`refused to overwrite immutable v2 directory at ${v2Dir.toString()}`)
	}

	const v2ManifestPath = v2Dir("MANIFEST.json")

	if (!(await pathExists(v2ManifestPath))) {
		throw new Error(`baseline v2 manifest is missing at ${v2ManifestPath.toString()}`)
	}

	// Require completed two-reviewer consensus adjudication before writing any v2.1 file.
	const validationOptions =
		options.expectedAdjudicationCaseIDs != null ? { expectedCaseIDs: options.expectedAdjudicationCaseIDs } : {}

	let adjudicated: { rows: ValidatedAdjudicationRow[]; report: AdjudicationAgreementReport }

	if (options.adjudicationPath != null) {
		adjudicated = await loadAndValidateAdjudicationFile(options.adjudicationPath, validationOptions)
	} else if (options.adjudicationRows != null) {
		adjudicated = validateAdjudicationRows(options.adjudicationRows, validationOptions)
	} else {
		throw new Error(
			"refused to emit v2.1/MANIFEST.json: completed two-reviewer consensus adjudication is required (--adjudication)"
		)
	}

	const v2Manifest = await readLocalJSONFile<CorrectionSplitManifest>(v2ManifestPath)
	const v2ManifestSHA256 = await sha256File(v2ManifestPath)
	const v2ConfirmPath = v2Dir("confirm.jsonl")
	const v2ConfirmSHA256 = (await pathExists(v2ConfirmPath)) ? await sha256File(v2ConfirmPath) : sha256Hex("")

	const baselineV2: BaselineV2Reference = {
		dir: v2Dir.toString(),
		version: v2Manifest.version,
		manifestSHA256: v2ManifestSHA256,
		confirmSHA256: v2ConfirmSHA256,
	}

	const [v2Train, v2Dev, v2Cal, v2Confirm, v2Stress] = await Promise.all([
		readSplitJSONL(v2Dir("train.jsonl")),
		readSplitJSONL(v2Dir("dev.jsonl")),
		readSplitJSONL(v2Dir("calibration.jsonl")),
		readSplitJSONL(v2ConfirmPath),
		readSplitJSONL(v2Dir("synthetic_stress.jsonl")),
	])

	const adjudicationByCaseID = new Map(adjudicated.rows.map((row) => [row.caseID, row] as const))
	const quarantinedUnknownCaseIDs: string[] = []

	// Apply consensus adjudication strictly to v2 dev rows.
	// Confirm rows remain untouched.
	const updatedV2Dev = v2Dev.map((row) => {
		const adj = adjudicationByCaseID.get(row.caseID)

		return adj != null ? applyConsensusToDevRow(row, adj, quarantinedUnknownCaseIDs) : row
	})

	const pinnedV2Real: CorrectionEvalCase[] = [
		...v2Confirm.map((row) => ({ ...row, pinnedSplit: "confirm" as const })),
		...v2Cal.map((row) => ({ ...row, pinnedSplit: "calibration" as const })),
		...updatedV2Dev.map((row) => ({ ...row, pinnedSplit: "dev" as const })),
		...v2Train.map((row) => ({ ...row, pinnedSplit: "train" as const })),
	]

	const existingCaseIDs = new Set<string>([
		...pinnedV2Real.map((row) => row.caseID),
		...v2Stress.map((row) => row.caseID),
	])

	const validatedNew: CorrectionEvalCase[] = []
	const seenNewIDs = new Set<string>()

	for (const rawCandidate of options.newCandidates ?? []) {
		const parsed = CorrectionEvalCaseSchema.parse(rawCandidate)

		if (seenNewIDs.has(parsed.caseID) || existingCaseIDs.has(parsed.caseID)) {
			throw new Error(`duplicate v2.1 candidate caseID "${parsed.caseID}"`)
		}

		seenNewIDs.add(parsed.caseID)
		validatedNew.push(parsed)
	}

	assertNewCandidatesZeroODbL(validatedNew)

	const confirmIndex = buildConfirmDigestIndex(v2Confirm)
	const quarantinedConfirmCollisions: QuarantinedConfirmCollision[] = []
	const quarantinedNewIDs = new Set<string>()

	const newRealCandidates: CorrectionEvalCase[] = []
	const newStressCandidates: CorrectionEvalCase[] = []

	for (const candidate of validatedNew) {
		if (candidate.category === CorrectionCategory.SyntheticStress) {
			newStressCandidates.push(candidate)
		} else {
			newRealCandidates.push({ ...candidate, pinnedSplit: null })
		}
	}

	// Cluster all v2 real rows with all new real candidates so direct and transitive confirm collisions quarantine.
	const unionClusters = buildEntityClusters([...pinnedV2Real, ...newRealCandidates])

	for (const cluster of unionClusters) {
		const containsConfirmRow = cluster.cases.some((item) => confirmIndex.confirmCaseIDs.has(item.caseID))

		if (!containsConfirmRow) continue

		for (const item of cluster.cases) {
			if (!seenNewIDs.has(item.caseID) || quarantinedNewIDs.has(item.caseID)) continue

			quarantinedNewIDs.add(item.caseID)

			const direct = checkDirectConfirmCollision(item, confirmIndex)

			quarantinedConfirmCollisions.push(
				direct ?? {
					caseID: item.caseID,
					source: item.source,
					reason: "confirm_cluster_merge",
					keyDigest: sha256Hex(`cluster:${cluster.clusterID}`),
				}
			)
		}
	}

	// Double-check any remaining new real candidate against the confirm digest index directly.
	for (const candidate of newRealCandidates) {
		if (quarantinedNewIDs.has(candidate.caseID)) continue

		const direct = checkDirectConfirmCollision(candidate, confirmIndex)

		if (direct != null) {
			quarantinedNewIDs.add(candidate.caseID)
			quarantinedConfirmCollisions.push(direct)
		}
	}

	const admittedNewReal = newRealCandidates.filter((item) => !quarantinedNewIDs.has(item.caseID))

	const datasetID = options.datasetID ?? "correction-splits-v2.1"
	const seed = options.seed ?? DEFAULT_V21_FREEZE_SEED
	const ratios = options.ratios ?? DEFAULT_SPLIT_RATIOS
	const createdAt = options.createdAt ?? new Date().toISOString()

	const grouped = groupAndSplitCorrectionCases(
		[...pinnedV2Real, ...admittedNewReal, ...v2Stress, ...newStressCandidates],
		{ seed, ratios }
	)

	const overlapAudit = auditCorrectionSplitOverlap(grouped.splits)

	assertZeroOverlapWithoutConfirmLeak(overlapAudit)

	const cleanScriptPowerAudit: CleanScriptPowerAuditResult = auditCleanScriptPower(grouped.splits, {
		maxErrorRate: options.maxCleanErrorRate ?? DEFAULT_CLEAN_MAX_ERROR_RATE,
		confidence: options.cleanConfidence ?? DEFAULT_CLEAN_CONFIDENCE,
		...(options.targetScripts != null ? { targetScripts: options.targetScripts } : {}),
	})

	const hardNegativeAudit: HardNegativeSplitAuditResult = auditHardNegativePower(grouped.splits)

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

	quarantinedUnknownCaseIDs.sort()
	quarantinedConfirmCollisions.sort((left, right) => left.caseID.localeCompare(right.caseID))

	const receipt: CorrectionSplitV21AuditReceipt = {
		schemaVersion: CORRECTION_SPLIT_SCHEMA_VERSION,
		datasetID,
		version,
		createdAt,
		overlapAudit,
		cleanScriptPowerAudit,
		hardNegativeAudit,
		baselineV2,
		adjudicationReport: adjudicated.report,
		quarantinedConfirmCollisionCount: quarantinedConfirmCollisions.length,
		quarantinedUnknownCaseIDs,
		operatorSignOff: options.operatorSignOff ?? null,
	}

	const receiptFilename = "AUDIT_RECEIPT.json"
	const receiptPath = outDir(receiptFilename)

	await writeLocalJSONFileAtomically(receipt, receiptPath)

	const receiptSHA256 = await sha256File(receiptPath)

	checksumLines.push(`${receiptSHA256}  ${receiptFilename}`)

	const excludedSyntheticStressCollisions: ExcludedSyntheticStressCollision[] =
		grouped.excludedSyntheticStressCollisions

	const manifest: CorrectionSplitV21Manifest = {
		schemaVersion: CORRECTION_SPLIT_SCHEMA_VERSION,
		datasetID,
		version,
		createdAt,
		seed,
		ratios,
		groupingPolicy: V21_GROUPING_POLICY_DESCRIPTION,
		sources: [...(options.sources ?? [])],
		atlasVerification: null,
		excludedSyntheticStressCollisions,
		counts: computeV21SummaryCounts(grouped.splits),
		files,
		auditReceiptFile: {
			filename: receiptFilename,
			sha256: receiptSHA256,
		},
		baselineV2,
		adjudicationReport: adjudicated.report,
		quarantinedConfirmCollisions,
		quarantinedUnknownCaseIDs,
		operatorSignOff: options.operatorSignOff ?? null,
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
		quarantinedConfirmCollisions,
		quarantinedUnknownCaseIDs,
	}
}
