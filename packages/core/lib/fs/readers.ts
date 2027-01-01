// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The asynchronous read surface. Every reader here takes a {@linkcode PathBuilderLike} and answers a promise.
 *
 *   Repository code accesses `node:fs` through this directory. Every reader returns a promise, so executable code
 *   makes no blocking filesystem calls. The `debt` check in `lib/repo-health` counts any violations.
 */

import { readFileSync } from "node:fs"
import { readFile } from "node:fs/promises"

import { parseJSONStrict } from "@mailwoman/sdk/values/json"
import { type PathBuilderLike, resolvePath } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { isDirectory, open } from "#fs/readers/stat"
import { compareByScalarValue } from "#strings/compare"

export type { Dirent, PathLike, Stats } from "node:fs"
export type { FileHandle } from "node:fs/promises"

// #region File Readers

/**
 * Read the first `byteSize` bytes of a file, or the whole file if it is smaller.
 *
 * @param path The file to read.
 * @param byteSize [65536] The number of bytes to read.
 * That size is enough to sniff a file's format.
 *
 * @returns The bytes read, as a UTF-8 string.
 * @throws Enoent when the file doesn't exist.
 */
export async function readFileHead(path: PathBuilderLike, byteSize: number): Promise<string> {
	// `try`/`finally` rather than `await using`: this module is on the Docusaurus config loader's import path.
	// Its transform doesn't parse explicit resource management.
	const handle = await open(path, "r")

	try {
		const buffer = Buffer.alloc(byteSize)
		const { bytesRead } = await handle.read(buffer, 0, byteSize, 0)

		return buffer.subarray(0, bytesRead).toString("utf8")
	} finally {
		await handle.close()
	}
}

/**
 * Read `length` bytes from `path`, starting at `offset`.
 *
 * The shape a header peek has: a magic number, a version, an offset to a trailer, then the trailer itself.
 * Three reads at three positions, where reading the whole file would mean loading
 * a multi-gigabyte artifact to look at sixteen bytes.
 *
 * Returns the bytes it read.
 * The count can be smaller than the requested size.
 * The result is shorter than `length` at end of file.
 *
 * @throws Enoent when the file doesn't exist.
 */
export async function readFileRange(path: PathBuilderLike, offset: number, length: number): Promise<Buffer> {
	const handle = await open(path.toString(), "r")

	try {
		const buffer = Buffer.alloc(length)
		const { bytesRead } = await handle.read(buffer, 0, length, offset)

		return buffer.subarray(0, bytesRead)
	} finally {
		await handle.close()
	}
}

/**
 * The first segment may be a `file:` URL.
 *
 * `node:fs` accepts it as a URL object and rejects its printed string form.
 *
 * `resolvePath` would stringify it, so a URL is passed through whole and never joined.
 */
function readTarget(pathSegments: Array<PathBuilderLike | URL>): URL | string {
	const [first] = pathSegments

	if (first instanceof URL) {
		if (pathSegments.length > 1) throw new Error("A URL is a whole path; it takes no further segments.")

		return first
	}

	return resolvePath(...(pathSegments as PathBuilderLike[]))
}

/**
 * Read a local text file synchronously.
 *
 * The env module folds `.env` into `process.env` when it is imported, ahead of any `await`,
 * so it cannot use {@linkcode readLocalTextFile}.
 * Every other caller can, and should.
 *
 * @category Files
 * @runtime node
 */
export function readLocalTextFileSync(...pathSegments: PathBuilderLike[]): string {
	return readFileSync(resolvePath(...pathSegments), "utf8")
}

/**
 * Read a local text file.
 *
 * @category Files
 * @runtime node
 */
export function readLocalTextFile<S extends Array<PathBuilderLike | URL>>(...pathSegments: S): Promise<string> {
	if (!pathSegments.length) {
		throw new Error("No file path segments provided.")
	}

	return readFile(readTarget(pathSegments), "utf8")
}

/**
 * @deprecated Use `readPackageJSON` from `@mailwoman/core/module/resolve-from` instead
 */
