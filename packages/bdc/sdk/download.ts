// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file FCC BDC availability-file download + zip extraction.
 */

import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories, writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { extractSingleFileZip } from "@mailwoman/platform-node/fs/zip"
import type { PathBuilderLike } from "path-ts"
import { resolvePath } from "path-ts/resolve"

import type { BDCClient } from "#sdk/client"
import { BDCFilingDataType, type BDCFile } from "#sdk/common"

/**
 * Download and cache an FCC BDC availability file, extracting its zip-wrapped CSV to `destinationDir`.
 *
 * Cache-if-exists: if the extracted CSV already exists at the destination path,
 * this returns immediately without issuing any network request.
 * Otherwise it downloads the zip via `client`, extracts the CSV, writes it to
 * `destinationDir`, and returns the written path.
 *
 * Only the extracted CSV is ever cached.
 * The intermediate `.zip` is never written to disk.
 *
 * This file owns the download-path cache.
 * `BDCClient.getArrayBuffer` therefore disables the client's response cache.
 *
 * The `existsSync`-equivalent check above detects cache hits.
 * A JSON-validating disk cache would write a second, unreadable copy of a
 * multi-hundred-megabyte archive that already exists on disk.
 *
 * @returns The path of the extracted (and now cached) CSV file.
 */
function validateBDCFileName(fileName: string): string {
	const trimmed = fileName.trim()

	if (!trimmed || trimmed === "." || trimmed === ".." || /[\\/\0]/u.test(trimmed) || /^[a-z]:/iu.test(trimmed)) {
		throw new Error(`Unsafe BDC file name rejected for path traversal: ${fileName}`)
	}

	return trimmed
}

export async function downloadBDCFile(
	client: Pick<BDCClient, "getArrayBuffer">,
	file: BDCFile,
	destinationDir: PathBuilderLike
): Promise<string> {
	const safeName = validateBDCFileName(file.fileName)
	const resolvedDir = resolvePath(destinationDir)
	const csvPath = resolvePath(resolvedDir, `${safeName}.csv`)

	if (!csvPath.toString().startsWith(`${resolvedDir.toString()}/`)) {
		throw new Error(`Resolved BDC destination escapes directory: ${file.fileName}`)
	}

	const alreadyCached = await tryStat(csvPath)

	if (alreadyCached) {
		return csvPath.toString()
	}

	const zippedArrayBuffer = await client.getArrayBuffer(
		`/map/downloads/downloadFile/${BDCFilingDataType.Availability}/${file.fileID}`
	)

	const csvBuffer = await extractSingleFileZip(Buffer.from(zippedArrayBuffer))

	await makeDirectories(destinationDir)
	await writeLocalFile(csvBuffer, csvPath)

	return csvPath.toString()
}
