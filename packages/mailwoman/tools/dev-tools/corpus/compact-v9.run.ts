// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Compact a built corpus manifest into a two-tier base-row v9 corpus.
 *
 * Preserves all `val` and `test` rows (including `split_attribute` holdouts) untouched,
 * drops build-time `synthesizeRow` copies (`augmentation IS NOT NULL`) from `train`,
 * keeps 100% of canonical base `train` rows for Tier-1 sources, and applies cross-source
 * deduplication plus per-skeleton capping to Tier-2 dense register sources.
 *
 * Usage:
 *   node packages/mailwoman/tools/dev-tools/corpus/compact-v9.run.ts \
 *     --in <manifest dir or MANIFEST.json> \
 *     --out <output dir> \
 *     [--skeleton-cap 6] \
 *     [--rare-skeleton-cap 24] \
 *     [--tier2-sources usgov-nad,ban,...] \
 *     [--version v0.9.0-compact] \
 *     [--modal-root /data/corpus/versioned/v0.9.0-compact/corpus-v0.9.0-compact]
 */

import { compactCorpusV9, DEFAULT_SKELETON_CAP, DEFAULT_TIER2_SOURCES } from "@mailwoman/corpus/tools/compact-v9"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"

const { values } = parseArguments({
	options: {
		in: { type: "string", description: "Input corpus directory or MANIFEST.json path" },
		out: {
			type: "string",
			description: "Output directory for compacted Parquet files, MANIFEST.json, and COMPACTION_REPORT.json",
		},
		version: { type: "string", description: "Output corpus_version recorded in MANIFEST.json" },
		"skeleton-cap": {
			type: "string",
			description: `Maximum Tier-2 train rows kept per digit-masked skeleton bucket (default ${DEFAULT_SKELETON_CAP})`,
		},
		"rare-skeleton-cap": {
			type: "string",
			description:
				"Optional cap for rare Tier-2 unit/po_box/cedex/intersection/venue/building patterns (default uncapped)",
		},
		"tier2-sources": {
			type: "string",
			description: "Comma-separated list of Tier-2 dense register source IDs",
		},
		"modal-root": {
			type: "string",
			description: "Optional path prefix stamped into MANIFEST.json file paths",
		},
		"memory-limit-gb": {
			type: "string",
			description: "DuckDB memory limit in GiB before spilling to data-root tmp (default 12)",
		},
		threads: {
			type: "string",
			description: "DuckDB worker threads during Tier-2 deduplication (default 8)",
		},
	},
})

if (!values.in || !values.out) {
	throw new Error("--in and --out are required")
}

const skeletonCap = values["skeleton-cap"] ? Number(values["skeleton-cap"]) : DEFAULT_SKELETON_CAP
const rareSkeletonCap = values["rare-skeleton-cap"] ? Number(values["rare-skeleton-cap"]) : null
const memoryLimitGB = values["memory-limit-gb"] ? Number(values["memory-limit-gb"]) : 12
const threads = values.threads ? Number(values.threads) : 8

const tier2Sources = values["tier2-sources"]
	? values["tier2-sources"]
			.split(",")
			.map((source) => source.trim())
			.filter((source) => source.length > 0)
	: [...DEFAULT_TIER2_SOURCES]

const { manifestPath, reportPath, report } = await compactCorpusV9({
	inPath: values.in,
	outDir: values.out,
	version: values.version,
	skeletonCap,
	rareSkeletonCap,
	tier2Sources,
	modalRoot: values["modal-root"],
	limits: {
		memoryLimitBytes: Math.floor(memoryLimitGB * 1024 * 1024 * 1024),
		threads,
	},
})

const { totals } = report

console.log(`Compacted ${report.corpus_version} -> ${manifestPath}`)
console.log(`Report: ${reportPath}`)
console.log(
	`Rows: ${totals.input_rows.toLocaleString()} -> ${totals.kept_rows.toLocaleString()} ` +
		`(train ${totals.input_train_rows.toLocaleString()} -> ${totals.kept_train_rows.toLocaleString()}, ` +
		`val ${totals.kept_val_rows.toLocaleString()}, test ${totals.kept_test_rows.toLocaleString()})`
)
console.log(
	`Dropped train rows: augmentation=${totals.dropped_augmentation_rows.toLocaleString()}, ` +
		`dedup=${totals.dropped_dedup_rows.toLocaleString()}, ` +
		`skeleton_cap=${totals.dropped_skeleton_cap_rows.toLocaleString()}`
)
