// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Snapshot manifest (`wof-assignment-manifest.json`) and boundary-hit regression
 * check for the unified OpenStreetMap staging place-assignment job.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFileAtomically } from "@mailwoman/platform-node/fs/writers"
import { PathBuilder, type PathBuilderLike } from "path-ts"

/**
 * Filename written beside `staging-manifest.json` in the enriched staging directory.
 */
export const WOF_ASSIGNMENT_MANIFEST_FILE = "wof-assignment-manifest.json"

/**
 * Sentinel partition name `hrt extract` assigns to coordinates outside every border polygon.
 */
export const UNKNOWN_COUNTRY_PARTITION = "xx"

/**
 * Default minimum rows a country partition must hold before participating in the
 * boundary-share regression check, avoiding false alarms on small border-bleed partitions.
 */
export const DEFAULT_MIN_REGRESSION_ROWS = 100

/**
 * Mutable accumulator for containment basis counts.
 */
export interface BasisCounter {
	rows: number
	boundary: number
	bbox: number
	none: number
}

/**
 * Finalized containment basis counts and shares in `[0, 1]`.
 */
export interface WOFBasisCounts extends BasisCounter {
	boundaryShare: number
	bboxShare: number
	noneShare: number
}

/**
 * Mutable accumulator for `wikidata` and `insee` concordance counts.
 */
export interface ConcordanceCounter {
	placeRows: number
	withWikidataTag: number
	withINSEETag: number
	matchedTotal: number
	matchedWikidata: number
	matchedINSEE: number
}

/**
 * Finalized concordance counts and match shares.
 */
export interface WOFConcordanceCounts extends ConcordanceCounter {
	matchedShare: number
	wikidataHitShare: number | null
	inseeHitShare: number | null
}

/**
 * Per-country assignment totals, place-grid coverage, per-kind shares, and concordance totals.
 */
export interface CountryWOFAssignmentSummary extends WOFBasisCounts {
	placesLoaded: number
	placesWithBoundary: number
	byKind: Record<string, WOFBasisCounts>
	concordance: WOFConcordanceCounts
}

/**
 * One country whose boundary-hit share dropped past `maxBoundaryDropPP`.
 */
export interface BoundaryShareRegression {
	country: string
	previousShare: number
	currentShare: number
	dropPP: number
	previousRows: number
	currentRows: number
}

/**
 * Regression check record stored in {@link WOFAssignmentManifest}.
 */
export interface BoundaryRegressionSummary {
	previousManifestPath: string | null
	maxBoundaryDropPP: number | null
	minCountryRows: number
	passed: boolean
	regressions: BoundaryShareRegression[]
}

/**
 * Full manifest written to `wof-assignment-manifest.json`.
 */
export interface WOFAssignmentManifest {
	schemaVersion: 1
	generatedAt: string
	stagingDir: string
	outDir: string
	candidatePath: string
	boundariesPath: string | null
	adminPath: string | null
	duckdbMemoryLimitBytes: number
	totals: WOFBasisCounts
	byKind: Record<string, WOFBasisCounts>
	byCountry: Record<string, CountryWOFAssignmentSummary>
	concordanceTotals: WOFConcordanceCounts
	regressionCheck: BoundaryRegressionSummary
}

/**
 * Raised when one or more countries experience a boundary-hit share drop exceeding the allowed margin.
 */
export class BoundaryRegressionError extends Error {
	readonly regressions: readonly BoundaryShareRegression[]
	readonly maxBoundaryDropPP: number

	constructor(regressions: readonly BoundaryShareRegression[], maxBoundaryDropPP: number) {
		const details = regressions
			.map(
				(r) =>
					`${r.country}: ${(r.previousShare * 100).toFixed(2)}% -> ${(r.currentShare * 100).toFixed(2)}% ` +
					`(-${r.dropPP.toFixed(2)} pp across ${r.currentRows} rows; previous ${r.previousRows})`
			)
			.join(", ")

		super(`Boundary-hit share regressed past ${maxBoundaryDropPP} pp threshold: ${details}`)
		this.name = "BoundaryRegressionError"
		this.regressions = regressions
		this.maxBoundaryDropPP = maxBoundaryDropPP
	}
}

export function createBasisCounter(): BasisCounter {
	return { rows: 0, boundary: 0, bbox: 0, none: 0 }
}

export function createConcordanceCounter(): ConcordanceCounter {
	return {
		placeRows: 0,
		withWikidataTag: 0,
		withINSEETag: 0,
		matchedTotal: 0,
		matchedWikidata: 0,
		matchedINSEE: 0,
	}
}

const roundShare = (numerator: number, denominator: number): number =>
	denominator > 0 ? Math.round((numerator / denominator) * 1e6) / 1e6 : 0

export function summarizeBasisCounts(counter: BasisCounter): WOFBasisCounts {
	return {
		...counter,
		boundaryShare: roundShare(counter.boundary, counter.rows),
		bboxShare: roundShare(counter.bbox, counter.rows),
		noneShare: roundShare(counter.none, counter.rows),
	}
}

export function summarizeConcordanceCounts(counter: ConcordanceCounter): WOFConcordanceCounts {
	return {
		...counter,
		matchedShare: roundShare(counter.matchedTotal, counter.placeRows),
		wikidataHitShare: counter.withWikidataTag > 0 ? roundShare(counter.matchedWikidata, counter.withWikidataTag) : null,
		inseeHitShare: counter.withINSEETag > 0 ? roundShare(counter.matchedINSEE, counter.withINSEETag) : null,
	}
}

/**
 * Compares per-country boundary-hit shares against `previous` and returns every country
 * whose share fell by more than `maxBoundaryDropPP` percentage points.
 */
export function checkBoundaryRegressions(
	previous: Pick<WOFAssignmentManifest, "byCountry">,
	current: Pick<WOFAssignmentManifest, "byCountry">,
	maxBoundaryDropPP: number,
	minCountryRows: number = DEFAULT_MIN_REGRESSION_ROWS
): BoundaryShareRegression[] {
	const regressions: BoundaryShareRegression[] = []

	for (const country of Object.keys(current.byCountry).toSorted()) {
		if (country === UNKNOWN_COUNTRY_PARTITION) continue

		const prev = previous.byCountry[country]
		const curr = current.byCountry[country]

		if (!prev || !curr) continue

		if (prev.rows < minCountryRows || curr.rows < minCountryRows) continue

		const dropPP = Math.round((prev.boundaryShare - curr.boundaryShare) * 1e6) / 1e4

		if (dropPP > maxBoundaryDropPP) {
			regressions.push({
				country,
				previousShare: prev.boundaryShare,
				currentShare: curr.boundaryShare,
				dropPP,
				previousRows: prev.rows,
				currentRows: curr.rows,
			})
		}
	}

	return regressions
}

export async function readWOFAssignmentManifest(path: PathBuilderLike): Promise<WOFAssignmentManifest> {
	return readLocalJSONFile<WOFAssignmentManifest>(path)
}

export async function writeWOFAssignmentManifest(
	outDir: PathBuilderLike,
	manifest: WOFAssignmentManifest
): Promise<string> {
	const destination = PathBuilder.from(outDir)(WOF_ASSIGNMENT_MANIFEST_FILE)

	await writeLocalJSONFileAtomically(manifest, destination)

	return destination.toString()
}
