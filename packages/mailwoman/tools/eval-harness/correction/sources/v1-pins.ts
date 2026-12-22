// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pins base evaluation cases to their prior `v1` split assignments without opening `v1/confirm.jsonl`.
 */

import { pathExists } from "@mailwoman/core/fs/readers/stat"
import type { PathBuilder } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	CorrectionCategory,
	type CorrectionEvalCase,
	foldCorrectionInputText,
	RealCorrectionSplit,
} from "#tools/eval-harness/correction/schema"

interface PriorSplitKeyRow {
	entityGroupID?: string
	linkedAliasGroupIDs?: readonly string[]
	input?: string
	addressKey?: string | null
}

async function readSplitKeySets(filePath: PathBuilder): Promise<{
	groups: Set<string>
	texts: Set<string>
	addrKeys: Set<string>
}> {
	const groups = new Set<string>()
	const texts = new Set<string>()
	const addrKeys = new Set<string>()

	for await (const row of JSONSpliterator.fromAsync<PriorSplitKeyRow>(filePath)) {
		if (row.entityGroupID) {
			groups.add(row.entityGroupID)
		}

		if (row.linkedAliasGroupIDs) {
			for (const alias of row.linkedAliasGroupIDs) {
				if (alias) {
					groups.add(alias)
				}
			}
		}

		if (row.input) {
			const folded = foldCorrectionInputText(row.input)

			if (folded.length) {
				texts.add(folded)
			}
		}

		if (row.addressKey) {
			addrKeys.add(row.addressKey)
		}
	}

	return { groups, texts, addrKeys }
}

function matchesKeySet(
	item: CorrectionEvalCase,
	keys: { groups: Set<string>; texts: Set<string>; addrKeys: Set<string> }
): boolean {
	if (keys.groups.has(item.entityGroupID)) return true

	if (item.linkedAliasGroupIDs.some((alias) => keys.groups.has(alias))) return true

	const folded = foldCorrectionInputText(item.input)

	if (folded.length && keys.texts.has(folded)) return true

	if (item.addressKey != null && keys.addrKeys.has(item.addressKey)) return true

	return false
}

/**
 * Preserves prior `v1` split membership for base cases so `v1/train` rows never enter `v2/confirm`.
 *
 * Reads only `v1/train.jsonl`, `v1/dev.jsonl`, and `v1/calibration.jsonl`.
 */
export async function applyPriorV1SplitPins(
	dataRoot: PathBuilder,
	baseCases: readonly CorrectionEvalCase[]
): Promise<CorrectionEvalCase[]> {
	const v1Dir = dataRoot("eval", "correction-splits", "v1")
	const trainPath = v1Dir("train.jsonl")
	const devPath = v1Dir("dev.jsonl")
	const calibrationPath = v1Dir("calibration.jsonl")

	if (!(await pathExists(trainPath)) || !(await pathExists(devPath)) || !(await pathExists(calibrationPath))) {
		return [...baseCases]
	}

	const [trainKeys, devKeys, calKeys] = await Promise.all([
		readSplitKeySets(trainPath),
		readSplitKeySets(devPath),
		readSplitKeySets(calibrationPath),
	])

	return baseCases.map((item) => {
		if (item.category === CorrectionCategory.SyntheticStress || item.pinnedSplit != null) {
			return item
		}

		if (matchesKeySet(item, trainKeys)) {
			return { ...item, pinnedSplit: RealCorrectionSplit.Train }
		}

		if (matchesKeySet(item, devKeys)) {
			return { ...item, pinnedSplit: RealCorrectionSplit.Dev }
		}

		if (matchesKeySet(item, calKeys)) {
			return { ...item, pinnedSplit: RealCorrectionSplit.Calibration }
		}

		// Any non-stress v1 base row absent from v1/{train,dev,calibration} belonged to v1/confirm.
		return { ...item, pinnedSplit: RealCorrectionSplit.Confirm }
	})
}
