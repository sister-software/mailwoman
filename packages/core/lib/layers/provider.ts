// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Question-keyed coverage provider over sealed layer manifests and coverage tables.
 *
 * Callers ask whether a layer can answer a specific geographic question instead of checking
 * hardcoded country constants (#2600).
 * Absent manifests and unsupported coverage bases return an explicit `unanswerable` verdict.
 */

import { CoverageBasis, supportsExclusion } from "@mailwoman/evidence"
import { sql } from "kysely"

import { type LayerManifest, LayerManifestState, probeLayerManifest, readLayerCoverage } from "#layers/manifest"
import type { layerschemahandle } from "#layers/schema"

/**
 * Coverage questions that {@link LayerCoverageProvider} answers from layer metadata.
 */
export const CoverageQuestionKind = {
	/**
	 * Whether a layer licenses unit-level absence or existence claims for a country and cell.
	 */
	UnitExistence: "unit_existence",
	/**
	 * What coverage basis and occupied cell volume a POI layer provides for category aggregation.
	 */
	POICategoryAggregation: "poi_category_aggregation",
} as const

export type CoverageQuestionKind = (typeof CoverageQuestionKind)[keyof typeof CoverageQuestionKind]

/**
 * Reasons a coverage question cannot be answered from a layer database.
 *
 * @public
 */
export const CoverageUnanswerableReason = {
	ManifestMissing: "manifest_missing",
	CoverageTableMissing: "coverage_table_missing",
	CountryScopeUnstated: "country_scope_unstated",
	CountryUncovered: "country_uncovered",
	CellUncovered: "cell_uncovered",
	BasisInsufficientForExclusion: "basis_insufficient_for_exclusion",
} as const

export type CoverageUnanswerableReason = (typeof CoverageUnanswerableReason)[keyof typeof CoverageUnanswerableReason]

/**
 * One typed coverage question evaluated against a layer database.
 */
export type CoverageQuestion =
	| {
			kind: typeof CoverageQuestionKind.UnitExistence
			/**
			 * Uppercase ISO 3166-1 alpha-2 country code.
			 */
			country: string
			/**
			 * Optional short H3 coverage cell to verify cell-level coverage and exclusion basis.
			 */
			h3Cell?: number
	  }
	| {
			kind: typeof CoverageQuestionKind.POICategoryAggregation
			/**
			 * Optional ISO 3166-1 alpha-2 country code when scoping an aggregation to one country.
			 */
			country?: string | null
	  }

/**
 * The verdict returned by {@link LayerCoverageProvider.answer}.
 */
export type CoverageAnswer =
	| {
			answerable: true
			question: CoverageQuestionKind
			basis: CoverageBasis
			supportsExclusion: boolean
			occupiedCells: number
			coveredCountries: readonly string[] | null
			manifest: LayerManifest
	  }
	| {
			answerable: false
			question: CoverageQuestionKind
			reason: CoverageUnanswerableReason
			detail: string
			manifest: LayerManifest | null
	  }

/**
 * Cached manifest and coverage-table summary for one database handle.
 */
interface LayerCoverageSnapshot {
	manifest: LayerManifest | null
	manifestMissingReason: string | null
	hasCoverageTable: boolean
	occupiedCells: number
	weakestBasis: CoverageBasis | null
}

/**
 * Provider answering typed coverage questions with per-handle caching.
 */
export interface LayerCoverageProvider {
	answer(db: layerschemahandle, question: CoverageQuestion): Promise<CoverageAnswer>
}

const BASIS_STRENGTH: Readonly<Record<CoverageBasis, number>> = {
	[CoverageBasis.SourcePresent]: 0,
	[CoverageBasis.Surveyed]: 1,
	[CoverageBasis.Designated]: 2,
}

function weakestCoverageBasis(bases: readonly CoverageBasis[]): CoverageBasis | null {
	let weakest: CoverageBasis | null = null

	for (const basis of bases) {
		if (!weakest || BASIS_STRENGTH[basis] < BASIS_STRENGTH[weakest]) {
			weakest = basis
		}
	}

	return weakest
}

async function readCoverageSnapshot(db: layerschemahandle): Promise<LayerCoverageSnapshot> {
	const probed = await probeLayerManifest(db)

	if (probed.state === LayerManifestState.Absent) {
		return {
			manifest: null,
			manifestMissingReason: probed.reason,
			hasCoverageTable: false,
			occupiedCells: 0,
			weakestBasis: null,
		}
	}

	const table = await db
		.selectFrom(sql<{ type: string; name: string }>`sqlite_master`.as("master"))
		.select("master.name")
		.where("master.type", "=", "table")
		.where("master.name", "=", "layer_coverage")
		.executeTakeFirst()

	if (!table) {
		return {
			manifest: probed.manifest,
			manifestMissingReason: null,
			hasCoverageTable: false,
			occupiedCells: 0,
			weakestBasis: null,
		}
	}

	const summaryRows = await db
		.selectFrom("layer_coverage")
		.select(["basis", sql<number>`count(*)`.as("cell_count")])
		.groupBy("basis")
		.execute()

	let occupiedCells = 0
	const bases: CoverageBasis[] = []

	for (const row of summaryRows) {
		occupiedCells += Number(row.cell_count)
		bases.push((row.basis as CoverageBasis | null) ?? CoverageBasis.SourcePresent)
	}

	return {
		manifest: probed.manifest,
		manifestMissingReason: null,
		hasCoverageTable: true,
		occupiedCells,
		weakestBasis: weakestCoverageBasis(bases),
	}
}

function unanswerable(
	question: CoverageQuestionKind,
	reason: CoverageUnanswerableReason,
	detail: string,
	manifest: LayerManifest | null
): CoverageAnswer {
	return { answerable: false, question, reason, detail, manifest }
}

/**
 * Builds a question-keyed coverage provider backed by a per-handle cache.
 *
 * WeakMap storage ties lifetime to each open database handle so caches release automatically.
 *
 * @public
 */
export function createLayerCoverageProvider(): LayerCoverageProvider {
	const cache = new WeakMap<layerschemahandle, Promise<LayerCoverageSnapshot>>()

	const snapshotOf = (db: layerschemahandle): Promise<LayerCoverageSnapshot> => {
		const cached = cache.get(db)

		if (cached) return cached

		const pending = readCoverageSnapshot(db).catch((error: unknown) => {
			cache.delete(db)
			throw error
		})

		cache.set(db, pending)

		return pending
	}

	return {
		async answer(db: layerschemahandle, question: CoverageQuestion): Promise<CoverageAnswer> {
			const snapshot = await snapshotOf(db)

			if (!snapshot.manifest) {
				return unanswerable(
					question.kind,
					CoverageUnanswerableReason.ManifestMissing,
					snapshot.manifestMissingReason ?? "layer_manifest table is absent",
					null
				)
			}

			if (!snapshot.hasCoverageTable) {
				return unanswerable(
					question.kind,
					CoverageUnanswerableReason.CoverageTableMissing,
					`layer ${snapshot.manifest.name} has no layer_coverage table`,
					snapshot.manifest
				)
			}

			const coveredCountries = snapshot.manifest.countries ?? null

			if (question.kind === CoverageQuestionKind.UnitExistence) {
				if (!coveredCountries || !coveredCountries.length) {
					return unanswerable(
						question.kind,
						CoverageUnanswerableReason.CountryScopeUnstated,
						`layer ${snapshot.manifest.name} manifest does not declare covered countries`,
						snapshot.manifest
					)
				}

				const normalizedCountry = question.country.toUpperCase()

				if (!coveredCountries.includes(normalizedCountry)) {
					return unanswerable(
						question.kind,
						CoverageUnanswerableReason.CountryUncovered,
						`layer ${snapshot.manifest.name} does not cover country ${normalizedCountry}`,
						snapshot.manifest
					)
				}

				if (question.h3Cell != null) {
					const cell = await readLayerCoverage(db, question.h3Cell)

					if (!cell) {
						return unanswerable(
							question.kind,
							CoverageUnanswerableReason.CellUncovered,
							`h3 cell ${question.h3Cell} is absent from layer_coverage`,
							snapshot.manifest
						)
					}

					const cellBasis = cell.basis ?? CoverageBasis.SourcePresent

					if (!supportsExclusion({ basis: cellBasis })) {
						return unanswerable(
							question.kind,
							CoverageUnanswerableReason.BasisInsufficientForExclusion,
							`h3 cell ${question.h3Cell} has basis ${cellBasis}, which does not license exclusion`,
							snapshot.manifest
						)
					}

					return {
						answerable: true,
						question: question.kind,
						basis: cellBasis,
						supportsExclusion: true,
						occupiedCells: snapshot.occupiedCells,
						coveredCountries,
						manifest: snapshot.manifest,
					}
				}

				const basis = snapshot.weakestBasis ?? CoverageBasis.SourcePresent

				if (!supportsExclusion({ basis })) {
					return unanswerable(
						question.kind,
						CoverageUnanswerableReason.BasisInsufficientForExclusion,
						`layer ${snapshot.manifest.name} has basis ${basis}, which does not license exclusion`,
						snapshot.manifest
					)
				}

				return {
					answerable: true,
					question: question.kind,
					basis,
					supportsExclusion: true,
					occupiedCells: snapshot.occupiedCells,
					coveredCountries,
					manifest: snapshot.manifest,
				}
			}

			if (question.country && coveredCountries && coveredCountries.length) {
				const normalizedCountry = question.country.toUpperCase()

				if (!coveredCountries.includes(normalizedCountry)) {
					return unanswerable(
						question.kind,
						CoverageUnanswerableReason.CountryUncovered,
						`layer ${snapshot.manifest.name} does not cover country ${normalizedCountry}`,
						snapshot.manifest
					)
				}
			}

			const basis = snapshot.weakestBasis ?? CoverageBasis.SourcePresent

			return {
				answerable: true,
				question: question.kind,
				basis,
				supportsExclusion: supportsExclusion({ basis }),
				occupiedCells: snapshot.occupiedCells,
				coveredCountries,
				manifest: snapshot.manifest,
			}
		},
	}
}

/**
 * Process-scoped default coverage provider backed by a WeakMap cache.
 */
export const defaultLayerCoverageProvider: LayerCoverageProvider = createLayerCoverageProvider()
