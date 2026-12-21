// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Connected-component entity grouping and deterministic stratified split allocation
 * for multilingual address-correction evaluation cases.
 *
 * Real cases are grouped by canonical entity ID, linked alias group IDs, folded input text,
 * and canonical address key before any split assignment occurs.
 * Synthetic stress cases stay in a separate bucket and exclude any row that collides with a real cluster.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"

import {
	CorrectionCategory,
	type CorrectionEvalCase,
	type CorrectionSplit,
	foldCorrectionInputText,
	REAL_CORRECTION_SPLITS,
	type RealCorrectionSplit,
} from "#tools/eval-harness/correction/schema"

/**
 * Target cluster proportions for the four real evaluation splits.
 */
export type SplitRatios = Record<RealCorrectionSplit, number>

/**
 * Default cluster split ratios for unpinned real entity clusters.
 */
export const DEFAULT_SPLIT_RATIOS: SplitRatios = {
	train: 0.4,
	dev: 0.2,
	calibration: 0.15,
	confirm: 0.25,
}

/**
 * One connected component of real cases that must stay in a single split.
 */
export interface EntityCluster {
	clusterID: string
	entityGroupIDs: string[]
	linkedAliasGroupIDs: string[]
	foldedTexts: string[]
	addressKeys: string[]
	dominantScript: string
	primaryCategory: CorrectionCategory
	pinnedSplit: RealCorrectionSplit | null
	cases: CorrectionEvalCase[]
}

/**
 * One synthetic stress row excluded because it collided with a real split cluster.
 */
export interface ExcludedSyntheticStressCollision {
	caseID: string
	source: string
	reason: "group" | "folded_text" | "address_key"
	key: string
}

/**
 * Result of grouping and splitting correction evaluation cases.
 */
export interface GroupedSplitResult {
	splits: Record<CorrectionSplit, CorrectionEvalCase[]>
	clustersBySplit: Record<RealCorrectionSplit, EntityCluster[]>
	excludedSyntheticStressCollisions: ExcludedSyntheticStressCollision[]
}

const SPLIT_PRIORITY: Record<RealCorrectionSplit, number> = {
	confirm: 4,
	calibration: 3,
	dev: 2,
	train: 1,
}

const CATEGORY_PRIORITY: readonly CorrectionCategory[] = [
	CorrectionCategory.AbsentFromRegister,
	CorrectionCategory.Ambiguous,
	CorrectionCategory.MixedError,
	CorrectionCategory.Transliterated,
	CorrectionCategory.Colloquial,
	CorrectionCategory.Clean,
	CorrectionCategory.SyntheticStress,
]

class DisjointSet {
	readonly #parent: number[]

	constructor(size: number) {
		this.#parent = Array.from({ length: size }, (_, index) => index)
	}

	find(index: number): number {
		let root = index

		while (this.#parent[root]! !== root) {
			root = this.#parent[root]!
		}

		let cursor = index

		while (this.#parent[cursor]! !== root) {
			const next = this.#parent[cursor]!

			this.#parent[cursor] = root
			cursor = next
		}

		return root
	}

	union(left: number, right: number): void {
		const leftRoot = this.find(left)
		const rightRoot = this.find(right)

		if (leftRoot === rightRoot) return

		if (leftRoot < rightRoot) {
			this.#parent[rightRoot] = leftRoot
		} else {
			this.#parent[leftRoot] = rightRoot
		}
	}
}

/**
 * Floating-point sum tolerance allowed when validating caller-supplied split ratios against 1.0.
 */
const SPLIT_RATIO_SUM_TOLERANCE = 1e-6

/**
 * Floating-point equality tolerance for breaking largest-remainder ties deterministically by hash.
 */
const REMAINDER_TIE_TOLERANCE = 1e-12

/**
 * Denominator for converting a 48-bit hex digest prefix into a unit-interval float `[0, 1)`.
 */
const HASH_48_BIT_SPACE = 2 ** 48

