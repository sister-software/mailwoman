// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Generates `docs/articles/reference/address-shapes.mdx` and its companion JSON dataset
 *   `docs/static/data/address-shape-frequencies.json` from a training run's realized exposure artifacts
 *   and corpus train-split availability.
 *
 *   Usage:
 *     node packages/mailwoman/tools/training/exposure/shape/frequencies.run.ts \
 *       --run-dir "$MAILWOMAN_DATA_ROOT/runs/v9.3.0-bytestem-global-v093-s42" \
 *       --manifest "$MAILWOMAN_DATA_ROOT/corpus/versioned/v0.9.3-compact/corpus-v0.9.3-compact/MANIFEST.json"
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { integerArgument, parseArguments, requiredArgument } from "@mailwoman/platform-node/scripting/arguments"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"

import { hostPath } from "../../sampler.ts"
import {
	type CorpusShapeAvailability,
	readCorpusShapeAvailability,
	readRealizedShapeCounts,
	type RealizedShapeCounts,
	RealizedExposureSourceMode,
} from "./frequencies.ts"
import {
	buildShapeFrequenciesDataset,
	DEFAULT_TOP_GLOBAL_SHAPES,
	renderShapeFrequenciesMDX,
	type ShapeFrequenciesDataset,
} from "./render.ts"

const SOURCE_MODES = Object.values(RealizedExposureSourceMode)

const USAGE = [
	"Usage:",
	"  node packages/mailwoman/tools/training/exposure/shape/frequencies.run.ts --run-dir <dir> [options]",
	"",
	"Options:",
	"  --run-dir <dir>            Training run directory holding realized exposure segments (required)",
	"  --manifest <MANIFEST.json> Corpus MANIFEST.json for availability counts (uses sibling support-index if present)",
	"  --support-index <dir>      Explicit corpus support-index directory holding shapes.parquet",
	"  --skip-corpus              Omit corpus availability and render corpus columns as unavailable",
	`  --source-mode <mode>       ${SOURCE_MODES.join(" | ")} (default: auto)`,
	"  --release-version <ver>    Published release label (default: version from release.config.json)",
	`  --top <N>                  Global top ordered shapes in the summary table (default: ${DEFAULT_TOP_GLOBAL_SHAPES})`,
	"  --memory-gb <N>            DuckDB memory limit in GiB",
	"  --threads <N>              DuckDB worker threads",
	"  --out <path>               Output MDX path (default: docs/articles/reference/address-shapes.mdx)",
	"  --json <path>              Output JSON dataset path (default: docs/static/data/address-shape-frequencies.json)",
	"  -h, --help                 Show this usage message",
].join("\n")

const { values: args } = parseArguments({
	options: {
		"run-dir": { type: "string" },
		manifest: { type: "string" },
		"support-index": { type: "string" },
		"skip-corpus": { type: "boolean", default: false },
		"source-mode": { type: "string", default: RealizedExposureSourceMode.Auto },
		"release-version": { type: "string" },
		top: { type: "string" },
		"memory-gb": { type: "string" },
		threads: { type: "string" },
		out: { type: "string" },
		json: { type: "string" },
		help: { type: "boolean", short: "h", default: false },
	},
})

if (args.help) {
	console.log(USAGE)
} else {
	const runDir = requiredArgument("address-shapes", "run-dir", args["run-dir"])
	const sourceMode = args["source-mode"] ?? RealizedExposureSourceMode.Auto

	if (!(SOURCE_MODES as readonly string[]).includes(sourceMode)) {
		throw new Error(`--source-mode must be one of ${SOURCE_MODES.join(", ")}; received ${stringifyJSON(sourceMode)}`)
	}

	const topGlobal = args.top != null ? integerArgument("top", args.top) : DEFAULT_TOP_GLOBAL_SHAPES

	if (topGlobal < 1) {
		throw new RangeError(`--top must be a positive integer; received ${topGlobal}`)
	}

	const threads = args.threads != null ? integerArgument("threads", args.threads) : undefined
	const memoryLimitBytes = args["memory-gb"] != null ? Number(args["memory-gb"]) * 1024 ** 3 : undefined

	if (memoryLimitBytes != null && !(Number.isFinite(memoryLimitBytes) && memoryLimitBytes > 0)) {
		throw new RangeError(`--memory-gb must be a positive number; received ${stringifyJSON(args["memory-gb"])}`)
	}

	if (threads != null && threads < 1) {
		throw new RangeError(`--threads must be a positive integer; received ${threads}`)
	}

	const limits =
		memoryLimitBytes != null || threads != null
			? {
					...(memoryLimitBytes != null ? { memoryLimitBytes } : {}),
					...(threads != null ? { threads } : {}),
				}
			: undefined

	const releaseConfig = await readLocalJSONFile<{ version?: string }>(repoRootPath("release.config.json"))
	const releaseVersion = args["release-version"] ?? releaseConfig.version ?? null

	const exposure: RealizedShapeCounts = await readRealizedShapeCounts(runDir, {
		mode: sourceMode as RealizedExposureSourceMode,
	})

	let corpus: CorpusShapeAvailability | null = null

	if (!args["skip-corpus"]) {
		if (args["support-index"]) {
			corpus = await readCorpusShapeAvailability({
				supportIndexDir: args["support-index"],
				limits,
				log: (line) => console.error(line),
			})
		} else {
			const manifestPath =
				args.manifest ??
				(exposure.corpusDir ? resolvePath(hostPath(exposure.corpusDir), "MANIFEST.json").toString() : null)

			if (manifestPath == null) {
				throw new Error("address-shapes: pass --manifest, --support-index, or --skip-corpus")
			}

			corpus = await readCorpusShapeAvailability({
				manifestPath,
				limits,
				log: (line) => console.error(line),
			})
		}
	}

	const dataset: ShapeFrequenciesDataset = buildShapeFrequenciesDataset(exposure, corpus, {
		releaseVersion,
		topGlobal,
	})

	const outMDX = args.out ?? repoRootPath("docs", "articles", "reference", "address-shapes.mdx").toString()
	const outJSON = args.json ?? repoRootPath("docs", "static", "data", "address-shape-frequencies.json").toString()

	const mdx = renderShapeFrequenciesMDX(dataset)

	// Compact JSON keeps the bundled per-country shape matrix small while preserving every exact count.
	await writeLocalTextFile(`${stringifyJSON(dataset)}\n`, outJSON)
	await writeLocalTextFile(mdx, outMDX)

	console.log(`wrote ${outJSON}`)
	console.log(`wrote ${outMDX}`)
	console.log(
		`  training: ${dataset.training.consumedRows.toLocaleString("en-US")} consumed rows, ` +
			`${dataset.training.distinctShapes.toLocaleString("en-US")} shapes across ` +
			`${dataset.training.distinctCountries} countries (${dataset.training.segmentCount} segment(s))`
	)

	if (dataset.corpus) {
		console.log(
			`  corpus (${dataset.corpus.sourceKind}): ${dataset.corpus.trainRows.toLocaleString("en-US")} train rows, ` +
				`${dataset.corpus.distinctShapes.toLocaleString("en-US")} shapes across ` +
				`${dataset.corpus.distinctCountries} countries`
		)
	} else {
		console.log("  corpus: unavailable (--skip-corpus)")
	}
}
