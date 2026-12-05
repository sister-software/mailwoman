// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Recorded-snapshot format schemas and types for external geocoder arms.
 *
 * One snapshot lives in a directory under `$MAILWOMAN_DATA_ROOT/gauntlet/snapshots/<engine>-<date>/`
 * containing `manifest.json` (arm identity, inputs, case-set stamp, and counts) and `answers.jsonl`
 * (one JSON line per geocoded case with its parsed top coordinate and raw response body).
 *
 * Raw response bodies may hold OpenStreetMap-derived data, so snapshots stay under
 * the data root and are not committed to the repository.
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import type { PathBuilder } from "path-ts"
import { z } from "zod"

import { ExternalEngine } from "#tools/eval-harness/gauntlet/snapshot/protocol"

/**
 * Format identifier written into every snapshot's `manifest.json`.
 */
export const GAUNTLET_SNAPSHOT_FORMAT = "gauntlet-external-snapshot-v1" as const

/**
 * Manifest file name inside a snapshot directory.
 */
export const SNAPSHOT_MANIFEST_FILE = "manifest.json"

/**
 * Line-delimited answers file name inside a snapshot directory.
 */
export const SNAPSHOT_ANSWERS_FILE = "answers.jsonl"

/**
 * Outcome state of one recorded external geocoder request.
 *
 * A failed request is stored as `failed` with its HTTP status or error message
 * so it can never be mistaken for an empty geocoder answer.
 */
export const SnapshotAnswerStatus = {
	Answered: "answered",
	Empty: "empty",
	Failed: "failed",
} as const

/**
 * One snapshot answer outcome state.
 */
export type SnapshotAnswerStatus = (typeof SnapshotAnswerStatus)[keyof typeof SnapshotAnswerStatus]

/**
 * Country-hint mode describing what input each geocoder request received.
 */
export const SnapshotCountryHint = {
	Case: "case",
	None: "none",
} as const

/**
 * Describes whether geocoder requests in a snapshot included a per-case country hint.
 */
export type SnapshotCountryHint = (typeof SnapshotCountryHint)[keyof typeof SnapshotCountryHint]

/**
 * Zod schema for an external arm's identity record inside `manifest.json`.
 */
export const ExternalArmIdentitySchema = z.object({
	engine: z.enum([ExternalEngine.Pelias, ExternalEngine.Photon, ExternalEngine.Nominatim]),
	endpoint: z.string().min(1),
	version: z.string().nullable(),
	version_source: z.enum(["endpoint", "caller-declared"]).nullable(),
	data_vintage: z.string().nullable(),
	system_scope: z.string().nullable(),
	interpolation_enabled: z.boolean().nullable(),
	response_version: z.string().nullable(),
	probe: z.object({
		status_path: z.string().nullable(),
		status_http: z.number().int().nullable(),
		search_ok: z.boolean(),
	}),
	warnings: z.array(z.string()),
})

/**
 * Zod schema for request parameters recorded in `manifest.json`.
 */
export const SnapshotInputsSchema = z.object({
	country_hint: z.enum([SnapshotCountryHint.Case, SnapshotCountryHint.None]),
	language: z.string().nullable(),
	limit: z.number().int().positive(),
})

/**
 * Request parameters recorded in a snapshot manifest.
 */
export type SnapshotInputs = z.infer<typeof SnapshotInputsSchema>

/**
 * Zod schema for the gauntlet case-set stamp recorded in `manifest.json`.
 */
export const SnapshotCaseSetSchema = z.object({
	corpus_hash: z.string().min(1),
	case_count: z.number().int().nonnegative(),
	truth_case_count: z.number().int().nonnegative(),
	built_at: z.string().min(1),
})

/**
 * Case-set provenance recorded in a snapshot manifest.
 */
export type SnapshotCaseSet = z.infer<typeof SnapshotCaseSetSchema>

/**
 * Zod schema for the summary counts recorded in `manifest.json`.
 */
