// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Re-split a built corpus under a new split policy (HOLDOUT_AND_EVALUATION section 5):
 *   write a split-attribute file for every parquet the manifest lists,
 *   under a new corpus directory, and assemble the new manifest.
 *
 *   The parquet files are shared with the base corpus.
 *   Only attributes and the manifest are new.
 *
 *   With `--retention`, every row of a covered country–shape combination stays in training (section 5.1).
 *
 *   With `--evaluation-groups <list> --validation-groups <list>`, the split is
 *   the evaluation-group policy (section 4.6): the rows of the groups the frozen
 *   evaluation sets drew from go to test, the groups `validation/quota.run.ts` chose
 *   from this manifest go to val, and every other row trains.
 *   The committed frozen list for the v0.8.18 sets
 *   is `packages/corpus/data/holdout/evaluation-groups.v0.8.18.json`.
 *
 *   The manifest is the base corpus's own, with its paths under the training volume's `/data`.
 *   Each file is read from the same path under the local data root.
 *
 *   The new manifest writes its attribute paths under `/data`.
 *   It therefore describes the corpus as the volume holds it once the attributes are synced.
 *
 *   Files are independent, so each is split on a worker thread (`resplit-worker.ts`),
 *   `--jobs` at a time, largest first: the largest file bounds the wall time,
 *   and starting it first lets the others run beside it.
 *   Each worker's DuckDB instance gets `--duckdb-threads` threads and an equal
 *   share of `--duckdb-memory-gb`.
 *
 *   Usage:
 *     node packages/mailwoman/tools/dev-tools/corpus/resplit.run.ts \
 *       --manifest <base corpus>/MANIFEST.json --retention <SPLIT_RETENTION.json> \
 *       --out <new corpus directory> --corpus-version <version> [--jobs 8]
 *       [--evaluation-groups packages/corpus/data/holdout/evaluation-groups.v0.8.18.json \
 *        --validation-groups <VALIDATION_GROUPS.json>]  (in place of --retention)
 *     # --limit-files 2 for a smoke run
 */

import { localManifestFilePath, rerootBaseFilePath } from "@mailwoman/corpus/overlay/manifest"
import { readSplitRetention, SPLIT_ATTRIBUTE } from "@mailwoman/corpus/overlay/split/attribute"
import { evaluationGroupPolicyIdentity, readEvaluationGroupPolicy } from "@mailwoman/corpus/utils/validation-groups"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { resolvePathBuilder } from "path-ts"
import { parallelMapWorkers } from "spliterator"

import type { ResplitItem, ResplitResult, ResplitWorkerData } from "#tools/dev-tools/corpus/resplit-worker"

const RESPLIT_WORKER_URL = new URL(
	import.meta.url.endsWith(".ts") ? "./resplit-worker.ts" : "./resplit-worker.js",
	import.meta.url
)

const GIB = 1024 ** 3

interface ManifestFile {
	path: string
	format: string
	compression: string
	rows: number
	bytes: number
	sha256: string
	first_source_id: string
	last_source_id: string
	source: string
	derivation_hash?: string
	split?: string
	split_attribute?: { path: string; sha256?: string; policy_hash?: string; counts?: Record<string, number> }
}

interface CorpusManifest {
	corpus_version: string
	files: ManifestFile[]
	deletions?: readonly unknown[]
	[key: string]: unknown
}

const { values: args } = parseArguments({
	options: {
		manifest: { type: "string" },
		retention: { type: "string" },
		"evaluation-groups": {
			type: "string",
			description: "The frozen evaluation-group list: its groups go to test, and every row outside both lists trains",
		},
		"validation-groups": {
			type: "string",
			description: "The validation-group list validation/quota.run.ts wrote: its groups go to val",
		},
		out: { type: "string" },
		"corpus-version": { type: "string" },
		"limit-files": { type: "string" },
		jobs: { type: "string", default: "8", description: "Files split at once, one worker thread each" },
		"duckdb-threads": { type: "string", default: "1", description: "DuckDB threads per worker" },
		"duckdb-memory-gb": { type: "string", default: "8", description: "DuckDB memory across every worker, in GiB" },
	},
})

function readFlagCount(flag: string, value: string | undefined): number {
	const parsed = Number(value)

	if (!(Number.isInteger(parsed) && parsed > 0)) {
		throw new Error(`--${flag} takes a positive integer; received ${stringifyJSON(value)}`)
	}

	return parsed
}

const jobs = readFlagCount("jobs", args.jobs)
const duckdbThreads = readFlagCount("duckdb-threads", args["duckdb-threads"])
const duckdbMemoryGB = readFlagCount("duckdb-memory-gb", args["duckdb-memory-gb"])

if (!args.manifest) throw new Error("--manifest <MANIFEST.json> is required")

if (!args.out) throw new Error("--out <new corpus directory> is required")

if (!args["corpus-version"]) throw new Error("--corpus-version <version> is required")

const limitFiles = args["limit-files"] ? Number(args["limit-files"]) : undefined

if (limitFiles !== undefined && !(Number.isInteger(limitFiles) && limitFiles > 0)) {
	throw new Error(`--limit-files takes a positive integer; received ${stringifyJSON(args["limit-files"])}`)
}

const retention = args.retention ? await readSplitRetention(args.retention) : undefined

if (Boolean(args["evaluation-groups"]) !== Boolean(args["validation-groups"])) {
	throw new Error("--evaluation-groups and --validation-groups are given together or not at all")
}

const evaluationGroupPolicyPaths =
	args["evaluation-groups"] && args["validation-groups"]
		? { evaluationGroups: args["evaluation-groups"], validationGroups: args["validation-groups"] }
		: null

