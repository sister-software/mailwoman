// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Queries built corpus Parquet rows matching an ordered sequence of `ComponentTag` labels.
 *
 *   Reads the selected corpus `MANIFEST.json`, applies splits and manifest deletions through
 *   existing corpus readers, and reports corpus availability rather than training exposure.
 *
 *   Usage:
 *     node packages/mailwoman/tools/dev-tools/corpus/query-shapes.run.ts \
 *       --manifest "$MAILWOMAN_DATA_ROOT/corpus/versioned/v0.9.3-compact/corpus-v0.9.3-compact/MANIFEST.json" \
 *       --shape house_number,street,street_suffix,locality \
 *       --mode exact --country US --limit 10
 *
 *     node packages/mailwoman/tools/dev-tools/corpus/query-shapes.run.ts \
 *       --manifest <MANIFEST.json> --shape house_number,street,locality \
 *       --mode contains --split train --source usgov-nad --limit 20 --seed 42 --json
 */

import {
	DEFAULT_SHAPE_QUERY_LIMIT,
	formatShapeQueryResult,
	parseOrderedShape,
	queryCorpusShapes,
	SHAPE_QUERY_MODES,
	SHAPE_QUERY_SPLITS,
	type ShapeQueryMode,
	type ShapeQueryOptions,
	type ShapeQuerySplitFilter,
} from "@mailwoman/corpus/tools/query-shapes"
import { integerArgument, parseArguments, requiredArgument } from "@mailwoman/platform-node/scripting/arguments"
import { prettyJSON, stringifyJSON } from "@mailwoman/sdk/values/json"

const USAGE = [
	"Usage:",
	"  node packages/mailwoman/tools/dev-tools/corpus/query-shapes.run.ts \\",
	"    --manifest <MANIFEST.json> --shape <tag1,tag2,...> [options]",
	"",
	"Options:",
	"  --manifest <path>         Corpus MANIFEST.json path (required)",
	"  --shape <tags>            Comma-separated canonical ComponentTag sequence (required)",
	`  --mode <mode>             ${SHAPE_QUERY_MODES.join(" | ")} (default: exact)`,
	`  --split <split>           ${SHAPE_QUERY_SPLITS.join(" | ")} (default: train)`,
	"  --country <CC>            ISO 3166-1 alpha-2 country code filter",
	"  --source <source>         Corpus source identifier filter",
	`  --limit <N>               Maximum returned rows (default: ${DEFAULT_SHAPE_QUERY_LIMIT})`,
	"  --seed <N>                Integer seed for deterministic uniform sampling across eligible files",
	"  --limit-files <N>         Cap eligible manifest files scanned",
	"  --memory-gb <N>           DuckDB memory limit in GiB",
	"  --threads <N>             DuckDB worker threads",
	"  --json                    Emit JSON instead of human-readable text",
	"  -h, --help                Show this usage message",
	"",
	"Example:",
	"  node packages/mailwoman/tools/dev-tools/corpus/query-shapes.run.ts \\",
	'    --manifest "$MAILWOMAN_DATA_ROOT/corpus/versioned/v0.9.3-compact/corpus-v0.9.3-compact/MANIFEST.json" \\',
	"    --shape house_number,street,street_suffix,locality --mode exact --country US --source usgov-nad --limit 5 --seed 42",
].join("\n")

const { values: args } = parseArguments({
	options: {
		manifest: { type: "string" },
		shape: { type: "string" },
		mode: { type: "string", default: "exact" },
		split: { type: "string", default: "train" },
		country: { type: "string" },
		source: { type: "string" },
		limit: { type: "string" },
		seed: { type: "string" },
		"limit-files": { type: "string" },
		"memory-gb": { type: "string" },
		threads: { type: "string" },
		json: { type: "boolean", default: false },
		help: { type: "boolean", short: "h", default: false },
	},
})

if (args.help) {
	console.log(USAGE)
} else {
	const manifest = requiredArgument("query-shapes", "manifest", args.manifest)
	const rawShape = requiredArgument("query-shapes", "shape", args.shape)
	const shape = parseOrderedShape(rawShape)

	const mode = args.mode ?? "exact"

	if (!(SHAPE_QUERY_MODES as readonly string[]).includes(mode)) {
		throw new Error(`--mode must be one of ${SHAPE_QUERY_MODES.join(", ")}; received ${stringifyJSON(mode)}`)
	}

	const split = args.split ?? "train"

	if (!(SHAPE_QUERY_SPLITS as readonly string[]).includes(split)) {
		throw new Error(`--split must be one of ${SHAPE_QUERY_SPLITS.join(", ")}; received ${stringifyJSON(split)}`)
	}

	const limit = args.limit != null ? integerArgument("limit", args.limit) : DEFAULT_SHAPE_QUERY_LIMIT
	const seed = args.seed != null ? integerArgument("seed", args.seed) : undefined
	const limitFiles = args["limit-files"] != null ? integerArgument("limit-files", args["limit-files"]) : undefined
	const threads = args.threads != null ? integerArgument("threads", args.threads) : undefined

	const memoryLimitBytes = args["memory-gb"] != null ? Number(args["memory-gb"]) * 1024 ** 3 : undefined

	if (memoryLimitBytes != null && !(Number.isFinite(memoryLimitBytes) && memoryLimitBytes > 0)) {
		throw new RangeError(`--memory-gb must be a positive number; received ${stringifyJSON(args["memory-gb"])}`)
	}

	if (threads != null && threads < 1) {
		throw new RangeError(`--threads must be a positive integer; received ${threads}`)
	}

	const options: ShapeQueryOptions = {
		shape,
		mode: mode as ShapeQueryMode,
		split: split as ShapeQuerySplitFilter,
		...(args.country != null ? { country: args.country } : {}),
		...(args.source != null ? { source: args.source } : {}),
		limit,
		...(seed != null ? { seed } : {}),
		...(limitFiles != null ? { limitFiles } : {}),
		...(memoryLimitBytes != null || threads != null
			? {
					limits: {
						...(memoryLimitBytes != null ? { memoryLimitBytes } : {}),
						...(threads != null ? { threads } : {}),
					},
				}
			: {}),
	}

	const result = await queryCorpusShapes(manifest, options)

	if (args.json) {
		console.log(prettyJSON(result))
	} else {
		console.log(formatShapeQueryResult(result))
	}
}
