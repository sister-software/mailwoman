// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Source admission policy and split-exclusion helpers for zero-ODbL `span-embed` training pairs.
 *
 * Refuses ODbL, share-alike, OSM, private, or BYOD inputs and builds the exclusion filter
 * over `dev`, `calibration`, and `confirm` split keys without reading target labels.
 */

import { LicensePolicy, licenseVerdict } from "@mailwoman/license/policy"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { resolvePath, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import { foldCorrectionInputText } from "#tools/eval-harness/correction/schema"

/**
 * Pair origin category recorded on each emitted training row.
 */
export const SpanPairKind = {
	WOFAlias: "wof_alias",
	KeyedRegister: "keyed_register",
	CorrectionTrain: "correction_train",
} as const

export type SpanPairKind = (typeof SpanPairKind)[keyof typeof SpanPairKind]

/**
 * One contrastive training pair written to `pairs.jsonl` and read by `trainer train-embed`.
 */
export interface SpanEmbedPairRecord {
	readonly pairID: string
	readonly groupID: string
	readonly query: string
	readonly positive: string
	readonly negatives: readonly string[]
	readonly source: string
	readonly license: string
	readonly country: string
	readonly script: string
	readonly kind: SpanPairKind
	readonly lat?: number | null
	readonly lon?: number | null
}

/**
 * Exclusion filter built from `dev`, `calibration`, and `confirm` split files.
 *
 * Holds only exclusion keys (`groupID`, folded text, `addressKey`) and never stores target labels.
 */
export interface CorrectionSplitExclusionFilter {
	readonly excludedGroups: ReadonlySet<string>
	readonly excludedFoldedTexts: ReadonlySet<string>
	readonly excludedAddressKeys: ReadonlySet<string>
	readonly filesHashed: Readonly<Record<string, string>>
	readonly rowsScanned: Readonly<Record<string, number>>
}

/**
 * Summarizes one admitted source in the pair-build manifest.
 */
export interface AdmittedPairSourceSummary {
	readonly source: string
	readonly license: string
	readonly tier: string
	readonly kind: SpanPairKind
	readonly pairCount: number
	readonly negativeCount: number
	readonly drawsWeight: number
}

/**
 * Summarizes one refused source in the pair-build manifest.
 */
export interface RefusedPairSourceSummary {
	readonly source: string
	readonly license: string | null
	readonly tier: string | null
	readonly reason: string
}

/**
 * Minimal exclusion-only projection read from held-out split JSONL files.
 *
 * Omits `acceptableRecordIDs`, `acceptableFieldChanges`, and `expectedComponents`
 * so `confirm.jsonl` targets are never inspected.
 */
interface ExclusionSplitRow {
	readonly entityGroupID: string
	readonly linkedAliasGroupIDs?: readonly string[]
	readonly input: string
	readonly addressKey?: string | null
}

const OSM_OR_ODBL_SOURCE_RE =
	/(?:^|[-_:/])(?:osm|openstreetmap|odbl)(?:$|[-_:/])|^rendered-(?:in|pk|bd|vn)-register$|^spliced-sub-venue$|^coarse-placer-cn-units$/iu

const OSM_OR_ODBL_ROW_ORIGIN_RE =
	/(?:^|[^a-z0-9])(?:osm|openstreetmap|odbl|rendered-(?:in|pk|bd|vn)-register|spliced-sub-venue|coarse-placer-cn-units)(?:$|[^a-z0-9])/iu

const PRIVATE_OR_BYOD_RE = /(?:^|[-_:/])(?:private|byod|customer|custom-entity-aliases)(?:$|[-_:/])/iu

/**
 * Row-level origin fields checked for OSM, OpenStreetMap, or ODbL provenance.
 */
export interface ZeroODbLRowOriginInput {
	readonly entityGroupID?: string | null
	readonly linkedAliasGroupIDs?: readonly string[] | null
	readonly sourceRecordID?: string | null
	readonly notes?: string | null
	readonly acceptableRecordIDs?: readonly string[] | null
}

/**
 * Refusal detail naming the row-level field that matched an OSM or ODbL origin.
 */
export interface RowOriginRefusal {
	readonly field: keyof ZeroODbLRowOriginInput
	readonly value: string
	readonly reason: string
}

/**
 * Checks row-level origin fields for OSM, OpenStreetMap, or ODbL provenance.
 *
 * Returns `null` when every inspected field is free of OSM and ODbL markers.
 */
export function checkZeroODbLRowOrigin(row: ZeroODbLRowOriginInput): RowOriginRefusal | null {
	const scalarFields: ReadonlyArray<readonly [keyof ZeroODbLRowOriginInput, string | null | undefined]> = [
		["entityGroupID", row.entityGroupID],
		["sourceRecordID", row.sourceRecordID],
		["notes", row.notes],
	]

	for (const [field, raw] of scalarFields) {
		if (raw != null && OSM_OR_ODBL_ROW_ORIGIN_RE.test(raw)) {
			return {
				field,
				value: raw,
				reason: `OSM/ODbL row origin in ${field} ("${raw}") is forbidden in zero-ODbL span-embed training`,
			}
		}
	}

	const arrayFields: ReadonlyArray<readonly [keyof ZeroODbLRowOriginInput, readonly string[] | null | undefined]> = [
		["linkedAliasGroupIDs", row.linkedAliasGroupIDs],
		["acceptableRecordIDs", row.acceptableRecordIDs],
	]

	for (const [field, values] of arrayFields) {
		if (!values) continue

		for (const value of values) {
			if (OSM_OR_ODBL_ROW_ORIGIN_RE.test(value)) {
				return {
					field,
					value,
					reason: `OSM/ODbL row origin in ${field} ("${value}") is forbidden in zero-ODbL span-embed training`,
				}
			}
		}
	}

	return null
}

/**
 * Checks whether a source is admissible into the zero-ODbL `span-embed` training set.
 *
 * Returns `null` when admitted, or a refusal reason string when rejected.
 */
export function checkZeroODbLSourceAdmission(input: {
	readonly source: string
	readonly license: string | null | undefined
	readonly tier?: string | null
}): string | null {
	const source = input.source.trim()

	if (!source) {
		return "empty source identifier"
	}

	if (PRIVATE_OR_BYOD_RE.test(source)) {
		return `private or BYOD source ${source} is forbidden in shared neural training`
	}

	if (input.tier != null && PRIVATE_OR_BYOD_RE.test(input.tier.trim())) {
		return `tier ${input.tier} is private/BYOD and forbidden in shared neural training`
	}

	if (OSM_OR_ODBL_SOURCE_RE.test(source)) {
		return `OSM/ODbL source ${source} is forbidden in zero-ODbL span-embed training`
	}

	const license = input.license?.trim() ?? ""

	if (!license) {
		return `source ${source} has no declared license; zero-ODbL training requires an explicit permissive license`
	}

	const verdict = licenseVerdict(license, LicensePolicy.ShareAlikeFree)

	if (verdict.refusal != null) {
		return `source ${source} license "${license}" refused (${verdict.refusal})`
	}

	if (verdict.mentionsShareAlike) {
		return `source ${source} license "${license}" mentions share-alike`
	}

	return null
}

/**
 * Throws when a source uses ODbL/share-alike, OSM, private, or BYOD provenance.
 */
export function assertAdmissibleZeroODbLSource(input: {
	readonly source: string
	readonly license: string | null | undefined
	readonly tier?: string | null
}): void {
	const reason = checkZeroODbLSourceAdmission(input)

	if (reason != null) {
		throw new Error(`zero-ODbL admission refused: ${reason}`)
	}
}

/**
 * Loads `dev.jsonl`, `calibration.jsonl`, and `confirm.jsonl` strictly as an exclusion filter.
 *
 * Reads only `entityGroupID`, `linkedAliasGroupIDs`, folded `input`, and `addressKey`.
 * Never inspects `confirm.jsonl` target record IDs, field changes, or expected components.
 */
export async function loadCorrectionSplitExclusionFilter(
	splitsDir: PathBuilderLike
): Promise<CorrectionSplitExclusionFilter> {
	const excludedGroups = new Set<string>()
	const excludedFoldedTexts = new Set<string>()
	const excludedAddressKeys = new Set<string>()
	const filesHashed: Record<string, string> = {}
	const rowsScanned: Record<string, number> = {}

	for (const split of ["dev", "calibration", "confirm"] as const) {
		const filePath = resolvePath(splitsDir, `${split}.jsonl`)

		if (!(await pathExists(filePath))) {
			throw new Error(`mandatory exclusion split missing: ${filePath}`)
		}

		filesHashed[split] = await sha256File(filePath)
		let count = 0

		for await (const raw of JSONSpliterator.fromAsync<ExclusionSplitRow>(filePath.toString())) {
			count++

			if (raw.entityGroupID) {
				excludedGroups.add(raw.entityGroupID)
			}

			if (raw.linkedAliasGroupIDs) {
				for (const aliasID of raw.linkedAliasGroupIDs) {
					if (aliasID) {
						excludedGroups.add(aliasID)
					}
				}
			}

			if (raw.input) {
				const folded = foldCorrectionInputText(raw.input)

				if (folded.length) {
					excludedFoldedTexts.add(folded)
				}
			}

			if (raw.addressKey) {
				excludedAddressKeys.add(raw.addressKey)
			}
		}

		rowsScanned[split] = count
	}

	return {
		excludedGroups,
		excludedFoldedTexts,
		excludedAddressKeys,
		filesHashed,
		rowsScanned,
	}
}

/**
 * Returns `true` when any group ID, folded text, or address key collides with `dev`,
 * `calibration`, or `confirm`.
 */
export function isExcludedBySplitFilter(
	filter: CorrectionSplitExclusionFilter,
	candidate: {
		readonly groupID?: string | null
		readonly texts?: readonly string[]
		readonly addressKey?: string | null
	}
): boolean {
	if (candidate.groupID && filter.excludedGroups.has(candidate.groupID)) {
		return true
	}

	if (candidate.addressKey && filter.excludedAddressKeys.has(candidate.addressKey)) {
		return true
	}

	if (candidate.texts) {
		for (const text of candidate.texts) {
			const folded = foldCorrectionInputText(text)

			if (folded.length && filter.excludedFoldedTexts.has(folded)) {
				return true
			}
		}
	}

	return false
}