// The evaluation-group policy decides every row by its group and reads no retention table.
// A manifest recording one would tell a later check that the table kept rows in train.
if (evaluationGroupPolicyPaths && retention) {
	throw new Error("--evaluation-groups decides every row by its group; drop --retention")
}

const evaluationGroups = evaluationGroupPolicyPaths
	? await readEvaluationGroupPolicy(evaluationGroupPolicyPaths)
	: undefined

if (evaluationGroups) {
	console.error(
		`resplit: evaluation-group policy, ${evaluationGroups.frozen.groups.size} frozen groups from ` +
			`${evaluationGroups.frozen.datasets.map((set) => `${set.datasetID}@${set.version}`).join(", ")}, ` +
			`${evaluationGroups.validation.groups.size} validation groups`
	)
}

if (retention) {
	console.error(`resplit: retention floor ${retention.floor}, ${retention.protectedShapes.size} covered combinations`)
}

const manifest = await readLocalJSONFile<CorpusManifest>(args.manifest)
const files = limitFiles ? manifest.files.slice(0, limitFiles) : manifest.files
const outDir = resolvePathBuilder(args.out)
const started = Date.now()
const items: ResplitItem[] = []

for (const [index, file] of files.entries()) {
	// A file written by a build that predates derivation hashes (every v0.8.0 file, among others) has none.
	// Its directory is keyed by the parquet's own sha256.
	// Every manifest entry records that hash.
	const attributeKey = file.derivation_hash ?? `sha256-${file.sha256}`
	const attributeDir = resolvePathBuilder(outDir, "attributes", file.source, attributeKey)

	await makeDirectories(attributeDir)

	items.push({ index, input: localManifestFilePath(file.path), outputDir: attributeDir.toString() })
}

items.sort((a, b) => files[b.index]!.rows - files[a.index]!.rows)

const workerData: ResplitWorkerData = {
	retentionPath: args.retention ?? null,
	evaluationGroupPolicyPaths,
	duckdbThreads,
	duckdbMemoryBytes: Math.floor((duckdbMemoryGB * GIB) / jobs),
}

console.error(
	`resplit: ${files.length} files, ${jobs} workers, ${duckdbThreads} DuckDB thread(s) and ` +
		`${(workerData.duckdbMemoryBytes / GIB).toFixed(2)} GiB each`
)

const written = new Map<number, ResplitResult>()

for await (const result of parallelMapWorkers<ResplitItem, ResplitResult>(items, {
	worker: RESPLIT_WORKER_URL,
	concurrency: jobs,
	batchSize: 1,
	workerData,
})) {
	written.set(result.index, result)

	if (written.size % 25 === 0 || written.size === files.length) {
		console.error(`resplit: ${written.size}/${files.length} files, ${((Date.now() - started) / 1000).toFixed(0)}s`)
	}
}

if (written.size !== files.length) throw new Error(`split ${written.size} of ${files.length} files`)

// The base manifest's split counts and policy hashes describe the base's split,
// so both are recomputed from the attributes written here.
// A deleted row's split under the new policy isn't recorded anywhere,
// so a base with deletions is refused rather than counted.
if (manifest.deletions?.length) {
	throw new Error(`${args.manifest} lists ${manifest.deletions.length} deletions, whose rows' new splits are unknown`)
}

const counts = { train: 0, val: 0, test: 0 }

for (const decision of written.values()) {
	for (const split of ["train", "val", "test"] as const) {
		counts[split] += decision.counts[split] ?? 0
	}
}

const outManifest: CorpusManifest = {
	...manifest,
	corpus_version: args["corpus-version"],
	resplit_of: manifest.corpus_version,
	counts,
	split_decided_by: {
		file: 0,
		attribute: SPLIT_ATTRIBUTE,
		policy_hashes: [...new Set([...written.values()].map((decision) => decision.policyHash))].toSorted(),
	},
	...(retention
		? {
				retention: {
					floor: retention.floor,
					protectedShapes: retention.protectedShapes.size,
					// The table itself, so a check of the split reads the same rows it kept in train.
					path: args.retention!,
					sha256: await sha256File(args.retention!),
				},
			}
		: {}),
	...(evaluationGroups
		? {
				// The policy flag: both lists' paths and sha256, the frozen sets and the validation quota.
				evaluation_groups: {
					paths: evaluationGroupPolicyPaths!,
					...evaluationGroupPolicyIdentity(evaluationGroups),
				},
			}
		: {}),
	files: files.map((file, index) => {
		const decision = written.get(index)

		if (!decision) throw new Error(`no split decision written for ${file.path}`)

		// The attribute decides every row, so a base entry's own `split` is dropped.
		//
		// The overlap audit reads `split` before `split_attribute`.
		// It would count the attribute's test rows as training rows.
		const { split: _baseSplit, ...entry } = file

		return {
			...entry,
			split_attribute: {
				// In the form the base manifest writes paths, so the manifest reads the same on the volume.
				path: rerootBaseFilePath(decision.attribute, args.manifest!),
				sha256: decision.attributeSHA256,
				policy_hash: decision.policyHash,
				counts: decision.counts,
			},
		}
	}),
}

await writeLocalJSONFile(outManifest, outDir, "MANIFEST.json")

console.log(
	stringifyJSON({
		manifest: resolvePathBuilder(outDir, "MANIFEST.json").toString(),
		files: files.length,
		retention: retention ? { floor: retention.floor, protectedShapes: retention.protectedShapes.size } : null,
		evaluationGroups: evaluationGroups ? evaluationGroupPolicyIdentity(evaluationGroups) : null,
		seconds: Math.round((Date.now() - started) / 1000),
	})
)
