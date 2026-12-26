// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure Web Streams PMTiles decompression using `DecompressionStream("gzip")`.
 *
 * Keeps `@mailwoman/api/tiles` free of `node:zlib` so Cloudflare Workers and Node share one path.
 */

import { Compression, type DecompressFunc } from "pmtiles"

/**
 * Decompresses PMTiles headers, directories, or tiles using the Web Streams API.
 */
export const decompressPMTileBuffer: DecompressFunc = async (buf, compression) => {
	if (compression === Compression.None || compression === Compression.Unknown) {
		return buf
	}

	if (compression === Compression.Gzip) {
		const stream = new Response(buf).body
		const result = stream?.pipeThrough(new DecompressionStream("gzip"))

		return new Response(result).arrayBuffer()
	}

	throw new Error("Compression method not supported")
}
