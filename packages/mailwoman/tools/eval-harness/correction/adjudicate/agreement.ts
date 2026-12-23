// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Validator and inter-rater agreement calculator for two-reviewer `v2.1` blinded adjudication sheets.
 *
 * Parses completed JSONL or CSV adjudication files (`reviewer1_*`, `reviewer2_*`, `consensus_*`),
 * enforces every preregistered enum and non-empty target rule, refuses incomplete or unreviewed sheets,
 * and computes unweighted and Horvitz-Thompson-weighted exact agreement and Cohen's kappa.
 */

import { headerColumnIndex } from "@mailwoman/core/fs/delimited"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { CSVSpliterator, JSONSpliterator } from "spliterator"

/**
 * Strictest permissible automated action under authoritative register evidence.
 */
export const AdjudicationPermittedAction = {
	Accept: "ACCEPT",
	Fix: "FIX",
	Confirm: "CONFIRM",
	Abstain: "ABSTAIN",
} as const

export type AdjudicationPermittedAction = (typeof AdjudicationPermittedAction)[keyof typeof AdjudicationPermittedAction]

/**
 * Label classification assigned by a reviewer or consensus pass.
 */
export const AdjudicationStatus = {
	Clean: "clean",
	Formatting: "formatting",
	VerifiedRepair: "verified_repair",
	Ambiguity: "ambiguity",
	Conflict: "conflict",
	Unknown: "unknown",
} as const

export type AdjudicationStatus = (typeof AdjudicationStatus)[keyof typeof AdjudicationStatus]

/**
 * Highest geographic resolution corroborated by the written input and authoritative register.
 */
export const AdjudicationScope = {
	Premise: "premise",
	Street: "street",
	Postcode: "postcode",
	Locality: "locality",
	Admin: "admin",
	BareVenue: "bare_venue",
	Absent: "absent",
} as const

export type AdjudicationScope = (typeof AdjudicationScope)[keyof typeof AdjudicationScope]

/**
 * Allowed field names in the `field` column of an adjudication record.
 */
export const ADJUDICATION_ALLOWED_FIELDS = [
	"none",
	"street",
	"house_number",
	"unit",
	"locality",
	"dependent_locality",
	"subregion",
	"region",
	"postcode",
	"country",
] as const

export type AdjudicationFieldName = (typeof ADJUDICATION_ALLOWED_FIELDS)[number]

/**
 * Ordered list of permitted action enum values.
 */
export const ADJUDICATION_PERMITTED_ACTIONS: readonly AdjudicationPermittedAction[] = [
	AdjudicationPermittedAction.Accept,
	AdjudicationPermittedAction.Fix,
	AdjudicationPermittedAction.Confirm,
	AdjudicationPermittedAction.Abstain,
] as const

/**
 * Ordered list of adjudication status enum values.
 */
export const ADJUDICATION_STATUSES: readonly AdjudicationStatus[] = [
	AdjudicationStatus.Clean,
	AdjudicationStatus.Formatting,
	AdjudicationStatus.VerifiedRepair,
	AdjudicationStatus.Ambiguity,
	AdjudicationStatus.Conflict,
	AdjudicationStatus.Unknown,
] as const

/**
 * Ordered list of geographic scope enum values.
 */
export const ADJUDICATION_SCOPES: readonly AdjudicationScope[] = [
	AdjudicationScope.Premise,
	AdjudicationScope.Street,
	AdjudicationScope.Postcode,
	AdjudicationScope.Locality,
	AdjudicationScope.Admin,
	AdjudicationScope.BareVenue,
	AdjudicationScope.Absent,
] as const

/**
 * One validated judgment from `reviewer1`, `reviewer2`, or `consensus`.
 */
export interface AdjudicationJudgment {
	readonly permittedAction: AdjudicationPermittedAction
	readonly field: readonly AdjudicationFieldName[]
	readonly originalValue: string
	readonly targetValue: string
	readonly acceptableRecordID: string
	readonly locale: string
	readonly scope: AdjudicationScope
	readonly adjudicationStatus: AdjudicationStatus
	readonly registerSourceDate: string
	readonly notes: string
}

/**
 * One fully validated two-reviewer + consensus adjudication row.
 */
export interface ValidatedAdjudicationRow {
	readonly caseID: string
	readonly stratum: string | null
	readonly inclusionWeight: number
	readonly reviewer1: AdjudicationJudgment
	readonly reviewer2: AdjudicationJudgment
	readonly consensus: AdjudicationJudgment
	readonly hadReviewerDisagreement: boolean
}

/**
 * Unweighted and Horvitz-Thompson-weighted inter-rater agreement metrics for one categorical label.
 */