function validateRatios(ratios: SplitRatios): void {
	let sum = 0

	for (const split of REAL_CORRECTION_SPLITS) {
		const value = ratios[split]

		if (!Number.isFinite(value) || value < 0) {
			throw new RangeError(`split ratio for ${split} must be a non-negative finite number, received ${value}`)
		}

		sum += value
	}

	if (Math.abs(sum - 1) > SPLIT_RATIO_SUM_TOLERANCE) {
		throw new RangeError(`split ratios must sum to 1.0, received ${sum}`)
	}
}

function dominantValue<T extends string>(values: readonly T[], tieOrder?: readonly T[]): T {
	const counts = new Map<T, number>()

	for (const value of values) {
		counts.set(value, (counts.get(value) ?? 0) + 1)
	}

	const entries = [...counts.entries()]

	entries.sort((left, right) => {
		if (right[1] !== left[1]) return right[1] - left[1]

		if (tieOrder != null) {
			const leftRank = tieOrder.indexOf(left[0])
			const rightRank = tieOrder.indexOf(right[0])

			if (leftRank !== rightRank) return leftRank - rightRank
		}

		return left[0].localeCompare(right[0])
	})

	return entries[0]![0]
}

function resolveClusterPinnedSplit(cases: readonly CorrectionEvalCase[]): RealCorrectionSplit | null {
	let chosen: RealCorrectionSplit | null = null

	for (const item of cases) {
		const pin = item.pinnedSplit ?? null

		if (pin == null) continue

		if (chosen == null || SPLIT_PRIORITY[pin] > SPLIT_PRIORITY[chosen]) {
			chosen = pin
		}
	}

	return chosen
}

function hashUnitFloat(seed: string, key: string): number {
	const digest = sha256Hex(`${seed}|${key}`).slice(0, 12)

	return Number.parseInt(digest, 16) / HASH_48_BIT_SPACE
}

function allGroupIdentifiers(item: CorrectionEvalCase): string[] {
	const ids = new Set<string>([item.entityGroupID])

	for (const aliasID of item.linkedAliasGroupIDs) {
		ids.add(aliasID)
	}

	return [...ids].toSorted()
}

/**
 * Builds connected components over real evaluation cases by entity ID, linked alias IDs,
 * folded input text, and canonical address key.
 */
export function buildEntityClusters(realCases: readonly CorrectionEvalCase[]): EntityCluster[] {
	if (!realCases.length) return []

	const sorted = [...realCases].toSorted((left, right) => left.caseID.localeCompare(right.caseID))
	const dsu = new DisjointSet(sorted.length)
	const owners = new Map<string, number>()

	const linkKey = (key: string, index: number) => {
		const existing = owners.get(key)

		if (existing != null) {
			dsu.union(existing, index)
		} else {
			owners.set(key, index)
		}
	}

	for (const [index, item] of sorted.entries()) {
		for (const groupID of allGroupIdentifiers(item)) {
			linkKey(`g:${groupID}`, index)
		}

		const folded = foldCorrectionInputText(item.input)

		if (folded.length) {
			linkKey(`t:${folded}`, index)
		}

		if (item.addressKey != null) {
			linkKey(`a:${item.addressKey}`, index)
		}
	}

	const membersByRoot = new Map<number, CorrectionEvalCase[]>()

	for (const [index, item] of sorted.entries()) {
		const root = dsu.find(index)
		const list = membersByRoot.get(root)

		if (list != null) {
			list.push(item)
		} else {
			membersByRoot.set(root, [item])
		}
	}

	const clusters: EntityCluster[] = []

	for (const members of membersByRoot.values()) {
		members.sort((left, right) => left.caseID.localeCompare(right.caseID))

		const entityGroupIDs = [...new Set(members.map((item) => item.entityGroupID))].toSorted()
		const linkedAliasGroupIDs = [...new Set(members.flatMap((item) => item.linkedAliasGroupIDs))].toSorted()

		const foldedTexts = [
			...new Set(members.map((item) => foldCorrectionInputText(item.input)).filter((text) => text.length > 0)),
		].toSorted()

		const addressKeys = [
			...new Set(members.map((item) => item.addressKey).filter((key): key is string => key != null)),
		].toSorted()

		const fingerprint = sha256Hex(
			[...entityGroupIDs, ...linkedAliasGroupIDs, ...addressKeys, ...foldedTexts].join("\0")
		).slice(0, 16)

		const clusterID = `${entityGroupIDs[0]}#${fingerprint}`

		clusters.push({
			clusterID,
			entityGroupIDs,
			linkedAliasGroupIDs,
			foldedTexts,
			addressKeys,
			dominantScript: dominantValue(members.map((item) => item.script)),
			primaryCategory: dominantValue(
				members.map((item) => item.category),
				CATEGORY_PRIORITY
			),
			pinnedSplit: resolveClusterPinnedSplit(members),
			cases: members,
		})
	}

	clusters.sort((left, right) => left.clusterID.localeCompare(right.clusterID))

	return clusters
}

