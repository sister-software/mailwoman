// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Downloads NOAA ETOPO 2022 15-arc-second tiles and builds the bathymetry PMTiles archive.
 *
 * Pass `--publish` to upload the archive to `mailwoman-tiles` R2.
 *
 * Usage: `node packages/undersea/tools/bathymetry.run.ts [--fetch] [--build] [--publish]`
 */

import { $private } from "@mailwoman/core/env"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { isoDate } from "@mailwoman/core/utils"
import { prettyJSON } from "@mailwoman/core/values/json"
import { publishTiles } from "mailwoman/tools/tiles/publish"
import { PathBuilder } from "path-ts"

import { bathymetryBuildPath, bathymetrySourcePath } from "#paths"
import {
	type BathymetryResampling,
	type BathymetryTileFormat,
	buildBathymetryPMTiles,
	DEFAULT_BATHYMETRY_MAX_ZOOM,
	downloadETOPO2022,
	resolveETOPO2022Tiles,
} from "#tools/bathymetry"

const { values } = parseArguments({
	options: {
		fetch: { type: "boolean", default: false },
		build: { type: "boolean", default: false },
		publish: { type: "boolean", default: false },
		"dry-run": { type: "boolean", default: false },
		source: { type: "string" },
		out: { type: "string" },
		tileset: { type: "string", default: "bathymetry.v1" },
		"max-zoom": { type: "string", default: String(DEFAULT_BATHYMETRY_MAX_ZOOM) },
		format: { type: "string", default: "png" },
		resampling: { type: "string", default: "cubicspline" },
		concurrency: { type: "string", default: "8" },
	},
})

const runFetch = values.fetch || (!values.build && !values.publish)
const runBuild = values.build || (!values.fetch && !values.publish)
const runPublish = values.publish

const format = values.format as BathymetryTileFormat
const resampling = values.resampling as BathymetryResampling
const maxZoom = Number(values["max-zoom"])
const concurrency = Number(values.concurrency)
const tileset = values.tileset

if (format !== "png" && format !== "webp") {
	throw new Error(`--format must be "png" or "webp", received ${values.format}`)
}

if (resampling !== "cubicspline" && resampling !== "lanczos" && resampling !== "cubic") {
	throw new Error(`--resampling must be "cubicspline", "lanczos", or "cubic", received ${values.resampling}`)
}

const sourceDirectory = values.source ? PathBuilder.from(values.source) : bathymetrySourcePath
const outPath = values.out ? PathBuilder.from(values.out) : bathymetryBuildPath(`${tileset}.pmtiles`)
const log = (line: string) => console.error(line)

const report: Record<string, unknown> = {}

if (runFetch) {
	report["fetch"] = await downloadETOPO2022(sourceDirectory, {
		sourceVintage: isoDate(),
		concurrency,
		log,
	})
}

if (runBuild) {
	const inputFiles = await resolveETOPO2022Tiles(sourceDirectory)

	report["build"] = await buildBathymetryPMTiles({
		inputFiles,
		outPath,
		maxZoom,
		tileFormat: format,
		resampling,
		tilesetName: tileset,
		log,
	})
}

if (runPublish) {
	report["publish"] = await publishTiles({
		file: outPath.toString(),
		tileset,
		bucket: $private.MAILWOMAN_TILES_BUCKET,
		prefix: $private.MAILWOMAN_TILES_PREFIX,
		dryRun: values["dry-run"],
	})
}

console.log(prettyJSON(report, false))
