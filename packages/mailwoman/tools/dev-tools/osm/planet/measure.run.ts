#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   CLI runner for measuring `hrt extract` wall time, peak RSS, staging bytes per kind,
 *   and optional PMTiles size, with `--from-existing` and `--dry-run` modes.
 */

import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { prettyJSON } from "@mailwoman/sdk/values/json"

import {
	buildExtractCommand,
	DEFAULT_ON_DEMAND_HOURLY_USD,
	DEFAULT_REFERENCE_PLANET_BYTES,
	DEFAULT_SPOT_HOURLY_USD,
	formatPlanetMeasurementMarkdown,
	measureFromExisting,
	runAndMeasureExtract,
} from "#tools/dev-tools/osm/planet/measure"

const { values: flags } = parseArguments({
	options: {
		"from-existing": { type: "string" },
		"dry-run": { type: "boolean", default: false },
		input: { type: "string" },
		"staging-dir": { type: "string" },
		borders: { type: "string" },
		tiles: { type: "string" },
		layers: { type: "string" },
		"flush-rows": { type: "string" },
		"hrt-bin": { type: "string" },
		"time-log": { type: "string" },
		out: { type: "string" },
		json: { type: "boolean", default: false },
		"spot-rate": { type: "string", default: String(DEFAULT_SPOT_HOURLY_USD) },
		"ondemand-rate": { type: "string", default: String(DEFAULT_ON_DEMAND_HOURLY_USD) },
		"planet-bytes": { type: "string", default: String(DEFAULT_REFERENCE_PLANET_BYTES) },
	},
})

function parsePositiveNumber(raw: string | undefined, name: string): number {
	const value = Number(raw)

	if (!Number.isFinite(value) || value <= 0) {
		throw new RangeError(`${name} must be a positive number, got "${raw ?? ""}"`)
	}

	return value
}

const projection = {
	referencePlanetBytes: parsePositiveNumber(flags["planet-bytes"], "--planet-bytes"),
	spotHourlyUSD: parsePositiveNumber(flags["spot-rate"], "--spot-rate"),
	onDemandHourlyUSD: parsePositiveNumber(flags["ondemand-rate"], "--ondemand-rate"),
}

if (flags["from-existing"]) {
	const report = await measureFromExisting({
		manifestOrDirPath: flags["from-existing"],
		...(flags["time-log"] ? { timeLogPath: flags["time-log"] } : {}),
		...(flags.tiles ? { tilesPath: flags.tiles } : {}),
		...projection,
	})

	if (flags.out) {
		await writeLocalJSONFile(report, flags.out)
	}

	console.log(flags.json ? prettyJSON(report) : formatPlanetMeasurementMarkdown(report))
} else {
	if (!flags.input || !flags["staging-dir"]) {
		console.error(
			"Usage: measure.run.ts (--from-existing <staging-manifest.json|dir> | --input <file.osm.pbf> --staging-dir <dir>) [options]"
		)

		process.exit(2)
	}

	const flushRows = flags["flush-rows"] ? Number.parseInt(flags["flush-rows"], 10) : undefined

	const spec = {
		...(flags["hrt-bin"] ? { hrtBin: flags["hrt-bin"] } : {}),
		inputPath: flags.input,
		stagingDir: flags["staging-dir"],
		...(flags.borders ? { bordersPath: flags.borders } : {}),
		...(flags.tiles ? { tilesPath: flags.tiles } : {}),
		...(flags.layers ? { layers: flags.layers } : {}),
		...(flushRows != null ? { flushRows } : {}),
	}

	if (flags["dry-run"]) {
		const { executable, args } = buildExtractCommand(spec)
		const preview = { dry_run: true, command: [executable, ...args], projection }

		console.log(flags.json ? prettyJSON(preview) : `dry-run: ${[executable, ...args].join(" ")}`)
	} else {
		const report = await runAndMeasureExtract({ ...spec, ...projection })

		if (flags.out) {
			await writeLocalJSONFile(report, flags.out)
		}

		console.log(flags.json ? prettyJSON(report) : formatPlanetMeasurementMarkdown(report))
	}
}
