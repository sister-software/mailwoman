// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI builder and latency verifier for the sealed Freight Terminal Layer (`terminals.db`).
 */

import { gitHead } from "@mailwoman/platform-node/repo/git"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import { isoDate, isoSeconds } from "@mailwoman/sdk/values/time"

import { buildFreightTerminalDatabase } from "#tools/dev-tools/logistics/terminals/build"
import { TerminalLookup } from "#tools/dev-tools/logistics/terminals/lookup"
import { TerminalCodeType, TerminalMode } from "#tools/dev-tools/logistics/terminals/schema"

const { values } = parseArguments({
	options: {
		out: { type: "string" },
		"nga-wpi": { type: "string" },
		ourairports: { type: "string" },
		"wikidata-p1937": { type: "string" },
		"bts-rail": { type: "string" },
		"bts-marine": { type: "string" },
		"bts-air": { type: "string" },
		vintage: { type: "string" },
	},
})

if (!values.out) {
	throw new Error("build.run.ts: --out <path/to/terminals.db> is required")
}

const sha = await gitHead().catch(() => "unknown")

const stats = await buildFreightTerminalDatabase({
	out: values.out,
	ngaWPIPath: values["nga-wpi"],
	ourAirportsPath: values.ourairports,
	wikidataP1937Path: values["wikidata-p1937"],
	btsRailPath: values["bts-rail"],
	btsMarinePath: values["bts-marine"],
	btsAirPath: values["bts-air"],
	sourceVintage: values.vintage ?? isoDate(),
	buildCmd: "node packages/mailwoman/tools/dev-tools/logistics/terminals/build.run.ts",
	buildSHA: sha,
	createdAt: isoSeconds(),
})

using lookup = new TerminalLookup({ databasePath: values.out })

const t0 = performance.now()
const nyc = lookup.byCode("US NYC", TerminalCodeType.UNLocode)
const rtm = lookup.byCode("NL RTM", TerminalCodeType.UNLocode)
const lax = lookup.byCode("LAX", TerminalCodeType.IATA)
const nearestPorts = lookup.nearestByMode(45.523, -122.676, TerminalMode.Port, 150, 3)
const nearestRamps = lookup.nearestByMode(45.523, -122.676, TerminalMode.RailRamp, 250, 3)
const elapsedMs = Math.round((performance.now() - t0) * 100) / 100

console.log(
	prettyJSON({
		stats,
		smokeProbeMs: elapsedMs,
		usNYC: nyc[0]?.name ?? null,
		nlRTM: rtm[0]?.name ?? null,
		lax: lax[0]?.name ?? null,
		nearestPortsPortland: nearestPorts.map((p) => `${p.name} (${p.unLocode ?? p.wpiID}, ${p.distanceKm} km)`),
		nearestRampsPortland: nearestRamps.map((r) => `${r.name} (${r.distanceKm} km)`),
	})
)
