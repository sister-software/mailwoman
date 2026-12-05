// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Side-by-side gauntlet grader for Mailwoman model arms and recorded external snapshots.
 *
 * Grades every truth-point case in a gauntlet regression database across all supplied arms.
 * Mailwoman arms run through {@linkcode checkCase} and distance scoring,
 * optionally in both country-hinted (`case`) and hintless (`none`) modes for
 * equal-input comparisons against hintless external snapshots.
 *
 * Snapshot arms exclude cases added after the snapshot from their own denominators
 * and report uncovered counts in the summary header.
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { formatPercent } from "@mailwoman/core/math/stats"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilderLike } from "path-ts"

import type { SourceOrder } from "#geocode/options/source-order"
import type { SeedCase } from "#tools/eval-harness/gauntlet/cases/seed-case"
import { checkCase, DEFAULT_TOL_M } from "#tools/eval-harness/gauntlet/check-case"
import { assertCorpusStampFresh } from "#tools/eval-harness/gauntlet/corpus-stamp"
import {
	buildGauntletDeps,
	type GauntletDeps,
	type GauntletDepsOptions,
	type GauntletResult,
	runOne,
} from "#tools/eval-harness/gauntlet/harness"
import { routeCountry } from "#tools/eval-harness/gauntlet/routing"
import type { CaseStatus, GauntletCaseTable, GauntletDatabase } from "#tools/eval-harness/gauntlet/schema"
import { readGauntletSnapshot } from "#tools/eval-harness/gauntlet/snapshot/io"
import {
	type GauntletSnapshot,
	type GauntletSnapshotAnswer,
	SnapshotAnswerStatus,
	SnapshotCountryHint,
} from "#tools/eval-harness/gauntlet/snapshot/schema"

const METERS_PER_KM = 1000
const DISTANCE_1KM_M = 1000
const DISTANCE_25KM_M = 25_000

const STATUS_ORDER: readonly CaseStatus[] = ["pass", "improvement_target", "known_fail"]

/**
 * Specification for one Mailwoman arm in a side-by-side gauntlet comparison.
 */
export interface MailwomanCompareArmSpec {
	kind: "mailwoman"
	label: string
	countryHint: SnapshotCountryHint
	/**
	 * Human-readable version or model label recorded in the report header.
	 */
	version?: string
	/**
	 * Model and resolver options passed to {@linkcode buildGauntletDeps}.
	 */
	depsOptions?: GauntletDepsOptions
	/**
	 * Optional prebuilt gauntlet dependencies injected by tests.
	 */
	deps?: GauntletDeps
}

/**
 * Specification for one recorded external snapshot arm in a side-by-side comparison.
 */
export interface SnapshotCompareArmSpec {
	kind: "snapshot"
	/**
	 * Display label.
	 * Defaults to `<engine> <version>` from `manifest.json`.
	 */
	label?: string
	/**
	 * Path to the recorded snapshot directory, or a preloaded snapshot in tests.
	 */
	path?: PathBuilderLike
	snapshot?: GauntletSnapshot
}

/**
 * One arm accepted by {@linkcode compareGauntletArms}.
 */
export type GauntletCompareArmSpec = MailwomanCompareArmSpec | SnapshotCompareArmSpec

/**
 * Per-case outcome for one arm.
 */
export interface ArmCaseReading {
	covered: boolean
	status: SnapshotAnswerStatus | "uncovered"
	lat: number | null
	lon: number | null
	distanceM: number | null
	withinTolerance: boolean
	within1km: boolean
	within25km: boolean
	tierOrType: string | null
	checkIssues: string[] | null
	httpStatus: number | null
	error: string | null
	label: string | null
}

/**
 * Aggregated counts for one arm across a group of cases (overall, by status, or by country).
 */
export interface ArmSliceCounts {
	covered: number
	uncovered: number
	withinTolerance: number
	within1km: number
	within25km: number
	empty: number
	failed: number
	checkCasePass: number | null
}

/**
 * Header metadata and overall counts for one arm in a comparison report.
 */
