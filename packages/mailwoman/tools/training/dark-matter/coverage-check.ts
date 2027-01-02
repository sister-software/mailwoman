// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Support-target script tracking, stratified world-grouping aggregation,
 * and fail-closed coverage verification for dark-matter sidecar builds.
 *
 * Reads `SUPPORT_TARGETS` and `countriesWithSupportTarget` from `@mailwoman/codex`.
 * Reads `ECONOMIC_CLASSIFICATION_IDS`, `TRADE_UNION_IDS`, `CONTINENT_IDS`,
 * and `groupingMembers` from `@mailwoman/registry` without hardcoding country lists.
 */

import { countriesWithSupportTarget, hasCountry, type ISODateString } from "@mailwoman/codex/country/sets"
import { SUPPORT_TARGETS, type SupportDepth, type SupportTarget } from "@mailwoman/codex/support"
import { CoordinateProvenance } from "@mailwoman/corpus/registers"
import {
	CONTINENT_IDS,
	ECONOMIC_CLASSIFICATION_IDS,
	getGrouping,
	groupingMembers,
	isScriptCode,
	TRADE_UNION_IDS,
	unicodeScriptsOf,
	type BCP47,
	type GroupingID,
} from "@mailwoman/registry"
import { isoDate } from "@mailwoman/sdk/values/time"

/**
 * Minimum manifest rows for a non-synthetic source before a zero-join count fails coverage verification.
 */
export const MIN_SOURCE_ROWS_FOR_ZERO_JOIN_CHECK = 1000

/**
 * Minimum manifest rows for a `(country, input-script)` support target before the floor applies.
 */
export const MIN_SUPPORT_TARGET_ROWS = 100

/**
 * Minimum dark-matter join coverage share required for each active `(country, input-script)` target.
 */
export const MIN_SUPPORT_TARGET_COVERAGE = 0.5

/**
 * Coverage status for one `(country, input)` row in `SUPPORT_TARGETS`.
 */
export type SupportTargetCoverageStatus = "pass" | "fail" | "absent-from-manifest"

/**
 * Dark-matter join coverage for one `(country, input)` entry in `SUPPORT_TARGETS`.
 */
export interface SupportTargetCoverageSummary {
	readonly country: string
	readonly input: string
	readonly depth: SupportDepth
	readonly manifestRows: number
	readonly joinedRows: number
	readonly coverageShare: number
	readonly status: SupportTargetCoverageStatus
}

/**
 * Aggregated dark-matter join coverage for one `@mailwoman/registry` grouping.
 */
export interface GroupingCoverageEntry {
	readonly grouping: GroupingID
	readonly name: string
	readonly memberCountries: number
	readonly observedCountries: number
	readonly manifestRows: number
	readonly joinedRows: number
	readonly coverageShare: number
}

/**
 * Stratified dark-matter join coverage across economic classifications, trade unions, and continents.
 */
export interface DarkMatterGroupingCoverage {
	readonly asOfDate: ISODateString
	readonly economicClassifications: readonly GroupingCoverageEntry[]
	readonly tradeUnions: readonly GroupingCoverageEntry[]
	readonly continents: readonly GroupingCoverageEntry[]
}

/**
 * One failure recorded by {@link evaluateCoverageCheck}.
 */
export interface CoverageCheckFailure {
	readonly kind: "zero-join-source" | "support-target-below-floor"
	readonly target: string
	readonly detail: string
}

/**
 * Result of running the fail-closed world coverage check on a sidecar audit or build.
 */
export interface DarkMatterCoverageCheck {
	readonly passed: boolean
	readonly enforced: boolean
	readonly thresholds: {
		readonly minSourceRowsForZeroJoinCheck: number
		readonly minSupportTargetRows: number
		readonly minSupportTargetCoverage: number
	}
	readonly failures: readonly CoverageCheckFailure[]
}

/**
 * Minimal per-source counts required by {@link evaluateCoverageCheck}.
 */
export interface CoverageCheckSourceInput {
	readonly source: string
	readonly provenance: CoordinateProvenance
	readonly totalRows: number
	readonly joinedRows: number
}

