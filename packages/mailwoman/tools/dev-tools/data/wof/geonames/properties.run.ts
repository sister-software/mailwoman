// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Writes the `gn:` property block on the records a `mailwoman` WOF fork added from GeoNames.
 *
 *   The library is `@mailwoman/gazetteer/tools/pipeline/wof/geonames/properties`.
 *
 *   Usage: node packages/mailwoman/tools/dev-tools/data/wof/geonames/properties.run.ts
 *   --country BW [--geonames-country SO] [--dry-run]
 */

import { backfillGeoNamesProperties } from "@mailwoman/gazetteer/tools/pipeline/wof/geonames/properties"
import { dataRootPath, wofReposPath } from "@mailwoman/platform-node/data-root"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments, requiredArgument } from "@mailwoman/platform-node/scripting/arguments"

const { values } = parseArguments({
	options: {
		country: { type: "string", description: "ISO 3166-1 alpha-2 code of the fork" },
		"geonames-country": {
			type: "string",
			description: "Code of the GeoNames country file, when it differs from the fork's",
		},
		repos: { type: "string", description: "WOF repos root. Default <cache-root>/sources/wof-repos" },
		report: { type: "string", description: "Write the whole result to this JSON file" },
		"dry-run": { type: "boolean", default: false, description: "Report the changes and write no record" },
	},
})

const result = await backfillGeoNamesProperties({
	country: requiredArgument("wof-geonames-properties", "country", values.country),
	geonamesCountry: values["geonames-country"] ?? null,
	reposRoot: values.repos ?? wofReposPath,
	geonamesDir: dataRootPath("geonames"),
	dryRun: values["dry-run"],
	lastModified: Math.floor(Date.now() / 1000),
})

if (values.report) {
	await writeLocalJSONFile(result, values.report)
}

const codes = Object.entries(result.featureCodes)
	.toSorted((a, b) => b[1] - a[1])
	.map(([code, count]) => `${code} ${count}`)
	.join(", ")

console.log(`${values["dry-run"] ? "dry run" : "applied"}: ${result.repoDir}`)
console.log(`records given the gn: block: ${result.patched}${codes ? ` (${codes})` : ""}`)
console.log(`records that already state gn:geonameid: ${result.alreadyHeld}`)
console.log(`GeoNames ids with no row in the country file: ${result.unknown.join(" ") || 0}`)
