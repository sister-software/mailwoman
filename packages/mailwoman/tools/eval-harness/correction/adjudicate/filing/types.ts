// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared types and repair-type constants for the zero-ODbL real-filing typo miner.
 */

import type { PathBuilderLike } from "path-ts"

import type { CorrectionEvalCase, RealCorrectionSplit } from "#tools/eval-harness/correction/schema"

/**
 * Verifiable edit-1 typo repair archetypes mined from zero-ODbL filings.
 */
export const FilingRepairType = {
	StreetTypoEdit1: "street_typo_edit1",
	LocalityTypoEdit1: "locality_typo_edit1",
	PostcodeTypoEdit1: "postcode_typo_edit1",
} as const

export type FilingRepairType = (typeof FilingRepairType)[keyof typeof FilingRepairType]

/**
 * Ordered list of all mined filing repair types.
 */
export const FILING_REPAIR_TYPES: readonly FilingRepairType[] = [
	FilingRepairType.StreetTypoEdit1,
	FilingRepairType.LocalityTypoEdit1,
	FilingRepairType.PostcodeTypoEdit1,
] as const

/**
 * Input format supported by a configured zero-ODbL filing source.
 */
export const FilingSourceFormat = {
	CanonicalJSONL: "canonical_jsonl",
	USGovNPPESCSV: "usgov_nppes_csv",
	USGovFDICCSV: "usgov_fdic_csv",
} as const

export type FilingSourceFormat = (typeof FilingSourceFormat)[keyof typeof FilingSourceFormat]

/**
 * One configured zero-ODbL public filing input stream.
 */
export interface FilingSourceSpec {
	readonly sourceID: string
	readonly license: string
	readonly path: PathBuilderLike
	readonly format: FilingSourceFormat
	readonly maxRowsToScan?: number
}

/**
 * Normalized structured filing record extracted from a zero-ODbL public filing without any Mailwoman parser.
 */
export interface StructuredFilingRecord {
	readonly filingSource: string
	readonly filingLicense: string
	readonly filingRecordID: string
	readonly input: string
	readonly country: string
	readonly houseNumber: string
	readonly street: string
	readonly locality: string
	readonly region: string | null
	readonly postcode: string
	readonly venue: string | null
}

/**
 * Provenance metadata emitted alongside each mined repair candidate.
 */
export interface MinedRepairProvenance {
	readonly filingSource: string
	readonly filingLicense: string
	readonly filingRecordID: string
	readonly registerSource: string
	readonly registerLicense: string | null
	readonly registerRegionKey: string
	readonly registerReleaseDate: string
}

/**
 * One mined real-filing single-target edit-1 repair candidate compatible with `CorrectionEvalCase`.
 */
export interface MinedFilingRepairCandidate extends CorrectionEvalCase {
	readonly repairType: FilingRepairType
	readonly registerSourceDate: string
	readonly provenance: MinedRepairProvenance
}

/**
 * Aggregate counts emitted by the zero-ODbL real-filing typo miner.
 */
export interface FilingMinerSummary {
	readonly scannedFilings: number
	readonly scannedBySource: Record<string, number>
	readonly minedCount: number
	readonly byRepairType: Record<FilingRepairType, number>
	readonly byCountry: Record<string, number>
	readonly byCountryAndRepairType: Record<string, Record<FilingRepairType, number>>
	readonly byFilingSource: Record<string, number>
	readonly quarantinedCollisionsBySplit: Record<RealCorrectionSplit, number>
	readonly totalQuarantinedCollisions: number
	readonly spotCheckRowCount: number
	readonly spotCheckSeed: string
}

/**
 * Options controlling the zero-ODbL real-filing typo miner.
 */
export interface FilingMinerOptions {
	readonly dataRoot?: PathBuilderLike
	readonly v2SplitsDir?: PathBuilderLike | null
	readonly targetCount?: number
	readonly maxPerCountry?: number
	readonly maxPerCountryRepairType?: number
	readonly maxPerStreet?: number
	readonly scriptFilter?: string | null
	readonly spotCheckSampleSize?: number
	readonly spotCheckSeed?: string
}
