// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Zip readers for archives already in memory or stored on disk.
 *
 *   {@link extractZip} and {@link extractSingleFileZip} take the whole archive as a `Buffer`.
 *   That suits a client that's downloaded one into memory (`bdc/sdk/download.ts`).
 *   It doesn't suit large archives because adm-zip keeps both the archive and decompressed member in memory.
 *   National address dumps under `$MAILWOMAN_DATA_ROOT` range from 0.5–2.9 GB compressed and reach 9 GB unpacked.
 *   The path-based readers stream them. Yauzl seeks the central directory through a file handle and inflates one member on demand.
 *   Memory use stays constant regardless of archive size.
 *
 *   The dumps need the ZIP64 support in the path-based readers.
 *   A member above 4 GB puts `0xFFFFFFFF` in the 32-bit size and offset slots.
 *   The entry's extra field stores the actual values.
 */

import { finished, pipeline } from "node:stream/promises"
import { crc32, inflateRawSync } from "node:zlib"

import ADMZip from "adm-zip"
import iconv from "iconv-lite"
import { resolvePath, dirname, basename, type PathBuilderLike } from "path-ts"
import { fromBuffer as openBufferArchive, open as openArchive, type Entry, type ZipFileOptions } from "yauzl-promise"

import { inflateDeflate64 } from "#fs/deflate64"
import { tryStat } from "#fs/readers/stat"
import { openWriteStream } from "#fs/streams"
import { makeDirectories } from "#fs/writers"
import { once } from "#utils/events"

type StreamingArchive = Awaited<ReturnType<typeof openArchive>>

type EntryStream = Awaited<ReturnType<Entry["openReadStream"]>>

/**
 * The one place this package touches yauzl's own lifecycle.
 *
 * Every reader below ends an archive by leaving scope, so `close()` is called here and nowhere else.
 */
async function openStreamingArchive(
	archivePath: PathBuilderLike,
	options?: ZipNameOptions
): Promise<StreamingArchive & AsyncDisposable> {
	// `decodeStrings: false` returns the central directory's raw name bytes.
	// This lets the caller read a name when the archive doesn't declare its encoding.
	// See {@link ZipNameOptions}. yauzl's own name check is off because it throws on a
	// leading slash. {@link memberPath} checks every name instead.
	const archive = await openArchive(archivePath.toString(), {
		validateFilenames: false,
		...(options?.filenameEncoding ? { decodeStrings: false } : {}),
	})

	return Object.assign(archive, { [Symbol.asyncDispose]: () => archive.close() })
}

/**
 * How to read member names that the archive doesn't declare an encoding for.
 *
 * A ZIP flags UTF-8 names with bit 11.
 * Yauzl decodes those names correctly.
 *
 * Without the flag, the format specifies CP437.
 * A publisher writing CP949, Shift_JIS, or GBK names produces bytes that decode
 * to mojibake and match no selector.
 *
 * A specified encoding decodes the raw bytes directly.
 * A mojibake repair through CP437 is a different operation.
 *
 * That round trip needs a 256-entry table.
 * It silently mangles any byte CP437 maps to a character it cannot invert.
 *
 * @category Files
 */
export interface ZipNameOptions {
	/**
	 * An `iconv-lite` label — `cp949`, `shift_jis`, `gbk`.
	 *
	 * Omit when the archive's names are ASCII or properly flagged UTF-8.
	 * Every other archive this repository reads uses one of those encodings.
	 */
	filenameEncoding?: string
}

/**
 * A member's name, decoded as {@link ZipNameOptions} asks.
 *
 * `iconv-lite` rather than `TextDecoder` for the reason `decodeByteStream` gives: Node's whatwg
 * `euc-kr` is EUC-KR proper and reads 8,824 of CP949's 17,048 two-byte sequences differently,
 * so a member whose name uses the UHC extension would be looked for under a name that doesn't exist.
 */
function entryName(entry: Entry, options?: ZipNameOptions): string {
	const raw = entry.filename as unknown

	if (typeof raw === "string") return memberPath(raw)

	return memberPath(iconv.decode(Buffer.from(raw as Uint8Array), options?.filenameEncoding ?? "utf8"))
}

/**
 * A member name as a path relative to the archive root.
 * Every reader here matches and writes this form.
 *
 * Backslashes become forward slashes and leading slashes are removed, as `unzip` does when it extracts.
 * OS Open Roads' GML archive stores `/data/`, `/doc/licence.txt` and `/readme.txt`
 * beside `data/OSOpenRoads_HP.gml`.
 * A reader that refused a leading slash refused that archive.
 *
 * @throws When the name has a drive letter or a `..` segment, so no member is
 * written outside the extraction directory.
 */
