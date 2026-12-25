// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Mailwoman-free deterministic register auto-triage for the blinded `v2.1` adjudication packet.
 *
 * Classifies each row via direct keyed lookups against installed zero-ODbL registers
 * (`db/addresses/` and `db/wof/candidate.db`).
 * Makes zero calls to the Mailwoman parser, geocoder, or ranker.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { makeDirectories, writeLocalJSONFileAtomically, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { dirname, PathBuilder, type PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	type BlindedRegisterLookup,
	openBlindedRegisterLookup,
	readExpectedComponent,
} from "#tools/eval-harness/correction/adjudicate/register/lookup"
import {
	buildTriageRowResult,
	extractRawStreet,
	summarizeRegisterEvidence,
	formatWOFEvidence,
	triagePremiseRowWithRegister,
	triageVerifiedAbsentRow,
} from "#tools/eval-harness/correction/adjudicate/register/premise"
import {
	normalizeLocalityForComparison,
	repairUTF8Mojibake,
} from "#tools/eval-harness/correction/adjudicate/register/queries"
import {
	formatBlindedSpotCheckCSV,
	formatBlindedSpotCheckMarkdown,
} from "#tools/eval-harness/correction/adjudicate/register/report"
import {
	type BlindedSpotCheckRow,
	type BlindedTriageInputRow,
	RegisterTriageBucket,
	type RegisterTriageOptions,
	type RegisterTriageRowResult,
	type RegisterTriageSummary,
	type TriageCandidateRepair,
	type TriageRegisterEvidenceRecord,
} from "#tools/eval-harness/correction/adjudicate/register/types"
import { type ExpectedComponents, FieldChangeKind } from "#tools/eval-harness/correction/schema"

/**
 * Default fixed seed used to draw the clean audit spot-check sample.
 */
export const DEFAULT_TRIAGE_AUDIT_SEED = "mailwoman-v2.1-register-triage-clean-audit-2026-12-23"

/**
 * Default number of `register_exact_clean` rows included in the human spot-check packet.
 */
export const DEFAULT_TRIAGE_CLEAN_AUDIT_COUNT = 15

const MAX_EVIDENCE_RECORDS = 5
const WOF_FALLBACK_PROBE_LIMIT = 3

function emptyBucketCounts(): Record<RegisterTriageBucket, number> {
	return {
		register_exact_clean: 0,
		register_absent_confirmed: 0,
		register_single_typo_candidate: 0,
		register_ambiguous_or_conflict: 0,
		register_unverified_no_layer: 0,
	}
}

function hasAnyStructuredComponent(components: ExpectedComponents | null | undefined): boolean {
	if (components == null) return false

	for (const value of Object.values(components)) {
		if (Array.isArray(value)) {
			if (value.some((entry) => entry.trim().length)) return true
		} else if (value.trim().length) {
			return true
		}
	}

	return false
}

function triageAdminOnlyRow(
	session: BlindedRegisterLookup,
	row: BlindedTriageInputRow,
	country: string,
	consulted: Set<string>
): RegisterTriageRowResult {
	const components = row.expectedComponents
	const rawVenue = readExpectedComponent(components, "venue")

	const rawLocality =
		readExpectedComponent(components, "locality") ?? readExpectedComponent(components, "dependent_locality")

	const rawSubregion = readExpectedComponent(components, "subregion")
	const rawRegion = readExpectedComponent(components, "region")
	const rawPostcode = readExpectedComponent(components, "postcode")

	consulted.add("wof:candidate.db")

	const primaryTerm = rawLocality ?? rawVenue ?? rawSubregion ?? rawRegion ?? rawPostcode

	if (!primaryTerm) {
		return buildTriageRowResult(
			row,
			country,
			RegisterTriageBucket.UnverifiedNoLayer,
			"no_verifiable_place_component",
			consulted
		)
	}

	const primaryHits = session.lookupWOFCandidatesForTerms(country, [primaryTerm], MAX_EVIDENCE_RECORDS)

	if (!primaryHits.length) {
		const fallbackTerms = [rawRegion, rawSubregion, rawPostcode].filter(
			(term): term is string => term != null && term !== primaryTerm
		)

		const fallbackHits = fallbackTerms.length
			? session.lookupWOFCandidatesForTerms(country, fallbackTerms, MAX_EVIDENCE_RECORDS)
			: []

		return buildTriageRowResult(
			row,
			country,
			RegisterTriageBucket.UnverifiedNoLayer,
			rawVenue != null && rawLocality == null ? "venue_not_in_wof_candidate" : "place_not_in_wof_candidate",
			consulted,
			fallbackHits.slice(0, MAX_EVIDENCE_RECORDS).map(formatWOFEvidence)
		)
	}

	if (rawRegion != null && rawRegion !== primaryTerm) {
		const foldedRegion = normalizeLocalityForComparison(rawRegion)

		const parentAgrees = primaryHits.some((hit) =>
			hit.parentNames.some((parent) => normalizeLocalityForComparison(parent) === foldedRegion)
		)

		const regionHits = session.lookupWOFCandidatesForTerms(country, [rawRegion], WOF_FALLBACK_PROBE_LIMIT)

		const regionNameMatches = primaryHits.some((hit) =>
			hit.parentNames.some((parent) =>
				regionHits.some(
					(regionHit) => normalizeLocalityForComparison(parent) === normalizeLocalityForComparison(regionHit.name)
				)
			)
		)

		const allHaveParents = primaryHits.every((hit) => hit.parentNames.length > 0)

		if (!parentAgrees && !regionNameMatches && allHaveParents && regionHits.length) {
			return buildTriageRowResult(
				row,
				country,
				RegisterTriageBucket.AmbiguousOrConflict,
				"wof_place_region_conflict",
				consulted,
				[...primaryHits.slice(0, WOF_FALLBACK_PROBE_LIMIT), ...regionHits.slice(0, 2)].map(formatWOFEvidence)
			)
		}
	}

	return buildTriageRowResult(
		row,
		country,
		RegisterTriageBucket.ExactClean,
		"wof_place_exact_match",
		consulted,
		primaryHits.slice(0, MAX_EVIDENCE_RECORDS).map(formatWOFEvidence)
	)
}

const MOJIBAKE_REPAIR_KEYS = [
	"street_prefix",
	"street_prefix_particle",
	"street",
	"street_suffix",
	"locality",
	"dependent_locality",
	"region",
] as const

function detectMojibakeComponents(components: ExpectedComponents | null | undefined): {
	readonly repairedComponents: ExpectedComponents
	readonly candidateRepair: TriageCandidateRepair
} | null {
	if (components == null) return null

	const repaired: Record<string, string | string[]> = { ...components }
	let anyRepaired = false
	let streetChanged = false
	let localityChanged: { from: string; to: string } | null = null

	for (const key of MOJIBAKE_REPAIR_KEYS) {
		const rawVal = components[key]

		if (rawVal == null) continue

		if (Array.isArray(rawVal)) {
			let arrayChanged = false

			const nextArr = rawVal.map((entry) => {
				const fixed = repairUTF8Mojibake(entry)

				if (fixed != null) {
					arrayChanged = true

					return fixed
				}

				return entry
			})

			if (arrayChanged) {
				repaired[key] = nextArr
				anyRepaired = true

				if (key === "street" || key.startsWith("street_")) {
					streetChanged = true
				} else if ((key === "locality" || key === "dependent_locality") && localityChanged == null) {
					localityChanged = { from: rawVal.join(" "), to: nextArr.join(" ") }
				}
			}
		} else {
			const fixed = repairUTF8Mojibake(rawVal)

			if (fixed != null) {
				repaired[key] = fixed
				anyRepaired = true

				if (key === "street" || key.startsWith("street_")) {
					streetChanged = true
				} else if ((key === "locality" || key === "dependent_locality") && localityChanged == null) {
					localityChanged = { from: rawVal, to: fixed }
				}
			}
		}
	}

	if (!anyRepaired) return null

	const candidateRepair: TriageCandidateRepair = streetChanged
		? {
				field: "street",
				from: extractRawStreet(components),
				to: extractRawStreet(repaired),
				kind: FieldChangeKind.CanonicalRewrite,
			}
		: {
				field: "locality",
				from: localityChanged?.from ?? readExpectedComponent(components, "locality") ?? "",
				to: localityChanged?.to ?? readExpectedComponent(repaired, "locality") ?? "",
				kind: FieldChangeKind.LocalityRepair,
			}

	return { repairedComponents: repaired, candidateRepair }
}

function triageStandardRow(
	session: BlindedRegisterLookup,
	row: BlindedTriageInputRow,
	country: string,
	consulted: Set<string>
): RegisterTriageRowResult {
	const expectedRegion = readExpectedComponent(row.expectedComponents, "region")
	const regions = session.selectRegionsForQuery(country, expectedRegion)
	const rawStreet = extractRawStreet(row.expectedComponents)
	const rawNumber = readExpectedComponent(row.expectedComponents, "house_number") ?? ""

	if (!rawStreet.length && !rawNumber.length) {
		return triageAdminOnlyRow(session, row, country, consulted)
	}

	if (!regions.length) {
		const wofTerms = [
			readExpectedComponent(row.expectedComponents, "locality"),
			readExpectedComponent(row.expectedComponents, "dependent_locality"),
			expectedRegion,
		].filter((term): term is string => term != null)

		const wofHits = wofTerms.length
			? session.lookupWOFCandidatesForTerms(country, wofTerms, WOF_FALLBACK_PROBE_LIMIT)
			: []

		if (wofHits.length) {
			consulted.add("wof:candidate.db")
		}

		return buildTriageRowResult(
			row,
			country,
			RegisterTriageBucket.UnverifiedNoLayer,
			"no_installed_address_register",
			consulted,
			wofHits.map(formatWOFEvidence)
		)
	}

	return triagePremiseRowWithRegister(session, row, country, regions, consulted)
}

/**
 * Classifies one blinded adjudication row using only installed zero-ODbL registers.
 */
export function triageBlindedAdjudicationRow(
	session: BlindedRegisterLookup,
	row: BlindedTriageInputRow
): RegisterTriageRowResult {
	const country = row.country.trim().toUpperCase() || "ZZ"
	const consulted = new Set<string>()

	if (row.stratum === "falsehoods_and_adversarial") {
		const rawLookup = session.lookup({
			caseID: row.caseID,
			input: row.input,
			country,
			expectedComponents: row.expectedComponents ?? null,
		})

		const evidence: TriageRegisterEvidenceRecord[] = [
			...rawLookup.addressCandidates.slice(0, WOF_FALLBACK_PROBE_LIMIT).map(summarizeRegisterEvidence),
			...rawLookup.wofCandidates.slice(0, 2).map(formatWOFEvidence),
		]

		return buildTriageRowResult(
			row,
			country,
			RegisterTriageBucket.AmbiguousOrConflict,
			"falsehoods_and_adversarial_stratum",
			new Set(rawLookup.consultedRegisters),
			evidence
		)
	}

	if (!hasAnyStructuredComponent(row.expectedComponents)) {
		const wofLookup = session.lookup({
			caseID: row.caseID,
			input: row.input,
			country,
			expectedComponents: null,
		})

		return buildTriageRowResult(
			row,
			country,
			RegisterTriageBucket.UnverifiedNoLayer,
			"no_structured_components",
			new Set(wofLookup.consultedRegisters),
			wofLookup.wofCandidates.slice(0, WOF_FALLBACK_PROBE_LIMIT).map(formatWOFEvidence)
		)
	}

	const expectedRegion = readExpectedComponent(row.expectedComponents, "region")
	const regions = session.selectRegionsForQuery(country, expectedRegion)

	if (row.stratum === "verified_absent_from_register" || row.currentCategory === "absent_from_register") {
		return triageVerifiedAbsentRow(session, row, country, regions, consulted)
	}

	const mojibake = detectMojibakeComponents(row.expectedComponents)

	if (mojibake != null) {
		const repairedRow: BlindedTriageInputRow = {
			...row,
			expectedComponents: mojibake.repairedComponents,
		}

		const repairedConsulted = new Set<string>()
		const repairedResult = triageStandardRow(session, repairedRow, country, repairedConsulted)

		if (
			repairedResult.triageBucket === RegisterTriageBucket.ExactClean ||
			repairedResult.triageReason === "exact_locality_match_register_postcode_absent"
		) {
			return buildTriageRowResult(
				row,
				country,
				RegisterTriageBucket.SingleTypoCandidate,
				"utf8_mojibake",
				new Set(repairedResult.consultedRegisters),
				repairedResult.registerRecords,
				mojibake.candidateRepair
			)
		}
	}

	return triageStandardRow(session, row, country, consulted)
}

/**
 * Triages all blinded adjudication rows and selects the deterministic human spot-check packet.
 */
export async function triageBlindedAdjudicationRows(
	rows: readonly BlindedTriageInputRow[],
	options: RegisterTriageOptions = {}
): Promise<{
	results: RegisterTriageRowResult[]
	spotCheck: BlindedSpotCheckRow[]
	summary: RegisterTriageSummary
}> {
	const auditSeed = options.auditSeed ?? DEFAULT_TRIAGE_AUDIT_SEED
	const auditCleanSampleSize = options.auditCleanSampleSize ?? DEFAULT_TRIAGE_CLEAN_AUDIT_COUNT

	using session = await openBlindedRegisterLookup(options.dataRoot != null ? { dataRoot: options.dataRoot } : {})

	const results: RegisterTriageRowResult[] = []
	const byBucket = emptyBucketCounts()
	const byStratumAndBucket: Record<string, Record<RegisterTriageBucket, number>> = {}
	const byCountryAndBucket: Record<string, Record<RegisterTriageBucket, number>> = {}

	for (const row of rows) {
		const triaged = triageBlindedAdjudicationRow(session, row)

		results.push(triaged)
		byBucket[triaged.triageBucket] += 1

		const stratumCounts = (byStratumAndBucket[triaged.stratum] ??= emptyBucketCounts())

		stratumCounts[triaged.triageBucket] += 1

		const countryCounts = (byCountryAndBucket[triaged.country] ??= emptyBucketCounts())

		countryCounts[triaged.triageBucket] += 1
	}

	const spotCheck: BlindedSpotCheckRow[] = []

	for (const item of results) {
		if (
			item.triageBucket === RegisterTriageBucket.SingleTypoCandidate ||
			item.triageBucket === RegisterTriageBucket.AmbiguousOrConflict
		) {
			spotCheck.push({
				caseID: item.caseID,
				country: item.country,
				stratum: item.stratum,
				input: item.input,
				triageBucket: item.triageBucket,
				triageReason: item.triageReason,
				candidateRepair: item.candidateRepair,
				registerRecords: item.registerRecords,
				selectionReason:
					item.triageBucket === RegisterTriageBucket.SingleTypoCandidate
						? "single_typo_candidate"
						: "ambiguous_or_conflict",
			})
		}
	}

	const cleanAuditCandidates = results
		.filter((item) => item.triageBucket === RegisterTriageBucket.ExactClean)
		.map((item) => ({ item, order: sha256Hex(`${auditSeed}:clean-audit:${item.caseID}`) }))
		.toSorted((left, right) => left.order.localeCompare(right.order))
		.slice(0, auditCleanSampleSize)

	for (const { item } of cleanAuditCandidates) {
		spotCheck.push({
			caseID: item.caseID,
			country: item.country,
			stratum: item.stratum,
			input: item.input,
			triageBucket: item.triageBucket,
			triageReason: item.triageReason,
			candidateRepair: item.candidateRepair,
			registerRecords: item.registerRecords,
			selectionReason: "clean_audit_sample",
		})
	}

	const sortedByStratum: Record<string, Record<RegisterTriageBucket, number>> = {}

	for (const key of Object.keys(byStratumAndBucket).toSorted()) {
		sortedByStratum[key] = byStratumAndBucket[key]!
	}

	const sortedByCountry: Record<string, Record<RegisterTriageBucket, number>> = {}

	for (const key of Object.keys(byCountryAndBucket).toSorted()) {
		sortedByCountry[key] = byCountryAndBucket[key]!
	}

	return {
		results,
		spotCheck,
		summary: {
			totalRows: results.length,
			byBucket,
			byStratumAndBucket: sortedByStratum,
			byCountryAndBucket: sortedByCountry,
			spotCheckRowCount: spotCheck.length,
			spotCheckAuditCleanCount: cleanAuditCandidates.length,
			auditSeed,
		},
	}
}

/**
 * Runs the full file-based register auto-triage pipeline and writes all output artifacts.
 */
export async function runRegisterTriagePipeline(params: {
	readonly inputPath: PathBuilderLike
	readonly outDir: PathBuilderLike
	readonly reviewMarkdownPath?: PathBuilderLike | null
	readonly dataRoot?: PathBuilderLike
	readonly auditCleanSampleSize?: number
	readonly auditSeed?: string
}): Promise<{
	readonly resultsPath: PathBuilder
	readonly summaryPath: PathBuilder
	readonly spotCheckJSONLPath: PathBuilder
	readonly spotCheckCSVPath: PathBuilder
	readonly reviewMarkdownPath: PathBuilder | null
	readonly summary: RegisterTriageSummary
}> {
	const inputPath = PathBuilder.from(params.inputPath)

	if (!(await pathExists(inputPath))) {
		throw new Error(`blinded adjudication sample does not exist at ${inputPath.toString()}`)
	}

	const rows = await Array.fromAsync(JSONSpliterator.fromAsync<BlindedTriageInputRow>(inputPath))

	const { results, spotCheck, summary } = await triageBlindedAdjudicationRows(rows, {
		...(params.dataRoot != null ? { dataRoot: params.dataRoot } : {}),
		...(params.auditCleanSampleSize != null ? { auditCleanSampleSize: params.auditCleanSampleSize } : {}),
		...(params.auditSeed != null ? { auditSeed: params.auditSeed } : {}),
	})

	const outDir = PathBuilder.from(params.outDir)

	await makeDirectories(outDir)

	const resultsPath = outDir("triage-results.jsonl")
	const summaryPath = outDir("triage-summary.json")
	const spotCheckJSONLPath = outDir("blinded-spot-check.jsonl")
	const spotCheckCSVPath = outDir("blinded-spot-check.csv")

	const resultsText = results.length ? `${results.map((item) => stringifyJSON(item)).join("\n")}\n` : ""
	const spotCheckJSONLText = spotCheck.length ? `${spotCheck.map((item) => stringifyJSON(item)).join("\n")}\n` : ""
	const spotCheckCSVText = formatBlindedSpotCheckCSV(spotCheck)

	await writeLocalTextFile(resultsText, resultsPath)
	await writeLocalJSONFileAtomically(summary, summaryPath)
	await writeLocalTextFile(spotCheckJSONLText, spotCheckJSONLPath)
	await writeLocalTextFile(spotCheckCSVText, spotCheckCSVPath)

	let reviewMarkdownPath: PathBuilder | null = null

	if (params.reviewMarkdownPath != null) {
		reviewMarkdownPath = PathBuilder.from(params.reviewMarkdownPath)

		const markdown = formatBlindedSpotCheckMarkdown({
			summary,
			spotCheck,
			inputPath: inputPath.toString(),
		})

		await makeDirectories(dirname(reviewMarkdownPath))
		await writeLocalTextFile(markdown, reviewMarkdownPath)
	}

	return {
		resultsPath,
		summaryPath,
		spotCheckJSONLPath,
		spotCheckCSVPath,
		reviewMarkdownPath,
		summary,
	}
}
