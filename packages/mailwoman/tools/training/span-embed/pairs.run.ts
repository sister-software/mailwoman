// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Builds zero-ODbL span-to-record training pairs and `MANIFEST.json` for `span-embed.mwn1`.
 *
 * Excludes all `dev`, `calibration`, and `confirm` groups, folded texts, and address keys.
 * Refuses any ODbL, OSM, private, or BYOD input source.
 *
 * Usage:
 * - `node packages/mailwoman/tools/training/span-embed/pairs.run.ts --out-dir <dir> [--splits-dir <dir>]`
 */

import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { integerArgument, parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { resolvePath } from "path-ts"

import { buildZeroODbLSpanPairs } from "#tools/training/span-embed/pairs"

const { values } = parseArguments({
	options: {
		"out-dir": { type: "string" },
		"splits-dir": { type: "string" },
		"candidate-db": { type: "string" },
		"no-wof": { type: "boolean", default: false },
		"keyed-layer": { type: "string", multiple: true },
		"max-wof": { type: "string", default: "50000" },
		"max-keyed": { type: "string", default: "25000" },
		"max-correction-train": { type: "string", default: "25000" },
		"max-hard-negatives": { type: "string", default: "4" },
		seed: { type: "string", default: "42" },
	},
})

if (!values["out-dir"]) {
	throw new Error("missing required --out-dir <dir>")
}

const outDir = resolvePath(values["out-dir"])

const splitsDir = values["splits-dir"]
	? resolvePath(values["splits-dir"])
	: dataRootPath("eval", "correction-splits", "v1")

const candidateDBPath = values["no-wof"]
	? null
	: values["candidate-db"]
		? resolvePath(values["candidate-db"])
		: wofDatabasePath("candidate.db")

const keyedLayerPaths: Array<{ country: string; lookupDBPath: ReturnType<typeof resolvePath> }> = []

for (const raw of values["keyed-layer"] ?? []) {
	const eq = raw.indexOf("=")

	if (eq <= 0) {
		throw new Error(`--keyed-layer must have format <cc>=<lookup.db>, got ${raw}`)
	}

	keyedLayerPaths.push({
		country: raw.slice(0, eq).toUpperCase(),
		lookupDBPath: resolvePath(raw.slice(eq + 1)),
	})
}

const resolvedCandidateDB = candidateDBPath && (await pathExists(candidateDBPath)) ? candidateDBPath : null

const manifest = await buildZeroODbLSpanPairs({
	splitsDir,
	candidateDBPath: resolvedCandidateDB,
	keyedLayerPaths,
	outPairsPath: resolvePath(outDir, "pairs.jsonl"),
	outManifestPath: resolvePath(outDir, "MANIFEST.json"),
	seed: integerArgument("seed", values.seed),
	maxWOFPairs: integerArgument("max-wof", values["max-wof"]),
	maxPairsPerKeyedLayer: integerArgument("max-keyed", values["max-keyed"]),
	maxCorrectionTrainPairs: integerArgument("max-correction-train", values["max-correction-train"]),
	maxHardNegatives: integerArgument("max-hard-negatives", values["max-hard-negatives"]),
})

console.log(
	`wrote ${manifest.pairsFile}: ${manifest.totals.pairs} pairs, ${manifest.totals.hardNegatives} hard negatives, ` +
		`${manifest.admittedSources.length} admitted sources, ${manifest.refusedSources.length} refused sources, ` +
		`${manifest.splitIsolation.droppedByExclusionCount} dropped by split isolation, ` +
		`post-emission overlap ${manifest.splitIsolation.postEmissionOverlapCount}`
)