function allocateStratumClusters(
	clusters: readonly EntityCluster[],
	stratumKey: string,
	seed: string,
	ratios: SplitRatios
): Array<{ cluster: EntityCluster; split: RealCorrectionSplit }> {
	const ordered = [...clusters]
		.map((cluster) => ({
			cluster,
			orderKey: sha256Hex(`${seed}|cluster|${cluster.clusterID}`),
		}))
		.toSorted((left, right) => left.orderKey.localeCompare(right.orderKey))

	const total = ordered.length
	const activeSplits = REAL_CORRECTION_SPLITS.filter((split) => ratios[split] > 0)

	if (!activeSplits.length) {
		throw new Error("at least one real split must have a positive ratio")
	}

	// Small strata use hashed cumulative thresholds so single-cluster strata distribute across splits.
	if (total < activeSplits.length) {
		const cumulative: Array<{ split: RealCorrectionSplit; upper: number }> = []
		let running = 0

		for (const split of activeSplits) {
			running += ratios[split]
			cumulative.push({ split, upper: running })
		}

		return ordered.map(({ cluster }) => {
			const draw = hashUnitFloat(seed, `${stratumKey}|${cluster.clusterID}`)
			const hit = cumulative.find((entry) => draw < entry.upper) ?? cumulative.at(-1)!

			return { cluster, split: hit.split }
		})
	}

	// Largest-remainder allocation matches target proportions on larger strata with seeded tiebreaks.
	const exactCounts = activeSplits.map((split) => {
		const exact = total * ratios[split]
		const floor = Math.floor(exact)

		return {
			split,
			count: floor,
			remainder: exact - floor,
			tie: sha256Hex(`${seed}|rem|${stratumKey}|${split}`),
		}
	})

	const assigned = exactCounts.reduce((sum, entry) => sum + entry.count, 0)
	let remaining = total - assigned

	const byRemainder = [...exactCounts].toSorted((left, right) => {
		if (Math.abs(right.remainder - left.remainder) > REMAINDER_TIE_TOLERANCE) {
			return right.remainder - left.remainder
		}

		return left.tie.localeCompare(right.tie)
	})

	for (const entry of byRemainder) {
		if (remaining <= 0) break

		entry.count += 1
		remaining -= 1
	}

	const countBySplit = new Map(exactCounts.map((entry) => [entry.split, entry.count] as const))
	const assignments: Array<{ cluster: EntityCluster; split: RealCorrectionSplit }> = []
	let cursor = 0

	for (const split of REAL_CORRECTION_SPLITS) {
		const quota = countBySplit.get(split) ?? 0

		for (let i = 0; i < quota; i++) {
			assignments.push({ cluster: ordered[cursor]!.cluster, split })
			cursor += 1
		}
	}

	return assignments
}

/**
 * Separates synthetic stress cases from real cases and groups real cases into connected clusters.
 *
 * Clusters are assigned deterministically to `train`, `dev`, `calibration`, and `confirm`.
 * Stress rows that collide with real clusters are excluded and recorded in the result.
 */
