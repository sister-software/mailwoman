// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	constants,
	createZstdCompress,
	createZstdDecompress,
	zstdCompressSync,
	zstdDecompressSync,
	type ZstdCompress,
} from "node:zlib"

/**
 * A `node:zlib` zstd transform is a duplex that's async-iterable over bytes.
 * A spliterator accepts that shape as a source.
 */
type ZlibTransform = ZstdCompress

/**
 * Byte input accepted by the platform compression helpers.
 */
export type CompressionInput = string | Uint8Array

function inputBytes(input: CompressionInput): Uint8Array {
	return typeof input === "string" ? new TextEncoder().encode(input) : input
}

async function* byteChunks(source: AsyncIterable<CompressionInput>): AsyncGenerator<Uint8Array> {
	for await (const chunk of source) {
		yield inputBytes(chunk)
	}
}

function byteTransform(stream: CompressionStream | DecompressionStream): {
	readable: ReadableStream<Uint8Array>
	writable: WritableStream<Uint8Array>
} {
	// `pipeThrough` rejects the native transform: its readable side is `NonSharedUint8Array`
	// Its writable side is `BufferSource`.
	// Neither side matches `ReadableStream<Uint8Array>`.
	// Keep the `new Uint8Array(chunk)` copy because `Uint8Array<ArrayBufferLike>`
	// may sit on a SharedArrayBuffer.
	// The copy produces a non-shared buffer.
	const writer = stream.writable.getWriter()

	return {
		readable: stream.readable,
		writable: new WritableStream<Uint8Array>({
			abort: (reason) => writer.abort(reason),
			close: () => writer.close(),
			write: (chunk) => writer.write(new Uint8Array(chunk)),
		}),
	}
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
	return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * Compresses one bounded input with the runtime's native gzip stream.
 */
export async function gzip(input: CompressionInput): Promise<Uint8Array> {
	return collect(ReadableStream.from([inputBytes(input)]).pipeThrough(byteTransform(new CompressionStream("gzip"))))
}

/**
 * Decompresses one bounded gzip input with the runtime's native decompression stream.
 */
export async function gunzip(input: CompressionInput): Promise<Uint8Array> {
	return collect(ReadableStream.from([inputBytes(input)]).pipeThrough(byteTransform(new DecompressionStream("gzip"))))
}

/**
 * Lazily decompresses an asynchronous gzip byte source without buffering the complete input or output.
 */
export function gunzipChunks(source: AsyncIterable<Uint8Array | string>): ReadableStream<Uint8Array> {
	return ReadableStream.from(byteChunks(source)).pipeThrough(byteTransform(new DecompressionStream("gzip")))
}

/**
 * The CRC-32 and synchronous gzip/deflate codecs `node:zlib` offers, for a checksum over a buffer
 * already in memory, GeoTIFF block compression, and response bodies compressed inside a request handler.
 * Everything streamed goes through {@linkcode gunzipChunks}.
 */
export { crc32, deflateSync, gzipSync, inflateSync } from "node:zlib"

/**
 * Compresses one bounded input with zstd.
 *
 * `node:zlib` rather than a `CompressionStream`, because the web streams take a fixed enum
 * of formats and zstd isn't among them — `new CompressionStream("zstd")` throws on Node 26.
 */
export function zstd(input: CompressionInput, level = 6): Uint8Array {
	return new Uint8Array(zstdCompressSync(inputBytes(input), { params: { [constants.ZSTD_c_compressionLevel]: level } }))
}

/**
 * Decompresses one bounded zstd input.
 */
export function unzstd(input: CompressionInput): Uint8Array {
	return new Uint8Array(zstdDecompressSync(inputBytes(input)))
}

/**
 * A zstd decompressor as a byte stream, for handing to a spliterator.
 *
 * Returned as a `node:stream` duplex rather than a `ReadableStream` because that's what
 * `AsyncDataResource` already accepts — its `AsyncChunkIterator` arm names "a Node
 * `Readable` (child-process stdout, a gunzip pipe)" explicitly — so a file can be piped in
 * and passed straight to `JSONSpliterator.fromAsync`.
 *
 * It materializes no whole file: a corpus part file is tens of gigabytes decompressed.
 */
export function zstdDecompressor(): ZlibTransform {
	return createZstdDecompress()
}

/**
 * A zstd compressor as a byte stream, the counterpart of {@linkcode zstdDecompressor}.
 */
export function zstdCompressor(level = 6): ZlibTransform {
	return createZstdCompress({ params: { [constants.ZSTD_c_compressionLevel]: level } })
}