export interface CompareArmHeader {
	label: string
	kind: "mailwoman" | "snapshot"
	engine: string
	version: string | null
	dataVintage: string | null
	recordedAt: string | null
	countryHint: SnapshotCountryHint
	sourceOrder: SourceOrder | null
	snapshotDir: string | null
	overall: ArmSliceCounts
}

/**
 * One truth-point case paired across every arm in the comparison.
 */
export interface ComparedGauntletCase {
	id: string
	input: string
	country: string
	status: CaseStatus
	addressKind: string
	bugRef: string | null
	expectLat: number
	expectLon: number
	toleranceM: number
	arms: Record<string, ArmCaseReading>
	disagreed: boolean
	allSnapshotsHitMailwomanMiss: boolean
	anySnapshotHitMailwomanMiss: boolean
	allMailwomanHitSnapshotsMiss: boolean
}

/**
 * Complete structured output of {@linkcode compareGauntletArms}.
 */
export interface GauntletComparisonReport {
	generatedAt: string
	databasePath: string
	totalTruthCases: number
	inputParityWarning: string | null
	arms: CompareArmHeader[]
	byStatus: Record<CaseStatus, { cases: number; arms: Record<string, ArmSliceCounts> }>
	byCountry: Record<string, { cases: number; arms: Record<string, ArmSliceCounts> }>
	rows: ComparedGauntletCase[]
	disagreements: ComparedGauntletCase[]
	sharedExternalWins: ComparedGauntletCase[]
	anyExternalWins: ComparedGauntletCase[]
	mailwomanOnlyWins: ComparedGauntletCase[]
}

/**
 * Options for {@linkcode compareGauntletArms}.
 */
export interface CompareGauntletArmsOptions {
	arms: readonly GauntletCompareArmSpec[]
	databasePath?: PathBuilderLike
	country?: string
	status?: CaseStatus
	limit?: number
	/**
	 * Optional corpus rows injected by tests for {@linkcode assertCorpusStampFresh}.
	 */
	liveRows?: readonly SeedCase[]
	now?: () => Date
}

function emptySliceCounts(includeCheckCase: boolean): ArmSliceCounts {
	return {
		covered: 0,
		uncovered: 0,
		withinTolerance: 0,
		within1km: 0,
		within25km: 0,
		empty: 0,
		failed: 0,
		checkCasePass: includeCheckCase ? 0 : null,
	}
}

function accumulateSlice(target: ArmSliceCounts, reading: ArmCaseReading): void {
	if (!reading.covered) {
		target.uncovered++

		return
	}

	target.covered++

	if (reading.withinTolerance) {
		target.withinTolerance++
	}

	if (reading.within1km) {
		target.within1km++
	}

	if (reading.within25km) {
		target.within25km++
	}

	if (reading.status === SnapshotAnswerStatus.Empty) {
		target.empty++
	}

	if (reading.status === SnapshotAnswerStatus.Failed) {
		target.failed++
	}

	if (target.checkCasePass !== null && reading.checkIssues !== null && !reading.checkIssues.length) {
		target.checkCasePass++
	}
}

function distanceMeters(lat: number | null, lon: number | null, expectLat: number, expectLon: number): number | null {
	if (lat === null || lon === null) return null

	return Math.round(haversine(lat, lon, expectLat, expectLon) * METERS_PER_KM * 100) / 100
}

function gradeSnapshotRow(
	row: GauntletCaseTable,
	answer: GauntletSnapshotAnswer | undefined,
	toleranceM: number
): ArmCaseReading {
	if (!answer) {
		return {
			covered: false,
			status: "uncovered",
			lat: null,
			lon: null,
			distanceM: null,
			withinTolerance: false,
			within1km: false,
			within25km: false,
			tierOrType: null,
			checkIssues: null,
			httpStatus: null,
			error: null,
			label: null,
		}
	}

	const distM = distanceMeters(answer.lat, answer.lon, row.expect_lat!, row.expect_lon!)

	return {
		covered: true,
		status: answer.status,
		lat: answer.lat,
		lon: answer.lon,
		distanceM: distM,
		withinTolerance: distM !== null && distM <= toleranceM,
		within1km: distM !== null && distM <= DISTANCE_1KM_M,
		within25km: distM !== null && distM <= DISTANCE_25KM_M,
		tierOrType: answer.resultType,
		checkIssues: null,
		httpStatus: answer.http_status,
		error: answer.error,
		label: answer.label,
	}
}

