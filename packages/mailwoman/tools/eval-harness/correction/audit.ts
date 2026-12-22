// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-overlap and per-script statistical-power audits for multilingual correction splits.
 *
 * The overlap audit checks entity and alias groups, folded text, address keys, and stress isolation.
 * The power audit checks clean clusters per script against the 95% exact binomial upper bound below 0.2%.
 */

import { buildEntityClusters } from "#tools/eval-harness/correction/grouping"
import {
	ALL_CORRECTION_SPLITS,
	CorrectionCategory,
	type CorrectionEvalCase,
	CorrectionSplit,
	foldCorrectionInputText,
	REAL_CORRECTION_SPLITS,
} from "#tools/eval-harness/correction/schema"
import { clopperPearson } from "#tools/eval-harness/release/bounds"

/**
 * Maximum permitted erroneous semantic edit rate on clean inputs under the release bound.
 */
export const DEFAULT_CLEAN_MAX_ERROR_RATE = 0.002

/**
 * One-sided confidence level for the clean-input exact binomial upper bound.
 */
export const DEFAULT_CLEAN_CONFIDENCE = 0.95

/**
 * Minimum independent clean entity clusters per script required for a one-sided 95% exact
 * binomial upper bound strictly below 0.2% at zero observed errors (`1 - 0.05^(1/1497) < 0.002`).
 */
export const MIN_INDEPENDENT_CLEAN_GROUPS_PER_SCRIPT = 1497

/**
 * Minimum verifiable `absent_from_register` (`expectAbstain: true`) clusters in `confirm.jsonl`
 * required to evaluate the 99% hard-negative discrimination panel with statistical power.
 */
export const MIN_CONFIRM_HARD_NEGATIVES = 500

/**
 * Per-split summary of verifiable `absent_from_register` / `expectAbstain` hard negatives.
 */
export interface HardNegativeSplitAuditResult {
	minConfirmHardNegatives: number
	confirmAbsentCount: number
	confirmExpectAbstainCount: number
	confirmIndependentHardNegativeGroups: number
	bySplitAbsentCount: Record<CorrectionSplit, number>
	bySplitExpectAbstainCount: Record<CorrectionSplit, number>
	status: ScriptPowerStatus
}

/**
 * Collision dimension checked across splits.
 */
export const CorrectionOverlapKind = {
	Group: "group",
	FoldedText: "folded_text",
	AddressKey: "address_key",
} as const

export type CorrectionOverlapKind = (typeof CorrectionOverlapKind)[keyof typeof CorrectionOverlapKind]

/**
 * One concrete cross-split collision found during an overlap audit.
 */
export interface OverlapCollision {
	kind: CorrectionOverlapKind
	key: string
	leftSplit: CorrectionSplit
	rightSplit: CorrectionSplit
	leftCaseID: string
	rightCaseID: string
	leftInput: string
	rightInput: string
}

/**
 * One synthetic-stress isolation violation where a stress row entered a real split
 * or a real row entered the synthetic stress bucket.
 */
export interface SyntheticStressViolation {
	caseID: string
	split: CorrectionSplit
	category: CorrectionCategory
}

/**
 * Complete result of the cross-split overlap and synthetic-stress isolation audit.
 */
export interface OverlapAuditResult {
	passed: boolean
	syntheticStressIsolationPassed: boolean
	syntheticStressViolations: SyntheticStressViolation[]
	collisionsByKind: Record<CorrectionOverlapKind, number>
	collisionsBySplitPair: Record<string, Record<CorrectionOverlapKind, number>>
	totalCollisions: number
	samples: OverlapCollision[]
}

/**
 * Statistical sufficiency status for one writing script.
 */
export const ScriptPowerStatus = {
	Sufficient: "sufficient",
	InsufficientEvidence: "insufficient_evidence",
} as const

export type ScriptPowerStatus = (typeof ScriptPowerStatus)[keyof typeof ScriptPowerStatus]

/**
 * Clean-case statistical power summary for one writing script.
 */
export interface ScriptCleanPowerEntry {
	script: string
	confirmIndependentCleanGroups: number
	confirmCleanRows: number
	trainIndependentCleanGroups: number
	devIndependentCleanGroups: number
	calibrationIndependentCleanGroups: number
	totalRealIndependentCleanGroups: number
	requiredIndependentCleanGroups: number
	shortfall: number
	zeroErrorUpperBound95: number
	maxErrorRate: number
	confidence: number
	status: ScriptPowerStatus
}

