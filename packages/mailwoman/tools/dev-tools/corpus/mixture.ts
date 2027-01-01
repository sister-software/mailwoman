// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Locates a built corpus's parquet files and opens DuckDB over them for mixture measurements.
 */

import { baseManifestFiles } from "@mailwoman/corpus/overlay/manifest"
import type { ParquetManifest } from "@mailwoman/corpus/parquet/writers"
import { type DisposableDuckDB, escapeSQLString, openDuckDB } from "@mailwoman/duckdb"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { PathBuilder, type PathBuilderLike } from "path-ts"

/**
 * Sets the Modal volume mount that manifest paths start with.
 *
 * The tree below it matches the tree below this checkout's data root.
 */
const MANIFEST_ROOT = "/data/"

/**
 * Maps a manifest path under the Modal mount to the same file under the local data root.
 */
function localPath(manifestPath: string): PathBuilderLike {
	return manifestPath.startsWith(MANIFEST_ROOT) ? dataRootPath(manifestPath.slice(MANIFEST_ROOT.length)) : manifestPath
}

/**
 * Holds one corpus split resolved to files on this host.
 */
export interface MixtureFiles {
	manifest: ParquetManifest
	/**
	 * Lists the paths this run reads, in manifest order.
	 */
	files: PathBuilderLike[]
	/**
	 * Counts the split's files in the manifest.
	 * `files` is a prefix of them when the caller set a limit.
	 */
	available: number
	/**
	 * Counts the rows the manifest attributes to `files`.
	 */
	rows: number
}

/**
 * Resolves a corpus split's parquet files.
 *
 * @throws If the split is absent or a listed file is missing on this host,
 * so a partly materialized corpus never reports a composition.
 */
export async function readMixtureFiles(
	corpusDirectory: PathBuilderLike,
	split: string,
	limit?: number | null
): Promise<MixtureFiles> {
	const manifestPath = PathBuilder.from(corpusDirectory)("MANIFEST.json")
	const manifest = await readLocalJSONFile<ParquetManifest>(manifestPath)

	const entries = baseManifestFiles<(typeof manifest)["files"][number]>(manifest).filter(
		(entry) => entry.split === split
	)

	if (!entries.length) {
		throw new Error(
			`${manifestPath} records no ${split} split — it carries ` +
				`${[...new Set(baseManifestFiles<(typeof manifest)["files"][number]>(manifest).map((entry) => entry.split))].toSorted().join(", ")}.`
		)
	}

	const requested = typeof limit === "number" ? entries.slice(0, limit) : entries
	const files: PathBuilderLike[] = []

	for (const entry of requested) {
		const path = localPath(entry.path)

		if (!(await pathExists(path))) {
			throw new Error(`${entry.path} resolves to ${path}, which is not on this host. The corpus is not materialized.`)
		}

		files.push(path)
	}

	return {
		manifest,
		files,
		available: entries.length,
		rows: requested.reduce((sum, entry) => sum + entry.rows, 0),
	}
}

/**
 * Opens a DuckDB connection with the given memory and thread limits.
 *
 * It also returns the files as a quoted list for `read_parquet`.
 */
export async function openMixture(
	files: readonly PathBuilderLike[],
	options: { memoryLimit: string; threads: number }
): Promise<{ db: DisposableDuckDB; fileList: string } & Disposable> {
	const db = await openDuckDB()

	await db.run(`SET memory_limit='${escapeSQLString(options.memoryLimit)}'`)
	await db.run(`SET threads=${options.threads}`)

	return {
		db,
		fileList: files.map((path) => `'${escapeSQLString(path.toString())}'`).join(", "),
		[Symbol.dispose]: () => db[Symbol.dispose](),
	}
}