export function readLocalJSONFile<_T = Record<string, unknown>>(path: `${string}/package.json`): Promise<never>

/**
 * Read a local JSON file.
 *
 * This parser is strict: a file that's not JSON throws here rather than returning
 * `undefined` several frames later.
 *
 * @category Files
 * @runtime node
 * @see `readPackageJSON` in `#module/resolve-from` for a `package.json`, which answers the manifest shape and takes a
 *   package name as readily as a path.
 */
export function readLocalJSONFile<
	T = Record<string, unknown>,
	S extends Array<PathBuilderLike | URL> = Array<PathBuilderLike | URL>,
>(...pathSegments: S): Promise<T>

export function readLocalJSONFile<
	T = Record<string, unknown>,
	S extends Array<PathBuilderLike | URL> = Array<PathBuilderLike | URL>,
>(...pathSegments: S): Promise<T> {
	return readLocalTextFile(...pathSegments).then((content) => parseJSONStrict<T>(content))
}

/**
 * Read a local JSON file, answering `null` when the file doesn't exist.
 *
 * This parser is strict: a file that's not JSON throws here rather than
 * returning `null` several frames later.
 *
 * @category Files
 * @runtime node
 */
export function tryReadLocalJSONFile<
	T = Record<string, unknown>,
	S extends Array<PathBuilderLike | URL> = Array<PathBuilderLike | URL>,
>(...pathSegments: S): Promise<T | null> {
	return readLocalTextFile(...pathSegments)
		.then((content) => parseJSONStrict<T>(content))
		.catch((error) => {
			if (error.code === "ENOENT") return null

			throw error
		})
}

/**
 * Read a local file's bytes.
 *
 * @category Files
 * @runtime node
 */
export function readLocalBuffer<S extends Array<PathBuilderLike | URL>>(...pathSegments: S): Promise<Buffer> {
	if (!pathSegments.length) {
		throw new Error("No file path segments provided.")
	}

	return readFile(readTarget(pathSegments))
}

// #endregion

// #region Standard input

/**
 * Drain standard input.
 *
 * A hook or filter reads its payload from file descriptor 0.
 * The readers above accept paths.
 *
 * `fsPromises.readFile` also requires a path.
 * The descriptor stream provides asynchronous reads.
 *
 * This helper keeps callers from reimplementing that operation.
 */
export async function readStandardInput(): Promise<string> {
	return Buffer.concat(await Array.fromAsync(process.stdin)).toString("utf8")
}

/**
 * Drain standard input and parse it as JSON, strictly.
 *
 * The standard-input counterpart to {@linkcode readLocalJSONFile}.
 */
export async function readStandardInputJSON<T = Record<string, unknown>>(): Promise<T> {
	return parseJSONStrict<T>(await readStandardInput())
}

/**
 * Whether `directory` exists and holds any entry, dot-files included.
 *
 * The `*` pattern skips dot-files.
 * A directory that contains only `.corpus-build.lock` would read as empty and a builder would overwrite it.
 * The `.*` pattern is read as well.
 */
export async function directoryHasEntries(directory: PathBuilderLike): Promise<boolean> {
	if (!(await isDirectory(directory))) return false

	for (const pattern of ["*", ".*"]) {
		const entries = await Globerator.from(pattern, { cwd: directory.toString(), onlyFiles: false }).toArray()

		if (entries.length) return true
	}

	return false
}

/**
 * The absolute paths `pattern` matches in `directory`, in code-point order,
 * as Python's `sorted(Path.glob())` lists one directory's files.
 *
 * `onlyFiles: false` also matches directories.
 */
export async function sortedGlob(
	directory: PathBuilderLike,
	pattern: string,
	options: { onlyFiles?: boolean } = {}
): Promise<string[]> {
	const paths: string[] = await Globerator.from(pattern, {
		cwd: directory.toString(),
		absolute: true,
		onlyFiles: options.onlyFiles ?? true,
	}).toArray()

	return paths.toSorted(compareByScalarValue)
}

// #endregion
