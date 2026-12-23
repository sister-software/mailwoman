// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Zero-ODbL public filing stream readers and SHA-256 `v2` split quarantine helpers.
 *
 * Reads only key fields (`entityGroupID`, `linkedAliasGroupIDs`, folded `input`, `addressKey`).
 * Stores strictly SHA-256 digests so zero `confirm.jsonl` text is retained or printed.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { headerColumnIndex } from "@mailwoman/core/fs/delimited"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { CSVSpliterator, JSONSpliterator } from "spliterator"

import {
	FilingSourceFormat,
	type FilingSourceSpec,
	type StructuredFilingRecord,
} from "#tools/eval-harness/correction/adjudicate/filing/types"
import { readExpectedComponent } from "#tools/eval-harness/correction/adjudicate/register/lookup"
import {
	type ExpectedComponents,
	foldCorrectionInputText,
	REAL_CORRECTION_SPLITS,
	type RealCorrectionSplit,
} from "#tools/eval-harness/correction/schema"

const MIN_FDIC_CSV_COLUMNS = 4
const MIN_US_ZIP_LENGTH = 5
const LEADING_US_HOUSE_NUMBER_RE = /^(\d{1,6}[A-Za-z]?)\s+(.+)$/u

/**
 * Per-split SHA-256 digest sets used to quarantine collisions against `v2` splits.
 */
export interface SplitQuarantineDigestIndex {
	readonly bySplit: Record<
		RealCorrectionSplit,
		{
			readonly groupDigests: Set<string>
			readonly foldedTextDigests: Set<string>
			readonly addressKeyDigests: Set<string>
		}
	>
}

interface QuarantineSplitRow {
	readonly entityGroupID?: string | null
	readonly linkedAliasGroupIDs?: readonly string[] | null
	readonly input?: string | null
	readonly addressKey?: string | null
}

interface CanonicalCorpusRow {
	readonly raw?: string
	readonly components?: ExpectedComponents
	readonly country?: string
	readonly source?: string
	readonly source_id?: string
	readonly license?: string
}

/**
 * Creates an empty {@link SplitQuarantineDigestIndex}.
 */
export function emptySplitQuarantineIndex(): SplitQuarantineDigestIndex {
	return {
		bySplit: {
			train: { groupDigests: new Set(), foldedTextDigests: new Set(), addressKeyDigests: new Set() },
			calibration: { groupDigests: new Set(), foldedTextDigests: new Set(), addressKeyDigests: new Set() },
			dev: { groupDigests: new Set(), foldedTextDigests: new Set(), addressKeyDigests: new Set() },
			confirm: { groupDigests: new Set(), foldedTextDigests: new Set(), addressKeyDigests: new Set() },
		},
	}
}

/**
 * Builds a SHA-256 digest quarantine index over `v2/{train,calibration,dev,confirm}.jsonl`.
 *
 * Reads only key fields and retains strictly SHA-256 digests so zero `confirm.jsonl` text is logged.
 */
export async function loadV2SplitQuarantineIndex(v2SplitsDir: PathBuilderLike): Promise<SplitQuarantineDigestIndex> {
	const dir = PathBuilder.from(v2SplitsDir)
	const index = emptySplitQuarantineIndex()

	for (const split of REAL_CORRECTION_SPLITS) {
		const filePath = dir(`${split}.jsonl`)

		if (!(await pathExists(filePath))) continue

		const bucket = index.bySplit[split]

		for await (const row of JSONSpliterator.fromAsync<QuarantineSplitRow>(filePath)) {
			if (row.entityGroupID) {
				bucket.groupDigests.add(sha256Hex(`g:${row.entityGroupID}`))
			}

			if (Array.isArray(row.linkedAliasGroupIDs)) {
				for (const aliasID of row.linkedAliasGroupIDs) {
					if (aliasID) {
						bucket.groupDigests.add(sha256Hex(`g:${aliasID}`))
					}
				}
			}

			if (row.input) {
				const folded = foldCorrectionInputText(row.input)

				if (folded.length) {
					bucket.foldedTextDigests.add(sha256Hex(`t:${folded}`))
				}
			}

			if (row.addressKey) {
				bucket.addressKeyDigests.add(sha256Hex(`a:${row.addressKey}`))
			}
		}
	}

	return index
}