export const SnapshotCountsSchema = z
	.object({
		total: z.number().int().nonnegative(),
		answered: z.number().int().nonnegative(),
		empty: z.number().int().nonnegative(),
		failed: z.number().int().nonnegative(),
	})
	.refine((counts) => counts.answered + counts.empty + counts.failed === counts.total, {
		message: "snapshot counts answered + empty + failed must equal total",
	})

/**
 * Summary counts recorded in a snapshot manifest.
 */
export type SnapshotCounts = z.infer<typeof SnapshotCountsSchema>

/**
 * Zod schema for `manifest.json` in a recorded gauntlet snapshot directory.
 */
export const GauntletSnapshotManifestSchema = z.object({
	format: z.literal(GAUNTLET_SNAPSHOT_FORMAT),
	identity: ExternalArmIdentitySchema,
	recorded_at: z.iso.datetime(),
	inputs: SnapshotInputsSchema,
	case_set: SnapshotCaseSetSchema,
	counts: SnapshotCountsSchema,
})

/**
 * Validated manifest of one recorded gauntlet external snapshot.
 */
export type GauntletSnapshotManifest = z.infer<typeof GauntletSnapshotManifestSchema>

/**
 * Zod schema for one line of `answers.jsonl` in a recorded gauntlet snapshot.
 */
export const GauntletSnapshotAnswerSchema = z
	.object({
		id: z.string().min(1),
		input: z.string().min(1),
		status: z.enum([SnapshotAnswerStatus.Answered, SnapshotAnswerStatus.Empty, SnapshotAnswerStatus.Failed]),
		lat: z.number().finite().nullable(),
		lon: z.number().finite().nullable(),
		label: z.string().nullable(),
		resultType: z.string().nullable(),
		noResultReason: z.string().nullable(),
		http_status: z.number().int().nullable(),
		error: z.string().nullable(),
		requested_at: z.iso.datetime(),
		raw: z.unknown(),
	})
	.superRefine((row, context) => {
		if (row.status === SnapshotAnswerStatus.Answered) {
			if (typeof row.lat !== "number" || typeof row.lon !== "number") {
				context.addIssue({
					code: "custom",
					message: 'an "answered" snapshot row must carry numeric lat and lon',
					path: ["lat"],
				})
			}

			if (row.error !== null) {
				context.addIssue({
					code: "custom",
					message: 'an "answered" snapshot row must have error=null',
					path: ["error"],
				})
			}
		} else if (row.status === SnapshotAnswerStatus.Empty) {
			if (row.lat !== null || row.lon !== null) {
				context.addIssue({
					code: "custom",
					message: 'an "empty" snapshot row must have lat=null and lon=null',
					path: ["lat"],
				})
			}

			if (row.error !== null) {
				context.addIssue({
					code: "custom",
					message: 'an "empty" snapshot row must have error=null; record failures with status="failed"',
					path: ["error"],
				})
			}
		} else {
			if (row.lat !== null || row.lon !== null) {
				context.addIssue({
					code: "custom",
					message: 'a "failed" snapshot row must have lat=null and lon=null',
					path: ["lat"],
				})
			}

			if (row.error === null && row.http_status === null) {
				context.addIssue({
					code: "custom",
					message: 'a "failed" snapshot row must record error or http_status',
					path: ["error"],
				})
			}
		}
	})

/**
 * One validated answer row from `answers.jsonl`.
 */
export type GauntletSnapshotAnswer = z.infer<typeof GauntletSnapshotAnswerSchema>

/**
 * One loaded snapshot: its manifest, its ordered answer rows, and its source directory.
 */
export interface GauntletSnapshot {
	dir: string
	manifest: GauntletSnapshotManifest
	answers: GauntletSnapshotAnswer[]
}

/**
 * Returns the default directory under `$MAILWOMAN_DATA_ROOT` that holds recorded gauntlet snapshots.
 */
export function gauntletSnapshotsRoot(): PathBuilder {
	return dataRootPath("gauntlet", "snapshots")
}