interface CompiledSupportTarget {
	readonly target: SupportTarget
	readonly ownPattern: RegExp
	readonly disallowedPattern: RegExp
	manifestRows: number
	joinedRows: number
}

/**
 * Mutable row accumulator for per-country and per-`SUPPORT_TARGETS` `(country, input-script)` counts.
 */
export interface CoverageAccumulator {
	readonly observeRow: (country: string, raw: string | null | undefined, rowCount: number, joined: boolean) => void
	readonly summarizeSupportTargets: () => SupportTargetCoverageSummary[]
	readonly summarizeGroupings: (asOfDate?: ISODateString) => DarkMatterGroupingCoverage
}

function compileTargetScriptMatcher(target: SupportTarget): {
	readonly ownPattern: RegExp
	readonly disallowedPattern: RegExp
} | null {
	const script = target.input.split("-").find(isScriptCode)

	if (!script) return null

	const ownScripts = unicodeScriptsOf(script)

	if (!ownScripts.length) return null

	const embeddedScripts = (target.embeddedNameScripts as readonly BCP47.ScriptCode[]).flatMap(unicodeScriptsOf)
	const allowed = [...new Set([...ownScripts, ...embeddedScripts, "Zyyy", "Zinh"])]
	const ownClass = ownScripts.map((code) => `\\p{Script=${code}}`).join("")
	const allowedClass = allowed.map((code) => `\\p{Script=${code}}`).join("")

	return {
		ownPattern: new RegExp(`[${ownClass}]`, "u"),
		disallowedPattern: new RegExp(`(?![${allowedClass}])(?:\\p{L}|\\p{M})`, "u"),
	}
}

function textMatchesCompiledTarget(text: string, compiled: CompiledSupportTarget): boolean {
	return compiled.ownPattern.test(text) && !compiled.disallowedPattern.test(text)
}

/**
 * Creates a streaming accumulator that tracks per-country and per-`SUPPORT_TARGETS` join coverage.
 */
export function createCoverageAccumulator(): CoverageAccumulator {
	const supportedCountries = countriesWithSupportTarget()
	const compiledTargets: CompiledSupportTarget[] = []
	const targetsByCountry = new Map<string, CompiledSupportTarget[]>()

	for (const target of SUPPORT_TARGETS) {
		const matcher = compileTargetScriptMatcher(target)

		if (!matcher) continue

		const compiled: CompiledSupportTarget = {
			target,
			ownPattern: matcher.ownPattern,
			disallowedPattern: matcher.disallowedPattern,
			manifestRows: 0,
			joinedRows: 0,
		}

		compiledTargets.push(compiled)
		const list = targetsByCountry.get(target.country) ?? []

		list.push(compiled)
		targetsByCountry.set(target.country, list)
	}

	const perCountry = new Map<string, { manifestRows: number; joinedRows: number }>()

	const aggregateGroupings = (groupingIDs: readonly GroupingID[], asOfDate: ISODateString): GroupingCoverageEntry[] => {
		return groupingIDs.map((groupingID) => {
			const record = getGrouping(groupingID)
			const members = record?.blockedBy.length ? [] : groupingMembers(groupingID, { at: asOfDate })
			let observedCountries = 0
			let manifestRows = 0
			let joinedRows = 0

			for (const member of members) {
				const stats = perCountry.get(member.code.toUpperCase())

				if (!stats || stats.manifestRows === 0) continue

				observedCountries += 1
				manifestRows += stats.manifestRows
				joinedRows += stats.joinedRows
			}

			return {
				grouping: groupingID,
				name: record?.name ?? groupingID,
				memberCountries: members.length,
				observedCountries,
				manifestRows,
				joinedRows,
				coverageShare: manifestRows > 0 ? joinedRows / manifestRows : 0,
			}
		})
	}

	return {
		observeRow(country: string, raw: string | null | undefined, rowCount: number, joined: boolean): void {
			if (rowCount <= 0) return

			const upperCountry = country.toUpperCase()
			const existing = perCountry.get(upperCountry)

			if (existing) {
				existing.manifestRows += rowCount

				if (joined) {
					existing.joinedRows += rowCount
				}
			} else {
				perCountry.set(upperCountry, { manifestRows: rowCount, joinedRows: joined ? rowCount : 0 })
			}

			if (!raw || !hasCountry(supportedCountries, upperCountry)) return

			const countryTargets = targetsByCountry.get(upperCountry)

			if (!countryTargets) return

			for (const compiled of countryTargets) {
				if (!textMatchesCompiledTarget(raw, compiled)) continue

				compiled.manifestRows += rowCount

				if (joined) {
					compiled.joinedRows += rowCount
				}
			}
		},

		summarizeSupportTargets(): SupportTargetCoverageSummary[] {
			return compiledTargets.map((compiled) => {
				const coverageShare = compiled.manifestRows > 0 ? compiled.joinedRows / compiled.manifestRows : 0
				let status: SupportTargetCoverageStatus

				if (compiled.manifestRows === 0) {
					status = "absent-from-manifest"
				} else if (compiled.manifestRows >= MIN_SUPPORT_TARGET_ROWS && coverageShare < MIN_SUPPORT_TARGET_COVERAGE) {
					status = "fail"
				} else {
					status = "pass"
				}

				return {
					country: compiled.target.country,
					input: compiled.target.input,
					depth: compiled.target.depth,
					manifestRows: compiled.manifestRows,
					joinedRows: compiled.joinedRows,
					coverageShare,
					status,
				}
			})
		},

		summarizeGroupings(asOfDate: ISODateString = isoDate() as ISODateString): DarkMatterGroupingCoverage {
			return {
				asOfDate,
				economicClassifications: aggregateGroupings(ECONOMIC_CLASSIFICATION_IDS, asOfDate),
				tradeUnions: aggregateGroupings(TRADE_UNION_IDS, asOfDate),
				continents: aggregateGroupings(CONTINENT_IDS, asOfDate),
			}
		},
	}
}