/**
 * Checks whether any candidate key digest collides with `confirm`, `calibration`, `dev`, or `train`.
 */
export function checkSplitQuarantineCollision(
	index: SplitQuarantineDigestIndex,
	keys: {
		readonly groupIDs: readonly string[]
		readonly foldedTexts: readonly string[]
		readonly addressKeys: readonly string[]
	}
): RealCorrectionSplit | null {
	const groupDigests = keys.groupIDs.filter((id) => id.length > 0).map((id) => sha256Hex(`g:${id}`))
	const textDigests = keys.foldedTexts.filter((text) => text.length > 0).map((text) => sha256Hex(`t:${text}`))
	const addrDigests = keys.addressKeys.filter((key) => key.length > 0).map((key) => sha256Hex(`a:${key}`))

	// Check confirm first so any collision touching confirm is attributed to confirm.
	for (const split of ["confirm", "calibration", "dev", "train"] as const) {
		const bucket = index.bySplit[split]

		for (const digest of groupDigests) {
			if (bucket.groupDigests.has(digest)) return split
		}

		for (const digest of textDigests) {
			if (bucket.foldedTextDigests.has(digest)) return split
		}

		for (const digest of addrDigests) {
			if (bucket.addressKeyDigests.has(digest)) return split
		}
	}

	return null
}

async function* iterateCanonicalJSONLSource(
	spec: FilingSourceSpec,
	filePath: PathBuilder,
	maxRows: number
): AsyncGenerator<StructuredFilingRecord> {
	let scanned = 0

	for await (const row of JSONSpliterator.fromAsync<CanonicalCorpusRow>(filePath)) {
		if (scanned >= maxRows) break

		scanned += 1

		const input = row.raw?.trim() ?? ""
		const country = row.country?.trim().toUpperCase() ?? ""
		const components = row.components

		if (!input.length || country.length !== 2 || components == null) continue

		const street = [
			readExpectedComponent(components, "street_prefix"),
			readExpectedComponent(components, "street_prefix_particle"),
			readExpectedComponent(components, "street"),
			readExpectedComponent(components, "street_suffix"),
		]
			.filter((part): part is string => part != null)
			.join(" ")
			.trim()

		const houseNumber = readExpectedComponent(components, "house_number") ?? ""

		if (!street.length || !houseNumber.length) continue

		yield {
			filingSource: spec.sourceID,
			filingLicense: row.license?.trim() || spec.license,
			filingRecordID: row.source_id?.trim() || `${spec.sourceID}-${scanned}`,
			input,
			country,
			houseNumber,
			street,
			locality: readExpectedComponent(components, "locality") ?? "",
			region: readExpectedComponent(components, "region"),
			postcode: readExpectedComponent(components, "postcode") ?? "",
			venue: readExpectedComponent(components, "venue"),
		}
	}
}

