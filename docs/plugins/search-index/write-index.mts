// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Writes the search records to a gzip-compressed SQLite file.
 *
 *   The whole file is republished with every site deploy, so the writer builds from
 *   scratch in a temporary file and compresses the result.
 */

import { gzipSync } from "@mailwoman/core/fs/compression"
import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalFile } from "@mailwoman/core/fs/writers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { FILL_SQL, schemaSQLForLocale, type SearchIndexDatabase } from "@mailwoman/kb-worker/search/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { type PathBuilderLike, resolvePath } from "path-ts"

import type { ExtractedSearchRecord } from "./extract.mts"

/**
 * The index is read whole into memory in the browser, so the page size is tuned for
 * in-memory b-tree depth rather than for range requests.
 */
const PAGE_SIZE = 4096

export interface BuildStamp {
	commit: string
	builtAt: string
	locale?: string
}

/**
 * The words of a page's last path segment.
 *
 * `/explanation/decoding-and-viterbi` yields `decoding and viterbi`.
 */
export function slugWords(url: string): string {
	const segments = url.split("/")
	const last = segments.findLast((segment) => segment !== "") ?? ""

	return last.replaceAll(/[-_]+/g, " ")
}

/**
 * The text of the headings column: the heading path, plus the page's slug words
 * and frontmatter keywords on its root record (`position === 0`).
 *
 * The root check inspects `position === 0` rather than `anchor === ""` so un-anchored
 * subsections never inherit the page's slug words or keywords.
 */
export function headingsText(
	record: Pick<ExtractedSearchRecord, "hierarchy" | "url" | "position" | "keywords">
): string {
	const names = record.hierarchy.filter((entry): entry is string => entry !== null)

	if (record.position !== 0) return names.join("\n")

	const extras = [
		slugWords(record.url),
		...(record.keywords ? [record.keywords.replaceAll(/\s*,\s*/g, " ")] : []),
	].filter((entry) => entry !== "")

	return [...names, ...extras].join("\n")
}

/**
 * Inserts the rows into a database that already holds the schema.
 *
 * A `DatabaseClient` or a bare `node:sqlite` connection both satisfy the parameter.
 */
function insertRecords(
	db: Pick<DatabaseClient, "exec" | "prepare">,
	records: readonly ExtractedSearchRecord[],
	build: BuildStamp
): void {
	const insert = db.prepare("INSERT INTO records VALUES (?, ?, ?, ?, ?, ?, ?)")

	db.exec("BEGIN")

	for (const record of records) {
		insert.run(
			record.url,
			record.anchor,
			stringifyJSON(record.hierarchy),
			headingsText(record),
			record.content,
			record.level,
			record.position
		)
	}

	db.prepare("INSERT INTO build VALUES (?, ?, ?)").run(build.commit, build.builtAt, records.length)
	db.exec("COMMIT")
}

export async function writeSearchIndex(
	records: readonly ExtractedSearchRecord[],
	output: PathBuilderLike,
	build: BuildStamp
): Promise<{ bytes: number; gzipBytes: number }> {
	if (!records.length) throw new Error("search-index: the build produced zero records")

	const seen = new Map<string, string>()

	for (const record of records) {
		const earlier = seen.get(record.id)

		if (earlier) throw new Error(`search-index: duplicate record id ${record.id} on ${record.url} and ${earlier}`)

		seen.set(record.id, record.url)
	}

	await using scratch = await temporaryDirectory("search-index-")
	const plain = resolvePath(scratch.path, "search-index.db")

	{
		using db = new DatabaseClient<SearchIndexDatabase>(plain)

		db.exec(`PRAGMA page_size = ${PAGE_SIZE};`)
		db.exec(schemaSQLForLocale(build.locale))
		insertRecords(db, records, build)
		db.exec(FILL_SQL)
		db.exec("VACUUM")
	}

	const bytes = await readLocalBuffer(plain)
	const compressed = gzipSync(bytes, { level: 9 })

	await writeLocalFile(compressed, output)

	return { bytes: bytes.byteLength, gzipBytes: compressed.byteLength }
}
