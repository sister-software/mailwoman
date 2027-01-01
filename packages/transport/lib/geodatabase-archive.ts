// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: MIT

/**
 *   Downloads one vintage of a published file geodatabase and unzips it into a `.gdb` directory for GDAL.
 *
 *   The publishers put the geodatabase files at the archive root.
 *   GDAL recognizes a file geodatabase by its `.gdb` directory suffix,
 *   so the archive is extracted into a directory with that suffix.
 *
 *   The cache is keyed on the catalogue's revision date.
 *   The hosts reject `HEAD` requests and ignore `Range`, so checking the remote
 *   size would download the whole file.
 *   Each vintage gets its own directory.
 */

import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories } from "@mailwoman/platform-node/fs/writers"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { streamToDisk } from "#stream-to-disk"

/**
 * One product vintage of a published geodatabase, and where to cache it.
 */
export interface GeodatabaseVintageOptions {
	/**
	 * The direct file URL from the catalogue entry.
	 *
	 * The URL uses an opaque file ID, so callers cannot build it from the dataset ID.
	 */
	url: string
	/**
	 * The product's ISO revision date.
	 *
	 * It keys the cache, so a re-run against the same vintage never re-transfers
	 * and a new vintage never overwrites the old one in place.
	 */
	revisionDate: string
	/**
	 * The directory that holds one subdirectory per vintage.
	 */
	cacheRoot: PathBuilderLike
	onProgress?: (message: string) => void
}

/**
 * Options for {@link downloadZippedGeodatabase}.
 */
export interface DownloadZippedGeodatabaseOptions extends GeodatabaseVintageOptions {
	/**
	 * The archive's file name from the catalogue entry.
	 */
	resource: string
	/**
	 * The `.gdb` directory name to extract into.
	 */
	directory: string
	/**
	 * A label for the caller in error messages, such as `"flood download"`.
	 */
	context: string
}

/**
 * Downloads and unzips the geodatabase for one product vintage and returns the `.gdb` directory path.
 *
 * An existing `.gdb` directory or archive for the vintage is reused.
 * The download writes to a `.part` file and renames it only on success,
 * so an interrupted download leaves no archive behind.
 */
export async function downloadZippedGeodatabase(options: DownloadZippedGeodatabaseOptions): Promise<string> {
	const vintageDir = PathBuilder.from(options.cacheRoot)(options.revisionDate)
	const geodatabasePath = vintageDir(options.directory)

	if (await tryStat(geodatabasePath)) {
		options.onProgress?.(`geodatabase for ${options.revisionDate} already unzipped`)

		return geodatabasePath.toString()
	}

	await makeDirectories(vintageDir)

	const archivePath = vintageDir(options.resource)

	if (await tryStat(archivePath)) {
		options.onProgress?.(`archive for ${options.revisionDate} already downloaded`)
	} else {
		await streamToDisk({
			url: options.url,
			destination: archivePath,
			context: options.context,
			...(options.onProgress ? { onProgress: options.onProgress } : {}),
		})
	}

	options.onProgress?.("unzipping")

	await makeDirectories(geodatabasePath)
	await runFile("unzip", ["-o", "-q", archivePath, "-d", geodatabasePath])

	return geodatabasePath.toString()
}