export interface CategoricalAgreementMetrics {
	readonly rowCount: number
	readonly totalWeight: number
	readonly exactAgreementCount: number
	readonly unweightedExactAgreement: number
	readonly unweightedChanceAgreement: number
	readonly unweightedCohenKappa: number
	readonly weightedExactAgreement: number
	readonly weightedChanceAgreement: number
	readonly weightedCohenKappa: number
	readonly confusionCounts: Record<string, Record<string, number>>
}

/**
 * Complete agreement and consensus validation report for a completed adjudication sheet.
 */
export interface AdjudicationAgreementReport {
	readonly rowCount: number
	readonly totalInclusionWeight: number
	readonly reviewerDisagreementCount: number
	readonly unresolvedConsensusUnknownCount: number
	readonly adjudicationStatusAgreement: CategoricalAgreementMetrics
	readonly permittedActionAgreement: CategoricalAgreementMetrics
	readonly consensusStatusCounts: Record<AdjudicationStatus, number>
	readonly consensusStatusWeightedShares: Record<AdjudicationStatus, number>
	readonly consensusActionCounts: Record<AdjudicationPermittedAction, number>
	readonly consensusActionWeightedShares: Record<AdjudicationPermittedAction, number>
}

/**
 * Options controlling {@link validateAdjudicationRows} and {@link loadAndValidateAdjudicationFile}.
 */
export interface ValidateAdjudicationOptions {
	readonly expectedCaseIDs?: ReadonlySet<string>
	readonly minRowCount?: number
}

const PERMITTED_ACTION_SET: ReadonlySet<string> = new Set(ADJUDICATION_PERMITTED_ACTIONS)
const STATUS_SET: ReadonlySet<string> = new Set(ADJUDICATION_STATUSES)
const SCOPE_SET: ReadonlySet<string> = new Set(ADJUDICATION_SCOPES)
const FIELD_SET: ReadonlySet<string> = new Set(ADJUDICATION_ALLOWED_FIELDS)

const REGISTER_SOURCE_DATE_RE = /^\S+(?:\s+\S+)*\s+(\d{4})-(\d{2})-(\d{2})$/u
const DEGENERATE_DENOMINATOR_EPS = 1e-12

/**
 * Upper bound on ISO calendar months validated in `registerSourceDate`.
 */
const MAX_CALENDAR_MONTH = 12

/**
 * Upper bound on ISO calendar days validated in `registerSourceDate`.
 */
const MAX_CALENDAR_DAY = 31

/**
 * Maximum validation error entries included in one summary error message.
 */
const MAX_PREVIEW_VALIDATION_ERRORS = 12