function gradeMailwomanResult(row: GauntletCaseTable, result: GauntletResult, toleranceM: number): ArmCaseReading {
	const distM = distanceMeters(result.lat, result.lon, row.expect_lat!, row.expect_lon!)
	const issues = checkCase(row, result)

	return {
		covered: true,
		status: result.lat !== null && result.lon !== null ? SnapshotAnswerStatus.Answered : SnapshotAnswerStatus.Empty,
		lat: result.lat,
		lon: result.lon,
		distanceM: distM,
		withinTolerance: distM !== null && distM <= toleranceM,
		within1km: distM !== null && distM <= DISTANCE_1KM_M,
		within25km: distM !== null && distM <= DISTANCE_25KM_M,
		tierOrType: result.tier,
		checkIssues: issues,
		httpStatus: null,
		error: null,
		label: result.locality ?? result.region ?? null,
	}
}

function defaultSnapshotLabel(snapshot: GauntletSnapshot): string {
	const { engine, version, data_vintage: vintage } = snapshot.manifest.identity
	const parts: string[] = [engine]

	if (version) {
		parts.push(version)
	}

	if (vintage) {
		parts.push(`(${vintage})`)
	}

	return parts.join(" ")
}

/**
 * Grades Mailwoman model arms and recorded external snapshots side by side
 * over the gauntlet's truth-point cases.
 */