export function memberPath(name: string): string {
	const relative = name.replaceAll("\\", "/").replace(/^\/+/, "")

	if (/^[a-z]:/i.test(relative)) {
		throw new Error(`Zip member '${name}' names a drive`)
	}

	if (relative.split("/").includes("..")) {
		throw new Error(`Zip member '${name}' has a .. segment, so it would extract outside its directory`)
	}

	return relative
}

/**
 * Whether a member name, already passed through {@link memberPath}, is a directory entry.
 *
 * The root itself, a stored `/`, normalizes to the empty name.
 */
function isDirectoryMember(name: string): boolean {
	return name === "" || name.endsWith("/")
}

/**
 * One member's decompressed byte stream, ended when the owning scope exits.
 *
 * Node's own `Readable[Symbol.asyncDispose]` cannot serve here: a consumer that stops
 * early has already destroyed the stream with an `AbortError`, and that disposer waits on
 * the stream's end event and re-raises it, turning a deliberate `break` into a throw.
 */
async function openEntryStream(entry: Entry, options?: ZipFileOptions): Promise<EntryStream & AsyncDisposable> {
	const contents = await entry.openReadStream(options)

	return Object.assign(contents, {
		[Symbol.asyncDispose]: async () => {
			// A member read to its end has already released yauzl's read and delivered its `close`,
			// so waiting for that event here would wait forever.
			// `readableEnded` separates the two paths: true after a full read, false
			// after a `take` or a `break`.
			// `closed` isn't the test, because Node sets it when the close event is queued
			// rather than delivered, so a guard on it skips the wait on the path that needs it.
			if (contents.readableEnded) return

			const closed = once(contents, "close").catch(() => undefined)

			contents.destroy()

			// Wait for the teardown to finish rather than merely to start.
			// `destroy()` returns before yauzl releases its read.
			// The archive's disposer then raises `Cannot close while reading in progress`.
			await closed
		},
	})
}

/**
 * The zip method number of Deflate64.
 *
 * Neither yauzl nor Node's zlib decodes it, so {@link openMemberContents}
 * inflates it with {@link inflateDeflate64}.
 */
const DEFLATE64_METHOD = 9

/**
 * Raises when a member's decompressed CRC-32 or length disagrees with its central-directory header.
 */
function assertMemberIntegrity(archivePath: PathBuilderLike, entry: Entry, checksum: number, length: number): void {
	if (checksum !== entry.crc32) {
		throw new Error(
			`CRC mismatch in ${archivePath}: ${entry.filename} is 0x${checksum.toString(16)}, header claims 0x${entry.crc32.toString(16)}`
		)
	}

	if (length !== entry.uncompressedSize) {
		throw new Error(
			`Length mismatch in ${archivePath}: ${entry.filename} is ${length} bytes, header claims ${entry.uncompressedSize}`
		)
	}
}

/**
 * Passes `chunks` through and raises at their end when the member's CRC-32
 * or length disagrees with its header.
 */
async function* withIntegrityCheck(
	archivePath: PathBuilderLike,
	entry: Entry,
	chunks: AsyncIterable<Uint8Array>
): AsyncGenerator<Uint8Array> {
	let checksum = 0
	let length = 0

	for await (const chunk of chunks) {
		checksum = crc32(chunk, checksum)
		length += chunk.length

		yield chunk
	}

	assertMemberIntegrity(archivePath, entry, checksum, length)
}

type MemberContents = AsyncIterable<Uint8Array> & AsyncDisposable

/**
 * One member's decompressed bytes, ended when the owning scope exits.
 *
 * A Deflate64 member is read raw, with yauzl's `decompress: false`,
 * and inflated by {@link inflateDeflate64}.
 * Yauzl checks neither the CRC-32 nor the length of a raw read.
 *
 * This path checks both unless `checkIntegrity` is false, as for {@link verifyZipIntegrity},
 * which checks every member itself.
 * Every other method goes through {@link openEntryStream}, where yauzl checks a deflated member.
 */
