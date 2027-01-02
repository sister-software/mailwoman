// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI runner for the FHWA NBI/SNBI versus OpenStreetMap bridge-clearance and weight-posting audit.
 */

import { extractOSMHighways } from "@mailwoman/osm/sdk/extract/highway"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { gitHead } from "@mailwoman/platform-node/repo/git"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { isoDate, isoSeconds } from "@mailwoman/sdk/values/time"

import {
	auditBridgesAgainstOSM,
	formatNBIAuditMarkdown,
	OSMHighwaySpatialIndex,
} from "#tools/dev-tools/logistics/nbi/audit"
import { buildNBIDatabase, fetchStateNBIFromNTAD, readBridgeRecords } from "#tools/dev-tools/logistics/nbi/parser"

const { values } = parseArguments({
	options: {
		state: { type: "string" },
		nbi: { type: "string" },
		pbf: { type: "string" },
		"fetch-ntad": { type: "boolean", default: false },
		"nbi-db": { type: "string" },
		"out-json": { type: "string" },
		"out-md": { type: "string" },
		"source-vintage": { type: "string" },
		"max-distance-m": { type: "string" },
		"tolerance-m": { type: "string" },
		"spot-checks": { type: "string" },
	},
})

const state = values.state?.toUpperCase()
const pbfPath = values.pbf

if (!pbfPath) {
	throw new Error("audit.run.ts: --pbf <path/to/extract.osm.pbf> is required")
}

let nbiPath = values.nbi

if (!nbiPath) {
	if (!state) {
		throw new Error("audit.run.ts: supply either --nbi <file> or --state <XX> with --fetch-ntad")
	}

	const defaultPath = dataRootPath("cache", "logistics-audit", `nbi-${state.toLowerCase()}.json`)

	if (values["fetch-ntad"] || !(await pathExists(defaultPath))) {
		const fetched = await fetchStateNBIFromNTAD(state, defaultPath)

		console.error(`Fetched ${fetched.rows} NBI rows for ${state} (FIPS ${fetched.stateFIPS}) -> ${defaultPath}`)
	}

	nbiPath = defaultPath.toString()
}

const nowUTC = isoSeconds()
const bridges = await readBridgeRecords(nbiPath)
const vintage = values["source-vintage"] ?? isoDate()

if (values["nbi-db"]) {
	const sha = await gitHead().catch(() => "unknown")

	const built = await buildNBIDatabase({
		out: values["nbi-db"],
		records: bridges,
		sourceVintage: vintage,
		buildCmd: `node packages/mailwoman/tools/dev-tools/logistics/nbi/audit.run.ts --state ${state ?? "custom"}`,
		buildSHA: sha,
		createdAt: nowUTC,
	})

	console.error(
		`Built sealed public-domain NBI layer (${built.rows} rows, ${built.coverageCells} coverage cells) -> ${values["nbi-db"]}`
	)
}

const index = new OSMHighwaySpatialIndex()

for await (const way of extractOSMHighways(pbfPath)) {
	index.add(way)
}

const { report } = auditBridgesAgainstOSM(bridges, index, {
	maxDistanceMeters: values["max-distance-m"] ? Number(values["max-distance-m"]) : 50,
	clearanceToleranceMeters: values["tolerance-m"] ? Number(values["tolerance-m"]) : 0.15,
	spotCheckCount: values["spot-checks"] ? Number(values["spot-checks"]) : 25,
	sourceVintage: vintage,
	generatedAt: nowUTC,
})

const markdown = formatNBIAuditMarkdown(report)

if (values["out-json"]) {
	await writeLocalJSONFile(report, values["out-json"])
}

if (values["out-md"]) {
	await writeLocalTextFile(markdown, values["out-md"])
}

console.log(markdown)