/**
 * Evaluates the fail-closed world coverage check over per-source and per-`SUPPORT_TARGETS` results.
 */
export function evaluateCoverageCheck(input: {
	readonly bySource: readonly CoverageCheckSourceInput[]
	readonly bySupportTarget: readonly SupportTargetCoverageSummary[]
	readonly enforced: boolean
}): DarkMatterCoverageCheck {
	const failures: CoverageCheckFailure[] = []

	for (const source of input.bySource) {
		if (source.provenance === CoordinateProvenance.SyntheticNoCoords) continue

		if (source.totalRows >= MIN_SOURCE_ROWS_FOR_ZERO_JOIN_CHECK && source.joinedRows === 0) {
			failures.push({
				kind: "zero-join-source",
				target: source.source,
				detail: `non-synthetic source ${source.source} (${source.provenance}) joined 0 of ${source.totalRows} rows`,
			})
		}
	}

	for (const target of input.bySupportTarget) {
		if (target.manifestRows >= MIN_SUPPORT_TARGET_ROWS && target.coverageShare < MIN_SUPPORT_TARGET_COVERAGE) {
			failures.push({
				kind: "support-target-below-floor",
				target: `${target.country}/${target.input}`,
				detail: `support target ${target.country} (${target.input}) joined ${target.joinedRows} of ${target.manifestRows} rows (${(target.coverageShare * 100).toFixed(1)}% < ${(MIN_SUPPORT_TARGET_COVERAGE * 100).toFixed(0)}%)`,
			})
		}
	}

	return {
		passed: failures.length === 0,
		enforced: input.enforced,
		thresholds: {
			minSourceRowsForZeroJoinCheck: MIN_SOURCE_ROWS_FOR_ZERO_JOIN_CHECK,
			minSupportTargetRows: MIN_SUPPORT_TARGET_ROWS,
			minSupportTargetCoverage: MIN_SUPPORT_TARGET_COVERAGE,
		},
		failures,
	}
}

/**
 * Formats a descriptive error message listing every failure recorded in `check`.
 */
export function formatCoverageCheckError(check: DarkMatterCoverageCheck): string {
	const lines = check.failures.map((failure) => `  - [${failure.kind}] ${failure.detail}`)

	return `dark-matter coverage check failed with ${check.failures.length} violation(s):\n${lines.join("\n")}`
}