export async function compareGauntletArms(options: CompareGauntletArmsOptions): Promise<GauntletComparisonReport> {
	if (!options.arms.length) {
		throw new Error("compareGauntletArms requires at least one arm.")
	}

	const now = options.now ?? (() => new Date())
	const databasePath = options.databasePath ?? dataRootPath("gauntlet", "regression.db")
	let cases: GauntletCaseTable[]

	{
		using kdb = new DatabaseClient<GauntletDatabase>(databasePath, { readOnly: true })
		await assertCorpusStampFresh(kdb, options.liveRows)

		let query = kdb
			.selectFrom("gauntlet_case")
			.selectAll()
			.where("expect_lat", "is not", null)
			.where("expect_lon", "is not", null)
			.orderBy("id", "asc")

		if (options.country) {
			query = query.where("country", "=", options.country.toUpperCase())
		}

		if (options.status) {
			query = query.where("status", "=", options.status)
		}

		const loaded = await query.execute()

		cases = options.limit != null ? loaded.slice(0, options.limit) : loaded
	}

	interface PreparedMailwomanArm {
		kind: "mailwoman"
		label: string
		countryHint: SnapshotCountryHint
		version: string | null
		sourceOrder: SourceOrder | null
		deps: GauntletDeps
		owned: boolean
	}

	interface PreparedSnapshotArm {
		kind: "snapshot"
		label: string
		snapshot: GauntletSnapshot
		byID: Map<string, GauntletSnapshotAnswer>
	}

	type PreparedArm = PreparedMailwomanArm | PreparedSnapshotArm

	const prepared: PreparedArm[] = []
	const seenLabels = new Set<string>()

	try {
		for (const arm of options.arms) {
			if (arm.kind === "snapshot") {
				const snapshot = arm.snapshot ?? (arm.path ? await readGauntletSnapshot(arm.path) : null)

				if (!snapshot) {
					throw new Error("Snapshot arm requires either `path` or `snapshot`.")
				}

				const label = arm.label ?? defaultSnapshotLabel(snapshot)

				if (seenLabels.has(label)) {
					throw new Error(`Duplicate comparison arm label "${label}".`)
				}

				seenLabels.add(label)

				prepared.push({
					kind: "snapshot",
					label,
					snapshot,
					byID: new Map(snapshot.answers.map((row) => [row.id, row])),
				})
			} else {
				if (seenLabels.has(arm.label)) {
					throw new Error(`Duplicate comparison arm label "${arm.label}".`)
				}

				seenLabels.add(arm.label)
				const owned = !arm.deps
				const deps = arm.deps ?? (await buildGauntletDeps(arm.depsOptions))

				prepared.push({
					kind: "mailwoman",
					label: arm.label,
					countryHint: arm.countryHint,
					version: arm.version ?? null,
					sourceOrder: arm.depsOptions?.sourceOrder ?? null,
					deps,
					owned,
				})
			}
		}

		const overallByArm = new Map<string, ArmSliceCounts>(
			prepared.map((arm) => [arm.label, emptySliceCounts(arm.kind === "mailwoman")])
		)

		const byStatus: GauntletComparisonReport["byStatus"] = {
			pass: {
				cases: 0,
				arms: Object.fromEntries(prepared.map((arm) => [arm.label, emptySliceCounts(arm.kind === "mailwoman")])),
			},
			improvement_target: {
				cases: 0,
				arms: Object.fromEntries(prepared.map((arm) => [arm.label, emptySliceCounts(arm.kind === "mailwoman")])),
			},
			known_fail: {
				cases: 0,
				arms: Object.fromEntries(prepared.map((arm) => [arm.label, emptySliceCounts(arm.kind === "mailwoman")])),
			},
		}

		const byCountry: GauntletComparisonReport["byCountry"] = {}
		const mailwomanLabels = prepared.filter((arm) => arm.kind === "mailwoman").map((arm) => arm.label)
		const snapshotLabels = prepared.filter((arm) => arm.kind === "snapshot").map((arm) => arm.label)
		const rows: ComparedGauntletCase[] = []

		for (const row of cases) {
			const toleranceM = row.expect_tolerance_m ?? DEFAULT_TOL_M
			const readings: Record<string, ArmCaseReading> = {}

			for (const arm of prepared) {
				let reading: ArmCaseReading

				if (arm.kind === "snapshot") {
					reading = gradeSnapshotRow(row, arm.byID.get(row.id), toleranceM)
				} else {
					const overlayCountry = routeCountry(row)

					const geoOpts =
						arm.countryHint === SnapshotCountryHint.Case
							? {
									...(row.default_country ? { defaultCountry: row.default_country } : {}),
									...(overlayCountry ? { caseCountry: overlayCountry } : {}),
									...(row.locale ? { fuzzyCountryScope: row.locale.split("-")[1] } : {}),
								}
							: {}

					const result = await runOne(row.input, arm.deps, geoOpts)

					reading = gradeMailwomanResult(row, result, toleranceM)
				}

				readings[arm.label] = reading
				accumulateSlice(overallByArm.get(arm.label)!, reading)
				accumulateSlice(byStatus[row.status].arms[arm.label]!, reading)

				if (!byCountry[row.country]) {
					byCountry[row.country] = {
						cases: 0,
						arms: Object.fromEntries(
							prepared.map((entry) => [entry.label, emptySliceCounts(entry.kind === "mailwoman")])
						),
					}
				}

				accumulateSlice(byCountry[row.country]!.arms[arm.label]!, reading)
			}

			byStatus[row.status].cases++

			byCountry[row.country]!.cases++

			const coveredHits = Object.values(readings)
				.filter((reading) => reading.covered)
				.map((reading) => reading.withinTolerance)

			const disagreed = coveredHits.length > 1 && new Set(coveredHits).size > 1

			const allMailwomanMissed =
				mailwomanLabels.length > 0 && mailwomanLabels.every((label) => !readings[label]!.withinTolerance)

			const allMailwomanHit =
				mailwomanLabels.length > 0 && mailwomanLabels.every((label) => readings[label]!.withinTolerance)

			const coveredSnapshots = snapshotLabels.filter((label) => readings[label]!.covered)

			const allSnapshotsHitMailwomanMiss =
				allMailwomanMissed &&
				coveredSnapshots.length === snapshotLabels.length &&
				snapshotLabels.length > 0 &&
				snapshotLabels.every((label) => readings[label]!.withinTolerance)

			const anySnapshotHitMailwomanMiss =
				allMailwomanMissed &&
				snapshotLabels.some((label) => readings[label]!.covered && readings[label]!.withinTolerance)

			const allMailwomanHitSnapshotsMiss =
				allMailwomanHit &&
				coveredSnapshots.length > 0 &&
				coveredSnapshots.every((label) => !readings[label]!.withinTolerance)

			rows.push({
				id: row.id,
				input: row.input,
				country: row.country,
				status: row.status,
				addressKind: row.address_kind,
				bugRef: row.bug_ref,
				expectLat: row.expect_lat!,
				expectLon: row.expect_lon!,
				toleranceM,
				arms: readings,
				disagreed,
				allSnapshotsHitMailwomanMiss,
				anySnapshotHitMailwomanMiss,
				allMailwomanHitSnapshotsMiss,
			})
		}

		const headers: CompareArmHeader[] = prepared.map((arm) => {
			if (arm.kind === "snapshot") {
				return {
					label: arm.label,
					kind: "snapshot",
					engine: arm.snapshot.manifest.identity.engine,
					version: arm.snapshot.manifest.identity.version,
					dataVintage: arm.snapshot.manifest.identity.data_vintage,
					recordedAt: arm.snapshot.manifest.recorded_at,
					countryHint: arm.snapshot.manifest.inputs.country_hint,
					sourceOrder: null,
					snapshotDir: arm.snapshot.dir,
					overall: overallByArm.get(arm.label)!,
				}
			}

			return {
				label: arm.label,
				kind: "mailwoman",
				engine: "mailwoman",
				version: arm.version,
				dataVintage: null,
				recordedAt: null,
				countryHint: arm.countryHint,
				sourceOrder: arm.sourceOrder,
				snapshotDir: null,
				overall: overallByArm.get(arm.label)!,
			}
		})

		const hintModes = new Set(headers.map((header) => header.countryHint))

		const inputParityWarning =
			hintModes.size > 1
				? "Arms in this comparison received different country hints (" +
					headers.map((header) => `${header.label}: ${header.countryHint}`).join(", ") +
					"). Compare equal-hint arms for a controlled headline."
				: null

		const sortedByCountry = Object.fromEntries(Object.entries(byCountry).toSorted(([a], [b]) => a.localeCompare(b)))

		return {
			generatedAt: now().toISOString(),
			databasePath: databasePath.toString(),
			totalTruthCases: cases.length,
			inputParityWarning,
			arms: headers,
			byStatus,
			byCountry: sortedByCountry,
			rows,
			disagreements: rows.filter((row) => row.disagreed),
			sharedExternalWins: rows.filter((row) => row.allSnapshotsHitMailwomanMiss),
			anyExternalWins: rows.filter((row) => row.anySnapshotHitMailwomanMiss),
			mailwomanOnlyWins: rows.filter((row) => row.allMailwomanHitSnapshotsMiss),
		}
	} finally {
		for (const arm of prepared) {
			if (arm.kind === "mailwoman" && arm.owned) {
				await arm.deps[Symbol.asyncDispose]()
			}
		}
	}
}