/**
 * Per-script statistical power audit across all observed scripts and any registered target scripts.
 */
export interface CleanScriptPowerAuditResult {
	maxErrorRate: number
	confidence: number
	requiredIndependentCleanGroups: number
	sufficientScripts: string[]
	insufficientScripts: string[]
	byScript: ScriptCleanPowerEntry[]
}

const DEFAULT_MAX_COLLISION_SAMPLES = 50

interface KeyOccurrence {
	split: CorrectionSplit
	caseID: string
	input: string
}

function splitPairKey(left: CorrectionSplit, right: CorrectionSplit): string {
	return left < right ? `${left}::${right}` : `${right}::${left}`
}

/**
 * Computes the minimum number of independent clean addresses required so that zero
 * observed erroneous semantic edits produce a one-sided exact binomial upper bound
 * strictly below `maxErrorRate` at tail probability `alpha = 1 - confidence`.
 */
export function requiredCleanGroupsForUpperBound(
	maxErrorRate = DEFAULT_CLEAN_MAX_ERROR_RATE,
	confidence = DEFAULT_CLEAN_CONFIDENCE
): number {
	if (!(maxErrorRate > 0 && maxErrorRate < 1)) {
		throw new RangeError(`maxErrorRate must lie in (0, 1), received ${maxErrorRate}`)
	}

	if (!(confidence > 0 && confidence < 1)) {
		throw new RangeError(`confidence must lie in (0, 1), received ${confidence}`)
	}

	const alpha = 1 - confidence
	let n = Math.ceil(Math.log(alpha) / Math.log(1 - maxErrorRate))

	while (clopperPearson(0, n, alpha).upper >= maxErrorRate) {
		n += 1
	}

	return n
}

/**
 * Audits zero overlap across splits by canonical entity and linked alias group ID,
 * folded input text, and canonical address key, and checks strict synthetic stress isolation.
 */
export function auditCorrectionSplitOverlap(
	splits: Record<CorrectionSplit, readonly CorrectionEvalCase[]>,
	options: {
		maxSamples?: number
	} = {}
): OverlapAuditResult {
	const maxSamples = options.maxSamples ?? DEFAULT_MAX_COLLISION_SAMPLES
	const syntheticStressViolations: SyntheticStressViolation[] = []

	for (const split of ALL_CORRECTION_SPLITS) {
		for (const item of splits[split]) {
			const isStressCategory = item.category === CorrectionCategory.SyntheticStress
			const isStressSplit = split === CorrectionSplit.SyntheticStress

			if (isStressCategory !== isStressSplit) {
				syntheticStressViolations.push({
					caseID: item.caseID,
					split,
					category: item.category,
				})
			}
		}
	}

	const groupOwners = new Map<string, Map<CorrectionSplit, KeyOccurrence>>()
	const textOwners = new Map<string, Map<CorrectionSplit, KeyOccurrence>>()
	const addressOwners = new Map<string, Map<CorrectionSplit, KeyOccurrence>>()

	const record = (
		index: Map<string, Map<CorrectionSplit, KeyOccurrence>>,
		key: string,
		split: CorrectionSplit,
		item: CorrectionEvalCase
	) => {
		let bySplit = index.get(key)

		if (bySplit == null) {
			bySplit = new Map()
			index.set(key, bySplit)
		}

		if (!bySplit.has(split)) {
			bySplit.set(split, { split, caseID: item.caseID, input: item.input })
		}
	}

	for (const split of ALL_CORRECTION_SPLITS) {
		for (const item of splits[split]) {
			record(groupOwners, item.entityGroupID, split, item)

			for (const aliasID of item.linkedAliasGroupIDs) {
				record(groupOwners, aliasID, split, item)
			}

			const folded = foldCorrectionInputText(item.input)

			if (folded.length) {
				record(textOwners, folded, split, item)
			}

			if (item.addressKey != null) {
				record(addressOwners, item.addressKey, split, item)
			}
		}
	}

	const collisionsByKind: Record<CorrectionOverlapKind, number> = {
		group: 0,
		folded_text: 0,
		address_key: 0,
	}

	const collisionsBySplitPair: Record<string, Record<CorrectionOverlapKind, number>> = {}
	const samples: OverlapCollision[] = []

	const inspectIndex = (kind: CorrectionOverlapKind, index: Map<string, Map<CorrectionSplit, KeyOccurrence>>) => {
		for (const key of [...index.keys()].toSorted()) {
			const bySplit = index.get(key)!

			if (bySplit.size < 2) continue

			const entries = [...bySplit.values()].toSorted((left, right) => left.split.localeCompare(right.split))

			for (let i = 0; i < entries.length; i++) {
				for (let j = i + 1; j < entries.length; j++) {
					const left = entries[i]!
					const right = entries[j]!
					const pair = splitPairKey(left.split, right.split)

					collisionsByKind[kind] += 1

					if (collisionsBySplitPair[pair] == null) {
						collisionsBySplitPair[pair] = { group: 0, folded_text: 0, address_key: 0 }
					}

					collisionsBySplitPair[pair]![kind] += 1

					if (samples.length < maxSamples) {
						samples.push({
							kind,
							key,
							leftSplit: left.split,
							rightSplit: right.split,
							leftCaseID: left.caseID,
							rightCaseID: right.caseID,
							leftInput: left.input,
							rightInput: right.input,
						})
					}
				}
			}
		}
	}

	inspectIndex(CorrectionOverlapKind.Group, groupOwners)
	inspectIndex(CorrectionOverlapKind.FoldedText, textOwners)
	inspectIndex(CorrectionOverlapKind.AddressKey, addressOwners)

	const totalCollisions = collisionsByKind.group + collisionsByKind.folded_text + collisionsByKind.address_key
	const syntheticStressIsolationPassed = syntheticStressViolations.length === 0

	return {
		passed: totalCollisions === 0 && syntheticStressIsolationPassed,
		syntheticStressIsolationPassed,
		syntheticStressViolations,
		collisionsByKind,
		collisionsBySplitPair,
		totalCollisions,
		samples,
	}
}