export function groupAndSplitCorrectionCases(
	cases: readonly CorrectionEvalCase[],
	options: {
		seed: string
		ratios?: SplitRatios
	}
): GroupedSplitResult {
	const ratios = options.ratios ?? DEFAULT_SPLIT_RATIOS

	validateRatios(ratios)

	const realCases: CorrectionEvalCase[] = []
	const stressCases: CorrectionEvalCase[] = []

	for (const item of cases) {
		if (item.category === CorrectionCategory.SyntheticStress) {
			stressCases.push(item)
		} else {
			realCases.push(item)
		}
	}

	const clusters = buildEntityClusters(realCases)

	const clustersBySplit: Record<RealCorrectionSplit, EntityCluster[]> = {
		train: [],
		dev: [],
		calibration: [],
		confirm: [],
	}

	const unpinnedByStratum = new Map<string, EntityCluster[]>()

	for (const cluster of clusters) {
		if (cluster.pinnedSplit != null) {
			clustersBySplit[cluster.pinnedSplit].push(cluster)
		} else {
			const stratumKey = `${cluster.dominantScript}|${cluster.primaryCategory}`
			const bucket = unpinnedByStratum.get(stratumKey)

			if (bucket != null) {
				bucket.push(cluster)
			} else {
				unpinnedByStratum.set(stratumKey, [cluster])
			}
		}
	}

	for (const stratumKey of [...unpinnedByStratum.keys()].toSorted()) {
		const stratumClusters = unpinnedByStratum.get(stratumKey)!

		for (const { cluster, split } of allocateStratumClusters(stratumClusters, stratumKey, options.seed, ratios)) {
			clustersBySplit[split].push(cluster)
		}
	}

	const splits: Record<CorrectionSplit, CorrectionEvalCase[]> = {
		train: [],
		dev: [],
		calibration: [],
		confirm: [],
		synthetic_stress: [],
	}

	const realGroups = new Set<string>()
	const realFoldedTexts = new Set<string>()
	const realAddressKeys = new Set<string>()

	for (const split of REAL_CORRECTION_SPLITS) {
		clustersBySplit[split].sort((left, right) => left.clusterID.localeCompare(right.clusterID))

		for (const cluster of clustersBySplit[split]) {
			for (const groupID of cluster.entityGroupIDs) {
				realGroups.add(groupID)
			}

			for (const aliasID of cluster.linkedAliasGroupIDs) {
				realGroups.add(aliasID)
			}

			for (const text of cluster.foldedTexts) {
				realFoldedTexts.add(text)
			}

			for (const key of cluster.addressKeys) {
				realAddressKeys.add(key)
			}

			splits[split].push(...cluster.cases)
		}

		splits[split].sort((left, right) => left.caseID.localeCompare(right.caseID))
	}

	const excludedSyntheticStressCollisions: ExcludedSyntheticStressCollision[] = []

	for (const stress of [...stressCases].toSorted((left, right) => left.caseID.localeCompare(right.caseID))) {
		const collidingGroup = allGroupIdentifiers(stress).find((id) => realGroups.has(id))

		if (collidingGroup != null) {
			excludedSyntheticStressCollisions.push({
				caseID: stress.caseID,
				source: stress.source,
				reason: "group",
				key: collidingGroup,
			})

			continue
		}

		const folded = foldCorrectionInputText(stress.input)

		if (folded.length && realFoldedTexts.has(folded)) {
			excludedSyntheticStressCollisions.push({
				caseID: stress.caseID,
				source: stress.source,
				reason: "folded_text",
				key: folded,
			})

			continue
		}

		if (stress.addressKey != null && realAddressKeys.has(stress.addressKey)) {
			excludedSyntheticStressCollisions.push({
				caseID: stress.caseID,
				source: stress.source,
				reason: "address_key",
				key: stress.addressKey,
			})

			continue
		}

		splits.synthetic_stress.push(stress)
	}

	return {
		splits,
		clustersBySplit,
		excludedSyntheticStressCollisions,
	}
}
