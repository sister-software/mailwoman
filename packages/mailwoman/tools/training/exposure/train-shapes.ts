// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Counts a built corpus's train rows per source, country and ordered span tags, in one DuckDB query.
 *
 *   The rows are the ones the sampler's train split admits (`mtf-sampler` `corpus_split_files`): every row of a file
 *   the manifest lists as `train`, and every row of a file with a split attribute whose `source_id` the attribute holds
 *   in neither `val` nor `test`. A filtered file never admits a row with no `source_id`. A held-out id applies to its
 *   own file only, since one id can sit in two files.
 *
 *   The addon's `SplitColumns` reads the same rows and converts every row's span tags to JavaScript. Over the whole
 *   corpus that conversion costs hours, and this query groups the rows inside DuckDB instead.
 *   The count applies neither the coarse filter nor the astral skip. Both drop a few rows at draw time.
 */

import { baseManifestFiles, localManifestFilePath } from "@mailwoman/corpus/overlay/manifest"
import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { openWriteStream } from "@mailwoman/platform-node/fs/streams"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import type { ProcessProgress } from "@mailwoman/platform-node/scripting/process"
import { stringifyJSON } from "@mailwoman/sdk/values/json"

/**
 * A count of train rows sharing one source, country and span-tag sequence.
 */
export interface TrainShapeCount {
	source: string | null
	country: string | null
	spanTags: string[] | null
	rows: number
}

interface ManifestFile {
	path: string
	split?: string
	split_attribute?: { path: string }
}

/**
 * Options for {@linkcode countTrainShapes}.
 */
export interface TrainShapeOptions {
	memoryLimitBytes?: number
	threads?: number
	/**
	 * Receives the grouping query's completion as a percent, read from DuckDB while the query runs.
	 *
	 * DuckDB estimates the percent from the rows its scan has read.
	 * A reading DuckDB can't estimate is skipped.
	 */
	progress?: (step: ProcessProgress) => void
}

/**
 * The milliseconds between reads of DuckDB's query progress, for a count with a `progress` reporter.
 */
const PROGRESS_POLL_MS = 500

/**
 * Counts the train rows of the corpus whose `MANIFEST.json` is at `manifestPath`.
 *
 * @throws When the manifest records deletions (this count applies none), or lists no train file.
 */
export async function countTrainShapes(
	manifestPath: string,
	options: TrainShapeOptions = {}
): Promise<TrainShapeCount[]> {
	const manifest = await readLocalJSONFile<{ deletions?: unknown[] }>(manifestPath)

	if (manifest.deletions?.length) {
		throw new Error(
			`${manifestPath} records ${manifest.deletions.length} deletions; the train-shape count applies none`
		)
	}

	const files = baseManifestFiles<ManifestFile>(manifest).filter(
		(file) => file.split === "train" || file.split_attribute
	)

	if (!files.length) throw new Error(`${manifestPath} lists no train file`)

	await using scratch = await temporaryDirectory("train-shapes-")
	const heldJSONL = scratch.path("held.jsonl").toString()
	const attributed: string[] = []

	{
		const out = openWriteStream(heldJSONL, { encoding: "utf8" })

		// One row keeps the table's columns typed when no file holds out an id.
		out.write(stringifyJSON({ file: "", source_id: "" }) + "\n")

		for (const file of files) {
			if (!file.split_attribute) continue

			const local = localManifestFilePath(file.path)

			const attribute = await readLocalJSONFile<{ val: string[]; test: string[] }>(
				localManifestFilePath(file.split_attribute.path)
			)

			attributed.push(local)

			for (const id of [...attribute.val, ...attribute.test]) {
				out.write(stringifyJSON({ file: local, source_id: id }) + "\n")
			}
		}

		await new Promise<void>((resolve, reject) => {
			out.end((error: Error | null) => (error ? reject(error) : resolve()))
		})
	}

	using db = await openDuckDB(options)

	const quoted = (paths: readonly string[]) => paths.map((path) => `'${escapeSQLString(path)}'`).join(", ")

	await db.run(
		`CREATE TEMP TABLE held AS SELECT DISTINCT file, source_id FROM read_json('${escapeSQLString(heldJSONL)}', format='newline_delimited')`
	)

	await db.run(
		`CREATE TEMP TABLE attributed AS SELECT unnest([${quoted(attributed.length ? attributed : [""])}]) AS file`
	)

	const paths = quoted(files.map((file) => localManifestFilePath(file.path)))

	// With no file under a split attribute, every row of every listed train file is a train row,
	// and the query reads no `source_id`: a corpus such as `v8-cjk-regs-2026-09-08` writes no such column.
	const heldOut = attributed.length
		? `LEFT JOIN held h ON h.file = p.filename AND h.source_id = p.source_id
		WHERE h.source_id IS NULL
			AND (p.source_id IS NOT NULL OR p.filename NOT IN (SELECT file FROM attributed))`
		: ""

	const { progress } = options

	if (progress) {
		// DuckDB tracks a query's progress only with the progress bar on.
		// The bar's own output stays off, so DuckDB writes no bar to the terminal.
		await db.run("SET enable_progress_bar = true")
		await db.run("SET enable_progress_bar_print = false")
	}

	const stage = `Counting train rows in ${files.length} Parquet file(s)`

	progress?.({ stage, percent: 0 })

	const poll = progress
		? setInterval(() => {
				const { percentage } = db.progress

				if (percentage >= 0) {
					progress({ stage, percent: Math.floor(percentage) })
				}
			}, PROGRESS_POLL_MS)
		: null

	const reader = await db
		.runAndReadAll(
			`
		SELECT p.source AS source, p.country AS country, p.span_tags AS span_tags, count(*)::BIGINT AS rows
		FROM read_parquet([${paths}], union_by_name = true, filename = true) p
		${heldOut}
		GROUP BY ALL`
		)
		.finally(() => {
			if (poll) {
				clearInterval(poll)
			}
		})

	progress?.({ stage, percent: 100 })

	return (reader.getRowObjectsJson() as Array<Record<string, unknown>>).map((row) => ({
		source: (row.source as string | null) ?? null,
		country: (row.country as string | null) ?? null,
		spanTags: (row.span_tags as string[] | null) ?? null,
		rows: Number(row.rows),
	}))
}
