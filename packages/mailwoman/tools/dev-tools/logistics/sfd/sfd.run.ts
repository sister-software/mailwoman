// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI runner for multimodal ISO 14083 Shortest Feasible Distance and Scope 3 lane reports.
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import { PathBuilder } from "path-ts"

import { calculateMultimodalShipment, renderMultimodalReportMarkdown } from "#tools/dev-tools/logistics/sfd/calculator"
import {
	loadEmissionFactorTable,
	UK_DESNZ_2024_FACTORS,
	US_EPA_2024_FACTORS,
} from "#tools/dev-tools/logistics/sfd/factors"
import {
	AirGreatCircleProvider,
	EstimatedRoadCircuityProvider,
	MaritimeWaypointSeaProvider,
	ValhallaRoadProvider,
} from "#tools/dev-tools/logistics/sfd/providers"
import type { MultimodalShipmentInput, MultimodalShipmentReport } from "#tools/dev-tools/logistics/sfd/types"
import { TerminalLookup } from "#tools/dev-tools/logistics/terminals/lookup"

const DEFAULT_LANES = PathBuilder.from(import.meta.dirname)("lanes.fixture.json")

const { values } = parseArguments({
	options: {
		lanes: { type: "string" },
		terminals: { type: "string" },
		factors: { type: "string" },
		"valhalla-url": { type: "string" },
		"out-json": { type: "string" },
		"out-md": { type: "string" },
	},
})

const lanesPath = values.lanes ?? DEFAULT_LANES.toString()
const lanes = await readLocalJSONFile<MultimodalShipmentInput[]>(lanesPath)

let factorTable = UK_DESNZ_2024_FACTORS

if (values.factors === "us-epa-2024") {
	factorTable = US_EPA_2024_FACTORS
} else if (values.factors && values.factors !== "uk-desnz-2024") {
	factorTable = await loadEmissionFactorTable(values.factors)
}

const roadProvider = values["valhalla-url"]
	? new ValhallaRoadProvider(values["valhalla-url"])
	: new EstimatedRoadCircuityProvider()

const seaProvider = new MaritimeWaypointSeaProvider()
const airProvider = new AirGreatCircleProvider()

const reports: MultimodalShipmentReport[] = []

if (values.terminals) {
	using terminalLookup = new TerminalLookup({ databasePath: values.terminals })

	for (const lane of lanes) {
		reports.push(
			await calculateMultimodalShipment(lane, {
				roadProvider,
				seaProvider,
				airProvider,
				factorTable,
				terminalLookup,
			})
		)
	}
} else {
	for (const lane of lanes) {
		reports.push(
			await calculateMultimodalShipment(lane, {
				roadProvider,
				seaProvider,
				airProvider,
				factorTable,
			})
		)
	}
}

const markdown = renderMultimodalReportMarkdown(reports)

if (values["out-json"]) {
	await writeLocalJSONFile(reports, values["out-json"])
}

if (values["out-md"]) {
	await writeLocalTextFile(markdown, values["out-md"])
}

console.log(markdown)
console.log(
	prettyJSON({
		lanesCalculated: reports.length,
		factorTableID: factorTable.id,
		factorTableLicense: factorTable.license,
		totalWTWKgCO2e: Math.round(reports.reduce((s, r) => s + r.totalWTWKgCO2e, 0) * 100) / 100,
	})
)
