// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Gives point records of a `mailwoman` WOF fork a boundary from a publisher's boundary file.
 *
 *   The library is `@mailwoman/gazetteer/tools/pipeline/wof/boundary-import`.
 *
 *   The specification is a JSON file such as `packages/gazetteer/tools/pipeline/is/boundary-import.json`.
 *
 *   Usage: node packages/mailwoman/tools/dev-tools/data/wof/boundary-import.run.ts
 *   --spec <file> --boundaries <file.geojson> [--dry-run]
 */

import { importBoundaries, type BoundaryImportSpec } from "@mailwoman/gazetteer/tools/pipeline/wof/boundary-import"
import { wofReposPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments, requiredArgument } from "@mailwoman/platform-node/scripting/arguments"

const { values } = parseArguments({
	options: {
		spec: { type: "string", description: "The boundary specification, a JSON file" },
		boundaries: { type: "string", description: "The publisher's boundaries, a GeoJSON feature collection" },
		repos: { type: "string", description: "WOF repos root. Default <cache-root>/sources/wof-repos" },
		report: { type: "string", description: "Write the whole result to this JSON file" },
		"dry-run": { type: "boolean", default: false, description: "Report the changes and write no record" },
	},
})

const result = await importBoundaries({
	spec: await readLocalJSONFile<BoundaryImportSpec>(requiredArgument("wof-boundary-import", "spec", values.spec)),
	boundaries: requiredArgument("wof-boundary-import", "boundaries", values.boundaries),
	reposRoot: values.repos ?? wofReposPath,
	dryRun: values["dry-run"],
	lastModified: Math.floor(Date.now() / 1000),
})

if (values.report) {
	await writeLocalJSONFile(result, values.report)
}

console.log(`${values["dry-run"] ? "dry run" : "applied"}: ${result.repoDir}`)
console.log(`records drawn: ${result.drawn.map((row) => `${row.name} (${row.geometry})`).join(", ") || 0}`)
console.log(`records that already had a boundary: ${result.alreadyDrawn}`)
