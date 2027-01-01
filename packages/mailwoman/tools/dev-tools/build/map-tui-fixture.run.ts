// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Regenerates `packages/map-tui/test/fixtures/portland.pmtiles` from the GeoJSON sources.
 *
 * Requires `tippecanoe` on `PATH`.
 * The output is committed so tests and CI never need `tippecanoe` installed.
 */

import { workspacePath } from "@mailwoman/platform-node/paths"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { runProcess } from "@mailwoman/platform-node/scripting/process"
import { PathBuilder } from "path-ts"

const { values } = parseArguments({
	options: {
		out: { type: "string" },
	},
})

const FIXTURES_DIR = PathBuilder.from(workspacePath("map-tui", "test", "fixtures"))
const OUTPUT_FILE = typeof values.out === "string" && values.out.length ? values.out : "portland.pmtiles"

const LAYERS = [
	"earth:src/earth.geojson",
	"water:src/water.geojson",
	"roads:src/roads.geojson",
	"boundaries:src/boundaries.geojson",
	"places:src/places.geojson",
] as const

async function main(): Promise<void> {
	const args = [
		"-o",
		OUTPUT_FILE,
		"--force",
		"-Z0",
		"-z15",
		"--no-tile-size-limit",
		"--no-tiny-polygon-reduction",
		...LAYERS.flatMap((layer) => ["-L", layer]),
	]

	const result = await runProcess("tippecanoe", args, { cwd: FIXTURES_DIR, reject: false })

	if (result.exitCode !== 0) {
		throw new CommandError(`tippecanoe exited ${result.exitCode}: ${result.stderr.trim()}`)
	}

	process.stdout.write(`Wrote ${FIXTURES_DIR(OUTPUT_FILE).toString()}\n`)
}

await main()