function formatArmReading(reading: ArmCaseReading): string {
	if (!reading.covered) return "uncovered"

	if (reading.status === SnapshotAnswerStatus.Failed) {
		return reading.httpStatus != null ? `failed(HTTP ${reading.httpStatus})` : "failed"
	}

	if (reading.distanceM === null) return "miss(no result)"

	const km =
		reading.distanceM >= METERS_PER_KM
			? `${(reading.distanceM / METERS_PER_KM).toFixed(2)} km`
			: `${Math.round(reading.distanceM)} m`

	return `${reading.withinTolerance ? "hit" : "miss"} (${km})`
}

function formatTolerance(toleranceM: number): string {
	return toleranceM >= METERS_PER_KM ? `${(toleranceM / METERS_PER_KM).toFixed(1)} km` : `${toleranceM} m`
}

/**
 * Formats a {@linkcode GauntletComparisonReport} as Markdown tables suitable for stdout or GitHub issues.
 */
export function formatGauntletComparisonMarkdown(report: GauntletComparisonReport, maxDisagreements = 100): string {
	const lines: string[] = [`# Gauntlet comparison (${report.totalTruthCases} truth-point cases)`, ""]

	if (report.inputParityWarning) {
		lines.push(`Note: ${report.inputParityWarning}`)
		lines.push("")
	}

	lines.push("## Arms")
	lines.push("")

	lines.push(
		"| Arm | Engine | Version | Data vintage | Recorded | Country hint | Covered | Within tolerance | Within 25 km | Empty | Failed |"
	)

	lines.push("| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |")

	for (const arm of report.arms) {
		const tolPct = formatPercent(arm.overall.withinTolerance, arm.overall.covered)
		const km25Pct = formatPercent(arm.overall.within25km, arm.overall.covered)

		lines.push(
			`| ${arm.label} | ${arm.engine} | ${arm.version ?? "—"} | ${arm.dataVintage ?? "—"} | ` +
				`${arm.recordedAt ? arm.recordedAt.slice(0, 10) : "live"} | ${arm.countryHint} | ` +
				`${arm.overall.covered}/${report.totalTruthCases} | ${arm.overall.withinTolerance} (${tolPct}) | ` +
				`${arm.overall.within25km} (${km25Pct}) | ${arm.overall.empty} | ${arm.overall.failed} |`
		)
	}

	lines.push("")
	lines.push("## By status")
	lines.push("")

	const armHeaders = report.arms.map((arm) => `${arm.label} (tol / 25 km)`).join(" | ")
	const armAlign = report.arms.map(() => "---:").join(" | ")

	lines.push(`| Status | Cases | ${armHeaders} |`)
	lines.push(`| --- | ---: | ${armAlign} |`)

	for (const status of STATUS_ORDER) {
		const slice = report.byStatus[status]

		const cells = report.arms.map((arm) => {
			const counts = slice.arms[arm.label]!

			return `${counts.withinTolerance}/${counts.covered} (${counts.within25km} @25 km)`
		})

		lines.push(`| \`${status}\` | ${slice.cases} | ${cells.join(" | ")} |`)
	}

	lines.push("")
	lines.push("## By country")
	lines.push("")
	lines.push(`| Country | Cases | ${report.arms.map((arm) => arm.label).join(" | ")} |`)
	lines.push(`| --- | ---: | ${armAlign} |`)

	for (const [country, slice] of Object.entries(report.byCountry)) {
		const cells = report.arms.map((arm) => {
			const counts = slice.arms[arm.label]!

			return `${counts.withinTolerance}/${counts.covered}`
		})

		lines.push(`| ${country} | ${slice.cases} | ${cells.join(" | ")} |`)
	}

	lines.push("")
	lines.push(`## Disagreements (${report.disagreements.length} total)`)
	lines.push("")

	const shown = report.disagreements.slice(0, maxDisagreements)

	lines.push(`| Case ID | Status | CC | Tolerance | Input | ${report.arms.map((arm) => arm.label).join(" | ")} |`)
	lines.push(`| --- | --- | --- | ---: | --- | ${report.arms.map(() => "---").join(" | ")} |`)

	for (const row of shown) {
		const safeInput = row.input.replaceAll("|", "\\|")
		const cells = report.arms.map((arm) => formatArmReading(row.arms[arm.label]!))

		lines.push(
			`| \`${row.id}\` | \`${row.status}\` | ${row.country} | ${formatTolerance(row.toleranceM)} | ${safeInput} | ${cells.join(" | ")} |`
		)
	}

	if (report.disagreements.length > shown.length) {
		lines.push("")
		lines.push(`Showing ${shown.length} of ${report.disagreements.length} disagreements.`)
	}

	return `${lines.join("\n")}\n`
}
