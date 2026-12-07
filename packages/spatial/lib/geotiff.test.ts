// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { type ByteRangeReader, encodeSingleStripGeoTIFF, readGeoTIFFHeader, readGeoTIFFWindow } from "#geotiff"

function memoryRangeReader(buffer: Buffer): ByteRangeReader {
	return (start, length) => Promise.resolve(buffer.subarray(start, Math.min(buffer.length, start + length)))
}

describe("GeoTIFF encoding and window reading", () => {
	test("encodes and reads back a cropped EPSG:4326 Classic Deflate GeoTIFF window", async () => {
		const pixels = Uint8Array.from(Array.from({ length: 16 }, (_, index) => (index + 1) * 10))

		const tiff = encodeSingleStripGeoTIFF({
			width: 4,
			height: 4,
			crs: "EPSG:4326",
			scaleX: 0.25,
			scaleY: 0.25,
			originX: -74,
			originY: 41,
			pixels,
		})

		expect(tiff.toString("ascii", 0, 2)).toBe("II")
		expect(tiff.readUInt16LE(2)).toBe(42)

		const reader = memoryRangeReader(tiff)
		const header = await readGeoTIFFHeader(reader)

		expect(header.width).toBe(4)
		expect(header.height).toBe(4)
		expect(header.crs).toBe("EPSG:4326")

		const cropped = await readGeoTIFFWindow(reader, [-73.75, 40.25, -73.25, 40.75])

		expect(cropped.width).toBe(2)
		expect(cropped.height).toBe(2)
		expect(cropped.originX).toBeCloseTo(-73.75, 6)
		expect(cropped.originY).toBeCloseTo(40.75, 6)
		// Rows 1 and 2, columns 1 and 2 of the 4x4 grid.
		expect(Array.from(cropped.pixels)).toEqual([60, 70, 100, 110])
	})

	test("encodes and parses EPSG:3857 projection keys", async () => {
		const tiff = encodeSingleStripGeoTIFF({
			width: 2,
			height: 2,
			crs: "EPSG:3857",
			scaleX: 1,
			scaleY: 1,
			originX: -8_234_200,
			originY: 4_962_800,
			pixels: Uint8Array.from([5, 12, 0, 18]),
		})

		const header = await readGeoTIFFHeader(memoryRangeReader(tiff))

		expect(header.crs).toBe("EPSG:3857")
		expect(header.originX).toBe(-8_234_200)
		expect(header.originY).toBe(4_962_800)
	})
})