async function* iterateUSGovNPPESSource(
	spec: FilingSourceSpec,
	filePath: PathBuilder,
	maxRows: number
): AsyncGenerator<StructuredFilingRecord> {
	let columns: Map<string, number> | null = null
	let scanned = 0

	for await (const cells of CSVSpliterator.fromAsync<string[]>(filePath, {
		header: false,
		enableQuoteHandling: true,
	})) {
		if (columns == null) {
			columns = headerColumnIndex(filePath.toString(), cells)

			continue
		}

		if (scanned >= maxRows) break

		scanned += 1

		const npiIdx = columns.get("NPI")
		const line1Idx = columns.get("Provider First Line Business Practice Location Address")
		const cityIdx = columns.get("Provider Business Practice Location Address City Name")
		const stateIdx = columns.get("Provider Business Practice Location Address State Name")
		const zipIdx = columns.get("Provider Business Practice Location Address Postal Code")
		const countryIdx = columns.get("Provider Business Practice Location Address Country Code (If outside U.S.)")

		if (line1Idx == null || cityIdx == null || stateIdx == null || zipIdx == null) break

		const countryCode = (countryIdx != null ? cells[countryIdx] : "US")?.trim().toUpperCase() || "US"

		// country-branch: CMS NPPES is a US federal registry with US ZIP codes.
		if (countryCode !== "US") continue

		const line1 = (cells[line1Idx] ?? "").trim()
		const city = (cells[cityIdx] ?? "").trim()
		const state = (cells[stateIdx] ?? "").trim().toUpperCase()
		const rawZip = (cells[zipIdx] ?? "").trim()
		const npi = (npiIdx != null ? cells[npiIdx] : String(scanned))?.trim() || String(scanned)

		if (!line1.length || !city.length || state.length !== 2 || rawZip.length < MIN_US_ZIP_LENGTH) continue

		const zip5 = rawZip.slice(0, MIN_US_ZIP_LENGTH)
		const streetMatch = LEADING_US_HOUSE_NUMBER_RE.exec(line1)

		if (!streetMatch) continue

		const houseNumber = streetMatch[1]!
		const street = streetMatch[2]!.trim()

		if (!street.length || /\b(?:STE|SUITE|APT|UNIT|FL|FLOOR|BLDG|PO BOX)\b/iu.test(street)) continue

		yield {
			filingSource: spec.sourceID,
			filingLicense: spec.license,
			filingRecordID: `npi-${npi}`,
			input: `${houseNumber} ${street}, ${city}, ${state} ${zip5}`,
			country: "US",
			houseNumber,
			street,
			locality: city,
			region: state,
			postcode: zip5,
			venue: null,
		}
	}
}

async function* iterateUSGovFDICSource(
	spec: FilingSourceSpec,
	filePath: PathBuilder,
	maxRows: number
): AsyncGenerator<StructuredFilingRecord> {
	const rawText = await readLocalTextFile(filePath)
	const lines = rawText.split(/\r?\n/u)
	let scanned = 0

	for (let i = 1; i < lines.length; i++) {
		if (scanned >= maxRows) break

		const line = lines[i]?.trim() ?? ""

		if (!line.length) continue

		scanned += 1

		const parts = line.split(";")

		if (parts.length < MIN_FDIC_CSV_COLUMNS) continue

		const line1 = parts[0]!.trim()
		const city = parts[1]!.trim()
		const state = parts[2]!.trim().toUpperCase()
		const zip = parts[3]!.trim()

		if (!line1.length || !city.length || state.length !== 2 || zip.length < MIN_US_ZIP_LENGTH) continue

		const streetMatch = LEADING_US_HOUSE_NUMBER_RE.exec(line1)

		if (!streetMatch) continue

		const houseNumber = streetMatch[1]!
		const street = streetMatch[2]!.trim()

		if (!street.length || /\b(?:STE|SUITE|APT|UNIT|PO BOX)\b/iu.test(street)) continue

		yield {
			filingSource: spec.sourceID,
			filingLicense: spec.license,
			filingRecordID: `fdic-${i}`,
			input: `${houseNumber} ${street}, ${city}, ${state} ${zip}`,
			country: "US",
			houseNumber,
			street,
			locality: city,
			region: state,
			postcode: zip,
			venue: null,
		}
	}
}

/**
 * Streams normalized {@link StructuredFilingRecord} rows from one configured zero-ODbL filing source.
 */
export async function* iterateFilingSource(spec: FilingSourceSpec): AsyncGenerator<StructuredFilingRecord> {
	const filePath = PathBuilder.from(spec.path)

	if (!(await pathExists(filePath))) return

	const maxRows = spec.maxRowsToScan ?? Number.POSITIVE_INFINITY

	if (spec.format === FilingSourceFormat.CanonicalJSONL) {
		yield* iterateCanonicalJSONLSource(spec, filePath, maxRows)
	} else if (spec.format === FilingSourceFormat.USGovNPPESCSV) {
		yield* iterateUSGovNPPESSource(spec, filePath, maxRows)
	} else if (spec.format === FilingSourceFormat.USGovFDICCSV) {
		yield* iterateUSGovFDICSource(spec, filePath, maxRows)
	}
}