function isValidRegisterSourceDate(value: string): boolean {
	const match = REGISTER_SOURCE_DATE_RE.exec(value.trim())

	if (!match) return false

	const year = Number(match[1])
	const month = Number(match[2])
	const day = Number(match[3])

	if (month < 1 || month > MAX_CALENDAR_MONTH || day < 1 || day > MAX_CALENDAR_DAY) return false

	const date = new Date(Date.UTC(year, month - 1, day))

	return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function readRawField(
	record: Record<string, unknown>,
	prefix: "reviewer1" | "reviewer2" | "consensus",
	key: string
): string {
	const flat = record[`${prefix}_${key}`]

	if (flat != null) return String(flat)

	const nested = record[prefix]

	if (nested != null && typeof nested === "object" && !Array.isArray(nested)) {
		const nestedValue = (nested as Record<string, unknown>)[key]

		if (nestedValue != null) return String(nestedValue)
	}

	return ""
}

function validateJudgment(
	record: Record<string, unknown>,
	rowLabel: string,
	prefix: "reviewer1" | "reviewer2" | "consensus",
	errors: string[]
): AdjudicationJudgment | null {
	const rawAction = readRawField(record, prefix, "permittedAction").trim()
	const rawField = readRawField(record, prefix, "field").trim()
	const originalValue = readRawField(record, prefix, "originalValue")
	const targetValue = readRawField(record, prefix, "targetValue")
	const acceptableRecordID = readRawField(record, prefix, "acceptableRecordID").trim()
	const locale = readRawField(record, prefix, "locale").trim()
	const rawScope = readRawField(record, prefix, "scope").trim()
	const rawStatus = readRawField(record, prefix, "adjudicationStatus").trim()
	const registerSourceDate = readRawField(record, prefix, "registerSourceDate").trim()
	const notes = readRawField(record, prefix, "notes").trim()

	let valid = true

	if (!PERMITTED_ACTION_SET.has(rawAction)) {
		errors.push(`${rowLabel} ${prefix}_permittedAction "${rawAction}" is missing or invalid`)
		valid = false
	}

	if (!STATUS_SET.has(rawStatus)) {
		errors.push(`${rowLabel} ${prefix}_adjudicationStatus "${rawStatus}" is missing or invalid`)
		valid = false
	}

	if (!SCOPE_SET.has(rawScope)) {
		errors.push(`${rowLabel} ${prefix}_scope "${rawScope}" is missing or invalid`)
		valid = false
	}

	if (!isValidRegisterSourceDate(registerSourceDate)) {
		errors.push(
			`${rowLabel} ${prefix}_registerSourceDate "${registerSourceDate}" must follow "<register-name> YYYY-MM-DD"`
		)

		valid = false
	}

	const fields = rawField
		.split(",")
		.map((part) => part.trim())
		.filter((part) => part.length > 0)

	if (!fields.length || fields.some((field) => !FIELD_SET.has(field))) {
		errors.push(`${rowLabel} ${prefix}_field "${rawField}" is missing or contains an unrecognized field name`)
		valid = false
	} else if (fields.includes("none") && fields.length > 1) {
		errors.push(`${rowLabel} ${prefix}_field "${rawField}" cannot combine "none" with modified fields`)
		valid = false
	}

	if (rawStatus === AdjudicationStatus.VerifiedRepair) {
		if (!targetValue.trim().length) {
			errors.push(`${rowLabel} ${prefix}_targetValue must be non-empty when adjudicationStatus is "verified_repair"`)
			valid = false
		}

		if (fields.length === 1 && fields[0] === "none") {
			errors.push(`${rowLabel} ${prefix}_field cannot be "none" when adjudicationStatus is "verified_repair"`)
			valid = false
		}
	}

	if (!valid) return null

	return {
		permittedAction: rawAction as AdjudicationPermittedAction,
		field: fields as AdjudicationFieldName[],
		originalValue,
		targetValue,
		acceptableRecordID,
		locale,
		scope: rawScope as AdjudicationScope,
		adjudicationStatus: rawStatus as AdjudicationStatus,
		registerSourceDate,
		notes,
	}
}

function computeCategoricalAgreement<T extends string>(
	rows: readonly ValidatedAdjudicationRow[],
	categories: readonly T[],
	extract: (judgment: AdjudicationJudgment) => T
): CategoricalAgreementMetrics {
	const rowCount = rows.length
	let totalWeight = 0
	let exactAgreementCount = 0
	let weightedExactSum = 0

	const r1Counts = new Map<T, number>()
	const r2Counts = new Map<T, number>()
	const r1Weights = new Map<T, number>()
	const r2Weights = new Map<T, number>()
	const confusionCounts: Record<string, Record<string, number>> = {}

	for (const row of rows) {
		const left = extract(row.reviewer1)
		const right = extract(row.reviewer2)
		const w = row.inclusionWeight

		totalWeight += w

		if (left === right) {
			exactAgreementCount += 1
			weightedExactSum += w
		}

		r1Counts.set(left, (r1Counts.get(left) ?? 0) + 1)
		r2Counts.set(right, (r2Counts.get(right) ?? 0) + 1)
		r1Weights.set(left, (r1Weights.get(left) ?? 0) + w)
		r2Weights.set(right, (r2Weights.get(right) ?? 0) + w)

		const leftRow = (confusionCounts[left] ??= {})

		leftRow[right] = (leftRow[right] ?? 0) + 1
	}

	const unweightedExactAgreement = exactAgreementCount / rowCount
	const weightedExactAgreement = weightedExactSum / totalWeight

	let unweightedChanceAgreement = 0
	let weightedChanceAgreement = 0

	for (const category of categories) {
		const p1 = (r1Counts.get(category) ?? 0) / rowCount
		const p2 = (r2Counts.get(category) ?? 0) / rowCount

		unweightedChanceAgreement += p1 * p2

		const wp1 = (r1Weights.get(category) ?? 0) / totalWeight
		const wp2 = (r2Weights.get(category) ?? 0) / totalWeight

		weightedChanceAgreement += wp1 * wp2
	}

	const unweightedDenom = 1 - unweightedChanceAgreement

	const unweightedCohenKappa =
		Math.abs(unweightedDenom) <= DEGENERATE_DENOMINATOR_EPS
			? unweightedExactAgreement >= 1 - DEGENERATE_DENOMINATOR_EPS
				? 1
				: 0
			: (unweightedExactAgreement - unweightedChanceAgreement) / unweightedDenom

	const weightedDenom = 1 - weightedChanceAgreement

	const weightedCohenKappa =
		Math.abs(weightedDenom) <= DEGENERATE_DENOMINATOR_EPS
			? weightedExactAgreement >= 1 - DEGENERATE_DENOMINATOR_EPS
				? 1
				: 0
			: (weightedExactAgreement - weightedChanceAgreement) / weightedDenom

	return {
		rowCount,
		totalWeight,
		exactAgreementCount,
		unweightedExactAgreement,
		unweightedChanceAgreement,
		unweightedCohenKappa,
		weightedExactAgreement,
		weightedChanceAgreement,
		weightedCohenKappa,
		confusionCounts,
	}
}

/**
 * Validates raw adjudication sheet rows and computes unweighted and Horvitz-Thompson-weighted
 * exact agreement and Cohen's kappa on `adjudicationStatus` and `permittedAction`.
 *
 * Refuses empty, incomplete, unreviewed, or enum-invalid sheets by throwing an Error.
 */
export function validateAdjudicationRows(
	rawRows: readonly Record<string, unknown>[],
	options: ValidateAdjudicationOptions = {}
): { rows: ValidatedAdjudicationRow[]; report: AdjudicationAgreementReport } {
	if (!rawRows.length) {
		throw new Error("adjudication sheet is empty; completed two-reviewer consensus records are required")
	}

	const errors: string[] = []
	const rows: ValidatedAdjudicationRow[] = []
	const seenCaseIDs = new Set<string>()

	for (const [index, record] of rawRows.entries()) {
		const rawCaseID = record.caseID != null ? String(record.caseID).trim() : ""
		const rowLabel = rawCaseID ? `row ${index + 1} (${rawCaseID})` : `row ${index + 1}`

		if (!rawCaseID) {
			errors.push(`${rowLabel} is missing required caseID`)

			continue
		}

		if (seenCaseIDs.has(rawCaseID)) {
			errors.push(`${rowLabel} duplicates caseID "${rawCaseID}"`)

			continue
		}

		seenCaseIDs.add(rawCaseID)

		const rawWeight = record.inclusionWeight
		const inclusionWeight = typeof rawWeight === "number" ? rawWeight : Number(String(rawWeight ?? "").trim())

		if (!Number.isFinite(inclusionWeight) || inclusionWeight <= 0) {
			errors.push(`${rowLabel} inclusionWeight "${String(rawWeight ?? "")}" must be a positive finite number`)

			continue
		}

		const reviewer1 = validateJudgment(record, rowLabel, "reviewer1", errors)
		const reviewer2 = validateJudgment(record, rowLabel, "reviewer2", errors)
		const consensus = validateJudgment(record, rowLabel, "consensus", errors)

		if (reviewer1 == null || reviewer2 == null || consensus == null) continue

		const hadReviewerDisagreement =
			reviewer1.adjudicationStatus !== reviewer2.adjudicationStatus ||
			reviewer1.permittedAction !== reviewer2.permittedAction ||
			reviewer1.targetValue.trim() !== reviewer2.targetValue.trim() ||
			reviewer1.acceptableRecordID !== reviewer2.acceptableRecordID

		const stratum =
			record.stratum != null && String(record.stratum).trim().length ? String(record.stratum).trim() : null

		rows.push({
			caseID: rawCaseID,
			stratum,
			inclusionWeight,
			reviewer1,
			reviewer2,
			consensus,
			hadReviewerDisagreement,
		})
	}

	if (options.minRowCount != null && rawRows.length < options.minRowCount) {
		errors.push(`adjudication sheet has ${rawRows.length} row(s), fewer than required minimum ${options.minRowCount}`)
	}

	if (options.expectedCaseIDs != null) {
		const missing: string[] = []

		for (const expectedID of options.expectedCaseIDs) {
			if (!seenCaseIDs.has(expectedID)) {
				missing.push(expectedID)
			}
		}

		if (missing.length) {
			errors.push(
				`adjudication sheet is missing ${missing.length} expected caseID(s): ${missing.slice(0, 5).join(", ")}`
			)
		}
	}

	if (errors.length) {
		const preview = errors.slice(0, MAX_PREVIEW_VALIDATION_ERRORS).join("; ")

		const extra =
			errors.length > MAX_PREVIEW_VALIDATION_ERRORS ? ` (+${errors.length - MAX_PREVIEW_VALIDATION_ERRORS} more)` : ""

		throw new Error(`adjudication sheet validation failed with ${errors.length} error(s): ${preview}${extra}`)
	}

	const adjudicationStatusAgreement = computeCategoricalAgreement(
		rows,
		ADJUDICATION_STATUSES,
		(judgment) => judgment.adjudicationStatus
	)

	const permittedActionAgreement = computeCategoricalAgreement(
		rows,
		ADJUDICATION_PERMITTED_ACTIONS,
		(judgment) => judgment.permittedAction
	)

	const totalInclusionWeight = rows.reduce((sum, row) => sum + row.inclusionWeight, 0)
	let reviewerDisagreementCount = 0
	let unresolvedConsensusUnknownCount = 0

	const consensusStatusCounts: Record<AdjudicationStatus, number> = {
		clean: 0,
		formatting: 0,
		verified_repair: 0,
		ambiguity: 0,
		conflict: 0,
		unknown: 0,
	}

	const consensusStatusWeights: Record<AdjudicationStatus, number> = {
		clean: 0,
		formatting: 0,
		verified_repair: 0,
		ambiguity: 0,
		conflict: 0,
		unknown: 0,
	}

	const consensusActionCounts: Record<AdjudicationPermittedAction, number> = {
		ACCEPT: 0,
		FIX: 0,
		CONFIRM: 0,
		ABSTAIN: 0,
	}

	const consensusActionWeights: Record<AdjudicationPermittedAction, number> = {
		ACCEPT: 0,
		FIX: 0,
		CONFIRM: 0,
		ABSTAIN: 0,
	}

	for (const row of rows) {
		if (row.hadReviewerDisagreement) {
			reviewerDisagreementCount += 1
		}

		if (row.consensus.adjudicationStatus === AdjudicationStatus.Unknown) {
			unresolvedConsensusUnknownCount += 1
		}

		consensusStatusCounts[row.consensus.adjudicationStatus] += 1
		consensusStatusWeights[row.consensus.adjudicationStatus] += row.inclusionWeight
		consensusActionCounts[row.consensus.permittedAction] += 1
		consensusActionWeights[row.consensus.permittedAction] += row.inclusionWeight
	}

	const consensusStatusWeightedShares = {} as Record<AdjudicationStatus, number>

	for (const status of ADJUDICATION_STATUSES) {
		consensusStatusWeightedShares[status] = consensusStatusWeights[status] / totalInclusionWeight
	}

	const consensusActionWeightedShares = {} as Record<AdjudicationPermittedAction, number>

	for (const action of ADJUDICATION_PERMITTED_ACTIONS) {
		consensusActionWeightedShares[action] = consensusActionWeights[action] / totalInclusionWeight
	}

	return {
		rows,
		report: {
			rowCount: rows.length,
			totalInclusionWeight,
			reviewerDisagreementCount,
			unresolvedConsensusUnknownCount,
			adjudicationStatusAgreement,
			permittedActionAgreement,
			consensusStatusCounts,
			consensusStatusWeightedShares,
			consensusActionCounts,
			consensusActionWeightedShares,
		},
	}
}

async function readAdjudicationCSVRecords(filePath: PathBuilder): Promise<Record<string, unknown>[]> {
	// Adjudication spreadsheets quote free-text notes and addresses with commas.
	const rawMatrix = await Array.fromAsync(
		CSVSpliterator.fromAsync<string[]>(filePath, {
			header: false,
			enableQuoteHandling: true,
		})
	)

	if (!rawMatrix.length) return []

	const header = rawMatrix[0]!
	const columns = headerColumnIndex(filePath.toString(), header)
	const records: Record<string, unknown>[] = []

	for (let rowIndex = 1; rowIndex < rawMatrix.length; rowIndex++) {
		const cells = rawMatrix[rowIndex]!

		if (!cells.length || cells.every((cell) => !cell.trim().length)) continue

		const record: Record<string, unknown> = {}

		for (const [columnName, columnIndex] of columns) {
			record[columnName] = cells[columnIndex] ?? ""
		}

		records.push(record)
	}

	return records
}

/**
 * Reads a completed two-reviewer adjudication JSONL or CSV file and validates every row.
 */
export async function loadAndValidateAdjudicationFile(
	filePath: PathBuilderLike,
	options: ValidateAdjudicationOptions = {}
): Promise<{ rows: ValidatedAdjudicationRow[]; report: AdjudicationAgreementReport }> {
	const resolved = PathBuilder.from(filePath)

	if (!(await pathExists(resolved))) {
		throw new Error(`adjudication file does not exist at ${resolved.toString()}`)
	}

	const lower = resolved.toString().toLowerCase()

	const rawRecords: Record<string, unknown>[] = lower.endsWith(".csv")
		? await readAdjudicationCSVRecords(resolved)
		: await Array.fromAsync(JSONSpliterator.fromAsync<Record<string, unknown>>(resolved))

	return validateAdjudicationRows(rawRecords, options)
}