/**
 * Throws an error naming each collision count and sample when an overlap audit fails.
 */
export function assertZeroCorrectionOverlap(audit: OverlapAuditResult): void {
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

	const sampleLines = audit.samples
		.slice(0, 5)
		.map(
			(sample) =>
				`${sample.kind} "${sample.key}" in ${sample.leftSplit} (${sample.leftCaseID}) and ${sample.rightSplit} (${sample.rightCaseID})`
		)

	const detail = sampleLines.length ? `; examples: ${sampleLines.join("; ")}` : ""

	throw new Error(`correction split overlap audit failed: ${problems.join(", ")}${detail}`)
}

function countIndependentCleanClustersByScript(cases: readonly CorrectionEvalCase[]): {
	groupsByScript: Map<string, number>
	rowsByScript: Map<string, number>
} {
	const cleanCases = cases.filter((item) => item.category === CorrectionCategory.Clean)
	const rowsByScript = new Map<string, number>()

	for (const item of cleanCases) {
		rowsByScript.set(item.script, (rowsByScript.get(item.script) ?? 0) + 1)
	}

	const clusters = buildEntityClusters(cleanCases)
	const groupsByScript = new Map<string, number>()

	for (const cluster of clusters) {
		const scripts = new Set(cluster.cases.map((item) => item.script))

		for (const script of scripts) {
			groupsByScript.set(script, (groupsByScript.get(script) ?? 0) + 1)
		}
	}

	return { groupsByScript, rowsByScript }
}

/**
 * Audits independent clean entity cluster counts per writing script on the confirmation split
 * against the exact binomial upper-bound requirement (`>= 1,497` for 95% upper bound `< 0.2%`).
 */
