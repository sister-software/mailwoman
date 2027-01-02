// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI runner for the commercial logistics access-point snapping gauntlet.
 */

import { extractOSMHighways } from "@mailwoman/osm/sdk/extract/highway"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { isoSeconds } from "@mailwoman/sdk/values/time"
import { PathBuilder } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	type AccessGauntletCase,
	type AccessGauntletReport,
	type AccessGauntletRowResult,
	evaluateAccessGauntlet,
	formatAccessGauntletMarkdown,
	SnappingVerdict,
	type SnappingVerdictCounts,
} from "#tools/dev-tools/logistics/access/gauntlet"
import { OSMHighwaySpatialIndex } from "#tools/dev-tools/logistics/nbi/audit"

const { values } = parseArguments({
	options: {
		gauntlet: { type: "string" },
		"pbf-dir": { type: "string" },
		states: { type: "string" },
		"radius-m": { type: "string" },
		"out-json": { type: "string" },
		"out-md": { type: "string" },
	},
})

const STATE_SLUGS: Readonly<Record<string, string>> = {
	WA: "washington",
	OR: "oregon",
	NJ: "new-jersey",
	IL: "illinois",
	FL: "florida",
	GA: "georgia",
	VA: "virginia",
	HI: "hawaii",
	DE: "delaware",
	MS: "mississippi",
}

const gauntletPath = values.gauntlet ?? PathBuilder.from(import.meta.dirname)("gauntlet.fixture.jsonl").toString()
const pbfDir = values["pbf-dir"]

if (!pbfDir) {
	throw new Error("gauntlet.run.ts: --pbf-dir <dir> holding <state>-latest.osm.pbf files is required")
}

const snapRadiusMeters = values["radius-m"] ? Number(values["radius-m"]) : 250
const allCases = await Array.fromAsync(JSONSpliterator.fromAsync<AccessGauntletCase>(gauntletPath))
const stateFilter = values.states ? new Set(values.states.split(",").map((s) => s.trim().toUpperCase())) : null
const selected = stateFilter ? allCases.filter((c) => stateFilter.has(c.state)) : allCases
const statesToLoad = [...new Set(selected.map((c) => c.state))].filter((s) => STATE_SLUGS[s] != null)

const allResults: AccessGauntletRowResult[] = []

function emptyVerdictCounts(): SnappingVerdictCounts {
	return {
		total: 0,
		ok: 0,
		wrong_street_or_alley: 0,
		overpass_or_limited_access_lock: 0,
		wrong_carriageway: 0,
		passenger_vs_truck_entrance: 0,
		unmatched: 0,
	}
}

for (const st of statesToLoad) {
	const pbfPath = `${pbfDir}/${STATE_SLUGS[st]}-latest.osm.pbf`
	const stateCases = selected.filter((c) => c.state === st)
	const index = new OSMHighwaySpatialIndex()

	console.error(`Indexing ${st} (${stateCases.length} facilities) from ${pbfPath}...`)

	for await (const way of extractOSMHighways(pbfPath)) {
		index.add(way)
	}

	const { results } = evaluateAccessGauntlet(stateCases, index, { snapRadiusMeters })

	allResults.push(...results)
}

const baseline = emptyVerdictCounts()
const hintAssisted = emptyVerdictCounts()

for (const row of allResults) {
	baseline.total += 1
	baseline[row.baseline.verdict] += 1
	hintAssisted.total += 1
	hintAssisted[row.hintAssisted.verdict] += 1
}

const report: AccessGauntletReport = {
	generatedAt: isoSeconds(),
	snapRadiusMeters,
	evaluatedCases: allResults.length,
	baseline,
	hintAssisted,
	improvedCount: allResults.filter((r) => r.improved).length,
	regressedCount: allResults.filter((r) => r.regressed).length,
	fixedExamples: allResults.filter((r) => r.improved).slice(0, 15),
	residualFailures: allResults.filter((r) => r.hintAssisted.verdict !== SnappingVerdict.OK).slice(0, 15),
}

const markdown = formatAccessGauntletMarkdown(report)

if (values["out-json"]) {
	await writeLocalJSONFile(report, values["out-json"])
}

if (values["out-md"]) {
	await writeLocalTextFile(markdown, values["out-md"])
}

console.log(markdown)
