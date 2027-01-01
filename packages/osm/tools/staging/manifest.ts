// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reader and provenance helpers for `staging-manifest.json` written by `hrt extract`.
 *
 * Every staging consumer reads the extract's filename, SHA-256, snapshot date, source URL,
 * and upstream transformation list from this manifest before constructing its `layer_manifest`.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { assertExtractProvenance, type ExtractProvenance } from "#sdk/extract/receipt"

/**
 * Filename `hrt extract` writes at the root of the staging directory.
 */
export const STAGING_MANIFEST_FILE = "staging-manifest.json"

/**
 * PBF header metadata captured by `hrt extract`.
 */
export interface StagingPBFHeader {
	bounds: [number, number, number, number] | null
	replication_timestamp: number | null
	snapshot_date: string | null
	replication_sequence_number: number | null
	replication_base_url: string | null
	writing_program: string | null
	source: string | null
}

/**
 * Input extract provenance captured by `hrt extract`.
 */
export interface StagingManifestInput {
	filename: string
	path: string
	bytes: number
	sha256: string
	pbf_header: StagingPBFHeader
}

/**
 * Row, file, and byte totals for one staging partition group.
 */
export interface StagingPartitionTotals {
	rows: number
	files: number
	bytes: number
}

/**
 * Per-country staging totals including per-kind counts.
 */
export interface StagingCountrySummary extends StagingPartitionTotals {
	by_kind: Record<string, StagingPartitionTotals>
}

/**
 * Root JSON manifest emitted by `hrt extract` into `staging-manifest.json`.
 */
export interface StagingManifest {
	schema_version: number
	tool: string
	tool_version: string
	git_commit: string
	generated_at: string
	input: StagingManifestInput
	borders: { filename: string; bytes: number; sha256: string } | null
	totals: StagingPartitionTotals
	by_kind: Record<string, StagingPartitionTotals>
	by_country: Record<string, StagingCountrySummary>
	transforms: string[]
}

const ISO_DATE_PREFIX = /^(\d{4}-\d{2}-\d{2})/u

/**
 * Reads `staging-manifest.json` from `stagingDir`.
 */
export async function readStagingManifest(stagingDir: PathBuilderLike): Promise<StagingManifest> {
	const manifestPath = PathBuilder.from(stagingDir)(STAGING_MANIFEST_FILE)

	return readLocalJSONFile<StagingManifest>(manifestPath)
}

/**
 * Extracts a `YYYY-MM-DD` snapshot date from an ISO timestamp or date string, or returns `null`.
 */
function normalizeSnapshotDate(raw: string | null | undefined): string | null {
	if (!raw) return null

	const match = ISO_DATE_PREFIX.exec(raw.trim())

	return match?.[1] ?? null
}

/**
 * Derives a download URL from the PBF header's replication base URL when no explicit URL is supplied.
 */
export function deriveSourceURLFromStagingManifest(manifest: StagingManifest): string | null {
	const replicationURL = manifest.input.pbf_header?.replication_base_url?.trim()

	if (replicationURL) {
		if (/^https?:\/\/download\.geofabrik\.de\/.+\/updates\/?$/u.test(replicationURL)) {
			return `${replicationURL.replace(/\/updates\/?$/u, "")}-latest.osm.pbf`
		}

		if (/^https?:\/\/planet\.openstreetmap\.org\/replication\//u.test(replicationURL)) {
			return `https://planet.openstreetmap.org/pbf/${manifest.input.filename}`
		}

		if (/^https?:\/\//u.test(replicationURL)) {
			return replicationURL
		}
	}

	if (manifest.input.filename.startsWith("planet")) {
		return `https://planet.openstreetmap.org/pbf/${manifest.input.filename}`
	}

	return null
}

/**
 * Builds and validates {@link ExtractProvenance} from a `staging-manifest.json` document.
 *
 * @throws When the manifest lacks a valid filename, SHA-256 digest, or derivable HTTP(S) source URL.
 */
export function extractProvenanceFromStagingManifest(
	manifest: StagingManifest,
	options: { sourceURL?: string; context?: string } = {}
): ExtractProvenance {
	const context = options.context ?? "staging manifest"
	const sourceURL = options.sourceURL?.trim() || deriveSourceURLFromStagingManifest(manifest) || ""

	const provenance: ExtractProvenance = {
		filename: manifest.input.filename,
		sourceURL,
		sourceSHA256: manifest.input.sha256,
		snapshotDate: normalizeSnapshotDate(manifest.input.pbf_header?.snapshot_date),
	}

	assertExtractProvenance(provenance, context)

	return provenance
}

/**
 * Selects the release tag recorded as a consumer layer's version: an explicit override,
 * else the PBF snapshot date, else the manifest generation date.
 */
export function stagingReleaseTag(manifest: StagingManifest, override?: string): string {
	const explicit = override?.trim()

	if (explicit) return explicit

	return (
		normalizeSnapshotDate(manifest.input.pbf_header?.snapshot_date) ??
		normalizeSnapshotDate(manifest.generated_at) ??
		"unknown"
	)
}

/**
 * Combines the upstream `hrt extract` transformations with consumer-specific steps,
 * preserving order and dropping duplicates.
 */
export function combineStagingTransformations(manifest: StagingManifest, consumerSteps: readonly string[]): string[] {
	const seen = new Set<string>()
	const combined: string[] = []

	for (const step of [...(manifest.transforms ?? []), ...consumerSteps]) {
		const trimmed = step.trim()

		if (!trimmed || seen.has(trimmed)) continue

		seen.add(trimmed)
		combined.push(trimmed)
	}

	return combined
}