async function openMemberContents(
	archivePath: PathBuilderLike,
	entry: Entry,
	{ checkIntegrity = true }: { checkIntegrity?: boolean } = {}
): Promise<MemberContents> {
	if (entry.compressionMethod !== DEFLATE64_METHOD) {
		return openEntryStream(entry, checkIntegrity ? undefined : { validateCrc32: false })
	}

	const raw = await entry.openReadStream({ decompress: false })
	const inflated = inflateDeflate64(raw)
	const contents = checkIntegrity ? withIntegrityCheck(archivePath, entry, inflated) : inflated

	return {
		[Symbol.asyncIterator]: () => contents,
		[Symbol.asyncDispose]: async () => {
			// The generator's return runs the decoder's cleanup and ends its iteration of the raw stream.
			await contents.return(undefined)

			// The inflater stops at the final block without reading the raw stream's end, and the generator's
			// return destroys it, so the close may already have been delivered by now.
			// `finished` settles on a stream that's already closed, where waiting
			// on the `close` event would hang.
			// The wait matters for the reason `openEntryStream` gives: the archive cannot close during a read.
			raw.destroy()
			await finished(raw).catch(() => undefined)
		},
	}
}

/**
 * Default uncompressed byte cap for in-memory zip extraction (512 MiB).
 */
const DEFAULT_MAX_IN_MEMORY_ZIP_BYTES = 512 * 1024 * 1024

/**
 * Default uncompressed byte cap for streaming zip extraction to disk (16 GiB).
 */
const DEFAULT_MAX_STREAMING_ZIP_BYTES = 16 * 1024 * 1024 * 1024

/**
 * Uncompressed output byte limit for zip extraction helpers.
 */
export interface ZipByteLimitOptions {
	/**
	 * Maximum total uncompressed bytes permitted before aborting extraction.
	 */
	maxUncompressedBytes?: number
}

const ZIP_METHOD_STORED = 0
const ZIP_METHOD_DEFLATED = 8

function normalizeMaxUncompressedBytes(value: number | undefined, fallback: number): number {
	const limit = value ?? fallback

	if (!Number.isSafeInteger(limit) || limit < 0) {
		throw new RangeError(`maxUncompressedBytes must be a non-negative integer, got ${limit}`)
	}

	return limit
}

function zipByteLimitError(limit: number, entryNameLabel?: string): Error {
	const subject = entryNameLabel ? `Zip member '${entryNameLabel}'` : "Zip archive"

	return new Error(`${subject} exceeds uncompressed byte limit of ${limit} bytes`)
}

async function* withByteLimit(
	chunks: AsyncIterable<Uint8Array>,
	maxBytes: number,
	entryNameLabel?: string,
	onBytes?: (count: number) => void
): AsyncGenerator<Uint8Array> {
	let read = 0

	for await (const chunk of chunks) {
		read += chunk.byteLength

		if (read > maxBytes) {
			throw zipByteLimitError(maxBytes, entryNameLabel)
		}

		onBytes?.(chunk.byteLength)

		yield chunk
	}
}

