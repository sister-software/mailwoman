// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared types and bucket constants for Mailwoman-free register auto-triage.
 */

import type { PathBuilderLike } from "path-ts"

import type { ExpectedComponents, FieldChangeKind } from "#tools/eval-harness/correction/schema"

/**
 * Deterministic register-triage classification assigned without consulting any Mailwoman model.
 */
export const RegisterTriageBucket = {
	ExactClean: "register_exact_clean",
	AbsentConfirmed: "register_absent_confirmed",
	SingleTypoCandidate: "register_single_typo_candidate",
	AmbiguousOrConflict: "register_ambiguous_or_conflict",
	UnverifiedNoLayer: "register_unverified_no_layer",
} as const

export type RegisterTriageBucket = (typeof RegisterTriageBucket)[keyof typeof RegisterTriageBucket]

/**
 * Ordered list of all register-triage buckets.
 */
export const REGISTER_TRIAGE_BUCKETS: readonly RegisterTriageBucket[] = [
	RegisterTriageBucket.ExactClean,
	RegisterTriageBucket.AbsentConfirmed,
	RegisterTriageBucket.SingleTypoCandidate,
	RegisterTriageBucket.AmbiguousOrConflict,
	RegisterTriageBucket.UnverifiedNoLayer,
] as const

/**
 * One input row from `blinded-adjudication-sample.jsonl`.
 */
export interface BlindedTriageInputRow {
	readonly caseID: string
	readonly source?: string | null
	readonly country: string
	readonly script?: string | null
	readonly currentCategory?: string | null
	readonly input: string
	readonly expectedComponents?: ExpectedComponents | null
	readonly stratum: string
	readonly inclusionWeight?: number | null
}

/**
 * Single-field edit-1 candidate repair surfaced when a row falls in `register_single_typo_candidate`.
 */
export interface TriageCandidateRepair {
	readonly field: "street" | "locality" | "postcode"
	readonly from: string
	readonly to: string
	readonly kind: FieldChangeKind
}

/**
 * Compact dated authoritative register record attached to each triaged row.
 */
export interface TriageRegisterEvidenceRecord {
	readonly register: "address_layer" | "wof_candidate"
	readonly recordID: string
	readonly source: string
	readonly releaseDate: string
	readonly summary: string
}

/**
 * Deterministic triage output for one blinded adjudication row.
 */
export interface RegisterTriageRowResult {
	readonly caseID: string
	readonly country: string
	readonly stratum: string
	readonly currentCategory: string | null
	readonly input: string
	readonly triageBucket: RegisterTriageBucket
	readonly triageReason: string
	readonly candidateRepair: TriageCandidateRepair | null
	readonly registerRecords: readonly TriageRegisterEvidenceRecord[]
	readonly consultedRegisters: readonly string[]
}

/**
 * Compact human spot-check row containing strictly blinded metadata and dated register evidence.
 */
export interface BlindedSpotCheckRow {
	readonly caseID: string
	readonly country: string
	readonly stratum: string
	readonly input: string
	readonly triageBucket: RegisterTriageBucket
	readonly triageReason: string
	readonly candidateRepair: TriageCandidateRepair | null
	readonly registerRecords: readonly TriageRegisterEvidenceRecord[]
	readonly selectionReason: "single_typo_candidate" | "ambiguous_or_conflict" | "clean_audit_sample"
}

/**
 * Aggregate counts produced by register auto-triage.
 */
export interface RegisterTriageSummary {
	readonly totalRows: number
	readonly byBucket: Record<RegisterTriageBucket, number>
	readonly byStratumAndBucket: Record<string, Record<RegisterTriageBucket, number>>
	readonly byCountryAndBucket: Record<string, Record<RegisterTriageBucket, number>>
	readonly spotCheckRowCount: number
	readonly spotCheckAuditCleanCount: number
	readonly auditSeed: string
}

/**
 * Options controlling register auto-triage and spot-check sampling.
 */
export interface RegisterTriageOptions {
	readonly dataRoot?: PathBuilderLike
	readonly auditCleanSampleSize?: number
	readonly auditSeed?: string
}