export function auditCleanScriptPower(
	splits: Record<CorrectionSplit, readonly CorrectionEvalCase[]>,
	options: {
		maxErrorRate?: number
		confidence?: number
		targetScripts?: readonly string[]
	} = {}
): CleanScriptPowerAuditResult {
	const maxErrorRate = options.maxErrorRate ?? DEFAULT_CLEAN_MAX_ERROR_RATE
	const confidence = options.confidence ?? DEFAULT_CLEAN_CONFIDENCE
	const alpha = 1 - confidence
	const requiredIndependentCleanGroups = requiredCleanGroupsForUpperBound(maxErrorRate, confidence)

	const confirmCounts = countIndependentCleanClustersByScript(splits.confirm)
	const trainCounts = countIndependentCleanClustersByScript(splits.train)
	const devCounts = countIndependentCleanClustersByScript(splits.dev)
	const calibrationCounts = countIndependentCleanClustersByScript(splits.calibration)

	const observedScripts = new Set<string>(options.targetScripts)

	for (const split of REAL_CORRECTION_SPLITS) {
		for (const item of splits[split]) {
			observedScripts.add(item.script)
		}
	}

	const byScript: ScriptCleanPowerEntry[] = [...observedScripts].toSorted().map((script) => {
		const confirmIndependentCleanGroups = confirmCounts.groupsByScript.get(script) ?? 0
		const confirmCleanRows = confirmCounts.rowsByScript.get(script) ?? 0
		const trainIndependentCleanGroups = trainCounts.groupsByScript.get(script) ?? 0
		const devIndependentCleanGroups = devCounts.groupsByScript.get(script) ?? 0
		const calibrationIndependentCleanGroups = calibrationCounts.groupsByScript.get(script) ?? 0

		const totalRealIndependentCleanGroups =
			trainIndependentCleanGroups +
			devIndependentCleanGroups +
			calibrationIndependentCleanGroups +
			confirmIndependentCleanGroups

		const zeroErrorUpperBound95 =
			confirmIndependentCleanGroups > 0 ? clopperPearson(0, confirmIndependentCleanGroups, alpha).upper : 1

		const status =
			confirmIndependentCleanGroups >= requiredIndependentCleanGroups && zeroErrorUpperBound95 < maxErrorRate
				? ScriptPowerStatus.Sufficient
				: ScriptPowerStatus.InsufficientEvidence

		return {
			script,
			confirmIndependentCleanGroups,
			confirmCleanRows,
			trainIndependentCleanGroups,
			devIndependentCleanGroups,
			calibrationIndependentCleanGroups,
			totalRealIndependentCleanGroups,
			requiredIndependentCleanGroups,
			shortfall: Math.max(0, requiredIndependentCleanGroups - confirmIndependentCleanGroups),
			zeroErrorUpperBound95,
			maxErrorRate,
			confidence,
			status,
		}
	})

	byScript.sort(
		(left, right) =>
			right.confirmIndependentCleanGroups - left.confirmIndependentCleanGroups ||
			left.script.localeCompare(right.script)
	)

	return {
		maxErrorRate,
		confidence,
		requiredIndependentCleanGroups,
		sufficientScripts: byScript
			.filter((entry) => entry.status === ScriptPowerStatus.Sufficient)
			.map((entry) => entry.script),
		insufficientScripts: byScript
			.filter((entry) => entry.status === ScriptPowerStatus.InsufficientEvidence)
			.map((entry) => entry.script),
		byScript,
	}
}

/**
 * Audits verifiable `absent_from_register` hard-negative coverage across splits.
 *
 * Checks confirmation-split independent groups against the `>= 500` floor.
 */
export function auditHardNegativePower(
	splits: Record<CorrectionSplit, readonly CorrectionEvalCase[]>,
	options: {
		minConfirmHardNegatives?: number
	} = {}
): HardNegativeSplitAuditResult {
	const minConfirmHardNegatives = options.minConfirmHardNegatives ?? MIN_CONFIRM_HARD_NEGATIVES

	const bySplitAbsentCount: Record<CorrectionSplit, number> = {
		train: 0,
		dev: 0,
		calibration: 0,
		confirm: 0,
		synthetic_stress: 0,
	}

	const bySplitExpectAbstainCount: Record<CorrectionSplit, number> = {
		train: 0,
		dev: 0,
		calibration: 0,
		confirm: 0,
		synthetic_stress: 0,
	}

	for (const split of ALL_CORRECTION_SPLITS) {
		for (const item of splits[split]) {
			if (item.category === CorrectionCategory.AbsentFromRegister) {
				bySplitAbsentCount[split] += 1
			}

			if (item.expectAbstain) {
				bySplitExpectAbstainCount[split] += 1
			}
		}
	}

	const confirmHardNegatives = splits.confirm.filter(
		(item) => item.expectAbstain || item.category === CorrectionCategory.AbsentFromRegister
	)

	const confirmIndependentHardNegativeGroups = buildEntityClusters(confirmHardNegatives).length

	const status =
		confirmIndependentHardNegativeGroups >= minConfirmHardNegatives
			? ScriptPowerStatus.Sufficient
			: ScriptPowerStatus.InsufficientEvidence

	return {
		minConfirmHardNegatives,
		confirmAbsentCount: bySplitAbsentCount.confirm,
		confirmExpectAbstainCount: bySplitExpectAbstainCount.confirm,
		confirmIndependentHardNegativeGroups,
		bySplitAbsentCount,
		bySplitExpectAbstainCount,
		status,
	}
}
