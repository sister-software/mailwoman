// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI runner for the Mailwoman-free zero-ODbL real-filing typo miner.
 *
 * Usage:
 *   node packages/mailwoman/tools/eval-harness/correction/adjudicate/filing/miner.run.ts \
 *     [--out-dir <dir>] [--v2-dir <dir>] [--data-root <dir>] \
 *     [--gleif <path>] [--cordis <path>] [--nppes <path>] [--fdic <path>] \
 *     [--append-review-md <path>] [--target <n>] [--json]
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { PathBuilder } from "path-ts"

import {
	DEFAULT_MAX_PER_COUNTRY,
	DEFAULT_MAX_PER_COUNTRY_REPAIR_TYPE,
	DEFAULT_MAX_PER_STREET,
	DEFAULT_MINER_SPOT_CHECK_COUNT,
	DEFAULT_MINER_SPOT_CHECK_SEED,
	DEFAULT_MINER_TARGET_COUNT,
	runFilingTypoMinerPipeline,
} from "#tools/eval-harness/correction/adjudicate/filing/miner"
import {
	FILING_REPAIR_TYPES,
	FilingSourceFormat,
	type FilingSourceSpec,
} from "#tools/eval-harness/correction/adjudicate/filing/types"

const { values } = parseArguments({
	options: {
		"out-dir": {
			type: "string",
			description: "Output directory for mined-latin-repairs.jsonl and mined-repairs-spot-check.csv",
		},
		"v2-dir": {
			type: "string",
			description: "Immutable v2 correction-splits directory used strictly for SHA-256 quarantine",
		},
		"data-root": {
			type: "string",
			description: "Override $MAILWOMAN_DATA_ROOT when locating db/addresses and default filing paths",
		},
		gleif: {
			type: "string",
			description: "Path to CC0 GLEIF-LEI canonical JSONL filing export",
		},
		cordis: {
			type: "string",
			description: "Path to CC-BY-4.0 EU CORDIS canonical JSONL filing export",
		},
		nppes: {
			type: "string",
			description: "Path to public-domain US CMS NPPES CSV filing export",
		},
		fdic: {
			type: "string",
			description: "Path to public-domain US FDIC CSV filing export",
		},
		"append-review-md": {
			type: "string",
			description: "Optional markdown review document to append the 40-row spot-check table",
		},
		target: {
			type: "string",
			default: String(DEFAULT_MINER_TARGET_COUNT),
			description: "Target count of unique-entity Latin verified repair candidates",
		},
		"max-per-country": {
			type: "string",
			default: String(DEFAULT_MAX_PER_COUNTRY),
			description: "Maximum mined candidates per country",
		},
		"max-per-country-type": {
			type: "string",
			default: String(DEFAULT_MAX_PER_COUNTRY_REPAIR_TYPE),
			description: "Maximum mined candidates per (country, repairType) pair",
		},
		"max-per-street": {
			type: "string",
			default: String(DEFAULT_MAX_PER_STREET),
			description: "Maximum mined candidates sharing one canonical street in a postcode scope",
		},
		"spot-check-count": {
			type: "string",
			default: String(DEFAULT_MINER_SPOT_CHECK_COUNT),
			description: "Number of fixed-seed spot-check rows emitted to CSV and markdown",
		},
		seed: {
			type: "string",
			default: DEFAULT_MINER_SPOT_CHECK_SEED,
			description: "Fixed seed for selecting the mined-repair spot-check sample",
		},
		json: {
			type: "boolean",
			description: "Print miner summary as JSON",
		},
	},
})

const dataRoot = PathBuilder.from(values["data-root"] ?? dataRootPath())
const outDir = values["out-dir"] ?? dataRoot("eval", "correction-splits", "v2.1-preregistration")
const v2SplitsDir = values["v2-dir"] ?? dataRoot("eval", "correction-splits", "v2")

const candidateSpecs: FilingSourceSpec[] = [
	{
		sourceID: "eu-cordis",
		license: "CC-BY-4.0",
		path: values.cordis ?? "/mnt/cold/sources/cordis/cordis.canonical.jsonl",
		format: FilingSourceFormat.CanonicalJSONL,
	},
	{
		sourceID: "usgov-nppes",
		license: "LicenseRef-USGov-Public-Domain",
		path:
			values.nppes ??
			dataRoot("snapshots", "usgov-nppes", "weekly-after-2026-11", "npidata_pfile_20261102-20261108.csv"),
		format: FilingSourceFormat.USGovNPPESCSV,
	},
	{
		sourceID: "usgov-fdic",
		license: "LicenseRef-USGov-Public-Domain",
		path: values.fdic ?? dataRoot("corpus", "staging", "fdic-us.csv"),
		format: FilingSourceFormat.USGovFDICCSV,
	},
	{
		sourceID: "gleif-lei",
		license: "CC0-1.0",
		path: values.gleif ?? "/mnt/cold/sources/gleif/gleif.canonical.jsonl",
		format: FilingSourceFormat.CanonicalJSONL,
	},
]

const existingSpecs: FilingSourceSpec[] = []

for (const spec of candidateSpecs) {
	if (await pathExists(PathBuilder.from(spec.path))) {
		existingSpecs.push(spec)
	}
}

if (!existingSpecs.length) {
	throw new Error("no zero-ODbL filing sources exist at the configured paths")
}

const result = await runFilingTypoMinerPipeline({
	sources: existingSpecs,
	outDir,
	appendReviewMarkdownPath: values["append-review-md"] ?? null,
	options: {
		dataRoot,
		v2SplitsDir,
		targetCount: Number.parseInt(values.target, 10),
		maxPerCountry: Number.parseInt(values["max-per-country"], 10),
		maxPerCountryRepairType: Number.parseInt(values["max-per-country-type"], 10),
		maxPerStreet: Number.parseInt(values["max-per-street"], 10),
		spotCheckSampleSize: Number.parseInt(values["spot-check-count"], 10),
		spotCheckSeed: values.seed,
	},
})

if (values.json === true) {
	console.log(
		prettyJSON(
			{
				repairsPath: result.repairsPath.toString(),
				summaryPath: result.summaryPath.toString(),
				spotCheckCSVPath: result.spotCheckCSVPath.toString(),
				reviewMarkdownPath: result.reviewMarkdownPath?.toString() ?? null,
				summary: result.summary,
			},
			false,
			2
		)
	)
} else {
	console.log(
		`Mined ${result.summary.minedCount} real Latin repair candidates from ${result.summary.scannedFilings} filings -> ${result.repairsPath.toString()}`
	)

	for (const repairType of FILING_REPAIR_TYPES) {
		console.log(`  ${repairType}: ${result.summary.byRepairType[repairType]}`)
	}

	console.log(
		`Quarantined v2 collisions: total=${result.summary.totalQuarantinedCollisions} ` +
			`(train=${result.summary.quarantinedCollisionsBySplit.train}, ` +
			`calibration=${result.summary.quarantinedCollisionsBySplit.calibration}, ` +
			`dev=${result.summary.quarantinedCollisionsBySplit.dev}, ` +
			`confirm=${result.summary.quarantinedCollisionsBySplit.confirm})`
	)

	console.log(`Spot-check CSV (${result.summary.spotCheckRowCount} rows) -> ${result.spotCheckCSVPath.toString()}`)
}
