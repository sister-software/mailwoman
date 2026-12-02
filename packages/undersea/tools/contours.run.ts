// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds and publishes vector bathymetric contour lines (isobaths) in PMTiles from ETOPO 2022.
 *
 * Pass `--publish` to upload the archive to `mailwoman-tiles` R2.
 *
 * Usage: `node packages/undersea/tools/contours.run.ts [--build] [--publish] [--dry-run]`
 */

import { $private } from "@mailwoman/core/env"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"
import { publishTiles } from "mailwoman/tools/tiles/publish"
import { PathBuilder } from "path-ts"

import { bathymetryBuildPath, bathymetrySourcePath } from "#paths"
import { resolveETOPO2022Tiles } from "#tools/bathymetry"
import { buildBathymetryContoursPMTiles, DEFAULT_CONTOURS_MAX_ZOOM, DEFAULT_CONTOURS_MIN_ZOOM } from "#tools/contours"

const { values } = parseArguments({
	options: {
		build: { type: "boolean", default: false },
		publish: { type: "boolean", default: false },
		"dry-run": { type: "boolean", default: false },
		source: { type: "string" },
		out: { type: "string" },
		tileset: { type: "string", default: "bathymetry-contours.v2" },
		"min-zoom": { type: "string", default: String(DEFAULT_CONTOURS_MIN_ZOOM) },
		"max-zoom": { type: "string", default: String(DEFAULT_CONTOURS_MAX_ZOOM) },
	},
})

const runBuild = values.build || !values.publish
const runPublish = values.publish
const tileset = values.tileset
const minZoom = Number(values["min-zoom"])
const maxZoom = Number(values["max-zoom"])

const sourceDirectory = values.source ? PathBuilder.from(values.source) : bathymetrySourcePath
const outPath = values.out ? PathBuilder.from(values.out) : bathymetryBuildPath(`${tileset}.pmtiles`)
const log = (line: string) => console.error(line)

const report: Record<string, unknown> = {}

if (runBuild) {
	const inputFiles = await resolveETOPO2022Tiles(sourceDirectory)

	report["build"] = await buildBathymetryContoursPMTiles({
		inputFiles,
		outPath,
		minZoom,
		maxZoom,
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