function inflateADMZipEntryBounded(
	entry: ADMZip.IZipEntry,
	zip: ADMZip,
	remaining: number,
	limit: number
): Buffer | null {
	if (entry.isDirectory) return null

	if (entry.header.size > remaining) {
		throw zipByteLimitError(limit, entry.entryName)
	}

	if (entry.header.method === ZIP_METHOD_STORED) {
		const raw = entry.getCompressedData()

		if (raw.byteLength > remaining) {
			throw zipByteLimitError(limit, entry.entryName)
		}

		return raw
	}

	if (entry.header.method === ZIP_METHOD_DEFLATED) {
		try {
			return inflateRawSync(entry.getCompressedData(), { maxOutputLength: remaining })
		} catch (error) {
			if (error instanceof RangeError || (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") {
				throw zipByteLimitError(limit, entry.entryName)
			}

			throw error
		}
	}

	const content = zip.readFile(entry)

	if (content && content.byteLength > remaining) {
		throw zipByteLimitError(limit, entry.entryName)
	}

	return content
}

export type ZipEntryContentPair = [entry: ADMZip.IZipEntry, content: Buffer]

/**
 * Extract the contents of a zip file into memory up to `maxUncompressedBytes`.
 *
 * @category Files
 * @internal
 */
export function extractZip(data: ArrayBuffer | Buffer, options?: ZipByteLimitOptions): Map<ADMZip.IZipEntry, Buffer> {
	const limit = normalizeMaxUncompressedBytes(options?.maxUncompressedBytes, DEFAULT_MAX_IN_MEMORY_ZIP_BYTES)
	const normalizedData = data instanceof ArrayBuffer ? Buffer.from(data) : data
	const zip = new ADMZip(normalizedData)
	const pairs: ZipEntryContentPair[] = []
	let totalBytes = 0

	for (const entry of zip.getEntries()) {
		const remaining = limit - totalBytes
		const content = inflateADMZipEntryBounded(entry, zip, remaining, limit)

		if (content !== null) {
			totalBytes += content.byteLength
			pairs.push([entry, content])
		}
	}

	if (!pairs.length) {
		throw new Error("No entry pairs found in zip file.")
	}

	return new Map<ADMZip.IZipEntry, Buffer>(pairs)
}

/**
 * Extract the contents of a zip file and return the first file entry up to `maxUncompressedBytes`.
 */
export async function extractSingleFileZip(data: ArrayBuffer | Buffer, options?: ZipByteLimitOptions): Promise<Buffer> {
	const limit = normalizeMaxUncompressedBytes(options?.maxUncompressedBytes, DEFAULT_MAX_IN_MEMORY_ZIP_BYTES)
	const normalizedData = data instanceof ArrayBuffer ? Buffer.from(data) : data
	const archive = await openBufferArchive(normalizedData, { validateFilenames: false })

	try {
		for await (const entry of archive) {
			const name = memberPath(entry.filename)

			if (isDirectoryMember(name)) continue

			if (entry.uncompressedSize > limit) {
				throw zipByteLimitError(limit, name)
			}

			await using stream = await openMemberContents("<buffer>", entry)
			const chunks: Buffer[] = []
			let total = 0

			for await (const chunk of stream) {
				total += chunk.byteLength

				if (total > limit) {
					throw zipByteLimitError(limit, name)
				}

				chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
			}

			return Buffer.concat(chunks, total)
		}

		throw new Error("No entry found in zip file.")
	} finally {
		await archive.close()
	}
}

/**
 * Names a member of an archive, either exactly or by pattern.
 *
 * A pattern matches the first entry whose full archive-internal path tests true, in central-directory order.
 */
export type ZipEntrySelector = string | RegExp

/**
 * One archive member, as reported by the central directory.
 *
 * @category Files
 */
export interface ZipEntryInfo {
	/**
	 * The archive-internal path, e.g. `it/countrywide.csv`, as {@link memberPath} normalizes it.
	 *
	 * Directory entries keep their trailing slash.
	 */
	name: string
	compressedSize: number
	uncompressedSize: number
}

function selectorMatches(selector: ZipEntrySelector, name: string): boolean {
	return typeof selector === "string" ? name === selector : selector.test(name)
}

/**
 * List an archive's members without decompressing any of them.
 *
 * @category Files
 */
export async function listZipEntries(archivePath: PathBuilderLike, options?: ZipNameOptions): Promise<ZipEntryInfo[]> {
	await using archive = await openStreamingArchive(archivePath, options)
	const entries: ZipEntryInfo[] = []

	for await (const entry of archive) {
		entries.push({
			name: entryName(entry, options),
			compressedSize: entry.compressedSize,
			uncompressedSize: entry.uncompressedSize,
		})
	}

	return entries
}

/**
 * Stream one member's decompressed bytes out of an archive on disk.
 *
 * No data beyond the central directory and the inflate window is held in memory,
 * so this is bounded by the consumer rather than by the member's size.
 * A consumer that stops early — a `take`, a `break` — destroys the member stream
 * and closes the archive on the way out.
 *
 * @category Files
 * @throws If no member matches `selector`.
 */
export async function* readZipEntry(
	archivePath: PathBuilderLike,
	selector: ZipEntrySelector,
	options?: ZipNameOptions
): AsyncGenerator<Uint8Array> {
	await using archive = await openStreamingArchive(archivePath, options)

	for await (const entry of archive) {
		if (!selectorMatches(selector, entryName(entry, options))) continue

		await using contents = await openMemberContents(archivePath, entry)

		yield* contents

		return
	}

	throw new Error(`No entry matching ${selector} in ${archivePath}`)
}

/**
 * Write one member's decompressed bytes to `destinationPath`.
 *
 * @category Files
 *
 * @returns The number of bytes written, as the central directory reports them.
 * @throws If no member matches `selector`.
 */
export async function extractZipEntry(
	archivePath: PathBuilderLike,
	selector: ZipEntrySelector,
	destinationPath: PathBuilderLike,
	options?: ZipByteLimitOptions
): Promise<number> {
	const limit = normalizeMaxUncompressedBytes(options?.maxUncompressedBytes, DEFAULT_MAX_STREAMING_ZIP_BYTES)

	await using archive = await openStreamingArchive(archivePath)

	for await (const entry of archive) {
		const name = entryName(entry)

		if (!selectorMatches(selector, name)) continue

		if (entry.uncompressedSize > limit) {
			throw zipByteLimitError(limit, name)
		}

		await using contents = await openMemberContents(archivePath, entry)

		await pipeline(withByteLimit(contents, limit, name), openWriteStream(destinationPath))

		return entry.uncompressedSize
	}

	throw new Error(`No entry matching ${selector} in ${archivePath}`)
}

export interface ExtractZipEntriesOptions extends ZipByteLimitOptions {
	/**
	 * Which members to write.
	 *
	 * Omit for every member.
	 */
	selector?: ZipEntrySelector
	/**
	 * Write each member under its basename rather than its archive-internal path,
	 * flattening the tree — `unzip -j`.
	 *
	 * The shapefile archives this option serves store their siblings in one directory.
	 * Downstream readers expect those files at the archive root.
	 */
	flatten?: boolean
	/**
	 * Reuse a destination file when its byte length matches the member's uncompressed length.
	 */
	skipExisting?: boolean
}

/**
 * Extract members of an archive into `destinationDirectory`.
 *
 * Directory entries are skipped.
 * A nested path is created as needed unless `flatten` is set.
 *
 * Members stream one at a time, so this is bounded by the largest member rather than by the archive.
 *
 * @category Files
 *
 * @returns The archive-internal names of everything written, in central-directory order.
 */
export async function extractZipEntries(
	archivePath: PathBuilderLike,
	destinationDirectory: PathBuilderLike,
	{ selector, flatten = false, skipExisting = false, maxUncompressedBytes }: ExtractZipEntriesOptions = {}
): Promise<string[]> {
	const limit = normalizeMaxUncompressedBytes(maxUncompressedBytes, DEFAULT_MAX_STREAMING_ZIP_BYTES)

	await using archive = await openStreamingArchive(archivePath)
	const written: string[] = []
	let totalBytes = 0

	for await (const entry of archive) {
		const name = entryName(entry)

		if (isDirectoryMember(name)) continue

		if (selector && !selectorMatches(selector, name)) continue

		const relative = flatten ? basename(name) : name
		const destination = resolvePath(destinationDirectory, relative)

		if (!flatten) {
			await makeDirectories(dirname(destination))
		}

		const existing = skipExisting ? await tryStat(destination) : null

		if (existing?.size !== entry.uncompressedSize) {
			const remaining = limit - totalBytes

			if (entry.uncompressedSize > remaining) {
				throw zipByteLimitError(limit, name)
			}

			await using contents = await openMemberContents(archivePath, entry)
			let writtenMemberBytes = 0

			const recordBytes = (byteLength: number): void => {
				writtenMemberBytes += byteLength
			}

			await pipeline(withByteLimit(contents, remaining, name, recordBytes), openWriteStream(destination))
			totalBytes += writtenMemberBytes
		}

		written.push(name)
	}

	return written
}

/**
 * Verify every member's CRC-32 against the value its central-directory header
 * claims — what `unzip -t` is for.
 *
 * This is a corruption check on a download, so it decompresses everything, reads one member
 * at a time and folds the checksum chunk by chunk, bounding memory by the inflate window.
 *
 * The CRC is computed here rather than delegated to yauzl's `validateCrc32`, which asserts `Cannot validate CRC32
 * for uncompressed data` on a stored member — precisely what this is meant to catch — and folding it locally covers
 * stored, deflated and Deflate64 members with one path.
 *
 * @category Files
 *
 * @returns The number of members checked.
 * @throws If the archive is unreadable, or any member's checksum or length disagrees with its header.
 */
export async function verifyZipIntegrity(archivePath: PathBuilderLike): Promise<number> {
	await using archive = await openStreamingArchive(archivePath)
	let checked = 0

	for await (const entry of archive) {
		if (isDirectoryMember(entryName(entry))) continue

		await using contents = await openMemberContents(archivePath, entry, { checkIntegrity: false })
		let checksum = 0
		let length = 0

		for await (const chunk of contents) {
			checksum = crc32(chunk, checksum)
			length += chunk.length
		}

		assertMemberIntegrity(archivePath, entry, checksum, length)

		checked++
	}

	return checked
}
